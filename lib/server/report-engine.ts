// ============================================================
// موتور گزارش واحد (لایهٔ ۳ — v18)
// یک معماری برای همهٔ خروجی‌های تحلیلی: هر قالب از همان بلوک‌های
// مشترک (خلاصهٔ اجرایی، سطح اطمینان، سلب مسئولیت) می‌سازد — تا
// گزارش‌ها یک‌بار درست شوند و هرگز از هم واگرا نشوند.
//
// قانون سخت لایهٔ تأیید: خروجی رسمی فقط رکوردهای «تأییدشده» را
// نشان می‌دهد؛ حالت includeDrafts فقط برای مدیر میز/واحد است و
// واترمارک صریح می‌گیرد (هرگز برای استناد رسمی نیست).
//
// قالب‌ها:
//   case          → پروندهٔ اطلاعاتی (PIR، فرضیه، شواهد، نظام اعتماد)
//   countryBrief  → بریف ریسک سیاسی کشور (خروجی رسمی؛ قرارداد قدیم حفظ شده)
//   actorProfile  → پروفایل بازیگر سیاسی (زندگی‌نامه، تحریم، پرونده‌ها)
// ============================================================
import { db } from './db';
import { approvedOnly } from './review';
import { countryRisk, countryAliases } from './politics';
import { normalizeName } from './sanctions';

export interface ReportContext {
  params: Record<string, string>;
  includeDrafts: boolean;
}
export interface ReportSection {
  key: string;
  title: string;
  render: (ctx: ReportContext) => string;
}
export interface ReportTemplate {
  key: string;
  titleFor: (p: Record<string, string>) => string;
  sections: ReportSection[];
}

// ---------- دسترسی داده ----------
type Doc = Record<string, any>;

function bankDocs(bank: string, includeDrafts: boolean): Doc[] {
  const rows = db.prepare(`SELECT id, doc FROM records WHERE bank = ? AND deleted = 0`).all(bank) as { id: string; doc: string }[];
  const docs: Doc[] = [];
  for (const r of rows) {
    try { docs.push(JSON.parse(r.doc)); } catch { docs.push({ id: r.id }); }
  }
  return approvedOnly(docs, includeDrafts);
}
function findDoc(bank: string, id: string, includeDrafts: boolean): Doc | null {
  const row = db.prepare(`SELECT doc FROM records WHERE bank = ? AND id = ? AND deleted = 0`).get(bank, id) as { doc: string } | undefined;
  if (!row) return null;
  try {
    const d = JSON.parse(row.doc) as Doc;
    if (!includeDrafts && d.review && d.review !== 'تأییدشده') return null;
    return d;
  } catch { return null; }
}

const todayIso = () => new Date().toISOString().slice(0, 10);

// ---------- نظام اعتماد اوسینت (اعتبار منبع A–E × اعتبار اطلاعات ۱–۵) ----------
export function trustScoreOf(reliability: string, credibility: string): { score: number; label: string } | null {
  const relIdx = ['A', 'B', 'C', 'D', 'E'].indexOf(String(reliability).trim().toUpperCase());
  const cred = Number(String(credibility).trim().replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d))));
  if (relIdx < 0 || !Number.isFinite(cred) || cred < 1 || cred > 5) return null;
  // ضرب صادقانه: منبع ضعیف و اطلاعات قوی ≠ اعتبار بالا — دو ضلع باید هر دو باشند
  const score = Math.round(((5 - relIdx) / 5) * (cred / 5) * 100);
  const label = score >= 70 ? 'قابل استناد' : score >= 45 ? 'با احتیاط استناد شود' : 'فقط سرنخ — نیازمند راستی‌آزمایی';
  return { score, label };
}

