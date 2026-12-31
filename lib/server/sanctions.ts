// ============================================================
// تطبیق تحریم/PEP — ستون فقرات ریسک سیاسی (نسخهٔ ۱۳)
//   ۱) واکشی OFAC SDN (CSV) + UN Security Council Consolidated (XML)
//   ۲) نرمال‌سازی نام‌ها (بی‌اثر به اعراب/حروف بزرگ/علامت‌ها)
//   ۳) تطبیق batch شبانه روی نام‌های بانک‌های میز (نه realtime):
//      politicalActors.name + people.name + partners.name + cases.entities
//   ۴) دو سطح صادقانه: exact = تطبیق کامل نام نرمال‌شده؛
//      similar = همهٔ توکن‌های نام کاندید در نام ثبت فهرست + اختلاف توکن ≤۳
//      (تطبیق نامی است — قطعی‌سازی فقط با بازبینی تحلیل‌گر و شناسه‌های دیگر)
// خروجی در sanctions_cache (طرح کاربر + bank/rid برای ردگیری)؛
// فهرست‌ها در sanctions_lists با fetched_at برای بچِ شبانه.
// واکشی‌ها با تزریق وابستگی (DI) — تست رگرسیون بدون شبکه اجرا می‌شود.
// ============================================================
import { db, bumpRev, auditLog } from './db';
import { fetchX } from './recon';

export type SanctionsSource = 'OFAC' | 'UN';
export interface SanctionsEntry { name: string; aliases: string[]; source: SanctionsSource; }

