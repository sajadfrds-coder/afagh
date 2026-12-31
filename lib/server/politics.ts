// ============================================================
// ریسک سیاسی کشور (نسخهٔ ۱۳) — چهار مؤلفهٔ صادقانه:
//   ۱) ثبات/آزادی: CSV واردشدهٔ تحلیل‌گر (Freedom House Total Score یا
//      V-Dem polyarchy) در country_metrics — تحلیل‌گر دیتاست رسمی را
//      دانلود و وارد می‌کند؛ سرور هیچ عددی از خودش نمی‌سازد.
//   ۲) اعتراضات ۳۰روزه: GDELT Doc API (سقف سرور: یک درخواست هر ۵ ثانیه)
//      با کش ۶ ساعته در meta؛ در دسترس‌نبودن صادقانه گزارش می‌شود.
//   ۳) بازیگران PEP بانک politicalActors آن کشور.
//   ۴) پرونده‌های باز مرتبط (بانک cases).
// امتیاز ترکیبی: میانگین وزنی مؤلفه‌های «موجود» — وزن‌ها بازتوزیع
// می‌شوند و مؤلفهٔ بی‌داده در محاسبه و گزارش کنار می‌رود (بدون دادهٔ جعلی).
//   ثبات ۰.۴۵ | اعتراضات ۰.۲۵ | PEP ۰.۱۵ | پرونده‌ها ۰.۱۵
// باند: <۳۵ کم | <۵۵ متوسط | <۷۵ بالا | ≥۷۵ بحرانی
// ============================================================
import { db, auditLog, bumpRev } from './db';
import { fetchX } from './recon';
import { normalizeName } from './sanctions';

// ---------- ۱) import CSV ----------
export interface ImportSummary {
  format: 'freedomhouse' | 'vdem' | 'long' | 'unknown';
  imported: number;
  skipped: number;
  errors: string[];
}

// سه قالب پشتیبانی می‌شود:
//   Freedom House: سرستون Country/Territory + «Total Score» (فایل سالانه؛ سال = پارامتر)
//   V-Dem: سرستون با v2x_polyarchy (+ year)
//   بلند عمومی: country,year,metric,value
export function importCountryMetricsCsv(csv: string, defaultYear: number, source: string): ImportSummary {
  const errors: string[] = [];
  const lines = csv.split(/\r?\n/).filter(l => l.trim());
  if (!lines.length) return { format: 'unknown', imported: 0, skipped: 0, errors: ['CSV خالی است.'] };
  const header = splitLine(lines[0], ',').map(h => h.trim().toLowerCase());
  let format: ImportSummary['format'] = 'long';
  let countryIdx = 0, yearIdx = -1, metricIdx = -1, valueIdx = -1, metricName = '';

  if (header.some(h => h.includes('total score'))) {
    format = 'freedomhouse';
    metricName = 'fh_total';
    valueIdx = header.findIndex(h => h.includes('total score'));
    countryIdx = header.findIndex(h => h === 'country' || h === 'territory');
    if (countryIdx < 0) countryIdx = 0;
    lines.shift();   // سرستون خودش سطر داده نیست
  } else if (header.some(h => h.includes('v2x_polyarchy'))) {
    format = 'vdem';
    metricName = 'vdem_polyarchy';
    valueIdx = header.findIndex(h => h.includes('v2x_polyarchy'));
    countryIdx = header.findIndex(h => h.includes('country_name') || h === 'country');
    yearIdx = header.findIndex(h => h === 'year');
    if (countryIdx < 0) countryIdx = 0;
    lines.shift();
  } else {
    // بلند عمومی: country,year,metric,value (بدون سرستون هم قبول)
    const hasHeader = header.includes('metric') && header.includes('value');
    if (hasHeader) {
      countryIdx = 0;
      yearIdx = header.indexOf('year');
      metricIdx = header.indexOf('metric');
      valueIdx = header.indexOf('value');
      lines.shift();
    } else {
      countryIdx = 0; yearIdx = 1; metricIdx = 2; valueIdx = 3;
    }
  }
  if (valueIdx < 0 || countryIdx < 0) {
    return { format: 'unknown', imported: 0, skipped: lines.length, errors: ['ستون ارزش یا کشور پیدا نشد.'] };
  }

  const up = db.prepare(`INSERT OR REPLACE INTO country_metrics (country, year, metric, value, source, updated_at)
                         VALUES (?, ?, ?, ?, ?, ?)`);
  let imported = 0, skipped = 0;
  const now = Date.now();
  for (const line of lines) {
    const c = splitLine(line, ',');
    const country = (c[countryIdx] || '').trim();
    const rawVal = (c[valueIdx] || '').trim().replace(/"/g, '');
    const val = Number(rawVal);
    const year = yearIdx >= 0 && c[yearIdx] ? parseInt(c[yearIdx], 10) : defaultYear;
    const metric = metricIdx >= 0 && c[metricIdx] ? c[metricIdx].trim() : metricName;
    // سطرهای بدون ارزش/کشور واقعی رد می‌شوند (توجه: Number('')=0 — نباید عبور کند)
    if (!country || rawVal === '' || !Number.isFinite(val) || !Number.isFinite(year) || !metric) { skipped++; continue; }
    up.run(country, year, metric, val, source || 'import', now);
    imported++;
  }
  bumpRev();
  auditLog('system', 'import-metrics', 'country_metrics', '', `${imported} rows (${format})`);
  return { format, imported, skipped, errors };
}

function splitLine(line: string, sep: string): string[] {
  const cols: string[] = [];
  let cur = '', inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') { inQ = !inQ; continue; }
    if (ch === sep && !inQ) { cols.push(cur); cur = ''; }
    else cur += ch;
  }
  cols.push(cur);
  return cols;
}

