// ============================================================
// موتور فید بک‌اند — الگوی Miniflux برای خبرخوان میز
//   • پارسر XML واقعی (fast-xml-parser) به‌جای regex: RSS 2.0 / Atom / RDF
//   • GET شرطی با If-None-Match / If-Modified-Since → پاسخ ۳۰۴ ارزان
//   • سلامت ماندگار هر منبع (تأخیر، موفق/خطا، آخرین خطا)
//   • قفل رفرش: نظرسنجی‌های هم‌زمان در یک سیکل ادغام می‌شوند
//   • دروازهٔ فاصلهٔ نظرسنجی (۹۰ ثانیه) برای مودت به منبع‌ها
// ثبت منبع‌ها باید با SOURCES سمت کلاینت (lib/news.ts) هماهنگ بماند.
// ============================================================
import { XMLParser } from 'fast-xml-parser';
import {
  upsertItems, queryItems, countItems, perSourceCounts, pruneItems,
  getFeedState, markOk, markFail, type RawItem,
} from './db';

export interface FeedDef { label: string; lang: string; country: string; url: string; }

export const FEEDS: Record<string, FeedDef> = {
  bbcmundo:     { label: 'BBC Mundo',       lang: 'es', country: 'منطقه',   url: 'https://feeds.bbci.co.uk/mundo/rss.xml' },
  elpais:       { label: 'El País',         lang: 'es', country: 'اسپانیا', url: 'https://feeds.elpais.com/mrss-s/pages/ep/site/elpais.com/portada' },
  bbcbrazil:    { label: 'BBC Brasil',      lang: 'pt', country: 'برزیل',   url: 'https://feeds.bbci.co.uk/portuguese/rss.xml' },
  lajornada:    { label: 'La Jornada',      lang: 'es', country: 'مکزیک',   url: 'https://www.jornada.com.mx/rss/edicion.xml?v=1' },
  prensalatina: { label: 'Prensa Latina',   lang: 'es', country: 'کوبا',    url: 'https://www.prensa-latina.cu/feed/' },
  cartacapital: { label: 'CartaCapital',    lang: 'pt', country: 'برزیل',   url: 'https://www.cartacapital.com.br/feed/' },
  g1:           { label: 'G1 Brasil',       lang: 'pt', country: 'برزیل',   url: 'https://g1.globo.com/rss/g1/brasil/' },
  brasildefato: { label: 'Brasil de Fato',  lang: 'pt', country: 'برزیل',   url: 'https://www.brasildefato.com.br/rss' },
  mercopress:   { label: 'MercoPress',      lang: 'en', country: 'منطقه',   url: 'https://en.mercopress.com/rss' },
  dw:           { label: 'DW Internacional',lang: 'en', country: 'منطقه',   url: 'https://rss.dw.com/xml/rss-en-all' },
  aljazeera:    { label: 'Al Jazeera',      lang: 'en', country: 'منطقه',   url: 'https://www.aljazeera.com/xml/rss/all.xml' },
};

export const REFRESH_INTERVAL_MS = 90 * 1000;
const FETCH_TIMEOUT_MS = 9000;
const UA = 'AfaghLatamDesk/4.0 (+newsroom reader; respecting feeds)';

// ---------- پارسر XML ----------
const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  removeNSPrefix: true,   // media:content → content، dc:date → date، content:encoded → encoded
  trimValues: true,
  parseTagValue: false,
});

const asArray = (x: unknown): Record<string, unknown>[] =>
  Array.isArray(x) ? (x as Record<string, unknown>[]) : x && typeof x === 'object' ? [x as Record<string, unknown>] : [];

const text = (v: unknown): string => {
  if (v == null) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number') return String(v);
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if (typeof o['#text'] === 'string') return o['#text'];
    if (typeof o['_'] === 'string') return o['_'];
  }
  return '';
};

const stripHtml = (s: string) => s
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/<[^>]+>/g, ' ')
  .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, ' ')
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/\s+/g, ' ')
  .trim();

