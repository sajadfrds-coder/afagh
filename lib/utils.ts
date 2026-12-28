// ---------- shared helpers ----------
import type { Row } from './types';

export const faDigits = (s: string | number) =>
  String(s).replace(/[0-9]/g, d => '۰۱۲۳۴۵۶۷۸۹'[+d]);

export const faNum = (n: number, frac = 0) =>
  n.toLocaleString('fa-IR', { maximumFractionDigits: frac, minimumFractionDigits: frac });

export const faMoney = (n: number) => '$' + faNum(n);

export const faDate = (iso?: string) => {
  if (!iso) return '—';
  try {
    const d = new Date(iso + (iso.length === 10 ? 'T00:00:00' : ''));
    if (isNaN(d.getTime())) return iso;
    return d.toLocaleDateString('fa-IR', { year: 'numeric', month: 'long', day: 'numeric' });
  } catch { return iso; }
};

export const faToday = () =>
  new Date().toLocaleDateString('fa-IR', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' });

export const todayIso = () => new Date().toISOString().slice(0, 10);

// ---------- زمان پست خارجی (v15) — کارمند سفارت ساعت محلی و ستاد را با هم می‌بیند ----------
// Intl با tz پارامتریک در همهٔ محیط‌های مدرن هست؛ در نبودش (محیط تست قدیمی)
// با ظرافت به زمان محلی دستگاه سقوط می‌کنیم و با z نشان می‌دهیم.
const safeTzFormat = (opts: Intl.DateTimeFormatOptions, tz?: string) => {
  try {
    return new Intl.DateTimeFormat('fa-IR', { ...opts, timeZone: tz || undefined });
  } catch {
    return new Intl.DateTimeFormat('fa-IR', opts);   // tz نامعتبر → زمان محلی
  }
};

// «۱۴۰۴/۱۰/۶ ۱۴:۳۰» — یک خطِ ساعتِ پست برای topbar
export const faStamp = (tz?: string): string => {
  const d = new Date();
  try {
    return new Intl.DateTimeFormat('fa-IR', {
      timeZone: tz, month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hour12: false,
    }).format(d);
  } catch { return d.toLocaleString('fa-IR'); }
};

// «۰۴:۳۰ (UTC+3 مسکو)» — ساعت لحظه‌ای پست با فاصلهٔ IANA
export const postClock = (tz?: string): string => {
  const d = new Date();
  try {
    const time = new Intl.DateTimeFormat('fa-IR', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
    const off = postOffsetLabel(tz);
    return `${time}${off}`;
  } catch { return d.toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit' }); }
};

// «UTC+3» — فاصلهٔ لحظه‌ای پست نسبت به UTC (توجه به تابستانه لحظه‌ای حساب می‌شود)
export const postOffsetLabel = (tz?: string): string => {
  if (!tz) return '';
  try {
    const fmt = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'shortOffset' });
    const part = fmt.formatToParts(new Date()).find(p => p.type === 'timeZoneName');
    return part && part.value !== 'GMT' ? ` (${part.value})` : ' (UTC+0)';
  } catch { return ''; }
};

// «۱۴۰۴، دی ۶ — ۱۴:۳۰» — مُهر کامل پست برای رخدادها (هشدارها/بریف بازگشت)
export const faStampFull = (ts: number, tz?: string): string => {
  try {
    return safeTzFormat({ year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }, tz).format(new Date(ts));
  } catch { return new Date(ts).toLocaleString('fa-IR'); }
};

export const daysBetween = (iso: string) => {
  const d = new Date(iso + 'T00:00:00').getTime() - Date.now();
  return Math.round(d / 86400000);
};

export const uid = () => 'x' + Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4);

export const pct = (a: number, b: number) => (b === 0 ? 0 : Math.round((a / b) * 100));

// count non-empty fields of a row against a key list
export const fillRatio = (row: Row, keys: string[]) => {
  const filled = keys.filter(k => {
    const v = row[k];
    return v !== undefined && v !== null && String(v).trim() !== '' && String(v).trim() !== '—';
  }).length;
  return pct(filled, keys.length);
};

// try to parse a number (persian or latin digits) from a target string like «۱۲ پرونده …»
export const parseNum = (s?: string): number | null => {
  if (!s) return null;
  const m = String(s).replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .match(/(\d+(?:\.\d+)?)/);
  if (!m) return null;
  const n = parseFloat(m[1]);
  return isNaN(n) ? null : n;
};

export const parseValNum = (s?: string): number | null => {
  if (!s) return null;
  return parseNum(String(s));
};

export const download = (name: string, content: string, mime = 'application/json') => {
  const blob = new Blob([content], { type: mime });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
};

export const toCsv = (rows: Row[], keys: string[]) => {
  const esc = (v: any) => '"' + fieldText(v).replace(/"/g, '""').replace(/\n/g, ' ') + '"';
  return '\uFEFF' + [keys.join(','), ...rows.map(r => keys.map(k => esc(r[k])).join(','))].join('\n');
};

// متن قابل‌جست‌وجوی هر مقدار فیلد — آرایه‌ها (شواهد ساخت‌یافته، وظایف فاز،
// ثبت شاخص) به متن پایدار برنمی‌گردند تا جست‌وجو و CSV با [object Object] نشکنند
export const fieldText = (v: any): string => {
  if (v === undefined || v === null) return '';
  if (Array.isArray(v)) {
    return v.map(x => {
      if (x && typeof x === 'object') {
        const ev = [x.url, x.accessDate ? 'دسترسی در ' + x.accessDate : '', x.summary, x.archiveUrl ? 'آرشیو: ' + x.archiveUrl : '']
          .filter(Boolean).join(' — ');
        if (ev) return ev;
        return [x.title, x.kpiId, x.date, x.value].filter(Boolean).join(' — ') || '';
      }
      return String(x);
    }).filter(Boolean).join('\n');
  }
  if (typeof v === 'object') return String((v as any).title ?? (v as any).value ?? '');
  return String(v);
};

export const shuffle = <T,>(arr: T[]): T[] => {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};
