// ============================================================
// هسته هوش خبری میز — همه الگوریتم‌ها کلاینت‌ساید روی سیم واقعی:
// ۱) دسته‌بندی موضوعی ۷گانه (es/pt/en)  ۲) خوشه‌بندی رویدادها (یک خبر، چند منبع)
// ۳) امتیاز اهمیت ۰-۱۰۰ برای قیف اولویت تحریریه
// هیچ نمره یا دسته‌ای ساختگی نیست؛ از تیتر و خلاصه واقعی استخراج می‌شود
// ============================================================
import { norm, parsed, detectCountries, type NewsItem } from '@/lib/news';

// ---- ۱) دسته‌بندی موضوعی ----
export const CATEGORIES: { key: string; fa: string; keys: string[] }[] = [
  {
    key: 'culture', fa: 'فرهنگ و میراث',
    keys: ['cultura', 'cultural', 'arte', 'musica', 'festival', 'cine', 'film', 'cinema', 'literatura', 'libro', 'museo', 'patrimonio', 'danza', 'teatro', 'carnaval', 'tradicion', 'lengua', 'idioma', 'bilingue', 'plurilinguismo', 'feria', 'exposicion', 'artista', 'escritor', 'poeta', 'samba', 'novela', 'language', 'heritage', 'translators', 'traduccion'],
  },
  {
    key: 'env', fa: 'محیط زیست و اقلیم',
    keys: ['clima', 'climatic', 'ambiente', 'ambiental', 'amazonia', 'amazon', 'deforestacion', 'desmatamento', 'sequia', 'seca', 'incendio', 'inundacion', 'enchente', 'el nino', 'la nina', 'biodiversidad', 'contaminacion', 'parque nacional', 'reserva', 'huracan', 'terremoto', 'sismo', 'calentamiento', 'emisiones', 'cop30', 'chuva', 'lluvia'],
  },
  {
    key: 'politics', fa: 'سیاست و دیپلماسی',
    keys: ['presidente', 'gobierno', 'congreso', 'congresso', 'eleccion', 'eleicoes', 'election', 'ministro', 'parlamento', 'senado', 'camara', 'diplomacia', 'cumbre', 'cupula', 'acuerdo', 'tratado', 'sancion', 'oposicion', 'partido', 'referendum', 'impeachment', 'constitucion', 'asamblea', 'embajada', 'embajador', 'golpe', 'renuncia', 'militar', 'ejercito', 'defensa', 'cese al fuego', 'alto el fuego', 'ceasefire', 'tregua', 'paro', 'congreso'],
  },
  {
    key: 'econ', fa: 'اقتصاد و تجارت',
    keys: ['economia', 'inflacion', 'inflacao', 'mercado', 'bolsa', 'pib', 'gdp', 'comercio', 'exportacion', 'petroleo', 'dolar', 'dollar', 'euro', 'banco', 'inversion', 'investimento', 'crecimiento', 'recesion', 'salario', 'arancel', 'tarifa', 'empleo', 'desempleo', 'agro', 'cosecha', 'soja', 'cafe', 'cobre', 'litio', 'fmi', 'deuda', 'mineria', 'energia', 'combustible', 'gas', 'empreendedor', 'empresas'],
  },
  {
    key: 'society', fa: 'جامعه و حقوق بشر',
    keys: ['derechos humanos', 'direitos humanos', 'migracion', 'migracao', 'migrante', 'refugiado', 'violencia', 'homicidio', 'asesinato', 'protesta', 'protesto', 'manifestacion', 'huelga', 'greve', 'prision', 'carcel', 'indigena', 'mujeres', 'genero', 'pobreza', 'favela', 'policia', 'represion', 'desaparecido', 'masacre', 'secuestro', 'trafico', 'desalojo', 'despejo', 'moradia', 'vivienda', 'comunidade', 'comunidad'],
  },
  {
    key: 'science', fa: 'علم و سلامت',
    keys: ['ciencia', 'cientifico', 'pesquisa', 'investigacion', 'universidad', 'estudio', 'tecnologia', 'digital', 'inteligencia artificial', 'satelite', 'espacio', 'nasa', 'vacuna', 'salud', 'hospital', 'dengue', 'epidemia', 'covid', 'medicina', 'enfermedad', 'muertos', 'heridos', 'rescate'],
  },
  {
    key: 'sport', fa: 'ورزش و گردشگری',
    keys: ['futbol', 'futebol', 'copa', 'olimpic', 'olimpiadas', 'turismo', 'turista', 'playa', 'hotel', 'mundial', 'liga', 'gol ', 'campeon', 'estadio', 'seleccion'],
  },
];
export const GENERAL_FA = 'عمومی';

export function classify(title: string, summary: string): string {
  const n = norm(`${title} ${summary}`);
  let best = { fa: GENERAL_FA, hits: 0 };
  for (const c of CATEGORIES) {
    let hits = 0;
    for (const k of c.keys) if (n.includes(k)) hits += 1;
    if (hits > best.hits) best = { fa: c.fa, hits };
  }
  return best.fa;
}

