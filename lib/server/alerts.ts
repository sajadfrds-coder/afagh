// ============================================================
// موتور هشدار میز (نسخهٔ ۱۴) — لایه‌ای که تصمیم تولید می‌کند، نه فقط داده
// بانک «monitors» را سرور-سو ارزیابی می‌کند و هشدار ماندگار در alerts می‌نویسد:
//   • sanctions: نام شخص/نهاد بعد از هر بچ تحریم در OFAC/UN — exact=بالا، similar=عادی
//   • risk: تغییر باند ریسک سیاسی کشور (کم←متوسط←بالا←بحرانی) — تشدید=بالا
//   • case: تغییر وضعیت/اولویت پروندهٔ ردیابی‌شده
//   • rss: کلیدواژهٔ سیم خبر — هر بررسی حداکثر یک هشدار تجمیعی
// صداقت: اولین بررسی هر مانیتور «خط پایه» است و هشدار نمی‌سازد؛ dedup با
// امضا در meta (پنجرهٔ ۲۰ ساعت، هماهنگ با تناوب بچ)؛ سقف و پالایش در db.ts.
// ============================================================
import { db, bumpRev, auditLog, queryItems } from './db';
import { normalizeName, matchName, buildIndex, SanctionsEntry } from './sanctions';
import { countryRisk } from './politics';
import { randomBytes } from 'node:crypto';

const DEDUP_WINDOW_MS = 20 * 3600 * 1000;   // هم‌عرض با بچ تحریم شبانه
const RSS_LOOKBACK_MS = 24 * 3600 * 1000;   // اولین بررسی: ۲۴ ساعت اخیر به‌عنوان خط پایه

export type MonitorKind = 'sanctions' | 'risk' | 'case' | 'rss';
export const KIND_LABELS: Record<MonitorKind, string> = {
  sanctions: 'تحریم (OFAC/UN)',
  risk: 'ریسک سیاسی کشور',
  case: 'وضعیت پرونده',
  rss: 'کلیدواژهٔ سیم خبر',
};

interface MonitorDoc {
  id: string; kind: string; target: string; note?: string;
  active?: boolean; isSample?: boolean; name?: string;
}

// ---------- عملیات جدول هشدارها ----------
export interface AlertRow {
  id: string; ts: number; kind: string; watch_id: string; watch_label: string;
  severity: string; title: string; detail: string; read: number;
}

export function listAlerts(limit = 60): AlertRow[] {
  return db.prepare(`SELECT id, ts, kind, watch_id, watch_label, severity, title, detail, read
                     FROM alerts ORDER BY ts DESC LIMIT ?`).all(Math.min(limit, 200)) as unknown as AlertRow[];
}

export function unreadCount(): number {
  return Number((db.prepare(`SELECT COUNT(*) AS c FROM alerts WHERE read = 0`).get() as { c: number }).c);
}

export function markAlertsRead(ids: string[], actor: string): number {
  if (!ids.length) return 0;
  const up = db.prepare(`UPDATE alerts SET read = 1 WHERE id = ? AND read = 0`);
  let n = 0;
  for (const id of ids.slice(0, 200)) n += Number(up.run(id).changes);
  if (n) auditLog(actor, 'alerts-read', 'alerts', '', `${n} هشدار خوانده شد`);
  return n;
}

export function markAllAlertsRead(actor: string): number {
  const n = Number(db.prepare(`UPDATE alerts SET read = 1 WHERE read = 0`).run().changes);
  if (n) auditLog(actor, 'alerts-read-all', 'alerts', '', `${n} هشدار خوانده شد`);
  return n;
}

function addAlert(a: Omit<AlertRow, 'read'>): boolean {
  db.prepare(`INSERT INTO alerts (id, ts, kind, watch_id, watch_label, severity, title, detail, read)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)`).run(
    a.id, a.ts, a.kind, a.watch_id, a.watch_label, a.severity, a.title, a.detail);
  return true;
}