// ---------- ۲) GDELT اعتراضات (با کش ۶ ساعته در meta) ----------
interface GdeltTimeline { timeline?: { data?: { date: string; value: number }[] }[]; }
export interface ProtestResult {
  country: string;
  articles: number;        // مجموع شدت پوشش خبری ۳۰روزه (واحد GDELT)
  days: number;
  cached?: boolean;
  error?: string;
}

export async function gdeltProtests(countryEn: string, opts: { force?: boolean } = {}): Promise<ProtestResult> {
  const key = `gdelt:${normalizeName(countryEn)}`;
  const meta = db.prepare(`SELECT v FROM meta WHERE k = ?`).get(key) as { v: string } | undefined;
  if (meta && !opts.force) {
    try {
      const j = JSON.parse(meta.v) as { at: number; r: ProtestResult };
      if (Date.now() - j.at < 6 * 3600_000) return { ...j.r, cached: true };
    } catch { /* کش خراب — دوباره واکشی */ }
  }
  const q = `(protest OR demonstration OR riot) "${countryEn}" sourcelang:english`;
  const url = `https://api.gdeltproject.org/api/v2/doc/doc?query=${encodeURIComponent(q)}&mode=timelinevol&timespan=30d&format=json`;
  let res = await fetchX(url, {}, 12000);
  let text = res && res.ok ? await res.text().catch(() => '') : '';
  // GDELT سقف ۵ ثانیه دارد — یک تلاش دوباره پس از ۶ ثانیه
  if (text.includes('Please limit requests')) {
    await new Promise(r => setTimeout(r, 6000));
    res = await fetchX(url, {}, 12000);
    text = res && res.ok ? await res.text().catch(() => '') : '';
  }
  if (!text || text.includes('Please limit requests')) {
    return { country: countryEn, articles: 0, days: 30, error: 'GDELT پاسخ نداد یا سقف نرخ پر شد — کمی بعد دوباره تلاش کنید.' };
  }
  try {
    const j = JSON.parse(text) as GdeltTimeline;
    const data = j.timeline?.[0]?.data || [];
    const articles = data.reduce((s, d) => s + (Number(d.value) || 0), 0);
    const r: ProtestResult = { country: countryEn, articles: Math.round(articles), days: 30 };
    db.prepare(`INSERT OR REPLACE INTO meta (k, v) VALUES (?, ?)`).run(key, JSON.stringify({ at: Date.now(), r }));
    return r;
  } catch {
    return { country: countryEn, articles: 0, days: 30, error: 'پاسخ GDELT قابل تفسیر نبود.' };
  }
}