// ---------- بلوک‌های مشترک ----------
const DISCLAIMER = {
  case: `یافته‌های این پرونده مبتنی بر شواهد فهرست‌شده با نشانی و تاریخ دسترسی هستند؛ قاعدهٔ میز: یافته بدون منبع = یافته نیست. نظام اعتماد دوگانه (اعتبار منبع A–E × اعتبار اطلاعات ۱–۵) کیفیت پشتوانهٔ هر یافته را نشان می‌دهد، نه قطعیت حکم. این سند جایگزین قضاوت تحلیل‌گر و تصمیم‌گیر رسمی نیست.`,
  country: `امتیاز ترکیبی میانگین وزنی مؤلفه‌های **دارای دادهٔ واقعی** است؛ مؤلفهٔ بدون داده از محاسبه کنار گذاشته و وزن آن میان بقیه بازتوزیع می‌شود (هرگز صفر یا میانگین فرضی جایگزین نمی‌شود). سطح اطمینان فقط از «چند مؤلفه داده داشتند» می‌آید، نه از صحت یا به‌روز بودن آن داده — سند را همیشه با تاریخ منابع زیرینش (Freedom House/V-Dem/GDELT) بررسی کنید. این بریف جایگزین قضاوت تحلیل‌گر نیست.`,
  actor: `این پروفایل فقط از دادهٔ ثبت‌شدهٔ بانک بازیگران سیاسی و فهرست‌های رسمی تحریم ساخته می‌شود؛ برچسب جریان ایدئولوژیک توصیفی و مستند از منبع خود بازیگر است، نه قضاوت تحلیل‌گر. وضعیت تحریم لحظهٔ تولید گزارش است و باید پیش از هر تصمیم تطبیقی دوباره بررسی شود. این سند جایگزین تأییدیهٔ حقوقی/تطبیقی نیست.`,
};
const disclaimerSection = (kind: keyof typeof DISCLAIMER): ReportSection => ({
  key: 'disclaimer',
  title: 'سلب مسئولیت متدولوژی',
  render: () => DISCLAIMER[kind],
});

// واترمارک حالت پیش‌نویس — همیشه آخرِ سند تا از متن گم نشود
function draftsWatermark(): string {
  return [
    ``,
    `> ⚠ **شامل پیش‌نویس‌ها** — این خروجی با پرچم «شامل پیش‌نویس‌ها» ساخته شده و رکوردهای تأییدنشده را در خود دارد. **برای استناد رسمی و ارائه به بیرون از میز مجاز نیست.**`,
  ].join('\n');
}

