// service worker — offline shell for the Latam Desk app
// نسخهٔ ۹ — درس‌گرفته از خرابی واقعی: HTML کش‌محور یعنی بازدیدکنندهٔ قدیمی
// برای همیشه باندل کهنه می‌بیند و برنامه هرگز به‌روز نمی‌شود.
// راهبرد جدید:
//   • ناوبری (HTML): شبکه‌محور — همیشه تازه‌ترین صفحه؛ آفلاین ← پوستهٔ نهان
//   • /_next/static (فایل‌های هش‌دار): کش‌محور امن — تغییرناپذیرند
//   • /api/*: هرگز — دادهٔ زنده فقط از سرور (صف آفلاین در فروشگاه)
const CACHE = 'afagh-latam-v9';
const SHELL = ['/', '/docs/architecture.md', '/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon-512.png', '/icons/maskable-512.png', '/icons/apple-touch-180.png', '/icons/favicon-64.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return; // fonts & CDNs pass through
  if (url.pathname.startsWith('/api/')) return; // دادهٔ زنده هرگز از کش نمی‌آید

  // ناوبری — شبکه‌محور: تازه‌ترین HTML؛ آفلاین ← آخرین نسخهٔ نهان‌شده
  if (req.mode === 'navigate' || (req.headers.get('accept') || '').includes('text/html')) {
    e.respondWith(
      fetch(req).then(res => {
        if (res && res.status === 200 && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE).then(c => c.put(req, copy));
        }
        return res;
      }).catch(() => caches.match(req).then(h => h || caches.match('/')))
    );
    return;
  }

  // فایل‌های استاتیک هش‌دار — کش‌محور امن + به‌روزرسانی پس‌زمینه
  e.respondWith(
    caches.match(req).then(hit => {
      const fetched = fetch(req).then(res => {
        if (res && res.status === 200 && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE).then(c => c.put(req, copy));
        }
        return res;
      }).catch(() => hit);
      return hit || fetched;
    })
  );
});
