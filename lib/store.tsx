'use client';
import React, { createContext, useContext, useEffect, useMemo, useState, useCallback, useRef } from 'react';
import seedJson from '@/data/seed.json';
import type { AppState, BankKey, PlanTask, PostProfile } from './types';
import { useAuth } from './auth';
import { DEFAULT_POST } from './notify';

const STORE_KEY = 'afagh-latam-desk-v3';
const QUEUE_KEY = 'afagh-queue-v6';
// پست خارجی (v15) — تنظیم دستگاه در حافظهٔ مستقل؛ هم‌جنس seed نیست تا sync سرور رویش ننویسد
const POST_KEY = 'afagh-post-v1';

// ============================================================
// فروشگاه نسخهٔ ۶ — سرور مرجع حقیقت است، نه localStorage مرورگر
//   • بارگذاری از /api/workspace (با ETag) — localStorage فقط حافظهٔ نهان آفلاین
//   • هر تغییر: به‌روزرسانی خوش‌بینانه در UI + عملیات واقعی روی API سرور
//   • قطع ارتباط: عملیات در صف (afagh-queue-v6) می‌ماند و پس از اتصال، به ترتیب ارسال می‌شود
//   • نقش کاربر از نشست سرور می‌آید (useAuth) — دیگر قابل جعل در مرورگر نیست
//   • تغییر بانک‌ها توسط کاربران دیگر با رخداد latam-ws-change (SSE) همگام می‌شود
// ============================================================

// ---------- permissions (ماتریس؛ اعمال واقعی در سرور انجام می‌شود) ----------
// 0 مدیر میز | 1 مدیر واحد | 2 پژوهشگر | 3 عضو اجرایی | 4 همکار مهمان
// اوسینت: پژوهشگر ← پرونده‌های اطلاعاتی + واچ‌لیست؛ عضو اجرایی ← واچ‌لیست
// مرکز فرماندهی (v14): مانیتورهای هشدار (monitors) در سطح واچ‌لیست
const EDIT_MAP: Record<number, BankKey[] | 'all'> = {
  0: 'all',
  1: 'all',
  2: ['countries', 'people', 'institutions', 'topics', 'calendar', 'sources', 'products', 'partners', 'publications', 'cases', 'watchlist', 'politicalActors', 'monitors'],
  3: ['projects', 'events', 'members', 'publications', 'watchlist', 'monitors'],
  4: [],
};

export const canEdit = (role: number, bank?: BankKey): boolean => {
  const map = EDIT_MAP[role] ?? [];
  if (map === 'all') return true;
  if (!bank) return map.length > 0;
  return map.includes(bank);
};

export const canDelete = (role: number) => role <= 1;

// ---------- بانک‌های کارگاه — هماهنگ با lib/server/workspace.ts ----------
const ROW_BANKS: BankKey[] = [
  'countries', 'people', 'institutions', 'topics', 'calendar', 'sources',
  'products', 'partners', 'budget', 'projects', 'events', 'members', 'publications',
];
// sync از سرور: همهٔ بانک‌های رکوردی — cases/watchlist در v11 جا مانده بودند،
// politicalActors (v13) و monitors (v14 مرکز فرماندهی) از روز اول همگام‌اند
const SERVER_BANKS: string[] = [...ROW_BANKS, 'kpis', 'kpiStrategic', 'kpiLogs', 'plan90', 'roadmap', 'cases', 'watchlist', 'politicalActors', 'monitors'];

// ---------- seed ----------
const initialState = (): AppState => {
  const s = seedJson as unknown as AppState;
  return { ...s, kpiLogs: [], role: 4, memberName: '', theme: 'light', pins: [] };
};

type Action =
  | { t: 'update'; bank: BankKey; id: string; patch: Record<string, any> }
  | { t: 'add'; bank: BankKey; row: Record<string, any> }
  | { t: 'remove'; bank: BankKey; id: string }
  | { t: 'task'; plan: 'plan90' | 'roadmap'; pi: number; ti: number; patch: Partial<PlanTask> }
  | { t: 'role'; role: number }
  | { t: 'name'; name: string }
  | { t: 'theme' }
  | { t: 'pin'; key: string }
  | { t: 'kpiAdd'; log: { kpiId: string; date: string; value: string; note?: string } }
  | { t: 'kpiRemove'; id: string }
  | { t: 'reset' }
  | { t: 'import'; state: AppState };