// ============================================================
// قالب ۱ — پروندهٔ اطلاعاتی (case)
// ============================================================
const caseTemplate: ReportTemplate = {
  key: 'case',
  titleFor: p => `گزارش پروندهٔ اطلاعاتی — ${p.title || p.id || ''}`.trim(),
  sections: [
    {
      key: 'execSummary',
      title: 'خلاصهٔ اجرایی',
      render: ctx => {
        const c = findDoc('cases', ctx.params.id, ctx.includeDrafts);
        if (!c) return `پروندهٔ «${ctx.params.id}» یافت نشد${ctx.includeDrafts ? '' : ' یا هنوز تأیید نشده است — برای دیدن پیش‌نویس، مدیر میز باید پرچم «شامل پیش‌نویس‌ها» را فعال کند'}.`;
        const lines = [
          `**${c.title || '—'}** — کشور/حوزه: ${c.country || '—'} | وضعیت کاری: ${c.status || '—'} | اولویت: ${c.priority || '—'} | پژوهشگر: ${c.analyst || '—'}`,
          `گشایش: ${c.opened || '—'} — مهلت: ${c.due || 'تعیین‌نشده'}`,
        ];
        return lines.join('\n');
      },
    },
    {
      key: 'pirHypothesis',
      title: 'پرسش مرجع و فرضیهٔ کاری',
      render: ctx => {
        const c = findDoc('cases', ctx.params.id, ctx.includeDrafts);
        if (!c) return '—';
        return [`**PIR:** ${c.pir || 'ثبت نشده'}`, ``, `**فرضیهٔ کاری:** ${c.hypothesis || 'ثبت نشده'}`].join('\n');
      },
    },
    {
      key: 'evidenceList',
      title: 'شواهد مستند (نشانی + تاریخ دسترسی)',
      render: ctx => {
        const c = findDoc('cases', ctx.params.id, ctx.includeDrafts);
        if (!c) return '—';
        const ev = Array.isArray(c.evidence) ? c.evidence : [];
        if (ev.length === 0) return `شواهد ساخت‌یافته ثبت نشده است. قاعدهٔ میز: یافتهٔ بدون منبع = یافته نیست.`;
        // افزودهٔ پس از تأیید — صادقانه علامت می‌خورد تا بی‌بازبینی وارد استناد نشود
        const approvalAt = Array.isArray(c.reviewHistory)
          ? Math.max(0, ...(c.reviewHistory as { s: string; at?: number }[]).filter(h => h.s === 'تأییدشده').map(h => h.at || 0))
          : 0;
        return ev.map((e: Doc, i: number) => {
          const num = `${i + 1}.`;
          const url = e.url ? `[${e.url}](${e.url})` : 'بدون نشانی';
          const acc = e.accessDate ? ` — دسترسی در ${e.accessDate}` : '';
          const arc = e.archiveUrl ? ` — آرشیو: ${e.archiveUrl}` : '';
          const sum = e.summary ? ` — ${String(e.summary).slice(0, 300)}` : '';
          const post = approvalAt > 0 && e.addedAt && Date.parse(String(e.addedAt)) > approvalAt
            ? ' — ⚠ افزودهٔ پس از تأیید (نیازمند بازبینی)' : '';
          return `${num} ${url}${acc}${arc}${sum}${post}`;
        }).join('\n');
      },
    },
    {
      key: 'trustBadge',
      title: 'نظام اعتماد دوگانهٔ اوسینت',
      render: ctx => {
        const c = findDoc('cases', ctx.params.id, ctx.includeDrafts);
        if (!c) return '—';
        const rel = String(c.reliability || '—');
        const cred = String(c.credibility || '—');
        const t = trustScoreOf(rel, cred);
        const findings = c.findings ? `\n\n**یافته‌های مستند:**\n${String(c.findings)}` : '';
        return `اعتبار منبع: **${rel}** (A–E) × اعتبار اطلاعات: **${cred}** (۱–۵) → امتیاز اعتماد: **${t ? t.score + ' از ۱۰۰' : 'تعیین‌نشده'}**${t ? ` — ${t.label}` : ''}${findings}`;
      },
    },
    disclaimerSection('case'),
  ],
};

// ============================================================
// قالب ۲ — بریف ریسک سیاسی کشور (countryBrief)
// رشتهٔ خروجی دقیقاً با قرارداد قبلی countryBriefMd حفظ شده تا
// خروجی‌های قدیمی و تست‌های رگرسیون بی‌تغییر بمانند.
// ============================================================
function compLabel(k: string): string {
  return { stability: 'ثبات سیاسی', protest: 'اعتراضات (۳۰روزه)', pep: 'بازیگران PEP', cases: 'پرونده‌های باز' }[k] || k;
}

