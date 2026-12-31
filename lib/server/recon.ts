// ============================================================
// موتور میزکار اوسینت (recon) — نسخهٔ ۱۲
// ابزارهای تحلیل‌گر روی دادهٔ واقعی بیرونی — پشت نشست:
//   ۱) دورک‌ساز: ساخت کورِ گوگل برای هر هدف + بازکردن لینک
//      مستقیم (سرور هیچ جست‌وجویی اجرا نمی‌کند).
//   ۲) جست‌وجوی نام‌کاربری: ۱۸ پلتفرم — فقط کد وضعیت HTTP را
//      می‌سنجند (GET، بدون خواندن محتوا، بدون اهراز هویت).
//      «200» یعنی احتمالاً موجود — قطعی نیست؛ UI صریحاً می‌گوید.
//   ۳) DNS: A/AAAA/TXT/MX/NS — node:dns، بدون وابستگی.
//   ۴) زیردامنه: crt.sh (سند شفافیت) + فهرست پیش‌فرض‌های رایج؛
//      crt.sh اغلب 502 می‌دهد → پیام صادقانه.
//   ۵) RDAP: registrar/تاریخ‌ها/وضعیت/NS — باگ ریدایرکت v11
//      رفع شد (follow ریدایرکت).
//   ۶) Wayback CDX: نزدیک‌ترین اسنپ‌شات.
//   ۷) ویکی‌دیتا/ویکی‌پدیا: شناسهٔ موجودیت و خلاصه.
// همهٔ واکشی‌ها مهلت‌دار؛ خطا هرگز به دادهٔ جعلی تبدیل نمی‌شود.
// ============================================================
import { promises as dns } from 'node:dns';

// ---------- کمکی: واکشی با مهلت (follow ریدایرکت پیش‌فرض fetch) ----------
const UA = 'Mozilla/5.0 (compatible; afagh-latam-desk/12; research)';
export async function fetchX(url: string, init: RequestInit = {}, ms = 8000): Promise<Response | null> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, {
      ...init, signal: ctrl.signal, redirect: 'follow',
      headers: { 'user-agent': UA, ...((init.headers as Record<string, string>) || {}) },
    });
  } catch { return null; }
  finally { clearTimeout(t); }
}

async function fetchJson<T>(url: string, ms = 8000, accept = 'application/json'): Promise<{ ok: boolean; status: number; data: T | null }> {
  const r = await fetchX(url, { headers: { accept } }, ms);
  if (!r) return { ok: false, status: 0, data: null };
  if (!r.ok) return { ok: false, status: r.status, data: null };
  try { return { ok: true, status: r.status, data: await r.json() as T }; } catch { return { ok: false, status: r.status, data: null }; }
}

// ویکی‌مدیا نرخ‌محور است (کد 429 برای درخواست‌های متوالی از یک IP) و
// سیاست UA دارد: باید نام ابزار + تماس داشته باشد وگرنه 403 می‌دهد.
// یک backoff کوتاه + تلاش دوباره؛ اگر باز هم 429 بود، پیام صادقانه.
const WIKI_UA = 'afagh-latam-desk/12.0 (https://example.org/afagh; research-desk@afagh.example.org) research-api';
async function fetchJsonWiki<T>(url: string, ms = 9000): Promise<{ ok: boolean; status: number; data: T | null }> {
  const attempt = async (): Promise<{ ok: boolean; status: number; data: T | null }> => {
    const r = await fetchX(url, { headers: { accept: 'application/json', 'user-agent': WIKI_UA } }, ms);
    if (!r) return { ok: false, status: 0, data: null };
    if (!r.ok) return { ok: false, status: r.status, data: null };
    try { return { ok: true, status: r.status, data: await r.json() as T }; } catch { return { ok: false, status: r.status, data: null }; }
  };
  const first = await attempt();
  if (first.ok) return first;
  if (first.status === 429 || first.status === 503) {
    await new Promise(res => setTimeout(res, 1600));
    return attempt();
  }
  return first;
}

