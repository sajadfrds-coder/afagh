// ============================================================
// کتابخانه مشترک سیم خبر — بین خبرگزاری، تحلیل زنده و استودیو
// هیچ داده‌ای اینجا ساختگی نیست؛ فقط منطق تشخیص و کمکی‌ها
//
// نسخه ۴ — بازطراحی بر پایه الگوهای خبرخوان‌های برتر گیت‌هاب
// (الهام‌پژوهی راستی‌آزمایی‌شده از Folo، NewsBlur، Miniflux و CommaFeed):
//   • مدل وضعیت خواننده: خوانده‌شده / ذخیره‌شده (مثل همهٔ خبرخوان‌های کلاسیک)
//   • جریان رودخانه‌ای (River of News) با یک فراخوان سمت سرور
//   • برجسته‌سازی واژهٔ جست‌وجو (الگوی Spotlight فولو)
//   • خروجی OPML برای انتقال اشتراک‌ها (الگوی Miniflux / CommaFeed)
// ============================================================
import { faDigits } from '@/lib/utils';
import React from 'react';

export interface NewsItem { title: string; link: string; pubDate: string; summary: string; src?: string; lang?: string; country?: string; img?: string; }

// ---- منابع راستی‌آزمایی‌شده — هر منبع با curl واقعی و شمارش آیتم بررسی شده است ----
// تاریخ راستی‌آزمایی: ۱۴۰۵/۱۰/۳ (۲۰۲۶-۱۲-۲۴) — همه ۱۱ منبع پاسخ ۲۰۰ و آیتم واقعی دادند
export const SOURCES = [
  { id: 'bbcmundo', label: 'BBC Mundo', lang: 'es', country: 'منطقه', cat: 'رسانه جهانی' },
  { id: 'elpais', label: 'El País', lang: 'es', country: 'اسپانیا', cat: 'روزنامه بین‌المللی' },
  { id: 'bbcbrazil', label: 'BBC Brasil', lang: 'pt', country: 'برزیل', cat: 'رسانه جهانی' },
  { id: 'lajornada', label: 'La Jornada', lang: 'es', country: 'مکزیک', cat: 'روزنامه ملی' },
  { id: 'prensalatina', label: 'Prensa Latina', lang: 'es', country: 'کوبا', cat: 'خبرگزاری' },
  { id: 'cartacapital', label: 'CartaCapital', lang: 'pt', country: 'برزیل', cat: 'ماهنامه تحلیلی' },
  { id: 'g1', label: 'G1 Brasil', lang: 'pt', country: 'برزیل', cat: 'پورتال خبری' },
  { id: 'brasildefato', label: 'Brasil de Fato', lang: 'pt', country: 'برزیل', cat: 'روزنامه تحلیلی' },
  { id: 'mercopress', label: 'MercoPress', lang: 'en', country: 'منطقه', cat: 'خبرگزاری منطقه‌ای' },
  { id: 'dw', label: 'DW Internacional', lang: 'en', country: 'منطقه', cat: 'رسانه جهانی' },
  { id: 'aljazeera', label: 'Al Jazeera', lang: 'en', country: 'منطقه', cat: 'رسانه جهانی' },
] as const;
export const POLL_SEC = 45;

// آدرس واقعی فید هر منبع — همان ثبت سمت سرور (app/api/rss/route.ts)
// برای خروجی OPML؛ همه با curl راستی‌آزمایی شده‌اند (۲۰۲۶-۱۲-۲۴)
export const FEED_URLS: Record<string, string> = {
  bbcmundo: 'https://feeds.bbci.co.uk/mundo/rss.xml',
  elpais: 'https://feeds.elpais.com/mrss-s/pages/ep/site/elpais.com/portada',
  bbcbrazil: 'https://feeds.bbci.co.uk/portuguese/rss.xml',
  lajornada: 'https://www.jornada.com.mx/rss/edicion.xml?v=1',
  prensalatina: 'https://www.prensa-latina.cu/feed/',
  cartacapital: 'https://www.cartacapital.com.br/feed/',
  g1: 'https://g1.globo.com/rss/g1/brasil/',
  brasildefato: 'https://www.brasildefato.com.br/rss',
  mercopress: 'https://en.mercopress.com/rss',
  dw: 'https://rss.dw.com/xml/rss-en-all',
  aljazeera: 'https://www.aljazeera.com/xml/rss/all.xml',
};