// ---------- ۳) کامارا برزیل — نمایندگان مجلس (رایگان بی‌کلید) ----------
export interface BrImportSummary { added: number; updated: number; error?: string; }

interface Dep { id: number; nome: string; siglaPartido?: string; siglaUf?: string; email?: string; urlFoto?: string; }

export async function importBrDeputados(): Promise<BrImportSummary> {
  const deps: Dep[] = [];
  for (let page = 1; page <= 8; page++) {
    const r = await fetchX(`https://dadosabertos.camara.leg.br/api/v2/deputados?itens=100&pagina=${page}`, { headers: { accept: 'application/json' } }, 15000);
    if (!r || !r.ok) break;
    const j = await r.json().catch(() => null) as { dados?: Dep[] } | null;
    const dados = j?.dados || [];
    deps.push(...dados);
    if (dados.length < 100) break;
  }
  if (!deps.length) return { added: 0, updated: 0, error: 'کامارا پاسخ نداد — فهرست نمایندگان گرفته نشد.' };

  const access = new Date().toISOString().slice(0, 10);
  const src = `dadosabertos.camara.leg.br (API مجلس نمایندگان برزیل) — دسترسی ${access}`;
  const ins = db.prepare(`INSERT OR REPLACE INTO records (bank, id, doc, updated_at, updated_by, deleted) VALUES ('politicalActors', ?, ?, ?, 'import-br', 0)`);
  const exists = db.prepare(`SELECT doc FROM records WHERE bank = 'politicalActors' AND id = ? AND deleted = 0`);
  let added = 0, updated = 0;
  const now = Date.now();
  db.exec('BEGIN');
  try {
    for (const d of deps) {
      const id = `br-camara-${d.id}`;
      const doc = {
        id, isSample: true,
        name: d.nome,
        country: 'برزیل',
        role: 'نماینده مجلس',
        party: d.siglaPartido || '',
        region: d.siglaUf || '',
        pepFlag: true,
        sanctionStatus: 'در بررسی',
        sources: src,
      };
      const cur = exists.get(id) as { doc: string } | undefined;
      if (!cur) { added++; } else {
        const old = JSON.parse(cur.doc) as { party?: string };
        if ((old.party || '') !== (d.siglaPartido || '')) updated++;
      }
      ins.run(id, JSON.stringify(doc), now);
    }
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); return { added: 0, updated: 0, error: e instanceof Error ? e.message : 'خطای درج' }; }
  bumpRev();
  auditLog('import-br', 'import-br-deputados', 'politicalActors', '', `${deps.length} deputados`);
  return { added, updated };
}

// ---------- ۴) امتیاز ریسک ترکیبی کشور ----------
export interface RiskComponent { value: number | null; note: string; }
export interface CountryRisk {
  country: string;
  score: number | null;
  band: string;
  confidence: 'بالا' | 'متوسط' | 'پایین';
  confidenceNote: string;
  components: Record<string, RiskComponent>;
  weightsUsed: Record<string, number>;
}