// ---- ۲) امتیاز اهمیت (۰-۱۰۰) — قیف اولویت تحریریه ----
const URGENT = ['urgente', 'breaking', 'ultimo minuto', 'exclusiva', 'ataque', 'muerto', 'muertos', 'mortes', 'killed', 'dead', 'crisis', 'colapso', 'emergencia', 'terremoto', 'alerta', 'grave', 'explosion', 'desaparecido', 'rescate'];

export function scoreItem(n: NewsItem): number {
  const t = parsed(n.pubDate);
  const ageH = t > 0 ? (Date.now() - t) / 3600e3 : 48;
  let s = ageH <= 1 ? 35 : ageH <= 3 ? 28 : ageH <= 6 ? 22 : ageH <= 12 ? 16 : ageH <= 24 ? 10 : 4;
  const cs = detectCountries(n.title, n.summary);
  const countryHits = cs.filter(c => c !== 'منطقه').length;
  s += countryHits >= 3 ? 20 : countryHits === 2 ? 16 : countryHits === 1 ? 10 : 0;
  if (countryHits === 0 && cs.length > 0) s += 6; // پوشش منطقه‌ای
  const text = norm(`${n.title} ${n.summary}`);
  s += Math.min(24, URGENT.filter(k => text.includes(k)).length * 12);
  if (n.summary && n.summary.length > 150) s += 6;
  if (classify(n.title, n.summary) === 'فرهنگ و میراث') s += 8; // مأموریت میز
  return Math.min(100, s);
}

// ---- ۳) خوشه‌بندی رویدادها — یک رخداد، چند منبع ----
const STOP_CLUSTER = new Set([
  'the', 'and', 'for', 'with', 'from', 'after', 'before', 'into', 'over', 'amid', 'what', 'this', 'that', 'have', 'will', 'would', 'could', 'says', 'said', 'report', 'reports', 'news', 'update', 'latest', 'live', 'video', 'watch', 'years', 'year', 'first', 'their', 'they', 'them', 'been', 'being', 'were', 'more', 'than', 'about', 'new',
  'que', 'del', 'los', 'las', 'una', 'por', 'para', 'con', 'como', 'pero', 'son', 'sus', 'este', 'esta', 'desde', 'entre', 'tras', 'sobre', 'anos', 'nuevo', 'nueva', 'presidente', 'gobierno', 'contra',
  'das', 'dos', 'uma', 'pelo', 'pela', 'mais', 'ainda', 'aqui', 'onde', 'quando', 'depois', 'antes', 'mundo', 'governo', 'sobre',
]);

export const tokensOf = (t: string): string[] =>
  norm(t).split(/[^a-zà-ÿ]+/).filter(w => w.length > 3 && !STOP_CLUSTER.has(w));

export interface StoryCluster {
  rep: NewsItem;
  members: NewsItem[];
  srcs: string[];
  langs: string[];
  countries: string[];
  latest: string;
  intensity: 'تک‌منبعی' | 'در حال رشد' | 'موج رسانه‌ای';
}

export function clusterStories(items: NewsItem[]): StoryCluster[] {
  const sorted = [...items].sort((a, b) => parsed(b.pubDate) - parsed(a.pubDate));
  const clusters: { rep: NewsItem; toks: Set<string>; members: NewsItem[] }[] = [];
  for (const it of sorted) {
    const tt = new Set(tokensOf(it.title));
    let placed = false;
    if (tt.size > 0) {
      for (const c of clusters) {
        const inter = [...tt].filter(w => c.toks.has(w)).length;
        const uni = new Set([...tt, ...c.toks]).size;
        const j = uni ? inter / uni : 0;
        const a = norm(c.rep.title), b = norm(it.title);
        const sub = (a.includes(b) || b.includes(a)) && Math.min(a.length, b.length) > 22;
        if (j >= 0.45 || sub) {
          c.members.push(it);
          tt.forEach(w => c.toks.add(w));
          placed = true;
          break;
        }
      }
    }
    if (!placed) clusters.push({ rep: it, toks: tt, members: [it] });
  }
  return clusters
    .map(c => {
      const srcs = [...new Set(c.members.map(m => m.src).filter(Boolean))] as string[];
      const langs = [...new Set(c.members.map(m => m.lang).filter(Boolean))] as string[];
      const countries = [...new Set(c.members.flatMap(m => detectCountries(m.title, m.summary)))];
      const latest = c.members.map(m => parsed(m.pubDate)).sort((a, b) => b - a)[0] ? c.members.slice().sort((a, b) => parsed(b.pubDate) - parsed(a.pubDate))[0].pubDate : c.rep.pubDate;
      return {
        rep: c.rep,
        members: c.members.slice().sort((a, b) => parsed(b.pubDate) - parsed(a.pubDate)),
        srcs, langs, countries, latest,
        intensity: srcs.length >= 4 ? 'موج رسانه‌ای' as const : srcs.length >= 2 ? 'در حال رشد' as const : 'تک‌منبعی' as const,
      };
    })
    .sort((x, y) => y.members.length - x.members.length || parsed(y.latest) - parsed(x.latest))
    .slice(0, 12);
}