export function countryBriefMd(country: string, includeDrafts = true): string {
  const risk = countryRisk(country);
  const aliases = countryAliases(country);
  const inSet = (s: string) => aliases.has(normalizeName(s));
  const now = todayIso();

  const actorsAll = bankDocs('politicalActors', includeDrafts)
    .filter(d => inSet(String(d.country || '')));
  const actorsReal = actorsAll.filter(d => d.isSample !== true);
  const actors = actorsReal.length ? actorsReal : actorsAll;

  const casesAll = bankDocs('cases', includeDrafts)
    .filter(d => String(d.status || '') !== 'بایگانی')
    .filter(d => {
      // دقیقاً همان قاعدهٔ تطبیق countryRisk — تا جدول مؤلفه‌ها و این فهرست
      // هیچ‌وقت ناسازگار نشوند (مثلاً «۱ پرونده» در جدول ولی فهرست خالی)
      const hay = `${d.country || ''} ${d.entities || ''}`;
      return hay.split(/[،,]/).some(x => inSet(x.trim())) || inSet(String(d.country || ''));
    });

  const compLines = Object.entries(risk.components).map(([k, c]) =>
    `| ${compLabel(k)} | ${c.value === null ? 'بدون داده' : String(c.value)} | ${c.note} |`);

  // بریف است، نه dump: نقش‌های کلیدی اول، سقف ۲۰ نفر، بقیه با خط شمارش
  const rolePrio = (r: string) =>
    /رئیس/.test(r) ? 0 : /وزیر/.test(r) ? 1 : /رهبر حزب|سفیر/.test(r) ? 2 : 3;
  const CAP = 20;
  const actorsSorted = actors.slice().sort((a, b) => rolePrio(String(a.role || '')) - rolePrio(String(b.role || '')));
  const actorsShown = actorsSorted.slice(0, CAP);
  const actorsRest = actors.length - actorsShown.length;
  const actorLine = actorsShown.length
    ? actorsShown.map(a => `- **${a.name}** — ${a.role || '—'}${a.party ? ` (${a.party})` : ''}${a.pepFlag ? ' — PEP' : ''}${a.sanctionStatus && a.sanctionStatus !== 'ندارد' ? ` — وضعیت تحریم: ${a.sanctionStatus}` : ''}`).join('\n')
      + (actorsRest > 0 ? `\n- … و ${actorsRest} بازیگر ثبت‌شدهٔ دیگر — فهرست کامل در بانک بازیگران سیاسی` : '')
    : 'بازیگری برای این کشور در بانک بازیگران سیاسی ثبت نشده است.';

  const summary = risk.score === null
    ? `داده‌ای برای محاسبهٔ امتیاز ترکیبی این کشور هنوز وارد نشده است؛ شاخص ثبات (Freedom House/V-Dem) باید ابتدا وارد شود.`
    : `امتیاز ریسک سیاسی ترکیبی **${risk.score} از ۱۰۰** (باند «${risk.band}»)، با سطح اطمینان **${risk.confidence}** (${risk.confidenceNote})`;

  return [
    `# بریف ریسک سیاسی — ${country}`,
    `تاریخ تولید: ${now} — منبع: میز آمریکای لاتین، آفاق ملل (داده‌های باز، نه طبقه‌بندی‌شده)`,
    ``,
    `## خلاصهٔ اجرایی`,
    summary,
    `> این یک ارزیابی ترکیبی از داده‌های باز است، نه حکم قطعی. برای تصمیم عملیاتی به بخش «سلب مسئولیت متدولوژی» در انتهای سند مراجعه کنید.`,
    ``,
    `## مؤلفه‌های ارزیابی`,
    `| مؤلفه | مقدار (۰–۱۰۰ ریسک) | یادداشت و منبع |`,
    `|---|---|---|`,
    ...compLines,
    ``,
    `## بازیگران سیاسی کلیدی`,
    actorLine,
    ``,
    `## پرونده‌های باز مرتبط`,
    casesAll.length
      ? casesAll.map(c => `- ${c.title} — وضعیت: ${c.status || '—'} — اولویت: ${c.priority || '—'}`).join('\n')
      : 'پروندهٔ باز مرتبطی در بانک پرونده‌های اطلاعاتی ثبت نشده است.',
    ``,
    `## سلب مسئولیت متدولوژی`,
    DISCLAIMER.country,
    ...(includeDrafts ? [``, draftsWatermark()] : []),
  ].join('\n');
}

const countryBriefTemplate: ReportTemplate = {
  key: 'countryBrief',
  titleFor: p => `بریف ریسک سیاسی — ${p.country || ''}`,
  sections: [
    { key: 'full', title: 'بریف کامل', render: ctx => countryBriefMd(ctx.params.country || '', ctx.includeDrafts) },
  ],
};