// سطح اطمینان صرفاً از «تعداد مؤلفه‌های دارای داده» می‌آید، نه از صحت آن‌ها —
// این باید همیشه صریح کنار امتیاز بیاید تا تحلیل‌گر امتیازِ ۱ از ۴ مؤلفه را
// با امتیازِ ۴ از ۴ مؤلفه یکسان استناد نکند.
const TOTAL_COMPONENTS = 4; // stability, protest, pep, cases
function confidenceOf(availableCount: number): { level: CountryRisk['confidence']; note: string } {
  if (availableCount >= TOTAL_COMPONENTS) return { level: 'بالا', note: `هر ۴ مؤلفه دادهٔ واقعی داشتند.` };
  if (availableCount >= 2) return { level: 'متوسط', note: `فقط ${availableCount} از ${TOTAL_COMPONENTS} مؤلفه دادهٔ واقعی داشتند؛ بقیه کنار گذاشته شدند.` };
  return { level: 'پایین', note: `فقط ${availableCount} از ${TOTAL_COMPONENTS} مؤلفه دادهٔ واقعی داشت — این امتیاز را به‌تنهایی مبنای تصمیم قرار ندهید.` };
}

interface MetricRow { country: string; year: number; metric: string; value: number; }

// نام‌های معادل کشور: ورودی + نام فارسی/انگلیسی رکورد بانک کشورها
// (شاخص‌ها به انگلیسی وارد می‌شوند، بازیگران به فارسی — هر دو باید بگیرند)
export function countryAliases(country: string): Set<string> {
  const cn = normalizeName(country);
  const aliases = new Set<string>([cn]);
  try {
    const rows = db.prepare(`SELECT doc FROM records WHERE bank = 'countries' AND deleted = 0`).all() as { doc: string }[];
    for (const r of rows) {
      const d = JSON.parse(r.doc) as Record<string, unknown>;
      const fa = normalizeName(String(d.nameFa || ''));
      const en = normalizeName(String(d.nameEn || ''));
      if (fa === cn || en === cn) { if (fa) aliases.add(fa); if (en) aliases.add(en); }
    }
  } catch { /* بانک کشورها موجود نیست — با نام ورودی ادامه */ }
  return aliases;
}