// dedup: امضای رخداد — همان رخداد در پنجرهٔ ۲۰ ساعت دوباره هشدار نمی‌سازد
function dedupFresh(sig: string): boolean {
  const k = `alert:sig:${sig}`;
  const r = db.prepare(`SELECT v FROM meta WHERE k = ?`).get(k) as { v: string } | undefined;
  return !!r && Date.now() - Number(r.v) < DEDUP_WINDOW_MS;
}
function stampSig(sig: string): void {
  db.prepare(`INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v`)
    .run(`alert:sig:${sig}`, String(Date.now()));
}

// ---------- مانیتورهای نمونه (یک‌بار) — قالب شروع، با isSample ----------
export function ensureMonitors(): void {
  const done = db.prepare(`SELECT v FROM meta WHERE k = 'monitors_seeded'`).get();
  if (done) return;
  const ins = db.prepare(`INSERT OR IGNORE INTO records (bank, id, doc, updated_at, updated_by, deleted)
                          VALUES ('monitors', ?, ?, ?, 'seed', 0)`);
  const now = Date.now();
  const samples: Omit<MonitorDoc, 'id'>[] = [
    { kind: 'risk', target: 'ونزوئلا', note: 'نمونهٔ v14 — تشدید باند ریسک ونزوئلا هشدار می‌دهد', isSample: true, active: true },
    { kind: 'rss', target: 'Venezuela', note: 'نمونهٔ v14 — کلیدواژه به زبان منابع (es/en/pt)، مثل واچ‌لیست خبر', isSample: true, active: true },
  ];
  for (const s of samples) {
    ins.run(`mon-sample-${normalizeName(s.kind + s.target).replace(/\s/g, '-')}`,
      JSON.stringify({ ...s, id: undefined, createdAt: new Date().toISOString().slice(0, 10) }), now);
  }
  db.prepare(`INSERT INTO meta (k, v) VALUES ('monitors_seeded', '1')
              ON CONFLICT(k) DO UPDATE SET v = excluded.v`).run();
  auditLog('سیستم', 'seed_monitors', 'monitors', '', '۲ مانیتور نمونه ساخته شد');
}

// ---------- ارزیابی هر نوع مانیتور ----------
interface CheckOut { alert?: Omit<AlertRow, 'read' | 'id' | 'ts' | 'watch_id' | 'watch_label'>; baseline?: string; sig: string; skip?: string; }

function checkSanctions(m: MonitorDoc): CheckOut {
  // ایندکس از فهرست‌های ماندگار sanctions_lists — بدون تماس شبکه
  const rows = db.prepare(`SELECT list_source, payload FROM sanctions_lists`).all() as { list_source: string; payload: string }[];
  const entries: SanctionsEntry[] = [];
  for (const r of rows) {
    try {
      const arr = JSON.parse(r.payload) as { n: string; a: string[] }[];
      for (const e of arr) entries.push({ name: e.n, aliases: e.a || [], source: r.list_source as SanctionsEntry['source'] });
    } catch { /* payload خراب — فهرست بعدی */ }
  }
  if (!entries.length) return { sig: '', skip: 'فهرست‌های تحریم هنوز دانلود نشده‌اند' };
  const hits = matchName(m.target, buildIndex(entries));
  if (!hits.length) return { sig: `sanctions:${normalizeName(m.target)}:clean` };
  const exact = hits.find(h => h.match_kind === 'exact');
  const hit = exact || hits[0];
  const sig = `sanctions:${normalizeName(m.target)}:${hit.name_normalized}:${hit.matched_entry}`;
  // یک هشدار به‌ازای هر (هدف × ثبت × نوع تطبیق) — تا تغییر ثبت دوباره هشدار نمی‌دهد؛
  // هم exact هم similar اولین دیدن هشدار می‌دهند (تحلیل‌گر دقیقاً برای همین مانیتور ساخته)
  if (dedupFresh(sig) || db.prepare(`SELECT v FROM meta WHERE k = ?`).get(`alert:sig:${sig}`)) return { sig };
  return {
    sig,
    alert: {
      kind: 'sanctions', severity: exact ? 'high' : 'info',
      title: `${exact ? 'تطبیق قطعی' : 'تطبیق مشابه'} تحریم برای «${m.target}»`,
      detail: `${hit.list_source} — ثبت: ${hit.matched_entry}${m.note ? ' — ' + m.note : ''}`,
    },
  };
}

