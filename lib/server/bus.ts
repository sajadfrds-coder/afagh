// ============================================================
// گذرگاه رخداد درون‌فرآیندی — ستون فقرات «در لحظه» بک‌اند
// زمان‌بند پس‌زمینه (scheduler) رخدادها را منتشر می‌کند و
// مسیر /api/stream (SSE) آن‌ها را به همهٔ کلاینت‌های متصل می‌فرستد.
// ============================================================
export interface BusEvent { type: 'hello' | 'news' | 'breaking' | 'health' | 'workspace' | 'alerts'; data: unknown; }

type Listener = (e: BusEvent) => void;
const listeners = new Set<Listener>();

export function subscribe(fn: Listener): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

export function emit(type: BusEvent['type'], data: unknown): void {
  for (const fn of listeners) {
    try { fn({ type, data }); } catch { /* شنوندهٔ خراب دیگر را متوقف نمی‌کند */ }
  }
}

export function subCount(): number {
  return listeners.size;
}
