// ============================================================
// زمان‌بند پس‌زمینهٔ سرور — قلب «در لحظه»
// قبلاً فقط وقتی مرورگر باز بود و رفرش می‌زد داده تازه می‌شد؛
// حالا خود سرور به‌صورت مستقل هر ۶۰ ثانیه:
//   ۱) منابع RSS را با دروازهٔ ۹۰ ثانیه نظرسنجی می‌کند (GET شرطی)
//   ۲) اگر خبر تازه آمده باشد، رخداد news را به گذرگاه می‌فرستد
//   ۳) هوش خبری (واژهٔ داغ / فوری / حرارت کشورها) را بازمی‌سازد
//   ۴) خوشهٔ خبر فوری تازه را با رخداد breaking اعلام می‌کند
//   ۵) کارگاه workspace و کاربران را در راه‌اندازی سرد آماده می‌کند
// ============================================================
import { FEEDS, refreshAll, ensurePopulated } from './feeds';
import { queryItems } from './db';
import { ensureUsers } from './auth';
import { ensureSeed } from './workspace';
import { emit, subCount } from './bus';
import { refreshIntel } from './intel';
import { processArchiveQueue } from './archive';
import { maybeRunSanctionsBatch } from './sanctions';
import { runWatchChecks } from './alerts';
import { dbMaintenance } from './db';
import { maybeNightlyBackup } from './backup';

const TICK_MS = 60 * 1000;
const g = globalThis as typeof globalThis & { __afaghScheduler?: boolean; __afaghIntel?: string[] };

export function startScheduler(): void {
  if (g.__afaghScheduler) return;   // محافظ در برابر اجرای دوباره (HMR / hot reload)
  g.__afaghScheduler = true;
  g.__afaghIntel = [];

  const kick = async (label: string) => {
    try {
      ensureSeed();
      ensureUsers();
      await ensurePopulated();       // پر کردن مخزن در راه‌اندازی سرد
      refreshIntel();
      void processArchiveQueue();    // کارهای آرشیو ناتمام از اجرای قبلی
      // بچ تحریم (ریسک سیاسی v13): اگر فهرست‌ها کهنه‌تر از ۲۰ ساعت باشند
      // در راه‌اندازی سرد/تغییر کد اجرا می‌شود؛ خطاها مسکت — تیک بعدی
      void maybeRunSanctionsBatch(20);
    } catch { /* خطای راه‌اندازی سرد در تیک بعدی تلاش می‌شود */ }
  };

  const tick = async () => {
    // نگهداری دوره‌ای — پالایش audit/sessions/archive/alerts (سبک، هر تیک)
    try { dbMaintenance(); } catch { /* تیک بعدی */ }
    // پشتیبان شبانه (v17) — دروازهٔ ۲۴ ساعته در meta؛ تیکِ اولِ هر روز اجرا می‌شود
    try { maybeNightlyBackup(); } catch { /* تیک بعدی */ }
    // صف آرشیو — خارج از مسیر درخواست؛ شکستش بقیهٔ تیک را نمی‌شکند
    try { void processArchiveQueue(); } catch { /* تیک بعدی */ }
    // بچ تحریم شبانه — فقط وقتی فهرست‌ها کهنه‌اند (چک هر تیک ~ یک SELECT)
    try {
      const batch = await maybeRunSanctionsBatch(20);
      if (batch && batch.ran && !batch.error) {
        // مانیتورهای تحریم → هشدار؛ فوری‌ها با شدت به پست‌های خارجی اعلان می‌شوند (v15)
        const checks = runWatchChecks('سیستم');
        if (checks.created > 0) {
          emit('alerts', {
            unread: 0, when: Date.now(), by: 'زمان‌بند',
            severity: checks.high > 0 ? 'high' : undefined,
            title: checks.latestHigh,
          });
        }
      }
    } catch { /* تیک بعدی */ }
    try {
      const summary = await refreshAll(false);   // دروازهٔ فاصلهٔ هر منبع داخل خودش است
      const intel = refreshIntel();

      // رخداد سلامت — فقط وقتی شنونده‌ای هست
      if (subCount() > 0 && (summary.added > 0 || summary.failed.length > 0)) {
        emit('health', {
          added: summary.added,
          failed: summary.failed,
          dbCount: summary.dbCount,
          when: summary.when,
        });
      }

      // رخداد خبر تازه + اعلام خوشهٔ فوری تازه
      if (subCount() > 0 && summary.added > 0) {
        const latest = queryItems({ limit: 5 }).map(i => ({
          title: i.title, src: FEEDS[i.src]?.label || i.src, pub: i.pub,
        }));
        emit('news', { added: summary.added, dbCount: summary.dbCount, latest, when: summary.when });
      }

      const newBreaking = intel.breaking.filter(b => !(g.__afaghIntel || []).includes(b.t));
      if (subCount() > 0 && newBreaking.length > 0) {
        emit('breaking', { clusters: newBreaking.slice(0, 3) });
      }
      g.__afaghIntel = intel.breaking.map(b => b.t);
    } catch { /* سیکل بعدی تلاش می‌کند */ }
  };

  // آغاز: راه‌اندازی سرد، سپس حلقهٔ مستقل ۶۰ ثانیه‌ای
  void kick('boot');
  setInterval(() => void tick(), TICK_MS);
  void tick();
}