const BAND_RANK: Record<string, number> = { 'کم': 0, 'متوسط': 1, 'بالا': 2, 'بحرانی': 3 };

function checkRisk(m: MonitorDoc): CheckOut {
  const cn = normalizeName(m.target);
  const r = countryRisk(m.target);
  if (r.score === null) return { sig: `risk:${cn}`, skip: 'کشور هنوز دادهٔ شاخص ندارد' };
  const k = `alert:band:${cn}`;
  const prev = db.prepare(`SELECT v FROM meta WHERE k = ?`).get(k) as { v: string } | undefined;
  const sig = `risk:${cn}:${r.band}`;
  if (!prev) return { sig, baseline: r.band };   // خط پایه — بدون هشدار
  const old = prev.v;
  // وضعیت فعلی همیشه ماندگار می‌شود — تا هر اجرا فقط «تغییر تازه» را هشدار دهد
  db.prepare(`INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v`).run(k, r.band);
  if (old === r.band) return { sig };
  const worse = (BAND_RANK[r.band] || 0) > (BAND_RANK[old] || 0);
  return {
    sig,
    alert: {
      kind: 'risk', severity: worse ? 'high' : 'info',
      title: `باند ریسک سیاسی «${m.target}» ${worse ? 'تشدید' : 'کاهش'} یافت: ${old} → ${r.band}`,
      detail: `امتیاز ترکیبی فعلی: ${r.score} از ۱۰۰ (${r.confidence}: ${r.confidenceNote})${m.note ? ' — ' + m.note : ''}`,
    },
  };
}

function checkCase(m: MonitorDoc): CheckOut {
  const row = db.prepare(`SELECT doc FROM records WHERE bank = 'cases' AND id = ? AND deleted = 0`).get(m.target) as { doc: string } | undefined;
  if (!row) return { sig: `case:${m.target}:missing`, skip: 'پروندهٔ هدف یافت نشد' };
  const d = JSON.parse(row.doc) as Record<string, unknown>;
  const state = `${d.status || '—'}|${d.priority || '—'}`;
  const k = `alert:case:${m.target}`;
  const prev = db.prepare(`SELECT v FROM meta WHERE k = ?`).get(k) as { v: string } | undefined;
  const sig = `case:${m.target}:${state}`;
  if (!prev) return { sig, baseline: state };
  // وضعیت فعلی همیشه ماندگار می‌شود — فقط تغییرِ تازه هشدار می‌سازد
  db.prepare(`INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v`).run(k, state);
  if (prev.v === state) return { sig };
  const [oldSt, oldPr] = prev.v.split('|');
  return {
    sig,
    alert: {
      kind: 'case', severity: 'info',
      title: `تغییر وضعیت پرونده: «${d.title || m.target}»`,
      detail: `وضعیت: ${oldSt} → ${d.status || '—'} — اولویت: ${oldPr} → ${d.priority || '—'}${m.note ? ' — ' + m.note : ''}`,
    },
  };
}