export const parsed = (d: string) => { const t = Date.parse(d); return Number.isNaN(t) ? 0 : t; };

// نرمال‌سازی: کوچک‌سازی + حذف اعراب لاتین (Perú == peru)
export const norm = (s: string) => (s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

// ---- تشخیص کشورهای آمریکای لاتین از تیتر و خلاصه (es/pt/en) ----
const LATAM_COUNTRIES: { fa: string; keys: string[] }[] = [
  { fa: 'آرژانتین', keys: ['argentina', 'buenos aires', 'milei', 'argent'] },
  { fa: 'برزیل', keys: ['brasil', 'brazil', 'lula', 'sao paulo', 'rio de janeiro', 'brasilia', 'brasileir', 'bolsonaro'] },
  { fa: 'مکزیک', keys: ['mexico', 'mexican', 'sheinbaum', 'oaxaca', 'guadalajara', 'monterrey', 'tijuana'] },
  { fa: 'شیلی', keys: ['chile', 'chilean', 'boric', 'mapocho', 'atacama', 'valparaiso'] },
  { fa: 'پرو', keys: ['peru', 'peruvian', 'cusco'] },
  { fa: 'کلمبیا', keys: ['colombia', 'colombian', 'bogota', 'medellin', 'gustavo petro'] },
  { fa: 'ونزوئلا', keys: ['venezuela', 'venezuelan', 'maduro', 'caracas'] },
  { fa: 'کوبا', keys: ['cuba', 'cuban', 'habana', 'havana', 'diaz-canel'] },
  { fa: 'بولیوی', keys: ['bolivia', 'bolivian', 'arce'] },
  { fa: 'اکوادور', keys: ['ecuador', 'ecuadorian', 'quito', 'guayaquil'] },
  { fa: 'پاراگوئه', keys: ['paraguay', 'paraguayan', 'asuncion'] },
  { fa: 'اروگوئه', keys: ['uruguay', 'uruguayan', 'montevideo'] },
  { fa: 'گواتمالا', keys: ['guatemala'] },
  { fa: 'هندوراس', keys: ['honduras'] },
  { fa: 'نیکاراگوئه', keys: ['nicaragua', 'ortega', 'managua'] },
  { fa: 'پاناما', keys: ['panama', 'panamen'] },
  { fa: 'کاستاریکا', keys: ['costa rica'] },
  { fa: 'السالوادور', keys: ['el salvador', 'bukele', 'salvadoran'] },
  { fa: 'دومینیکن', keys: ['republica dominicana', 'dominican republic', 'santo domingo'] },
  { fa: 'پرتوریکو', keys: ['puerto rico'] },
  { fa: 'منطقه', keys: ['latinoamerica', 'america latina', 'latin america', 'latam', 'latino', 'mercosur', 'amazonia', 'amazonas', 'andes', 'patagonia', 'caribe', 'caribbean', 'sudamerica', 'south america', 'centroamerica', 'central america', 'hispanoamerica'] },
];

export const detectCountries = (title: string, summary: string): string[] => {
  const n = norm(`${title} ${summary}`);
  return LATAM_COUNTRIES.filter(c => c.keys.some(k => n.includes(k))).map(c => c.fa);
};

export const relTime = (d: string) => {
  const diff = Math.max(0, Date.now() - parsed(d));
  const m = Math.floor(diff / 60000);
  if (diff < 90000) return 'لحظاتی پیش';
  if (m < 60) return `${faDigits(m)} دقیقه پیش`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${faDigits(h)} ساعت پیش`;
  return `${faDigits(Math.floor(h / 24))} روز پیش`;
};

// ---- کش مشترک ترجمه فارسی تیترها (localStorage + رویداد همگام‌سازی) ----
// همه کامپوننت‌ها با readTrans می‌خوانند و با writeTrans می‌نویسند تا نوشتن
// یکی، ترجمه‌های دیگری را پاک نکند؛ رویداد latam-trans برای به‌روزرسانی زنده
export const TRANS_KEY = 'latam-trans-v1';
export const readTrans = (): Record<string, string> => {
  if (typeof window === 'undefined') return {};
  try { return JSON.parse(window.localStorage.getItem(TRANS_KEY) || '{}') as Record<string, string>; } catch { return {}; }
};
export const writeTrans = (pairs: Record<string, string>) => {
  if (typeof window === 'undefined') return;
  try { window.localStorage.setItem(TRANS_KEY, JSON.stringify({ ...readTrans(), ...pairs })); } catch { /* بدون کش هم کار می‌کند */ }
  window.dispatchEvent(new CustomEvent('latam-trans'));
};
export const useTransSync = (setMap: (m: Record<string, string>) => void) => {
  React.useEffect(() => {
    const on = () => setMap(readTrans());
    window.addEventListener('latam-trans', on);
    return () => window.removeEventListener('latam-trans', on);
  }, [setMap]);
};

// ============================================================
// مدل وضعیت خواننده (الگوی مشترک Miniflux / NewsBlur / CommaFeed):
// هر خبر با کلید پایدار (لینک یا تیتر) — خوانده‌شده، ذخیره‌شده
// همه در localStorage و با رویداد latam-reader برای همگام‌سازی زنده
// ============================================================
export const READER_KEY = 'latam-reader-v2';
export interface ReaderState { read: Record<string, number>; starred: Record<string, number>; }
export const readReader = (): ReaderState => {
  if (typeof window === 'undefined') return { read: {}, starred: {} };
  try {
    const raw = JSON.parse(window.localStorage.getItem(READER_KEY) || '{}') as Partial<ReaderState>;
    return { read: raw.read || {}, starred: raw.starred || {} };
  } catch { return { read: {}, starred: {} }; }
};
export const writeReader = (next: ReaderState) => {
  if (typeof window === 'undefined') return;
  try { window.localStorage.setItem(READER_KEY, JSON.stringify(next)); } catch { /* بی‌صدا */ }
  window.dispatchEvent(new CustomEvent('latam-reader'));
};
export const useReaderSync = (set: (s: ReaderState) => void) => {
  React.useEffect(() => {
    const on = () => set(readReader());
    window.addEventListener('latam-reader', on);
    return () => window.removeEventListener('latam-reader', on);
  }, [set]);
};
export const itemKey = (n: Pick<NewsItem, 'link' | 'title'>) => n.link || n.title;

// ============================================================
// جریان رودخانه‌ای — یک فراخوان سمت سرور برای همه منابع
// (الگوی River of News دیو وینر و river5؛ سرور ادغام، حذف تکرار و
// مرتب‌سازی را انجام می‌دهد تا کلاینت یک درخواست به‌جای N درخواست بزند)
// نسخهٔ ۷: آرشیو واقعی — q/src/since/until/offset/limit/archive سمت سرور
// ============================================================
export interface RiverOpts {
  fresh?: boolean;    // وضع زندهٔ منابع (GET شرطی)
  archive?: boolean;  // خواندن خالص مخزن — بدون تحریک منبع‌ها
  q?: string;         // جست‌وجوی سمت سرور روی کل مخزن
  src?: string;       // فیلتر منبع
  since?: number;     // از (epoch ms)
  until?: number;     // تا (epoch ms)
  offset?: number;    // صفحه‌بندی آرشیو
  limit?: number;     // اندازهٔ صفحه (پیش‌فرض ۶۰، حداکثر ۲۰۰)
}
export interface RiverResult {
  items: NewsItem[]; okSources: { id: string; label: string; count: number }[];
  failed: { id: string; label: string; error: string }[]; ts: number;
  total?: number; hasMore?: boolean; offset?: number; fromCache?: boolean;
  days?: { d: number; n: number }[];   // ریل روزشمار آرشیو (شروع روز UTC + شمار)
}

const RIVER_CACHE_KEY = 'afagh-river-cache-v7';

export function cacheRiver(r: RiverResult): void {
  try { localStorage.setItem(RIVER_CACHE_KEY, JSON.stringify(r)); } catch { /* نهان پر است — مهم نیست */ }
}
export function readCachedRiver(): RiverResult | null {
  try {
    const raw = localStorage.getItem(RIVER_CACHE_KEY);
    if (!raw) return null;
    const r = JSON.parse(raw) as RiverResult;
    return Array.isArray(r.items) && r.items.length > 0 ? { ...r, fromCache: true } : null;
  } catch { return null; }
}

export async function fetchRiver(opts: RiverOpts | boolean = false): Promise<RiverResult | null> {
  const o: RiverOpts = typeof opts === 'boolean' ? { fresh: opts } : opts;
  try {
    const sp = new URLSearchParams();
    if (o.fresh) sp.set('fresh', '1');
    if (o.archive) sp.set('archive', '1');
    if (o.q) sp.set('q', o.q);
    if (o.src) sp.set('src', o.src);
    if (o.since) sp.set('since', String(o.since));
    if (o.until) sp.set('until', String(o.until));
    if (o.offset) sp.set('offset', String(o.offset));
    if (o.limit) sp.set('limit', String(o.limit));
    const res = await fetch(`/api/rss?${sp.toString()}`);
    const json = await res.json();
    if (json.error) return null;
    const out: RiverResult = {
      items: (json.items || []) as NewsItem[],
      okSources: json.sources || [],
      failed: json.failed || [],
      ts: json.ts || Date.now(),
      total: typeof json.total === 'number' ? json.total : undefined,
      hasMore: !!json.hasMore,
      offset: typeof json.offset === 'number' ? json.offset : 0,
      days: Array.isArray(json.days) ? json.days : undefined,
    };
    if (out.items.length === 0 && out.okSources.length === 0) return null;
    return out;
  } catch { return null; }
}

// مسیر قدیمی — تک‌به‌تک از کلاینت (مسیر پشتیبان اگر سرویس سیم در دسترس نبود)
export async function fetchWire(fresh = true): Promise<{ items: NewsItem[]; failed: string[] }> {
  const river = await fetchRiver(fresh);
  if (river) return { items: river.items, failed: river.failed.map(f => f.label) };
  // پشتیبان واقعی: فراخوان تک‌منبعی
  const results = await Promise.allSettled(
    SOURCES.map(async s => {
      const res = await fetch(`/api/rss?src=${s.id}&fresh=${fresh ? 1 : 0}`);
      const json = await res.json();
      return json.error ? null : (json.items as NewsItem[]).map(i => ({ ...i, src: s.label, lang: s.lang }));
    }),
  );
  const failed: string[] = [];
  let merged: NewsItem[] = [];
  results.forEach((r, i) => {
    if (r.status === 'fulfilled' && r.value) merged.push(...r.value.slice(0, 15));
    else failed.push(SOURCES[i].label);
  });
  const seen = new Set<string>();
  merged = merged
    .filter(i => {
      const k = norm(i.title).slice(0, 80);
      if (seen.has(k)) return false;
      seen.add(k); return true;
    })
    .sort((a, b) => parsed(b.pubDate) - parsed(a.pubDate))
    .slice(0, 42);
  return { items: merged, failed };
}

// ============================================================
// برجسته‌سازی واژهٔ جست‌وجو (الگوی Spotlight فولو)
// متن را به قطعات «خالی/موردنظر» می‌شکند؛ خروجی امن با آرایه است نه HTML خام
// ============================================================
export function highlightParts(text: string, q: string): { t: string; hit: boolean }[] {
  const query = q.trim();
  if (!query) return [{ t: text, hit: false }];
  const nq = norm(query);
  if (!nq) return [{ t: text, hit: false }];
  // تطبیق روی متن نرمال‌شده — بازگشت روی متن اصلی به همان طول (۱ به ۱)
  const nt = norm(text);
  const parts: { t: string; hit: boolean }[] = [];
  let cursor = 0;
  let idx = nt.indexOf(nq);
  while (idx !== -1 && cursor <= text.length) {
    if (idx > cursor) parts.push({ t: text.slice(cursor, idx), hit: false });
    parts.push({ t: text.slice(idx, idx + nq.length), hit: true });
    cursor = idx + nq.length;
    idx = nt.indexOf(nq, cursor);
  }
  if (cursor < text.length) parts.push({ t: text.slice(cursor), hit: false });
  return parts.length ? parts : [{ t: text, hit: false }];
}

// ============================================================
// خروجی OPML اشتراک‌های میز (الگوی Miniflux/CommaFeed — مالکیت داده)
// فهرست منابع + فرودهای واقعی از ثبت API سمت سرور
// ============================================================
export function buildOpml(feeds: { label: string; url: string }[]): string {
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const today = new Date().toISOString().slice(0, 10);
  const body = feeds.map(f => `    <outline type="rss" text="${esc(f.label)}" title="${esc(f.label)}" xmlUrl="${esc(f.url)}"/>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0">
  <head><title>اشتراک‌های سیم خبر — میز آمریکای لاتین آفاق ملل</title><dateCreated>${today}</dateCreated></head>
  <body>
    <outline text="آمریکای لاتین — سیم خبر میز">
${body}
    </outline>
  </body>
</opml>`;
}