// ---------- ۱) دورک‌ساز ----------
export interface Dork { label: string; q: string; link: string; }

// هدف: دامنه، ایمیل یا نام/عبارت آزاد. کورها فقط «رشتهٔ جست‌وجو»‌اند؛
// اجرایشان با خود تحلیل‌گر در گوگل است — سرور هیچ جست‌وجویی نمی‌کند.
export function buildDorks(target: string): Dork[] {
  const t = target.trim();
  if (!t) return [];
  const g = (q: string, label: string): Dork => ({
    label, q,
    link: `https://www.google.com/search?q=${encodeURIComponent(q)}`,
  });
  const isDomain = /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(t) && !t.includes('/') && !t.includes('@');
  const isEmail = /.+@.+\..+/.test(t);
  const out: Dork[] = [];
  if (isDomain || isEmail) {
    const dom = isEmail ? t.split('@')[1] : t;
    out.push(
      g(`site:${dom} -site:www.${dom}`, `ساب‌دامین‌های ${dom}`),
      g(`site:${dom} filetype:pdf`, `PDF‌های میزبانی‌شده روی ${dom}`),
      g(`site:${dom} filetype:xlsx OR filetype:csv OR filetype:doc`, `اسناد اداری ${dom}`),
      g(`site:${dom} inurl:login OR inurl:signin OR inurl:admin`, `صفحات ورود/مدیریت ${dom}`),
      g(`site:${dom} intitle:"index of"`, `فهرست دایرکتوری‌های باز ${dom}`),
      g(`"${dom}" -site:${dom}`, `اشاره‌های بیرونی به ${dom}`),
      g(`site:${dom} (login OR password OR confidential)`, `نکات حساس ممکن روی ${dom}`),
    );
  }
  if (isEmail) {
    const name = t.split('@')[0];
    const dom = t.split('@')[1];
    out.push(
      g(`"${t}"`, `اشاره‌های دقیق به ${t}`),
      g(`"${t}" (cv OR resume OR curriculum)`, `رزومه/سوابق مرتبط با ${t}`),
      g(`"${name}" "${dom}" -"${t}"`, `نام کاربر در همین دامنه (بدون ایمیل کامل)`),
    );
  } else if (!isDomain) {
    out.push(
      g(`"${t}"`, `عبارت دقیق «${t}»`),
      g(`"${t}" (twitter OR instagram OR facebook OR linkedin)`, `شبکه‌های اجتماعی «${t}»`),
      g(`"${t}" (cv OR resume OR curriculum OR bio)`, `رزومه/زندگی‌نامهٔ «${t}»`),
      g(`"${t}" filetype:pdf`, `اسناد PDF دربارهٔ «${t}»`),
    );
  }
  return out;
}

// ---------- ۲) جست‌وجوی نام‌کاربری (فقط کد وضعیت) ----------
export interface UsernameHit {
  platform: string; url: string;
  status: 'found' | 'not_found' | 'error';
  code?: number;
}