function reducer(state: AppState, a: Action): AppState {
  switch (a.t) {
    case 'update':
      return { ...state, [a.bank]: (state as any)[a.bank].map((r: any) => r.id === a.id ? { ...r, ...a.patch, updatedAt: todayIso() } : r) };
    case 'add': {
      const row = { ...a.row, id: a.row.id || uid(), updatedAt: todayIso() };
      return { ...state, [a.bank]: [...(state as any)[a.bank], row] };
    }
    case 'remove':
      return { ...state, [a.bank]: (state as any)[a.bank].filter((r: any) => r.id !== a.id) };
    case 'task': {
      const plan = state[a.plan].map((p, i) => {
        if (i !== a.pi) return p;
        const tasks = p.tasks.map((t, j) => j === a.ti ? { ...t, ...a.patch } : t);
        return { ...p, tasks };
      });
      return { ...state, [a.plan]: plan };
    }
    case 'role': return { ...state, role: a.role };
    case 'name': return { ...state, memberName: a.name };
    case 'theme': return { ...state, theme: state.theme === 'dark' ? 'light' : 'dark' };
    case 'pin': {
      const has = state.pins.includes(a.key);
      return { ...state, pins: has ? state.pins.filter(k => k !== a.key) : [...state.pins, a.key] };
    }
    case 'kpiAdd':
      return { ...state, kpiLogs: [{ ...a.log, id: uid() }, ...state.kpiLogs] };
    case 'kpiRemove':
      return { ...state, kpiLogs: state.kpiLogs.filter(l => l.id !== a.id) };
    case 'reset': return initialState();
    case 'import': return { ...a.state, pins: Array.isArray(a.state.pins) ? a.state.pins : [] };
    default: return state;
  }
}

function todayIso() { return new Date().toISOString().slice(0, 10); }
function uid() { return 'x' + Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4); }

// ---------- صف عملیات آفلاین ----------
interface QueuedOp { kind: 'add' | 'update' | 'remove' | 'task' | 'kpiAdd' | 'kpiRemove' | 'reset' | 'import'; payload: Record<string, any>; }

const readQueue = (): QueuedOp[] => {
  if (typeof window === 'undefined') return [];
  try { return JSON.parse(window.localStorage.getItem(QUEUE_KEY) || '[]') as QueuedOp[]; } catch { return []; }
};
const writeQueue = (q: QueuedOp[]) => {
  if (typeof window === 'undefined') return;
  try { window.localStorage.setItem(QUEUE_KEY, JSON.stringify(q.slice(-200))); } catch { /* پر */ }
};

// اجرای یک عملیات روی API سرور
async function serverOp(op: QueuedOp): Promise<boolean> {
  try {
    let res: Response;
    const jsonHeaders = { 'Content-Type': 'application/json' };
    switch (op.kind) {
      case 'add':
        res = await fetch(`/api/workspace/${op.payload.bank}`, { method: 'POST', headers: jsonHeaders, body: JSON.stringify(op.payload.row) });
        break;
      case 'update':
        res = await fetch(`/api/workspace/${op.payload.bank}/${encodeURIComponent(op.payload.id)}`, { method: 'PATCH', headers: jsonHeaders, body: JSON.stringify(op.payload.patch) });
        break;
      case 'remove':
        res = await fetch(`/api/workspace/${op.payload.bank}/${encodeURIComponent(op.payload.id)}`, { method: 'DELETE' });
        break;
      case 'task':
        res = await fetch(`/api/workspace/${op.payload.plan}`, { method: 'PATCH', headers: jsonHeaders, body: JSON.stringify({ no: op.payload.no, ti: op.payload.ti, patch: op.payload.patch }) });
        break;
      case 'kpiAdd':
        res = await fetch('/api/workspace/kpiLogs', { method: 'POST', headers: jsonHeaders, body: JSON.stringify(op.payload.log) });
        break;
      case 'kpiRemove':
        res = await fetch(`/api/workspace/kpiLogs/${encodeURIComponent(op.payload.id)}`, { method: 'DELETE' });
        break;
      case 'reset':
        res = await fetch('/api/workspace', { method: 'POST', headers: jsonHeaders, body: JSON.stringify({ action: 'reset' }) });
        break;
      case 'import':
        res = await fetch('/api/workspace', { method: 'POST', headers: jsonHeaders, body: JSON.stringify({ action: 'import', banks: op.payload.banks }) });
        break;
      default:
        return true;
    }
    if (res.status === 401 || res.status === 403) {
      // مجوز ندارد — این عملیات سرنوشتی ندارد؛ با پیام روشن رد می‌شود
      window.dispatchEvent(new CustomEvent('latam-auth-denied', { detail: await res.json().catch(() => ({ error: 'مجوز ندارد' })) }));
      return true; // از صف حذف شود (تکرار بی‌فایده است)
    }
    if (res.status === 400 || res.status === 404) {
      // خطای دائمی (رکورد/بانک ناموجود) — تکرار در صف بی‌فایده است؛ اعلام و حذف
      window.dispatchEvent(new CustomEvent('latam-auth-denied', { detail: await res.json().catch(() => ({ error: `سرور این عملیات را رد کرد (کد ${res.status})` })) }));
      return true; // از صف حذف شود
    }
    return res.ok;
  } catch {
    return false; // شبکه — در صف می‌ماند
  }
}