// ---------- نرمال‌سازی نام ----------
// حروف کوچک + حذف اعراب (NFD) + حذف علائم ویرگول/نقطه/گیومه + فاصلهٔ تکی
export function normalizeName(s: string): string {
  return (s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[.,'"()«»\[\]:;`´’‘]/g, ' ')
    .replace(/-/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
const tokensOf = (s: string) => normalizeName(s).split(' ').filter(t => t.length > 1);

// ---------- پارس OFAC SDN (CSV) ----------
// سطر نمونه: 36,"AEROCARIBBEAN AIRLINES",-0- ,"CUBA",…,"a.k.a. 'BNC'."
// سرستون ممکن است باشد یا نباشد — هر دو پشتیبانی می‌شود. نام = ستون ۱؛
// نام‌های دیگر از ستون remarks با الگوی a.k.a./f.k.a. استخراج می‌شود.
export function parseOfacCsv(csv: string): SanctionsEntry[] {
  const out: SanctionsEntry[] = [];
  for (const line of splitCsvLines(csv)) {
    if (!line.trim()) continue;
    const cols = splitCsvLine(line);
    if (cols.length < 2) continue;
    const head = (cols[0] || '').trim().toLowerCase();
    if (head === 'id' || head === '"id"') continue;   // سرستون
    const name = (cols[1] || '').trim();
    if (!name || name.length < 3) continue;
    // نام‌های دیگر ممکن است در ستون آخر یا هر ستون توضیحی بیایند — همهٔ
    // ستون‌های پس از نام را می‌گردیم (فایل واقعی remarks را جابه‌جا دارد)
    const hay = cols.slice(2).join(' ');
    const aliases: string[] = [];
    for (const m of hay.matchAll(/(?:a|f)\.k\.a\.[:s]?\s*'([^']+)'/gi)) {
      if (m[1] && m[1].trim().length > 2) aliases.push(m[1].trim());
    }
    out.push({ name, aliases, source: 'OFAC' });
  }
  return out;
}

// ---------- پارس UN Consolidated (XML) ----------
// INDIVIDUAL: FIRST/SECOND/THIRD/FOURTH_NAME + INDIVIDUAL_ALIAS
// ENTITY: FIRST_NAME (نام نهاد) + ENTITY_ALIAS
export function parseUnXml(xml: string): SanctionsEntry[] {
  const out: SanctionsEntry[] = [];
  const tag = (block: string, t: string): string =>
    (block.match(new RegExp(`<${t}>([\\s\\S]*?)</${t}>`)) || [])[1]?.trim() || '';
  const push = (names: string[], aliasBlocks: string[], block: string, ref: string) => {
    const name = names.filter(Boolean).join(' ').trim();
    if (!name) return;
    const aliases: string[] = [];
    for (const ab of aliasBlocks) {
      const an = tag(ab, 'ALIAS_NAME');
      if (an) aliases.push(an);
    }
    void ref;
    out.push({ name, aliases, source: 'UN' });
  };
  for (const m of xml.matchAll(/<INDIVIDUAL>([\s\S]*?)<\/INDIVIDUAL>/g)) {
    const b = m[1];
    push([tag(b, 'FIRST_NAME'), tag(b, 'SECOND_NAME'), tag(b, 'THIRD_NAME'), tag(b, 'FOURTH_NAME')],
      [...b.matchAll(/<INDIVIDUAL_ALIAS>([\s\S]*?)<\/INDIVIDUAL_ALIAS>/g)].map(x => x[1]), b, tag(b, 'DATAID'));
  }
  for (const m of xml.matchAll(/<ENTITY>([\s\S]*?)<\/ENTITY>/g)) {
    const b = m[1];
    push([tag(b, 'FIRST_NAME')],
      [...b.matchAll(/<ENTITY_ALIAS>([\s\S]*?)<\/ENTITY_ALIAS>/g)].map(x => x[1]), b, tag(b, 'DATAID'));
  }
  return out;
}

// ---------- CSV کمکی (هم‌ارز الگوی ساده با گیومه) ----------
function splitCsvLines(csv: string): string[] {
  const lines: string[] = [];
  let cur = '', inQ = false;
  for (let i = 0; i < csv.length; i++) {
    const ch = csv[i];
    if (ch === '"') { inQ = !inQ; cur += ch; }
    else if (ch === '\n' && !inQ) { lines.push(cur); cur = ''; }
    else cur += ch;
  }
  if (cur.trim()) lines.push(cur);
  return lines;
}
function splitCsvLine(line: string): string[] {
  const cols: string[] = [];
  let cur = '', inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') { inQ = !inQ; continue; }
    if (ch === ',' && !inQ) { cols.push(cur); cur = ''; }
    else cur += ch;
  }
  cols.push(cur);
  return cols;
}

// ---------- واکشی فهرست‌ها (شبکه) ----------
const OFAC_URL = 'https://www.treasury.gov/ofac/downloads/sdn.csv';
const UN_URLS = ['https://scsanctions.un.org/resources/xml/en/consolidated.xml', 'http://scsanctions.un.org/resources/xml/en/consolidated.xml'];

async function fetchText(url: string, ms: number): Promise<string | null> {
  const r = await fetchX(url, {}, ms);
  if (!r || !r.ok) return null;
  try { return await r.text(); } catch { return null; }
}

// ---------- کاندیدهای تطبیق از بانک‌های میز ----------
export function collectCandidates(): { bank: string; rid: string; name: string }[] {
  const out: { bank: string; rid: string; name: string }[] = [];
  const add = (bank: string, rid: string, name: string) => {
    const n = String(name || '').trim();
    if (n && n.length >= 4 && !/^\[ثبت شود/.test(n)) out.push({ bank, rid, name: n });
  };
  const rows = (bank: string) => db.prepare(`SELECT id, doc FROM records WHERE bank = ? AND deleted = 0`).all(bank) as { id: string; doc: string }[];
  for (const bank of ['politicalActors', 'people', 'partners']) {
    for (const r of rows(bank)) {
      try { add(bank, r.id, String((JSON.parse(r.doc) as Record<string, unknown>).name || '')); } catch { /* سند خراب */ }
    }
  }
  // پرونده‌ها: entities رشتهٔ ویرگولی «جدا با ویرگول» است
  for (const r of rows('cases')) {
    try {
      const doc = JSON.parse(r.doc) as Record<string, unknown>;
      const ents = String(doc.entities || '');
      for (const e of ents.split(/[،,]/)) {
        const n = e.trim();
        if (n && n.length >= 4) add('cases', r.id, n);
      }
    } catch { /* سند خراب */ }
  }
  // حذف تکراری بر اساس نام نرمال‌شده (اولویت با politicalActors)
  const seen = new Set<string>();
  const order: Record<string, number> = { politicalActors: 0, people: 1, partners: 2, cases: 3 };
  return out
    .sort((a, b) => (order[a.bank] ?? 9) - (order[b.bank] ?? 9))
    .filter(c => {
      const k = normalizeName(c.name);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
}

// ---------- تطبیق ----------
export interface SanctionsMatch {
  bank: string; rid: string; actor_name: string;
  name_normalized: string; list_source: SanctionsSource;
  matched_entry: string; match_kind: 'exact' | 'similar';
}

interface IndexEntry { entry: string; source: SanctionsSource; tokens: Set<string>; }
export interface SanctionsIndex {
  exact: Map<string, IndexEntry[]>;       // نام نرمال‌شده → ثبت‌ها (می‌تواند از هر دو فهرست باشد)
  tokens: Map<string, IndexEntry[]>;      // توکن اول → ثبت‌های دارای آن توکن (برای مشابه)
}

export function matchName(name: string, index: SanctionsIndex): SanctionsMatch[] {
  const nk = normalizeName(name);
  const hits: SanctionsMatch[] = [];
  // exact: تطبیق کامل نام نرمال‌شده — از هر فهرستی که باشد
  for (const e of index.exact.get(nk) || []) {
    hits.push({ bank: '', rid: '', actor_name: name, name_normalized: nk, list_source: e.source, matched_entry: e.entry, match_kind: 'exact' });
  }
  // مشابه: همهٔ توکن‌های کاندید ∈ توکن‌های ثبت + اختلاف توکن ≤ ۳ (کاندید ≥۲ توکن)
  const tk = tokensOf(name);
  if (tk.length >= 2) {
    const seenEntries = new Set((index.exact.get(nk) || []).map(e => e.entry + e.source));
    const first = tk[0];
    for (const cand of index.tokens.get(first) || []) {
      if (seenEntries.has(cand.entry + cand.source)) continue;
      const ok = tk.every(t => cand.tokens.has(t)) && cand.tokens.size - tk.length <= 3;
      if (ok) {
        hits.push({ bank: '', rid: '', actor_name: name, name_normalized: nk, list_source: cand.source, matched_entry: cand.entry, match_kind: 'similar' });
        seenEntries.add(cand.entry + cand.source);
      }
    }
  }
  return hits;
}

export function buildIndex(entries: SanctionsEntry[]): SanctionsIndex {
  const exact = new Map<string, IndexEntry[]>();
  const tokens = new Map<string, IndexEntry[]>();
  for (const e of entries) {
    const tset = new Set([...tokensOf(e.name), ...e.aliases.flatMap(a => tokensOf(a))]);
    const nk = normalizeName(e.name);
    // ثبت مشترک برای نام اصلی و همهٔ نام‌های دیگر (exact روی هر کدام)
    for (const key of [nk, ...e.aliases.map(a => normalizeName(a))]) {
      if (!key) continue;
      const arr = exact.get(key) || [];
      const item = arr.find(x => x.entry === nk && x.source === e.source);
      if (item) item.tokens = tset;
      else arr.push({ entry: nk, source: e.source, tokens: tset });
      exact.set(key, arr);
    }
    for (const t of tset) {
      const arr = tokens.get(t) || [];
      if (!arr.some(x => x.entry === nk && x.source === e.source)) arr.push({ entry: nk, source: e.source, tokens: tset });
      tokens.set(t, arr);
    }
  }
  return { exact, tokens };
}

// ---------- بچ: واکشی/پارس/ذخیره/تطبیق ----------
export interface BatchSummary {
  ran: boolean;
  ofacEntries: number; unEntries: number;
  candidates: number;
  exact: number; similar: number;
  staleSkipped?: boolean;
  error?: string;
}

const g = globalThis as typeof globalThis & { __afaghSanctionsRun?: boolean };

export async function runSanctionsBatch(inject: { ofacCsv?: string; unXml?: string } = {}): Promise<BatchSummary> {
  if (g.__afaghSanctionsRun) return { ran: false, ofacEntries: 0, unEntries: 0, candidates: 0, exact: 0, similar: 0, error: 'بچ قبلی هنوز در حال اجراست.' };
  g.__afaghSanctionsRun = true;
  try {
    const now = Date.now();
    const entries: SanctionsEntry[] = [];
    let ofacN = 0, unN = 0;

    // OFAC
    let ofac: string | null = inject.ofacCsv ?? null;
    if (!ofac) ofac = await fetchText(OFAC_URL, 30000);
    if (ofac) {
      const parsed = parseOfacCsv(ofac);
      ofacN = parsed.length;
      entries.push(...parsed);
      db.prepare(`INSERT OR REPLACE INTO sanctions_lists (list_source, entry_count, payload, fetched_at) VALUES ('OFAC', ?, ?, ?)`)
        .run(ofacN, JSON.stringify(parsed.map(e => ({ n: e.name, a: e.aliases }))), now);
    }
    // UN — https را می‌آزماید، در شکست گواهی به http برمی‌گردد
    let un: string | null = inject.unXml ?? null;
    if (!un) {
      for (const u of UN_URLS) {
        un = await fetchText(u, 30000);
        if (un) break;
      }
    }
    if (un) {
      const parsed = parseUnXml(un);
      unN = parsed.length;
      entries.push(...parsed);
      db.prepare(`INSERT OR REPLACE INTO sanctions_lists (list_source, entry_count, payload, fetched_at) VALUES ('UN', ?, ?, ?)`)
        .run(unN, JSON.stringify(parsed.map(e => ({ n: e.name, a: e.aliases }))), now);
    }
    if (!entries.length) {
      return { ran: true, ofacEntries: 0, unEntries: 0, candidates: 0, exact: 0, similar: 0, error: 'هیچ فهرستی دانلود نشد — شبکه یا سرویس در دسترس نیست.' };
    }

    const index = buildIndex(entries);
    const candidates = collectCandidates();
    const matches: SanctionsMatch[] = [];
    for (const c of candidates) {
      for (const h of matchName(c.name, index)) {
        matches.push({ ...h, bank: c.bank, rid: c.rid });
      }
    }

    // کش جایگزین کامل می‌شود (بچ = تصویر لحظه‌ای)
    db.exec('DELETE FROM sanctions_cache');
    const ins = db.prepare(`INSERT INTO sanctions_cache (bank, rid, actor_name, name_normalized, list_source, matched_entry, match_kind, fetched_at)
                            VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
    db.exec('BEGIN');
    try {
      for (const m of matches) {
        ins.run(m.bank, m.rid, m.actor_name, m.name_normalized, m.list_source, m.matched_entry, m.match_kind, now);
      }
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    bumpRev();
    auditLog('system', 'sanctions-batch', 'sanctions', '', `${ofacN}+${unN} entries → ${matches.length} match`);

    return {
      ran: true,
      ofacEntries: ofacN, unEntries: unN,
      candidates: candidates.length,
      exact: matches.filter(m => m.match_kind === 'exact').length,
      similar: matches.filter(m => m.match_kind === 'similar').length,
    };
  } finally {
    g.__afaghSanctionsRun = false;
  }
}

// ---------- تازگی و بچِ شبانه ----------
export function listsFresh(maxAgeHours: number): boolean {
  const rows = db.prepare(`SELECT list_source, fetched_at FROM sanctions_lists`).all() as { list_source: string; fetched_at: number }[];
  const now = Date.now();
  const bySrc = new Map(rows.map(r => [r.list_source, r.fetched_at]));
  // تازگی یعنی هر دو فهرست تازه باشند
  return ['OFAC', 'UN'].every(s => (bySrc.get(s) || 0) > now - maxAgeHours * 3600_000);
}

export async function maybeRunSanctionsBatch(maxAgeHours = 20): Promise<BatchSummary | null> {
  if (listsFresh(maxAgeHours)) return null;
  try { return await runSanctionsBatch(); } catch { return null; }
}

// ---------- خلاصه برای پنل ----------
export interface SanctionsSummary {
  lists: { source: SanctionsSource; count: number; fetchedAt: number }[];
  matches: { bank: string; rid: string; actor_name: string; list_source: string; matched_entry: string; match_kind: string }[];
  exact: number; similar: number;
}

export function sanctionsSummary(limit = 40): SanctionsSummary {
  const lists = (db.prepare(`SELECT list_source, entry_count, fetched_at FROM sanctions_lists`).all() as { list_source: SanctionsSource; entry_count: number; fetched_at: number }[])
    .map(r => ({ source: r.list_source, count: r.entry_count, fetchedAt: r.fetched_at }));
  const rows = db.prepare(`SELECT bank, rid, actor_name, list_source, matched_entry, match_kind FROM sanctions_cache ORDER BY match_kind DESC, id LIMIT ?`).all(limit) as SanctionsSummary['matches'];
  const agg = db.prepare(`SELECT match_kind, COUNT(*) AS n FROM sanctions_cache GROUP BY match_kind`).all() as { match_kind: string; n: number }[];
  const get = (k: string) => (agg.find(a => a.match_kind === k) || { n: 0 }).n;
  return { lists, matches: rows, exact: get('exact'), similar: get('similar') };
}
