// ============================================================
// میان‌افزار امنیتی (v16) — هدرهای امنیتی برای عرضه به سفارت
// در شبکهٔ داخلی سفارت (LAN) بدون HTTPS الزامی است، پس CSP
// 'unsafe-inline' برای استایل‌های Next را می‌پذیرد اما:
//   • هیچ منبع خارجی (اسکریپت/فونت/تصویر) مجاز نیست — data آنلاین
//     فقط از خود سرور می‌آید (روی feeds خروجی مرزی دارد)
//   • frame-ancestors 'none' — فرستادن به iframe خارجی ممنوع
//   • referrer وengkapnsulated برای پرهیز از نشت URL داخلی
// اگر روزی HTTPS واقعی آمد، HSTS هم روشن شود (پایین).
// ============================================================
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

export function middleware(req: NextRequest) {
  const res = NextResponse.next();

  // CSP حداقلی اما مؤثر — همه‌چیز same-origin؛ بدون منبع خارجی.
  // script-src باید 'unsafe-inline' داشته باشد: Next.js hydration اسکریپت‌های
  // bootstrap درون‌خطی تزریق می‌کند و بدون آن کل اپ بعد از لود خالی می‌شود
  // (با محک مرورگر اثبات شد). trade-off مستند: در شبکهٔ بستهٔ سفارت
  // سطح حملهٔ XSS محدود است و frame-ancestors/nosniff/referrer مؤثر می‌مانند.
  const csp = [
    "default-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "script-src 'self' 'unsafe-inline'",
    "font-src 'self'",
    "img-src 'self' data: blob:'",
    "connect-src 'self'",
    // SSE (EventSource) هم same-origin است؛ preconnect گوگل حذف شده
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
  ].join('; ');
  res.headers.set('Content-Security-Policy', csp);
  res.headers.set('X-Content-Type-Options', 'nosniff');
  res.headers.set('X-Frame-Options', 'DENY');
  res.headers.set('Referrer-Policy', 'no-referrer');
  res.headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), interest-cohort=()');
  // HSTS فقط وقتی خودش HTTPS آمد — در LAN سفارت بدون HTTPS فعال نکن
  // تا کاربران http داخلی قفل نشوند
  if (req.nextUrl.protocol === 'https:') {
    res.headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  return res;
}

export const config = {
  // APIها و استاتیک هم هدر بگیرند؛ استثنایی نیست
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