interface Ctx {
  state: AppState;
  meta: typeof seedJson['meta'];
  dispatch: React.Dispatch<Action>;
  reset: () => void;
  synced: boolean;      // سرور مرجع است و داده از آن آمده
  offline: boolean;     // سرور در دسترس نیست — حالت حافظهٔ نهان + صف
  pendingOps: number;   // تعداد عملیات در انتظار ارسال
  sync: () => Promise<void>;
  post: PostProfile;             // پست خارجی v15 — پروفیل دستگاه (tz/اعلان/صدا)
  setPost: (p: Partial<PostProfile>) => void;
}
const StoreCtx = createContext<Ctx | null>(null);

export function StoreProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  // رندر اولیه همیشه از seed — تا SSR با رندر اول کلاینت یکسان بماند (بدون خطای hydration)
  const [state, setState] = useState<AppState>(initialState);
  const [hydrated, setHydrated] = useState(false);
  const [synced, setSynced] = useState(false);
  const [offline, setOffline] = useState(false);
  const [pendingOps, setPendingOps] = useState(0);
  // پست خارجی (v15): پیش‌فرض ستاد — پس از نخستین رندر از localStorage خوانده می‌شود
  const [post, setPostState] = useState<PostProfile>(DEFAULT_POST);
  const postRef = useRef(post);
  postRef.current = post;
  const stateRef = useRef(state);
  stateRef.current = state;

  // بارگذاری پروفیل پست از حافظهٔ مستقل — همان الگوی hydration فروشگاه
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(POST_KEY);
      if (raw) {
        const p = JSON.parse(raw) as Partial<PostProfile>;
        setPostState({
          name: p.name || DEFAULT_POST.name,
          tz: p.tz || DEFAULT_POST.tz,
          notify: !!p.notify, sound: !!p.sound,
        });
      }
    } catch { /* تنظیمات دستگاه در دسترس نیست — پیش‌فرض ستاد */ }
  }, []);

  const setPost = useCallback((p: Partial<PostProfile>) => {
    setPostState(prev => {
      const next = { ...prev, ...p };
      try { window.localStorage.setItem(POST_KEY, JSON.stringify(next)); } catch { /* پر */ }
      return next;
    });
  }, []);

  // ---------- بارگذاری آفلاین از حافظهٔ نهان (فقط کلاینت، پس از نخستین رندر) ----------
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(STORE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.version === 3) {
          if (parsed.theme !== 'dark') parsed.theme = 'light';
          if (!Array.isArray(parsed.pins)) parsed.pins = [];
          setState(parsed as AppState);
        }
      }
    } catch { /* fallthrough */ }
    setHydrated(true);
    setPendingOps(readQueue().length);
  }, []);

  // ---------- نقش از نشست سرور ----------
  useEffect(() => {
    setState(s => s.role === (user ? user.role : 4) ? s : { ...s, role: user ? user.role : 4 });
  }, [user]);

  // ---------- همگام‌سازی با سرور ----------
  const sync = useCallback(async () => {
    try {
      const res = await fetch('/api/workspace', { cache: 'no-store' });
      if (!res.ok) throw new Error('پاسخ سرور نامعتبر');
      const j = await res.json();
      if (j.error || !j.banks) throw new Error('کارگاه سرور در دسترس نیست');
      const b = j.banks as Record<string, unknown[]>;
      const cur = stateRef.current;
      setState(s => ({
        ...s,
        ...Object.fromEntries(SERVER_BANKS.map(k => [k, (b[k] as unknown[]) || (s as any)[k]])),
        version: 3,
      }));
      setSynced(true);
      setOffline(false);
      // حافظهٔ نهان آفلاین هم به‌روز شود
      try { window.localStorage.setItem(STORE_KEY, JSON.stringify({ ...stateRef.current })); } catch { /* پر */ }
      void cur;
      // پس از بازگشت اتصال، صف عملیات معوق را روان کن
      void flushQueue();
    } catch {
      setOffline(true);
      setSynced(prev => prev); // وضع قبلی حفظ شود
    }
  }, []);

  const flushQueue = useCallback(async () => {
    const q = readQueue();
    if (q.length === 0) return;
    const remain: QueuedOp[] = [];
    for (const op of q) {
      const ok = await serverOp(op);
      if (!ok) remain.push(op);
    }
    writeQueue(remain);
    setPendingOps(remain.length);
    if (remain.length < q.length) void sync();
  }, [sync]);

  // نخستین همگام‌سازی + بازگشت شبکه + تکت وضعیت دوره‌ای (تا نشانگر «متصل/آفلاین» صادق بماند)
  useEffect(() => {
    if (!hydrated) return;
    void sync();
    const onOnline = () => void sync();
    const iv = setInterval(() => {
      void flushQueue();       // اگر صفی هست ارسال شود
      void sync();             // تکت وضعیت — آفلاین/متصل واقعی نشان داده شود
    }, 30_000);
    window.addEventListener('online', onOnline);
    return () => { window.removeEventListener('online', onOnline); clearInterval(iv); };
  }, [hydrated, sync, flushQueue]);

  // ---------- همگام‌سازی زندهٔ تغییرات کاربران دیگر (SSE → latam-ws-change) ----------
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onWsChange = (e: Event) => {
      const d = (e as CustomEvent).detail || {};
      if (user && d.by === user.name) return; // تغییر خودمان — خوش‌بینانه اعمال شده
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void sync(), 800); // ضدلرزش: چند رخداد پشت‌سرهم یک همگام‌سازی
    };
    window.addEventListener('latam-ws-change', onWsChange);
    return () => { window.removeEventListener('latam-ws-change', onWsChange); if (timer) clearTimeout(timer); };
  }, [sync, user]);

  // ---------- ذخیرهٔ محلی (حافظهٔ نهان آفلاین) ----------
  useEffect(() => {
    if (!hydrated) return;
    try { window.localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch { /* quota */ }
  }, [state, hydrated]);

  // ---------- اعمال تغییر + عملیات سرور + صف آفلاین ----------
  const enqueue = useCallback((op: QueuedOp) => {
    const q = readQueue();
    q.push(op);
    writeQueue(q);
    setPendingOps(q.length);
    void (async () => {
      // اگر سرور در دسترس است فوراً ارسال کن؛ وگرنه در صف می‌ماند
      const ok = await serverOp(op);
      if (!ok) return; // آفلاین — بعداً flushQueue می‌فرستد
      const rest = readQueue().filter(x => x !== op && !(x.kind === op.kind && JSON.stringify(x.payload) === JSON.stringify(op.payload)));
      writeQueue(rest);
      setPendingOps(rest.length);
    })();
  }, []);

  const dispatch = useCallback((a: Action) => {
    setState(s => reducer(s, a));
    // عملیات سمت سرور — فقط برای بانک‌های واقعی؛ role/name/theme/pin محلی‌اند
    switch (a.t) {
      case 'add':
        enqueue({ kind: 'add', payload: { bank: a.bank, row: a.row } });
        break;
      case 'update':
        enqueue({ kind: 'update', payload: { bank: a.bank, id: a.id, patch: a.patch } });
        break;
      case 'remove':
        enqueue({ kind: 'remove', payload: { bank: a.bank, id: a.id } });
        break;
      case 'task': {
        const phases = stateRef.current[a.plan];
        const no = phases[a.pi]?.no ?? (a.pi + 1);
        enqueue({ kind: 'task', payload: { plan: a.plan, no, ti: a.ti, patch: a.patch } });
        break;
      }
      case 'kpiAdd':
        enqueue({ kind: 'kpiAdd', payload: { log: a.log } });
        break;
      case 'kpiRemove':
        enqueue({ kind: 'kpiRemove', payload: { id: a.id } });
        break;
      case 'reset':
        enqueue({ kind: 'reset', payload: {} });
        break;
      case 'import': {
        const banks: Record<string, unknown> = {};
        for (const k of SERVER_BANKS) banks[k] = (a.state as any)[k];
        enqueue({ kind: 'import', payload: { banks } });
        break;
      }
      default:
        break;
    }
  }, [enqueue]);

  const reset = useCallback(() => dispatch({ t: 'reset' }), [dispatch]);
  const value = useMemo(() => ({ state, meta: seedJson.meta, dispatch, reset, synced, offline, pendingOps, sync, post, setPost }),
    [state, dispatch, reset, synced, offline, pendingOps, sync, post, setPost]);
  return <StoreCtx.Provider value={value}>{children}</StoreCtx.Provider>;
}

export function useStore() {
  const ctx = useContext(StoreCtx);
  if (!ctx) throw new Error('useStore outside provider');
  return ctx;
}