export function countryRisk(country: string): CountryRisk {
  const comps: Record<string, RiskComponent> = {};
  const weights: Record<string, number> = {};
  const cn = normalizeName(country);
  const aliases = countryAliases(country);
  const inSet = (s: string) => aliases.has(normalizeName(s));

  // ثبات — تازه‌ترین fh_total یا vdem_polyarchy
  const metrics = db.prepare(`SELECT country, year, metric, value FROM country_metrics`).all() as unknown as MetricRow[];
  const fh = metrics.filter(m => m.metric === 'fh_total' && inSet(m.country)).sort((a, b) => b.year - a.year)[0];
  const vd = metrics.filter(m => m.metric === 'vdem_polyarchy' && inSet(m.country)).sort((a, b) => b.year - a.year)[0];
  if (fh) {
    comps.stability = { value: Math.max(0, Math.min(100, 100 - fh.value)), note: `Freedom House ${fh.year} — Total Score ${fh.value} → معکوس‌شده به ریسک` };
    weights.stability = 0.45;
  } else if (vd) {
    comps.stability = { value: Math.max(0, Math.min(100, (1 - vd.value) * 100)), note: `V-Dem ${vd.year} — polyarchy ${vd.value} → معکوس‌شده به ریسک` };
    weights.stability = 0.45;
  } else {
    comps.stability = { value: null, note: 'بدون داده — دیتاست Freedom House / V-Dem وارد نشده است.' };
  }

  // اعتراضات — کش GDELT
  const gk = `gdelt:${cn}`;
  const meta = db.prepare(`SELECT v FROM meta WHERE k = ?`).get(gk) as { v: string } | undefined;
  if (meta) {
    try {
      const j = JSON.parse(meta.v) as { r: { articles: number; error?: string } };
      if (!j.r.error) {
        comps.protest = { value: Math.max(0, Math.min(100, j.r.articles / 3)), note: `GDELT ۳۰روزه — مجموع شدت ${j.r.articles}` };
        weights.protest = 0.25;
      } else comps.protest = { value: null, note: 'GDELT: ' + j.r.error };
    } catch { comps.protest = { value: null, note: 'کش GDELT خراب است.' }; }
  } else {
    comps.protest = { value: null, note: 'بدون داده — واکشی GDELT برای این کشور هنوز اجرا نشده.' };
  }

  // PEP — بازیگران سیاسی آن کشور؛ صفرِ «هیچ ثبت» داده نیست و در امتیاز
  // ورود نمی‌کند (وگرنه کشور ناشناخته «کم‌ریسک» حساب می‌شد — نادستا)
  const actors = db.prepare(`SELECT doc FROM records WHERE bank = 'politicalActors' AND deleted = 0`).all() as { doc: string }[];
  const pep = actors.filter(a => {
    try { const d = JSON.parse(a.doc) as Record<string, unknown>; return inSet(String(d.country || '')) && d.pepFlag === true; } catch { return false; }
  }).length;
  if (pep > 0) {
    comps.pep = { value: Math.min(100, pep * 25), note: `${pep} بازیگر PEP ثبت‌شده در بانک بازیگران سیاسی` };
    weights.pep = 0.15;
  } else {
    comps.pep = { value: null, note: 'بدون ثبت — هیچ بازیگر PEP برای این کشور در بانک نیست.' };
  }

  // پرونده‌های باز مرتبط — همین قاعدهٔ صادقانه
  const cases = db.prepare(`SELECT doc FROM records WHERE bank = 'cases' AND deleted = 0`).all() as { doc: string }[];
  const linked = cases.filter(c => {
    try {
      const d = JSON.parse(c.doc) as Record<string, unknown>;
      if (String(d.status || '') === 'بایگانی') return false;
      const hay = `${d.country || ''} ${d.entities || ''}`;
      return hay.split(/[،,]/).some(x => aliases.has(normalizeName(x.trim()))) || aliases.has(normalizeName(String(d.country || '')));
    } catch { return false; }
  }).length;
  if (linked > 0) {
    comps.cases = { value: Math.min(100, linked * 20), note: `${linked} پروندهٔ باز مرتبط` };
    weights.cases = 0.15;
  } else {
    comps.cases = { value: null, note: 'بدون ثبت — هیچ پروندهٔ بازی مرتبط نیست.' };
  }

  // میانگین وزنیِ مؤلفه‌های موجود — وزن‌ها بازتوزیع می‌شوند
  const available = Object.keys(weights).filter(k => comps[k].value !== null);
  let score: number | null = null;
  if (available.length) {
    const wSum = available.reduce((s, k) => s + weights[k], 0);
    score = Math.round(available.reduce((s, k) => s + (comps[k].value as number) * weights[k], 0) / wSum);
  }
  const band = score === null ? 'بدون داده'
    : score < 35 ? 'کم' : score < 55 ? 'متوسط' : score < 75 ? 'بالا' : 'بحرانی';
  const conf = confidenceOf(available.length);
  return { country, score, band, confidence: conf.level, confidenceNote: conf.note, components: comps, weightsUsed: weights };
}

// ---------- ۵) بریف اجرایی ریسک سیاسی — به موتور گزارش واحد منتقل شد (v18) ----------
// قالب‌های خروجی (case / countryBrief / actorProfile) اکنون همگی از یک موتور
// واحد با بلوک‌های مشترک ساخته می‌شوند تا هیچ‌وقت از هم واگرا نشوند:
//   → lib/server/report-engine.ts
// این ماژول فقط هستهٔ ریسک (countryRisk) و خلاصهٔ کشوری نگه داشته می‌شود.
// نمای کلی کشورهای دارای داده (برای جدول داشبورد)
export function riskOverview(): { country: string; score: number | null; band: string }[] {
  const countries = db.prepare(`SELECT DISTINCT country FROM country_metrics`).all() as { country: string }[];
  const out: { country: string; score: number | null; band: string }[] = [];
  const seen = new Set<string>();
  for (const c of countries) {
    const cn = normalizeName(c.country);
    if (seen.has(cn)) continue;
    seen.add(cn);
    const r = countryRisk(c.country);
    out.push({ country: c.country, score: r.score, band: r.band });
  }
  return out.sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
}
