// ثبت‌نام محیط اجرا — Next.js instrumentation
// زنجیرهٔ پس‌زمینهٔ سرور را در فرآیند Node راه می‌اندازد:
// زمان‌بند RSS، انتقال seed، ساخت کاربران و هوش خبری.
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { startScheduler } = await import('./lib/server/scheduler');
    startScheduler();
  }
}