const firstImgFromHtml = (html: string): string => {
  const m = html.match(/<img[^>]+src=["']?(https?:\/\/[^"'\s>]+)/i);
  return m ? m[1] : '';
};

const findImage = (it: Record<string, unknown>): string => {
  // media:content / media:thumbnail / enclosure — پس از حذف پیشوند فضای‌نام
  for (const key of ['content', 'thumbnail', 'image']) {
    for (const cand of asArray(it[key])) {
      const url = text((cand as Record<string, unknown>)['@_url']);
      const type = text((cand as Record<string, unknown>)['@_type']);
      if (url && (/image|\.jpe?g|\.png|\.webp/i.test(type) || /\.(jpe?g|png|webp|gif)/i.test(url))) return url;
    }
  }
  for (const enc of asArray(it['enclosure'])) {
    const url = text((enc as Record<string, unknown>)['@_url']);
    const type = text((enc as Record<string, unknown>)['@_type']);
    if (url && (type.startsWith('image') || /\.(jpe?g|png|webp|gif)/i.test(url))) return url;
  }
  return firstImgFromHtml(text(it['description']) + ' ' + text(it['encoded']) + ' ' + text(it['content']));
};

const getLink = (it: Record<string, unknown>): string => {
  const l = it['link'];
  if (typeof l === 'string' && l.startsWith('http')) return l;
  const list = asArray(l);
  if (list.length) {
    const alt = list.find(x => (x as Record<string, unknown>)['@_rel'] !== 'atom:alt') || list[0];
    const href = text((alt as Record<string, unknown>)['@_href']) || text((alt as Record<string, unknown>)['#text']);
    if (href.startsWith('http')) return href;
  }
  if (l && typeof l === 'object') {
    const href = text((l as Record<string, unknown>)['@_href']);
    if (href.startsWith('http')) return href;
  }
  const guid = text(it['guid']);
  return guid.startsWith('http') ? guid : '';
};

const getPub = (it: Record<string, unknown>): number => {
  for (const k of ['pubDate', 'published', 'updated', 'date']) {
    const t = Date.parse(text(it[k]));
    if (!Number.isNaN(t)) return t;
  }
  return Date.now();
};

export function parseFeed(xml: string): RawItem[] {
  let doc: Record<string, unknown>;
  try {
    doc = parser.parse(xml) as Record<string, unknown>;
  } catch {
    return [];
  }
  const rss = doc['rss'] as Record<string, unknown> | undefined;
  const rdf = doc['RDF'] as Record<string, unknown> | undefined;
  const atom = doc['feed'] as Record<string, unknown> | undefined;
  const rawItems =
    asArray(rss?.['channel'] ? (rss['channel'] as Record<string, unknown>)['item'] : undefined)
    .concat(asArray(rdf?.['item']))
    .concat(asArray(atom?.['entry']));
  const out: RawItem[] = [];
  for (const it of rawItems) {
    const title = stripHtml(text(it['title']));
    const link = getLink(it);
    if (!title && !link) continue;
    const summary = stripHtml(
      text(it['description']) || text(it['encoded']) || text(it['summary']) || text(it['content']),
    ).slice(0, 900);
    out.push({ title: title || link, link, pub: getPub(it), summary, img: findImage(it) });
  }
  return out;
}

// ---------- واکشی با GET شرطی ----------
export interface FetchOutcome { id: string; status: 'ok' | 'not_modified' | 'error' | 'skipped'; fetched?: number; added?: number; error?: string; }

export async function fetchFeed(id: string, opts: { force?: boolean } = {}): Promise<FetchOutcome> {
  const f = FEEDS[id];
  if (!f) return { id, status: 'error', error: 'منبع ناشناخته' };
  const st = getFeedState(id);
  const headers: Record<string, string> = {
    'User-Agent': UA,
    'Accept': 'application/rss+xml, application/atom+xml, application/xml, text/xml, */*',
  };
  if (st?.etag) headers['If-None-Match'] = st.etag;
  if (st?.last_modified) headers['If-Modified-Since'] = st.last_modified;

  const t0 = Date.now();
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
    const res = await fetch(f.url, { signal: ctrl.signal, cache: 'no-store', headers, redirect: 'follow' });
    clearTimeout(timer);
    const latency = Date.now() - t0;

    if (res.status === 304) {
      markOk(id, latency, 0);
      return { id, status: 'not_modified' };
    }
    if (!res.ok) {
      const err = `پاسخ ${res.status}`;
      markFail(id, latency, err);
      return { id, status: 'error', error: err };
    }
    const xml = await res.text();
    const items = parseFeed(xml);
    if (items.length === 0) {
      markFail(id, latency, 'فید قابل تحلیل نبود');
      return { id, status: 'error', error: 'فید قابل تحلیل نبود' };
    }
    const added = upsertItems(id, { lang: f.lang, country: f.country }, items);
    markOk(id, latency, items.length, res.headers.get('etag'), res.headers.get('last-modified'));
    return { id, status: 'ok', fetched: items.length, added };
  } catch (e) {
    const latency = Date.now() - t0;
    const err = e instanceof Error && e.name === 'AbortError' ? 'تایم‌اوت ۹ ثانیه' : 'خطای شبکه';
    markFail(id, latency, err);
    return { id, status: 'error', error: err };
  }
}

// ---------- رفرش یکپارچه با قفل و دروازهٔ فاصله ----------
export interface RefreshSummary {
  refreshed: boolean;
  when: number;
  sources: { id: string; label: string; count: number }[];
  failed: { id: string; label: string; error: string }[];
  dbCount: number;
  added: number;
}

let refreshPromise: Promise<RefreshSummary> | null = null;

export function refreshAll(force = false): Promise<RefreshSummary> {
  if (refreshPromise) return refreshPromise;
  refreshPromise = doRefresh(force).finally(() => { refreshPromise = null; });
  return refreshPromise;
}

async function doRefresh(force: boolean): Promise<RefreshSummary> {
  const t0 = Date.now();
  const outcomes: FetchOutcome[] = [];
  await Promise.allSettled(Object.keys(FEEDS).map(async id => {
    const st = getFeedState(id);
    // دروازه: آخرین تلاش واکشی (موفق یا خطا) کمتر از فاصلهٔ مجاز پیش آمده باشد، رد شو
    if (!force && st?.last_fetch && Date.now() - st.last_fetch < REFRESH_INTERVAL_MS) {
      outcomes.push({ id, status: 'skipped' });
      return;
    }
    outcomes.push(await fetchFeed(id, { force }));
  }));

  const errors = outcomes.filter(o => o.status === 'error');
  if (outcomes.some(o => o.status === 'ok')) {
    try { pruneItems(); } catch { /* پالایش حیاتی نیست */ }
  }

  const counts = perSourceCounts();
  const sources = Object.entries(FEEDS)
    .map(([id, f]) => ({ id, label: f.label, count: counts[id] || 0 }))
    .filter(s => s.count > 0 || !errors.some(e => e.id === s.id));
  const failed = errors.map(e => ({ id: e.id, label: FEEDS[e.id]?.label || e.id, error: e.error || '' }));

  return {
    refreshed: true,
    when: t0,
    sources,
    failed,
    dbCount: countItems(),
    added: outcomes.reduce((a, o) => a + (o.added || 0), 0),
  };
}

// اطمینان از پر بودن مخزن (اولین اجرا پس از راه‌اندازی سرد)
export async function ensurePopulated(): Promise<void> {
  if (countItems() >= 20) return;
  await refreshAll(true);
}