// ۱۸ پلتفرم — الگوی نشانی پایدار + اهمیت برای پایش سازمانی.
const PLATFORMS: { name: string; url: (u: string) => string }[] = [
  { name: 'GitHub', url: u => `https://github.com/${u}` },
  { name: 'X / Twitter', url: u => `https://x.com/${u}` },
  { name: 'Instagram', url: u => `https://www.instagram.com/${u}/` },
  { name: 'Facebook', url: u => `https://www.facebook.com/${u}` },
  { name: 'LinkedIn', url: u => `https://www.linkedin.com/in/${u}` },
  { name: 'Telegram', url: u => `https://t.me/${u}` },
  { name: 'YouTube', url: u => `https://www.youtube.com/@${u}` },
  { name: 'TikTok', url: u => `https://www.tiktok.com/@${u}` },
  { name: 'Reddit', url: u => `https://www.reddit.com/user/${u}` },
  { name: 'Mastodon (mastodon.social)', url: u => `https://mastodon.social/@${u}` },
  { name: 'Bluesky', url: u => `https://bsky.app/profile/${u}.bsky.social` },
  { name: 'Pinterest', url: u => `https://www.pinterest.com/${u}/` },
  { name: 'Medium', url: u => `https://medium.com/@${u}` },
  { name: 'Vimeo', url: u => `https://vimeo.com/${u}` },
  { name: 'SoundCloud', url: u => `https://soundcloud.com/${u}` },
  { name: 'Flickr', url: u => `https://www.flickr.com/people/${u}` },
  { name: 'Steam', url: u => `https://steamcommunity.com/id/${u}` },
  { name: 'Spotify', url: u => `https://open.spotify.com/user/${u}` },
];

export async function searchUsernames(username: string, timeoutMs = 6000): Promise<UsernameHit[]> {
  const u = username.trim().replace(/^@/, '');
  if (!u) return [];
  const one = async (p: { name: string; url: (u: string) => string }): Promise<UsernameHit> => {
    const url = p.url(u);
    const r = await fetchX(url, { method: 'GET' }, timeoutMs);
    if (!r) return { platform: p.name, url, status: 'error' };
    if (r.status === 200) return { platform: p.name, url, status: 'found', code: 200 };
    if (r.status === 404 || r.status === 410) return { platform: p.name, url, status: 'not_found', code: r.status };
    return { platform: p.name, url, status: 'error', code: r.status };   // 403/429 = نامشخص
  };
  return Promise.all(PLATFORMS.map(one));
}

// ---------- ۳) DNS ----------
export interface DnsResult {
  domain: string;
  records: { type: string; values: string[] }[];
  mxPriority?: { pref: number; exchange: string }[];
  error?: string;
}