// ============================================================
// قالب ۳ — پروفایل بازیگر سیاسی (actorProfile — جدید)
// ============================================================
interface SanctionHitRow { actor_name: string; list_source: string; matched_entry: string; match_kind: string; fetched_at: number; }

function actorSanctions(name: string): SanctionHitRow[] {
  const n = normalizeName(name);
  if (!n) return [];
  const rows = db.prepare(`SELECT actor_name, list_source, matched_entry, match_kind, fetched_at
                           FROM sanctions_cache WHERE name_normalized = ?
                           ORDER BY fetched_at DESC LIMIT 10`).all(n) as unknown as SanctionHitRow[];
  return rows;
}

const actorProfileTemplate: ReportTemplate = {
  key: 'actorProfile',
  titleFor: p => `پروفایل بازیگر سیاسی — ${p.name || p.id || ''}`.trim(),
  sections: [
    {
      key: 'execSummary',
      title: 'خلاصهٔ اجرایی',
      render: ctx => {
        const a = findDoc('politicalActors', ctx.params.id, ctx.includeDrafts);
        if (!a) return `بازیگر «${ctx.params.id}» یافت نشد${ctx.includeDrafts ? '' : ' یا هنوز تأیید نشده است — پرچم «شامل پیش‌نویس‌ها» فقط برای مدیر میز/واحد است'}.`;
        return `**${a.name || '—'}** — ${a.role || '—'} در ${a.country || '—'}${a.party ? ` | حزب/جریان: ${a.party}` : ''}${a.pepFlag ? ' | **PEP** (شخص سیاسی در معرض)' : ''}`;
      },
    },
    {
      key: 'biographicTable',
      title: 'شناسنامهٔ نهادی',
      render: ctx => {
        const a = findDoc('politicalActors', ctx.params.id, ctx.includeDrafts);
        if (!a) return '—';
        return [
          `| فیلد | مقدار |`,
          `|---|---|`,
          `| نام | ${a.name || '—'} |`,
          `| کشور | ${a.country || '—'} |`,
          `| نقش نهادی | ${a.role || '—'} |`,
          `| حزب / جریان | ${a.party || '—'} |`,
          `| شروع دوره | ${a.termStart || '—'} |`,
          `| پایان دوره | ${a.termEnd || '—'} |`,
          `| برچسب توصیفی جریان (مستند از منبع خودش) | ${a.ideologyTag || '—'} |`,
          `| منابع ثبت‌شده | ${a.sources ? String(a.sources).slice(0, 300) : '—'} |`,
        ].join('\n');
      },
    },
    {
      key: 'sanctionStatus',
      title: 'وضعیت تحریم و تطبیق',
      render: ctx => {
        const a = findDoc('politicalActors', ctx.params.id, ctx.includeDrafts);
        if (!a) return '—';
        const hits = actorSanctions(String(a.name || ''));
        const declared = String(a.sanctionStatus || '—');
        const lines = [`وضعیت ثبت‌شده در بانک: **${declared}**`];
        if (hits.length === 0) {
          lines.push(`تطبیق شبانهٔ فهرست‌های OFAC/UN برای این نام هنوز اجرا نشده یا تطبیقی نداشته — «ندارد» یعنی بدون تطبیق ثبت‌شده، نه تضمین حقوقی.`);
        } else {
          lines.push(`تطبیق‌های ثبت‌شدهٔ شبانه:`);
          for (const h of hits) {
            lines.push(`- ${h.list_source} — نوع تطبیق: ${h.match_kind === 'exact' ? 'قطعی' : 'مشابه (نیازمند بازبینی انسانی)'} — ثبت: ${h.matched_entry}`);
          }
        }
        return lines.join('\n');
      },
    },
    {
      key: 'positionsTimeline',
      title: 'مواضع و دورهٔ فعالیت',
      render: ctx => {
        const a = findDoc('politicalActors', ctx.params.id, ctx.includeDrafts);
        if (!a) return '—';
        const lines: string[] = [];
        if (a.termStart || a.termEnd) lines.push(`دورهٔ ثبت‌شده: ${a.termStart || '؟'} تا ${a.termEnd || 'جاری'}`);
        if (a.positions) lines.push(``, `مواضع اعلامی مستندشده:`, String(a.positions));
        if (a.notes) lines.push(``, `یادداشت میز:`, String(a.notes));
        return lines.length ? lines.join('\n') : 'مواضع مستندشده‌ای ثبت نشده است.';
      },
    },
    {
      key: 'relatedCases',
      title: 'پرونده‌های مرتبط در میز',
      render: ctx => {
        const a = findDoc('politicalActors', ctx.params.id, ctx.includeDrafts);
        if (!a) return '—';
        const id = String(ctx.params.id);
        // جست‌وجوی معکوس روی گراف روابط + تطبیق متنی حاشیه‌ای
        const links = db.prepare(`SELECT case_id FROM entity_links WHERE target_bank = 'politicalActors' AND target_id = ?`).all(id) as { case_id: string }[];
        const linkedIds = new Set(links.map(l => String(l.case_id)));
        const an = normalizeName(String(a.name || ''));
        const cases = bankDocs('cases', ctx.includeDrafts).filter(c => {
          if (String(c.status || '') === 'بایگانی') return false;
          if (linkedIds.has(String(c.id))) return true;
          if (!an) return false;
          const hay = `${c.entities || ''} ${c.country || ''} ${c.title || ''}`;
          return hay.split(/[،,]/).some(x => normalizeName(x.trim()) === an);
        });
        return cases.length
          ? cases.map(c => `- ${c.title} — وضعیت: ${c.status || '—'} — اولویت: ${c.priority || '—'}`).join('\n')
          : 'پروندهٔ بازی مرتبطی برای این بازیگر ثبت نشده است.';
      },
    },
    disclaimerSection('actor'),
  ],
};

