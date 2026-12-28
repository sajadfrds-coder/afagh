export type Row = Record<string, any> & { id: string };

export type BankKey =
  | 'countries' | 'people' | 'institutions' | 'topics' | 'calendar'
  | 'sources' | 'products' | 'partners' | 'budget'
  | 'projects' | 'events' | 'members' | 'publications'
  | 'kpis' | 'kpiStrategic' | 'kpiLogs' | 'plan90' | 'roadmap'
  | 'cases' | 'watchlist' | 'politicalActors' | 'monitors';

export interface PlanTask {
  title: string; unit?: string; output?: string; due?: string;
  state: number; completedOn?: string;
}
export interface PlanPhase { no: number; title: string; due?: string; tasks: PlanTask[]; }

// ---------- پست خارجی (v15) — پروفیل کارمند میدانی (سفارت/ستاد) ----------
// post در localStorage مستقل ذخیره می‌شود (تنظیم دستگاه است، نه دادهٔ میز که سرور مرجع آن است)
export interface PostProfile {
  name: string;      // نام نمایشی پست، مثل «مسکو»
  tz: string;        // منطقهٔ IANA، مثل Europe/Moscow
  notify: boolean;   // اعلان سیستم‌عامل وقتی تب در پس‌زمینه است
  sound: boolean;    // بوق کوتاه WebAudio
}

export interface KpiLog { id: string; kpiId: string; date: string; value: string; note?: string; }

export interface AppState {
  version: number;
  countries: Row[]; people: Row[]; institutions: Row[]; topics: Row[];
  calendar: Row[]; sources: Row[]; products: Row[]; partners: Row[];
  budget: Row[]; projects: Row[]; events: Row[]; members: Row[]; publications: Row[];
  kpis: Row[]; kpiStrategic: Row[];
  plan90: PlanPhase[]; roadmap: PlanPhase[];
  kpiLogs: KpiLog[];
  cases: Row[]; watchlist: Row[]; politicalActors: Row[]; monitors: Row[];
  role: number;
  memberName: string;
  theme: 'light' | 'dark';
  pins: string[];
}

export interface FieldDef {
  k: string; label: string;
  type?: 'text' | 'long' | 'date' | 'url' | 'num' | 'select' | 'check';
  options?: string[] | 'auto';
  card?: boolean;          // shown on card snippet
}

export interface BankDef {
  key: BankKey; title: string; icon: string; desc: string;
  titleKey: string;
  subKeys: string[];
  searchKeys: string[];
  filters: { k: string; label: string }[];
  fields: FieldDef[];
  detailGroups: { title: string; keys: string[] }[];
  statusKey?: string; statuses?: string[]; statusColors?: Record<string, string>;
  groupBy?: string; groupLabels?: string[];
  sortFn?: (a: Row, b: Row) => number;
  noCrud?: boolean;
}