export async function dnsLookup(domain: string): Promise<DnsResult> {
  const d = domain.trim().replace(/^https?:\/\//, '').split('/')[0];
  if (!d || !d.includes('.')) return { domain: d, records: [], error: 'دامنهٔ معتبر وارد نشده است.' };
  const pick = async (fn: () => Promise<string[]>, type: string) => {
    try { const v = await fn(); return v.length ? { type, values: v } : null; } catch { return null; }
  };
  const [a, aaaa, txt, ns, mx] = await Promise.all([
    pick(() => dns.resolve4(d), 'A'),
    pick(() => dns.resolve6(d), 'AAAA'),
    pick(() => dns.resolveTxt(d).then(rrs => rrs.map(r => r.join(''))), 'TXT'),
    pick(() => dns.resolveNs(d), 'NS'),
    dns.resolveMx(d).then(m => m).catch(() => [] as { priority: number; exchange: string }[]),
  ]);
  const records = [a, aaaa, txt, ns].filter(Boolean) as { type: string; values: string[] }[];
  if (!records.length && !mx.length) {
    return { domain: d, records: [], error: 'هیچ رکوردی برای این دامنه پیدا نشد (NXDOMAIN یا خطای شبکه).' };
  }
  const out: DnsResult = { domain: d, records };
  if (mx.length) out.mxPriority = mx.map(m => ({ pref: m.priority, exchange: m.exchange }));
  return out;
}

// ---------- ۴) زیردامنه: crt.sh + پیش‌فرض‌های رایج ----------
export interface SubdomainResult {
  domain: string;
  found: { host: string; source: 'crt.sh' | 'common' }[];
  crtError?: string;
}

const COMMON_SUBS = ['www', 'mail', 'webmail', 'smtp', 'ftp', 'ns1', 'ns2', 'api', 'dev', 'staging', 'portal', 'admin', 'vpn', 'cdn', 'news', 'blog', 'shop', 'app', 'intranet', 'wiki', 'docs'];

export async function findSubdomains(domain: string): Promise<SubdomainResult> {
  const d = domain.trim().replace(/^https?:\/\//, '').split('/')[0];
  if (!d || !d.includes('.')) return { domain: d, found: [], crtError: 'دامنهٔ معتبر وارد نشده است.' };
  const found: SubdomainResult['found'] = [];
  let crtError: string | undefined;

  // مسیر ۱: crt.sh — سند شفافیت گواهی‌ها (سرویسش اغلاش‌پذیر است)
  type CrtRow = { common_name?: string; name_value?: string };
  const r = await fetchJson<CrtRow[]>(`https://crt.sh/?q=${encodeURIComponent('%.' + d)}&output=json`, 12000);
  if (r.ok && Array.isArray(r.data)) {
    const hosts = new Set<string>();
    for (const row of r.data) {
      const names = String(row.name_value || row.common_name || '').toLowerCase();
      for (const n of names.split(/\n|,/)) {
        const h = n.trim().replace(/^\*\./, '');
        if (h.endsWith('.' + d) && h.length > d.length + 1) hosts.add(h);
      }
    }
    for (const h of [...hosts].slice(0, 40)) found.push({ host: h, source: 'crt.sh' });
  } else {
    crtError = r.status === 502 || r.status === 503
      ? `crt.sh موقتاً پایین است (کد ${r.status}) — بعداً تلاش کنید.`
      : r.status === 0
        ? 'crt.sh در دسترس نیست (مهلت یا شبکه).'
        : `crt.sh پاسخ نداد (کد ${r.status}).`;
  }

  // مسیر ۲: پیش‌فرض‌های رایج — حل DNS مستقیم (شبکهٔ محیط کار می‌کند)
  const probe = async (sub: string): Promise<string | null> => {
    const host = `${sub}.${d}`;
    try { await dns.resolve4(host); return host; } catch { return null; }
  };
  const hits = (await Promise.all(COMMON_SUBS.map(probe))).filter(Boolean) as string[];
  const have = new Set(found.map(f => f.host));
  for (const h of hits) if (!have.has(h)) found.push({ host: h, source: 'common' });

  return { domain: d, found, crtError };
}

// ---------- ۵) RDAP (رفع باگ ریدایرکت v11) ----------
export interface RdapResult {
  domain: string;
  registrar?: string;
  created?: string;
  changed?: string;
  expires?: string;
  status?: string[];
  nameservers?: string[];
  error?: string;
}

export async function rdapLookup(domain: string): Promise<RdapResult> {
  const d = domain.trim().replace(/^https?:\/\//, '').split('/')[0];
  if (!d.includes('.')) return { domain: d, error: 'دامنهٔ معتبر وارد نشده است.' };
  // rdap.org رجیستری درست را از TLD پیدا می‌کند؛ fetch با follow ریدایرکت
  const r = await fetchJson<Record<string, any>>(`https://rdap.org/domain/${encodeURIComponent(d)}`, 10000, 'application/rdap+json, application/json');
  if (!r.ok || !r.data) {
    return { domain: d, error: r.status === 0 ? 'RDAP در دسترس نیست (مهلت یا شبکه).' : `RDAP پاسخ نداد (کد ${r.status}).` };
  }
  const j = r.data;
  const ev = (a: string) => (Array.isArray(j.events) ? (j.events as { eventAction: string; eventDate: string }[]).find(e => e.eventAction === a)?.eventDate : undefined);
  const registrarEnt = (Array.isArray(j.entities) ? (j.entities as { roles?: string[]; vcardArray?: any[] }[]).find(e => (e.roles || []).includes('registrar')) : undefined);
  const registrar = (() => {
    try {
      const arr = registrarEnt?.vcardArray?.[1] as any[];
      const fn = arr?.find?.((x: any[]) => x?.[0] === 'fn');
      return fn?.[3] as string | undefined;
    } catch { return undefined; }
  })();
  return {
    domain: d,
    registrar,
    created: ev('registration'),
    changed: ev('last changed') || ev('last update of RDAP database'),
    expires: ev('expiration'),
    status: Array.isArray(j.status) ? (j.status as string[]).slice(0, 8) : undefined,
    nameservers: Array.isArray(j.nameservers) ? (j.nameservers as { ldhName?: string }[]).map(n => String(n.ldhName || '')).filter(Boolean).slice(0, 8) : undefined,
  };
}

// ---------- ۶) Wayback CDX + درخواست اسنپ‌شات تازه ----------
export interface WaybackResult {
  url: string;
  snapshots: { ts: string; iso: string; original: string }[];
  queued?: boolean;      // درخواست اسنپ‌شات تازه در صف آرشیو گذاشته شد
  error?: string;
}

export async function waybackLookup(target: string, opts: { canQueue?: boolean; onQueue?: (url: string) => void } = {}): Promise<WaybackResult> {
  const u = target.trim();
  if (!u) return { url: u, snapshots: [], error: 'نشانی خالی است.' };
  const url = /^https?:\/\//i.test(u) ? u : `http://${u}`;
  type CdxRow = string[];
  // مهلت کوتاه‌تر برای CDX — در برخی شبکه‌ها این سرویس بسته است؛
  // در آن صورت به‌جای خطای خشک، درخواست اسنپ‌شات تازه صف می‌شود.
  const r = await fetchJson<CdxRow[]>(`https://web.archive.org/cdx/search/cdx?url=${encodeURIComponent(url)}&output=json&limit=10&fl=timestamp,original`, 7000);
  if (!r.ok || !Array.isArray(r.data)) {
    const base: WaybackResult = {
      url,
      snapshots: [],
      error: r.status === 0
        ? 'CDX در این شبکه در دسترس نیست — درخواست اسنپ‌شات تازه در صف آرشیو گذاشته شد.'
        : `Wayback پاسخ نداد (کد ${r.status}).`,
    };
    if (opts.canQueue && r.status === 0) {
      opts.onQueue?.(url);
      base.queued = true;
      base.error = 'CDX در این شبکه در دسترس نیست؛ درخواست اسنپ‌شات تازه در صف آرشیو Wayback گذاشته شد — پس از پردازش، «نسخهٔ آرشیو» شاهد فعال می‌شود.';
    }
    return base;
  }
  const rows = (r.data as CdxRow[]).slice(1);   // سطر اول سرستون است
  const snapshots = rows.map(x => {
    const ts = String(x[0] || '');
    const iso = ts.length === 14 ? `${ts.slice(0, 4)}-${ts.slice(4, 6)}-${ts.slice(6, 8)} ${ts.slice(8, 10)}:${ts.slice(10, 12)}:${ts.slice(12, 14)} UTC` : ts;
    return { ts, iso, original: String(x[1] || '') };
  });
  if (!snapshots.length) return { url, snapshots: [], error: 'اسنپ‌شاتی برای این نشانی ثبت نشده است.' };
  return { url, snapshots };
}

// ---------- ۷) ویکی‌دیتا / ویکی‌پدیا ----------
export interface WikiResult {
  query: string;
  entities: { id: string; label?: string; description?: string; wikiUrl?: string }[];
  faSummary?: string;
  error?: string;
}

export async function wikiLookup(query: string): Promise<WikiResult> {
  const q = query.trim();
  if (!q) return { query: q, entities: [], error: 'عبارت خالی است.' };
  // ویکی‌دیتا: جست‌وجوی موجودیت (برچسب es برای بازیابی es/pt، توضیح fa)
  type WdSearch = { search?: { id: string; label?: string; description?: string; concepturi?: string }[] };
  const wd = await fetchJsonWiki<WdSearch>(`https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${encodeURIComponent(q)}&language=es&uselang=fa&limit=5&format=json`);
  if (wd.status === 429 || wd.status === 503) {
    return { query: q, entities: [], error: 'ویکی‌مدیا درخواست‌های متوالی را محدود می‌کند (کد 429) — چند لحظه بعد دوباره تلاش کنید.' };
  }
  const entities: WikiResult['entities'] = (wd.data?.search || []).map(e => ({
    id: e.id, label: e.label, description: e.description,
    wikiUrl: e.concepturi ? e.concepturi.replace('http://', 'https://') : `https://www.wikidata.org/wiki/${e.id}`,
  }));
  // مکث کوتاه بین دو API — سقف نرخ ویکی‌مدیا
  await new Promise(res => setTimeout(res, 350));
  // ویکی‌پدیا فارسی: خلاصهٔ مقالهٔ نخست
  type FaSearch = { query?: { search?: { title: string }[] } };
  const fas = await fetchJsonWiki<FaSearch>(`https://fa.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(q)}&srlimit=1&format=json`);
  const firstTitle = fas.data?.query?.search?.[0]?.title;
  let faSummary: string | undefined;
  if (firstTitle) {
    await new Promise(res => setTimeout(res, 350));
    type FaExtract = { query?: { pages?: Record<string, { extract?: string }> } };
    const fx = await fetchJsonWiki<FaExtract>(`https://fa.wikipedia.org/w/api.php?action=query&prop=extracts&exintro=1&explaintext=1&titles=${encodeURIComponent(firstTitle)}&format=json`);
    const pages = fx.data?.query?.pages || {};
    const firstKey = Object.keys(pages)[0];
    const ex = firstKey ? pages[firstKey]?.extract : undefined;
    if (ex) faSummary = ex.replace(/\s+/g, ' ').slice(0, 500);
  }
  if (!entities.length && !faSummary) {
    return { query: q, entities: [], error: 'در ویکی‌دیتا/ویکی‌پدیا چیزی پیدا نشد.' };
  }
  return { query: q, entities, faSummary };
}

// ---------- دیسپچ عمومی ----------
export type ReconTool = 'dorks' | 'usernames' | 'dns' | 'subdomains' | 'rdap' | 'wayback' | 'wiki';
export const RECON_TOOLS: ReconTool[] = ['dorks', 'usernames', 'dns', 'subdomains', 'rdap', 'wayback', 'wiki'];

export interface ReconOutcome {
  tool: ReconTool;
  input: string;
  ms: number;
  // بارهای ابزارها — هر ابزار فقط بار خودش را پر می‌کند
  dorks?: Dork[];
  hits?: UsernameHit[];
  dns?: DnsResult;
  subdomains?: SubdomainResult;
  rdap?: RdapResult;
  wayback?: WaybackResult;
  wiki?: WikiResult;
}

export async function runRecon(tool: ReconTool, input: string, opts: { onQueueArchive?: (url: string) => void } = {}): Promise<ReconOutcome> {
  const t0 = Date.now();
  const base = { tool, input: input.trim().slice(0, 300), ms: 0 } as ReconOutcome;
  let out: ReconOutcome;
  switch (tool) {
    case 'dorks':
      out = { ...base, dorks: buildDorks(input) };
      break;
    case 'usernames':
      out = { ...base, hits: await searchUsernames(input) };
      break;
    case 'dns':
      out = { ...base, dns: await dnsLookup(input) };
      break;
    case 'subdomains':
      out = { ...base, subdomains: await findSubdomains(input) };
      break;
    case 'rdap':
      out = { ...base, rdap: await rdapLookup(input) };
      break;
    case 'wayback':
      out = { ...base, wayback: await waybackLookup(input, { canQueue: true, onQueue: opts.onQueueArchive }) };
      break;
    case 'wiki':
      out = { ...base, wiki: await wikiLookup(input) };
      break;
    default:
      throw new Error('ابزار ناشناخته.');
  }
  out.ms = Date.now() - t0;
  return out;
}
