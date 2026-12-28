// decode-assets.js — بازسازی assetهای باینری/داده از منابع متنی مخزن
// - فونت‌ها: از پکیج npm vazirmatn (بدون باینری در مخزن)
// - آیکون‌ها: از assets.b64/icons/*.png.b64
// - داده‌های seed/workspace: از data/*.json.gz.b64 — فقط اگر فایل واقعی وجود نداشته باشد
//   (تا دادهٔ runtime دست‌نخورده بماند)
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const root = __dirname + '/..';
let ok = 0, fail = 0;
const log = (msg) => console.log('decode-assets:', msg);

function step(name, fn) {
  try { fn(); ok++; } catch (e) { fail++; console.error('decode-assets FAILED:', name, e.message); }
}

// 1) فونت‌ها از پکیج vazirmatn
step('fonts', () => {
  const src = path.join(root, 'node_modules/vazirmatn/fonts/webfonts');
  const out = path.join(root, 'public/fonts');
  fs.mkdirSync(out, { recursive: true });
  for (const f of fs.readdirSync(src)) {
    if (f.endsWith('.woff2')) fs.copyFileSync(path.join(src, f), path.join(out, f));
  }
  log('fonts OK from npm vazirmatn');
});

// 2) آیکون‌ها از b64
step('icons', () => {
  const src = path.join(root, 'assets.b64/icons');
  const out = path.join(root, 'public/icons');
  fs.mkdirSync(out, { recursive: true });
  if (!fs.existsSync(src)) { log('icons src missing, skipped'); return; }
  for (const f of fs.readdirSync(src)) {
    if (!f.endsWith('.png.b64')) continue;
    const b64 = fs.readFileSync(path.join(src, f), 'utf8').replace(/\s+/g, '');
    fs.writeFileSync(path.join(out, f.replace(/\.b64$/, '')), Buffer.from(b64, 'base64'));
  }
  log('icons OK');
});

// 3) داده‌ها از gz.b64 — فقط اگر موجود نیستند
step('data', () => {
  const pairs = [
    { src: 'data/seed.json.gz.b64', out: 'data/seed.json' },
    { src: 'data/workspace.json.gz.b64', out: 'data/workspace.json' },
  ];
  for (const p of pairs) {
    const srcPath = path.join(root, p.src);
    const outPath = path.join(root, p.out);
    if (!fs.existsSync(srcPath)) { log(p.src + ' missing, skipped'); continue; }
    if (fs.existsSync(outPath)) { log(p.out + ' exists, kept'); continue; }
    const gz = Buffer.from(fs.readFileSync(srcPath, 'utf8').replace(/\s+/g, ''), 'base64');
    fs.writeFileSync(outPath, zlib.gunzipSync(gz));
  }
  log('data OK (missing-only)');
});

console.log(`decode-assets: ${ok} groups OK, ${fail} failed`);
if (fail > 0) process.exitCode = 1;
