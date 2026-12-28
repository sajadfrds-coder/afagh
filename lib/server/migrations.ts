// ============================================================
// مهاجرت‌های نسخه‌دار پایگاه — هر مهاجرت فقط یک‌بار (فلگ در meta)
// الگو: مثل ensureSeed — «مهاجرت یک‌بار روی پایگاه، نه دوباره‌کاری هر boot».
// 001 — شواهد ساخت‌یافته (evidence v2):
//   هر پروندهٔ cases با evidence متنی قدیمی به EvidenceEntry[] تبدیل می‌شود
//   با پارس سطر‌به‌سطرِ lib/evidence.ts. سطرهای نامفهوم عیناً در summary
//   حفظ می‌شوند — هیچ داده‌ای گم نمی‌شود. updated_at دست نمی‌خورد
//   (مهاجرت، ویرایش تحلیلی نیست) ولی در audit ثبت و rev بالا می‌رود.
// ============================================================
import { db, bumpRev, auditLog } from './db';
import { normalizeEvidence } from '@/lib/evidence';

export const EVIDENCE_V2_KEY = 'evidence_v2';

export interface MigrationResult { changed: number; skipped?: boolean; }

export function migrateEvidenceV2(): MigrationResult {
  const done = db.prepare(`SELECT v FROM meta WHERE k = ?`).get(EVIDENCE_V2_KEY);
  if (done) return { changed: 0, skipped: true };

  const rows = db.prepare(`SELECT id, doc FROM records WHERE bank = 'cases' AND deleted = 0`)
    .all() as { id: string; doc: string }[];
  const upd = db.prepare(`UPDATE records SET doc = ? WHERE bank = 'cases' AND id = ?`);

  let changed = 0;
  db.exec('BEGIN');
  try {
    for (const r of rows) {
      let doc: Record<string, unknown>;
      try { doc = JSON.parse(r.doc) as Record<string, unknown>; } catch { continue; }
      const before = doc.evidence;
      const after = normalizeEvidence(before);
      // آرایهٔ از قبل نرمال — بازنویسی نکن (اجرای مجدد سبک می‌ماند)
      if (Array.isArray(before) && JSON.stringify(after) === JSON.stringify(before)) continue;
      if (after.length === 0 && (before === undefined || before === null || String(before).trim() === '')) continue;
      doc.evidence = after;
      upd.run(JSON.stringify(doc), r.id);
      changed++;
    }
    db.prepare(`INSERT INTO meta (k, v) VALUES (?, '1')
                ON CONFLICT(k) DO UPDATE SET v = excluded.v`).run(EVIDENCE_V2_KEY);
    if (changed > 0) bumpRev();
    auditLog('سیستم', 'migrate_evidence_v2', 'cases', '',
      changed > 0 ? `${changed} پرونده به شواهد ساخت‌یافته منتقل شد` : 'مهاجرت بدون تغییر اجرا شد');
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  return { changed };
}

// زنجیرهٔ مهاجرت‌ها — آینده: 002، 003 … به همین ترتیب
export function runMigrations(): void {
  migrateEvidenceV2();
}