export const TEMPLATES: Record<string, ReportTemplate> = {
  case: caseTemplate,
  countryBrief: countryBriefTemplate,
  actorProfile: actorProfileTemplate,
};

export interface ReportMeta {
  template: string;
  title: string;
  sections: string[];
  includeDrafts: boolean;
  generatedAt: string;
  params: Record<string, string>;
}
export interface ReportResult { md: string; meta: ReportMeta; }

export function renderReport(
  templateKey: string,
  params: Record<string, string>,
  opts: { includeDrafts?: boolean; role?: number } = {},
): ReportResult {
  const tpl = TEMPLATES[templateKey];
  if (!tpl) throw new Error(`قالب گزارش «${templateKey}» شناخته‌شده نیست.`);
  let includeDrafts = opts.includeDrafts === true;
  // قانون سخت: پیش‌نویس‌ها فقط برای مدیر میز/واحد — بقیه حتی اگر پرچم بدهند نمی‌بینند
  if (includeDrafts && typeof opts.role === 'number' && opts.role > 1) includeDrafts = false;

  const ctx: ReportContext = { params: params || {}, includeDrafts };
  // بریف کشور خروجی یکپارچهٔ خودش را دارد (H1 + بخش‌ها + واترمارک درون خودش)
  if (tpl.key === 'countryBrief') {
    return {
      md: countryBriefMd(ctx.params.country || '', includeDrafts),
      meta: {
        template: tpl.key,
        title: tpl.titleFor(ctx.params),
        sections: ['execSummary', 'componentsTable', 'confidenceBadge', 'actorsList', 'casesList', 'disclaimer'],
        includeDrafts,
        generatedAt: new Date().toISOString(),
        params: ctx.params,
      },
    };
  }
  const md = tpl.sections.map(s => `## ${s.title}\n${s.render(ctx)}`).join('\n\n')
    + (includeDrafts ? draftsWatermark() : '');
  return {
    md,
    meta: {
      template: tpl.key,
      title: tpl.titleFor(ctx.params),
      sections: tpl.sections.map(s => s.key),
      includeDrafts,
      generatedAt: new Date().toISOString(),
      params: ctx.params,
    },
  };
}
