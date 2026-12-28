// ============================================================
// پشتیبان‌گیری خودکار پایگاه داده (v17 — «بقاء»)
//   • اسنپ‌شات تمیز و فشرده با VACUUM INTO — امن حتی در حین کار
//     (تراکنش باز را نمی‌پذیرد؛ نوشته‌های ما کوتاه و همگام‌اند)
//   • شبانه: قلاب در تیک زمان‌بند با دروازهٔ ۲۴ ساعت در meta —
//     سرور هر وقت بالا بیاید همان روزِ اولِ تیک، پشتیبان می‌گیرد
//   • دستی: از API ادمین (مدیر میز/مدیر واحد) یا دانلود فایل
//   • نگهداشت: ۱۴ نسخهٔ آخر — بقیه خودکار حذف
// بازگردانی سمت ادمین است (توقف سرویس → جایگزینی فایل) — در DEPLOY-FA.md
// ============================================================
import fs from 'node:fs';
import path from 'node:path';
import { db, auditLog } from './db';

const dir = process.env.DATA_DIR || path.join(process.cwd(), 'data');
export const BACKUP_DIR = path.join(dir, 'backups');
const RETAIN = 14;
const NIGHT_MS = 24 * 3600 * 1000;

const metaGet = (k: string): string | undefined => {
  const r = db.prepare(`SELECT v FROM meta WHERE k = ?`).get(k) as { v: string } | undefined;
  return r?.v;
};

function prune(): void {
  // بر اساس زمان واقعی مِتادیتا مرتب می‌کنیم نه نام رشته‌ای — پسوند
  // برخورد (‎-1‎) در sort رشته‌ای قبل از '.' می‌افتد و تازه‌ترین فایل
  // می‌توانست قربانی حذف شود (flake واقعی)
  const files = fs.readdirSync(BACKUP_DIR).filter(f => f.endsWith('.sqlite'))
    .map(f => ({ f, t: fs.statSync(path.join(BACKUP_DIR, f)).mtimeMs }))
    .sort((a, b) => b.t - a.t);
  for (const { f } of files.slice(RETAIN)) {
    try { fs.unlinkSync(path.join(BACKUP_DIR, f)); } catch { /* تیک بعدی */ }
  }
}

export interface BackupInfo { file: string; name: string; size: number }

export function backupNow(reason: string): BackupInfo {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const d = new Date();
  const base = `afagh-${d.toISOString().slice(0, 10)}-${d.toISOString().slice(11, 13)}${d.toISOString().slice(14, 16)}`;
  // محافظ برخورد نام: دو پشتیبان در یک میلی‌ثانیه ممکن نیست اما در
  // تست‌های پشت‌سرهم رخ می‌دهد — پسوند یکتا تا VACUUM INTO نترکد
  let name = `${base}${String(d.getMilliseconds()).padStart(3, '0')}.sqlite`;
  let n = 0;
  while (fs.existsSync(path.join(BACKUP_DIR, name)) && n < 100) {
    n++;
    name = `${base}${String(d.getMilliseconds()).padStart(3, '0')}-${n}.sqlite`;
  }
  const file = path.join(BACKUP_DIR, name);
  db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
  const size = fs.statSync(file).size;
  db.prepare(`INSERT INTO meta (k, v) VALUES ('last_backup_at', ?)
              ON CONFLICT(k) DO UPDATE SET v = excluded.v`).run(String(Date.now()));
  auditLog('سیستم', 'backup', '', name, `${reason} — ${Math.round(size / 1024)}KB`);
  prune();
  return { file, name, size };
}

export function lastBackupAt(): number {
  return Number(metaGet('last_backup_at') || 0);
}

export function maybeNightlyBackup(): { ran: boolean; name?: string; error?: string } {
  if (Date.now() - lastBackupAt() < NIGHT_MS) return { ran: false };
  try {
    const r = backupNow('شبانه');
    return { ran: true, name: r.name };
  } catch (e) {
    // شکست پشتیبان نباید تیک زمان‌بند را بیندازد — تیک بعدی دوباره تلاش می‌کند
    return { ran: false, error: e instanceof Error ? e.message : 'خطای نامشخص' };
  }
}

export function listBackups(): { name: string; size: number; created: number }[] {
  if (!fs.existsSync(BACKUP_DIR)) return [];
  return fs.readdirSync(BACKUP_DIR).filter(f => f.endsWith('.sqlite'))
    .sort().reverse()
    .map(f => {
      const st = fs.statSync(path.join(BACKUP_DIR, f));
      return { name: f, size: st.size, created: st.mtimeMs };
    });
}

// فقط نام‌های پشتیبان خودِ ما — ضد path traversal (پسوند برخورد هم مجاز)
export function isBackupName(name: string): boolean {
  return /^afagh-\d{4}-\d{2}-\d{2}-\d{7}(-\d{1,3})?\.sqlite$/.test(name);
}
