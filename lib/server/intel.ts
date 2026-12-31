// ============================================================
// هوش خبری سمت سرور — نسخهٔ ۶
// قبلاً تحلیل «واژه‌های داغ / خبر فوری / جنب‌وجوش کشور» فقط در مرورگر بود؛
// حالا زمان‌بند پس‌زمینه روی مخزن SQLite آن را می‌سازد و همهٔ کلاینت‌ها
// از طریق /api/trending و رویدادهای SSE همان نتیجهٔ واحد را می‌گیرند.
// بدون وابستگی به React — فقط سمت سرور.
// ============================================================
import { queryItems } from './db';
import { normText } from './db';

export interface TrendToken { w: string; n: number; }
export interface BreakingCluster { t: string; n: number; srcs: string[]; latest: number; }
export interface Intel { trending: TrendToken[]; breaking: BreakingCluster[]; countryHeat: { c: string; n: number }[]; windowHours: number; ts: number; }

// ---- تشخیص کشور (هماهنگ با lib/news.ts سمت کلاینت) ----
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
];

export const detectCountries = (title: string, summary: string): string[] => {
  const n = normText(`${title} ${summary}`);
  return LATAM_COUNTRIES.filter(c => c.keys.some(k => n.includes(k))).map(c => c.fa);
};

// ---- حذف ایست‌واژه‌ها (es/pt/en) برای استخراج واژهٔ داغ ----
const STOP = new Set(['the', 'and', 'for', 'with', 'from', 'that', 'this', 'what', 'after', 'before', 'over', 'into', 'more', 'than', 'will', 'about', 'says', 'said', 'new', 'are', 'was', 'were', 'has', 'have', 'had', 'not', 'but', 'his', 'her', 'its', 'their', 'who', 'how', 'why', 'amid', 'among', 'between', 'against', 'could', 'would', 'should', 'por', 'para', 'las', 'los', 'con', 'del', 'una', 'que', 'como', 'pero', 'sus', 'este', 'esta', 'año', 'anos', 'anos', 'entre', 'sobre', 'tras', 'desde', 'hasta', 'tambien', 'sino', 'ante', 'sera', 'seran', 'fue', 'han', 'mundo', 'paises', 'pais', 'dos', 'tres', 'mais', 'dos', 'das', 'dos', 'uma', 'que', 'com', 'para', 'por', 'seu', 'sua', 'nos', 'nas', 'aqui', 'ainda', 'sobre', 'depois', 'antes', 'entre', 'sem', 'sera', 'serao', 'pelo', 'pela', 'ate', 'onde', 'quando', 'como', 'novo', 'nova', 'covid', 'video', 'veja', 'assista', 'entenda', 'sabado', 'domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes']);

export function computeIntel(): Intel {
  const since = Date.now() - 12 * 3600 * 1000;
  const items = queryItems({ since, limit: 200 });

  // واژه‌های داغ از تیترها
  const freq = new Map<string, number>();
  for (const it of items) {
    const words = normText(it.title)
      .replace(/[^a-záàâãéêíóôõúüçñ\s]/gi, ' ')
      .split(/\s+/)
      .filter(w => w.length >= 4 && w.length <= 22 && !STOP.has(w) && !/^\d+$/.test(w));
    for (const w of new Set(words)) freq.set(w, (freq.get(w) || 0) + 1);
  }
  const trending: TrendToken[] = [...freq.entries()]
    .filter(([, n]) => n >= 2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([w, n]) => ({ w, n }));

  // خوشهٔ خبر فوری — تیتر هم‌خانواده از ۳ منبع یا بیشتر در ۶ ساعت اخیر
  const since6h = Date.now() - 6 * 3600 * 1000;
  const recent = items.filter(i => i.pub > since6h);
  const clusters = new Map<string, { t: string; srcs: Set<string>; latest: number }>();
  for (const it of recent) {
    const key = normText(it.title).replace(/[^a-z0-9\s]/g, '').split(/\s+/).slice(0, 7).join(' ');
    if (key.length < 12) continue;
    const c = clusters.get(key) || { t: it.title, srcs: new Set<string>(), latest: it.pub };
    c.srcs.add(it.src);
    if (it.pub > c.latest) { c.latest = it.pub; c.t = it.title; }
    clusters.set(key, c);
  }
  const breaking: BreakingCluster[] = [...clusters.values()]
    .filter(c => c.srcs.size >= 3)
    .sort((a, b) => b.latest - a.latest)
    .slice(0, 5)
    .map(c => ({ t: c.t, n: c.srcs.size, srcs: [...c.srcs], latest: c.latest }));

  // جنب‌وجوش کشورها در بازهٔ ۱۲ ساعت
  const heat = new Map<string, number>();
  for (const it of items) {
    for (const c of new Set([...detectCountries(it.title, it.summary), ...it.country.split('،').map(s => s.trim()).filter(s => s && s !== 'منطقه')])) {
      heat.set(c, (heat.get(c) || 0) + 1);
    }
  }
  const countryHeat = [...heat.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([c, n]) => ({ c, n }));

  return { trending, breaking, countryHeat, windowHours: 12, ts: Date.now() };
}

// ---------- کش هوش خبری — پس از هر سیکل زمان‌بند تازه می‌شود ----------
let cache: Intel | null = null;

export function refreshIntel(): Intel {
  cache = computeIntel();
  return cache;
}

export function getIntel(): Intel | null {
  return cache;
}

// تضمین محاسبهٔ اولین نتیجه در راه‌اندازی سرد
export function ensureIntel(): Intel {
  return cache || refreshIntel();
}