function checkRss(m: MonitorDoc): CheckOut {
  const k = `alert:rss:${m.id}`;
  const prev = db.prepare(`SELECT v FROM meta WHERE k = ?`).get(k) as { v: string } | undefined;
  const since = prev ? Number(prev.v) : Date.now() - RSS_LOOKBACK_MS;
  // rss خودش مدارِ since است (فقط خبرِ بعد از بررسیِ قبلی می‌شمارد) —
  // پنجره‌بندی امضای سراسری اینجا dedup اضافی می‌شد و خبرِ تازه را می‌بلعید؛
  // امضای یکتا per-check تا stampSig بی‌اثرِ تکراری نزند
  const sig = `rss:${m.id}:${since}`;
  const items = queryItems({ q: m.target, since, limit: 10 });
  db.prepare(`INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v`).run(k, String(Date.now()));
  if (!items.length) return { sig };
  if (!prev) return { sig };   // خط پایهٔ اولین بررسی
  return {
    sig,
    alert: {
      kind: 'rss', severity: 'info',
      title: `${items.length} خبر جدید منطبق با «${m.target}»`,
      detail: items.slice(0, 3).map(i => `• ${i.title}`).join('\n') + (m.note ? `\n— ${m.note}` : ''),
    },
  };
}

const CHECKERS: Record<MonitorKind, (m: MonitorDoc) => CheckOut> = {
  sanctions: checkSanctions, risk: checkRisk, case: checkCase, rss: checkRss,
};

// ---------- اجرای همهٔ مانیتورهای فعال ----------
export interface ChecksSummary {
  checked: number; created: number; skipped: number;
  errors: string[]; byKind: Record<string, number>;
  high: number;             // شمار هشدارهای «فوری» — اعلان OS پست خارجی فقط برای همین‌ها (v15)
  latestHigh?: string;      // عنوان آخرین هشدار فوری — سوژهٔ اعلان کارمند سفارت
}

export function runWatchChecks(actor: string): ChecksSummary {
  ensureMonitors();
  const rows = db.prepare(`SELECT id, doc FROM records WHERE bank = 'monitors' AND deleted = 0`).all() as { id: string; doc: string }[];
  const out: ChecksSummary = { checked: 0, created: 0, skipped: 0, errors: [], byKind: {}, high: 0 };
  const now = Date.now();
  for (const r of rows) {
    let m: MonitorDoc;
    try { m = JSON.parse(r.doc) as MonitorDoc; } catch { out.errors.push(`سند خراب: ${r.id}`); continue; }
    if (m.active === false) continue;
    const kind = (m.kind || '') as MonitorKind;
    const checker = CHECKERS[kind];
    if (!checker) { out.errors.push(`نوع ناشناخته: ${kind}`); continue; }
    if (!String(m.target || '').trim()) { out.errors.push(`هدف خالی: ${r.id}`); continue; }
    out.checked++;
    try {
      const res = checker(m);
      if (res.baseline) {   // خط پایه — ذخیرهٔ وضعیت، بدون هشدار
        const k = kind === 'risk' ? `alert:band:${normalizeName(m.target)}`
          : kind === 'case' ? `alert:case:${m.target}` : null;
        if (k) db.prepare(`INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v`).run(k, res.baseline);
      }
      if (res.sig) stampSig(res.sig);
      if (res.alert) {
        addAlert({
          id: randomBytes(12).toString('hex'), ts: now,
          kind, watch_id: r.id,
          watch_label: `${KIND_LABELS[kind]} — ${m.target}`,
          severity: res.alert.severity, title: res.alert.title, detail: res.alert.detail,
        });
        out.created++;
        out.byKind[kind] = (out.byKind[kind] || 0) + 1;
        if (res.alert.severity === 'high') { out.high++; out.latestHigh = res.alert.title; }
      }
      if (res.skip) out.skipped++;
    } catch (e) {
      out.errors.push(`${m.target}: ${e instanceof Error ? e.message : 'خطای بررسی'}`);
    }
  }
  if (out.created) bumpRev();
  auditLog(actor, 'watch-checks', 'monitors', '', `${out.checked} مانیتور → ${out.created} هشدار`);
  return out;
}
