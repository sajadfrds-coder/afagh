// ============================================================
// مدل ساخت‌یافتهٔ شواهد (evidence v2) — مشترک بین کلاینت، سرور و تست
// قاعدهٔ میز: یافتهٔ بدون منبع = یافته نیست؛ هر شاهد باید نشانی +
// تاریخ دسترسی + خلاصه داشته باشد. این ماژول عمداً هیچ وابستگی به
// React یا node:builtin ندارد تا در تست‌های رگرسیون هم import شود.
// سازگاری با عقب: فیلد evidence ممکن است متن آزاد قدیمی (string)
// یا آرایهٔ ساخت‌یافتهٔ جدید باشد — normalizeEvidence هر دو را می‌پذیرد
// و هیچ داده‌ای را دور نمی‌ریزد.
// ============================================================

export interface EvidenceEntry {
  id: string;          // شناسهٔ پایدار برای ارجاع از صف آرشیو
  url: string;         // نشانی منبع — می‌تواند خالی باشد اگر شاهد متنی است
  accessDate: string;  // تاریخ دسترسی (ISO یا آزاد — همان که تحلیلگر نوشته)
  summary: string;     // خلاصه / نکتهٔ کلیدی
  archiveUrl?: string; // پیوند نسخهٔ آرشیوشده (Wayback) پس از تکمیل صف
  addedBy?: string;    // ثبت‌کننده
  addedAt?: string;    // تاریخ ثبت (ISO)
}

const genId = (): string =>
  'e' + Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4);

const isHttpUrl = (s: string): boolean => /^https?:\/\//i.test(s.trim());

// پیش‌شمارهٔ فهرست قدیمی را می‌خورَد: «۱)» «2.» «-» «•» …
const stripNumbering = (line: string): string =>
  line.replace(/^\s*(?:[0-9\u06F0-\u06F9]+[)\.\-–]\s*|[•*\-–]\s+)/, '').trim();

const cleanEntry = (e: Partial<EvidenceEntry>): EvidenceEntry => ({
  id: typeof e.id === 'string' && e.id ? e.id : genId(),
  url: String(e.url ?? '').trim(),
  accessDate: String(e.accessDate ?? '').trim(),
  summary: String(e.summary ?? '').trim(),
  archiveUrl: String(e.archiveUrl ?? '').trim() || undefined,
  addedBy: String(e.addedBy ?? '').trim() || undefined,
  addedAt: String(e.addedAt ?? '').trim() || undefined,
});

// ------------------------------------------------------------
// پارس یک سطر از قالب قدیمی:
//   «۱) نشانی — دسترسی در تاریخ — نکتهٔ کلیدی: خلاصه»
// هر پاره‌ای که شناسایی نشود در summary برمی‌گردد — هیچ متنی گم نمی‌شود.
// ------------------------------------------------------------
export function parseEvidenceLine(line: string): EvidenceEntry | null {
  const raw = stripNumbering(line);
  if (!raw) return null;
  const segs = raw.split('—').map(s => s.trim()).filter(Boolean);
  let url = '';
  let accessDate = '';
  let summary = '';
  const leftovers: string[] = [];

  for (const seg of segs) {
    if (!url && isHttpUrl(seg)) { url = seg.trim(); continue; }
    if (!accessDate && /^(دسترسی|اخذ|بازدید)/.test(seg)) {
      accessDate = seg.replace(/^(دسترسی|اخذ|بازدید)\s*(در|در تاریخ|:|ـ)?\s*/, '').trim();
      continue;
    }
    if (!summary && /^(نکتهٔ?\s*کلیدی|خلاصه|یادداشت)\s*:/.test(seg)) {
      summary = seg.replace(/^(نکتهٔ?\s*کلیدی|خلاصه|یادداشت)\s*:\s*/, '').trim();
      continue;
    }
    // تاریخ خام (ISO یا 1403/10/12) بدون واژهٔ «دسترسی»
    if (!accessDate && /^(\d{4}[-\/]\d{1,2}[-\/]\d{1,2}|[0-9\u06F0-\u06F9]{4}[\/\-][0-9\u06F0-\u06F9]{1,2})/.test(seg)) {
      accessDate = seg.trim();
      continue;
    }
    leftovers.push(seg);
  }
  if (!summary) summary = leftovers.shift() ?? '';
  if (leftovers.length > 0) summary = [summary, ...leftovers].filter(Boolean).join(' — ');
  if (!url && !accessDate && !summary) return null;
  return cleanEntry({ url, accessDate, summary });
}

// متن آزاد قدیمی → آرایهٔ شواهد (سطر‌به‌سطر؛ سطرهای نامفهوم عیناً حفظ می‌شوند)
export function parseEvidenceText(text: string): EvidenceEntry[] {
  if (typeof text !== 'string') return [];
  const out: EvidenceEntry[] = [];
  for (const line of text.split(/\r?\n/)) {
    const e = parseEvidenceLine(line);
    if (e) out.push(e);
  }
  return out;
}

// ------------------------------------------------------------
// نرمال‌سازی هر ورودی ممکن به EvidenceEntry[] — نقطهٔ اتصال سرور، فرم و تست
//   string  → پارس سطر‌به‌سطر
//   array   → نرمال‌سازی هر عضو (عضو متنی هم پذیرفته می‌شود)
//   خالی/نامعتبر → []
// ------------------------------------------------------------
export function normalizeEvidence(v: unknown): EvidenceEntry[] {
  if (v === undefined || v === null) return [];
  if (typeof v === 'string') return parseEvidenceText(v);
  if (Array.isArray(v)) {
    const out: EvidenceEntry[] = [];
    for (const item of v) {
      if (typeof item === 'string') {
        const e = parseEvidenceLine(item);
        if (e) out.push(e);
        else if (item.trim()) out.push(cleanEntry({ summary: item.trim() }));
      } else if (item && typeof item === 'object') {
        out.push(cleanEntry(item as Partial<EvidenceEntry>));
      }
    }
    return out;
  }
  return [];
}

// متن یکپارچه برای جست‌وجو/CSV/گزارش — برعکسِ پارس، بدون از دست دادن چیزی
export function evidenceToText(entries: EvidenceEntry[]): string {
  return entries
    .map((e, i) => {
      const n = `${i + 1})`;
      const url = e.url || '';
      const date = e.accessDate ? `دسترسی در ${e.accessDate}` : '';
      const sum = e.summary || '';
      return [n, url, date, sum].filter(Boolean).join(' — ').replace(/^.*?\) — /, n + ' — ');
    })
    .join('\n');
}

// آیا نشانی، تصویر است؟ — برای دکمه‌های جست‌وجوی معکوس (لینک‌ده، نه پروکسی)
export const isImageUrl = (u: string): boolean =>
  /\.(png|jpe?g|webp|gif|bmp|tiff?)($|\?)/i.test(u || '');
