// ============================================================
// کارگاه ماندگار سمت سرور — نسخهٔ ۶ بک‌اند
// قبلاً همهٔ بانک‌ها فقط در localStorage مرورگر بودند؛ حالا:
//   • همهٔ ۱۷ بانک در SQLite (records) ذخیره می‌شوند
//   • seed یک‌بار به‌صورت انتقالی (migration) وارد پایگاه می‌شود
//   • هر تغییر: بازبینی (rev) + ثبت در audit + رویداد زنده به SSE
//   • حذف‌ها نرم‌اند (deleted=1) تا دفتر رخداد کامل بماند
// ============================================================
import { db, bumpRev, getRev, auditLog } from './db';
import seedJson from '@/data/seed.json';
import { runMigrations } from './migrations';
import { initReviewFields, guardApprovedEdit, isReviewBank, GuardError, type ReviewHistoryItem } from './review';

// بانک‌های رکوردی + بانک‌های سند (plans) + گزارش KPI
// نسخهٔ اوسینت: + پرونده‌های اطلاعاتی (cases) + واژه‌های پایش (watchlist)
// نسخهٔ ریسک سیاسی (v13): + بازیگران سیاسی (politicalActors)
// نسخهٔ مرکز فرماندهی (v14): + مانیتورهای هشدار (monitors)
export const ROW_BANKS = [
  'countries', 'people', 'institutions', 'topics', 'calendar', 'sources',
  'products', 'partners', 'budget', 'projects', 'events', 'members', 'publications',
  'kpis', 'kpiStrategic', 'kpiLogs', 'cases', 'watchlist', 'politicalActors', 'monitors',
] as const;
export const PLAN_BANKS = ['plan90', 'roadmap'];
export const ALL_BANKS = [...ROW_BANKS, ...PLAN_BANKS] as string[];

type SeedJson = {
  version: number;
  meta: { memberRoles: string[] };
  members: { id: string; name: string; role: string }[];
} & Record<string, unknown>;

const S = seedJson as unknown as SeedJson;

// ---------- انتقال seed به پایگاه — ایمن به اجرای مجدد و ارتقای نسخه ----------
// هر بانکی که در پایگاه هیچ ردیفی ندارد (حتی حذف‌نرم‌شده) از seed پر می‌شود؛
// بانک‌های دارای داده هرگز دست نمی‌خورند — ارتقای پایگاه‌های قدیمی (مثلاً نسخهٔ ۶)
// با نسخهٔ جدید بدون از دست رفتن دادهٔ کاربر کار می‌کند.
export function ensureSeed(): void {
  const now = Date.now();
  const ins = db.prepare(`INSERT OR REPLACE INTO records (bank, id, doc, updated_at, updated_by, deleted)
                          VALUES (?, ?, ?, ?, 'seed', 0)`);
  const seeded: string[] = [];
  db.exec('BEGIN');
  try {
    for (const bank of ROW_BANKS) {
      const n = (db.prepare(`SELECT COUNT(*) AS n FROM records WHERE bank = ?`).get(bank) as { n: number }).n;
      if (n > 0) continue;
      const rows = (S as Record<string, unknown>)[bank];
      if (!Array.isArray(rows)) continue;
      for (const r of rows as { id?: string; review?: string }[]) {
        const id = r.id || 'seed-' + bank + '-' + Math.random().toString(36).slice(2, 9);
        // seed = دادهٔ مرجع میز است که مدیر قبلاً تأییدش کرده؛ رکورد تازهٔ کاربر برخلاف آن «پیش‌نویس» می‌آید
        const seeded = isReviewBank(bank) && !r.review
          ? { review: 'تأییدشده', reviewHistory: [{ s: 'تأییدشده', by: 'seed', at: now }] as ReviewHistoryItem[] }
          : {};
        ins.run(bank, id, JSON.stringify({ ...r, ...seeded }), now);
      }
      seeded.push(bank);
    }
    for (const bank of PLAN_BANKS) {
      const cur = db.prepare(`SELECT id FROM records WHERE bank = ? AND id = 'plan'`).get(bank);
      if (cur) continue;
      const rows = (S as Record<string, unknown>)[bank];
      if (Array.isArray(rows)) { ins.run(bank, 'plan', JSON.stringify(rows), now); seeded.push(bank); }
    }
    if (seeded.length > 0) {
      if (getRev() === 0) bumpRev();
      auditLog('سیستم', 'seed_import', '', '', 'پر کردن بانک‌های خالی از seed: ' + seeded.join('، '));
    }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  // مهاجرت‌های نسخه‌دار (مثل evidence v2) — فلگ در meta؛ فقط اولین بار اجرای واقعی دارد
  runMigrations();
}

const todayIso = () => new Date().toISOString().slice(0, 10);
const genId = () => 'x' + Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4);

// ---------- خواندن کامل کارگاه ----------
export interface WorkspaceDoc {
  banks: Record<string, unknown[]>;
  rev: number;
  ts: number;
}

export function getAllBanks(): WorkspaceDoc {
  ensureSeed();
  const banks: Record<string, unknown[]> = {};
  for (const bank of ROW_BANKS) {
    const rows = db.prepare(`SELECT id, doc FROM records WHERE bank = ? AND deleted = 0`).all(bank) as
      { id: string; doc: string }[];
    banks[bank] = rows.map(r => {
      try { return JSON.parse(r.doc); } catch { return { id: r.id }; }
    });
  }
  for (const bank of PLAN_BANKS) {
    const r = db.prepare(`SELECT doc FROM records WHERE bank = ? AND id = 'plan' AND deleted = 0`).get(bank) as
      { doc: string } | undefined;
    banks[bank] = r ? JSON.parse(r.doc) : [];
  }
  return { banks, rev: getRev(), ts: Date.now() };
}

// ---------- نوشتن: افزودن ----------
export function addRecord(bank: string, row: Record<string, unknown>, actor: string): { id: string } {
  const id = (typeof row.id === 'string' && row.id) ? row.id.slice(0, 64) : genId();
  // گردش‌کار تأیید (لایهٔ ۴): رکورد تازهٔ بانک محتوایی پیش‌فرض «پیش‌نویس» است؛
  // اگر فرم صریحاً review داده باشد (افزودن سریع/واردات) دست نمی‌خوریم
  const init = initReviewFields(bank, actor);
  const doc = { ...row, id, updatedAt: todayIso(), ...(init && row.review === undefined ? init : {}) } as Record<string, any>;
  db.prepare(`INSERT OR REPLACE INTO records (bank, id, doc, updated_at, updated_by, deleted)
              VALUES (?, ?, ?, ?, ?, 0)`).run(bank, id, JSON.stringify(doc), Date.now(), actor);
  bumpRev();
  auditLog(actor, 'add', bank, id, String(doc.title || doc.name || doc.nameFa || ''));
  return { id };
}

// ---------- نوشتن: ویرایش (patch ادغامی) ----------
// قفل رکورد تأییدشده: ویرایش فقط با نقش ≤۱ و با دموت خودکار به «پیش‌نویس»
export function updateRecord(
  bank: string, id: string, patch: Record<string, unknown>, actor: string, role = 4,
): { id: string } | null {
  const cur = db.prepare(`SELECT doc FROM records WHERE bank = ? AND id = ? AND deleted = 0`).get(bank, id) as
    { doc: string } | undefined;
  if (!cur) return null;
  let doc: Record<string, unknown>;
  try { doc = JSON.parse(cur.doc) as Record<string, unknown>; } catch { doc = { id }; }
  // استثنای افزودهٔ شاهد: پچ تک‌کلیدی evidence روی رکورد تأییدشده مجاز است —
  // جمع‌آوری شواهد باید روی پروندهٔ بازی جاری بماند (افزودنی، با نشانی و تاریخ دسترسی،
  // کاملاً audit‌شده)؛ بقیهٔ فیلدهای تحلیلی قفل می‌مانند و گزارش‌ها افزودهٔ پس از
  // تأیید را صریح علامت می‌زنند (report-engine).
  const patchKeys = Object.keys(patch);
  const evidenceOnly = patchKeys.length === 1 && patchKeys[0] === 'evidence';
  if (!evidenceOnly) {
    const guard = guardApprovedEdit(bank, doc, actor, role);
    if (!guard.ok) throw new GuardError(guard.error || 'رکورد قفل است.');
    if (guard.demote) {
      patch = { ...patch, review: guard.demote.review, reviewHistory: guard.demote.reviewHistory };
    }
  } else if (doc.review === 'تأییدشده') {
    auditLog(actor, 'evidence_append_locked', bank, id, 'افزودن شاهد به رکورد تأییدشده — بدون دموت');
  }
  doc = { ...doc, ...patch, id, updatedAt: todayIso() };
  db.prepare(`UPDATE records SET doc = ?, updated_at = ?, updated_by = ?, deleted = 0 WHERE bank = ? AND id = ?`)
    .run(JSON.stringify(doc), Date.now(), actor, bank, id);
  bumpRev();
  const d = doc as Record<string, any>;
  auditLog(actor, 'update', bank, id, String(d.title || d.name || d.nameFa || ''));
  return { id };
}

// ---------- نوشتن: حذف نرم ----------
export function deleteRecord(bank: string, id: string, actor: string): boolean {
  const res = db.prepare(`UPDATE records SET deleted = 1, updated_at = ?, updated_by = ? WHERE bank = ? AND id = ?`)
    .run(Date.now(), actor, bank, id);
  if (Number(res.changes) === 0) return false;
  bumpRev();
  auditLog(actor, 'delete', bank, id, '');
  return true;
}

// ---------- نوشتن: وظایف فازهای برنامهٔ ۹۰روزه و نقشهٔ راه ----------
export function patchPlan(
  bank: string, no: number, patch: Record<string, unknown>, actor: string,
  ti?: number,
): { ok: boolean } {
  const cur = db.prepare(`SELECT doc FROM records WHERE bank = ? AND id = 'plan' AND deleted = 0`).get(bank) as
    { doc: string } | undefined;
  if (!cur) return { ok: false };
  const phases = JSON.parse(cur.doc) as { no: number; tasks: Record<string, unknown>[] }[];
  const ph = phases.find(p => p.no === no);
  if (!ph) return { ok: false };
  if (typeof ti === 'number') {
    const t = ph.tasks[ti];
    if (!t) return { ok: false };
    ph.tasks[ti] = { ...t, ...patch };
    if (patch.state !== undefined && (patch.state as number) === 2 && !ph.tasks[ti].completedOn) {
      ph.tasks[ti].completedOn = todayIso();
    }
  } else {
    Object.assign(ph, patch);
  }
  db.prepare(`UPDATE records SET doc = ?, updated_at = ?, updated_by = ? WHERE bank = ? AND id = 'plan'`)
    .run(JSON.stringify(phases), Date.now(), actor, bank);
  bumpRev();
  auditLog(actor, 'update', bank, `phase:${no}` + (ti !== undefined ? ` task:${ti}` : ''), '');
  return { ok: true };
}

// ---------- بازنشانی به seed و بازگردانی از پشتیبان (فقط مدیر میز) ----------
export function resetToSeed(actor: string): void {
  db.prepare(`DELETE FROM records`).run();
  db.prepare(`DELETE FROM meta WHERE k = 'seed_ver'`).run();
  ensureSeed();
  auditLog(actor, 'reset', '', '', 'بازنشانی کارگاه به دادهٔ اولیه');
}

export function importBanks(banks: Record<string, unknown>, actor: string): void {
  const now = Date.now();
  db.exec('BEGIN');
  try {
    db.prepare(`DELETE FROM records`).run();
    const ins = db.prepare(`INSERT OR REPLACE INTO records (bank, id, doc, updated_at, updated_by, deleted)
                            VALUES (?, ?, ?, ?, ?, 0)`);
    for (const bank of ROW_BANKS) {
      const rows = banks[bank];
      if (!Array.isArray(rows)) continue;
      for (const r of rows as { id?: string }[]) {
        ins.run(bank, r.id || genId(), JSON.stringify(r), now, actor);
      }
    }
    for (const bank of PLAN_BANKS) {
      const rows = banks[bank];
      if (Array.isArray(rows)) ins.run(bank, 'plan', JSON.stringify(rows), now, actor);
    }
    db.prepare(`DELETE FROM meta WHERE k = 'seed_ver'`).run();
    db.prepare(`INSERT INTO meta (k, v) VALUES ('seed_ver', ?)`).run('imported');
    bumpRev();
    db.exec('COMMIT');
    auditLog(actor, 'import', '', '', 'بازگردانی از نسخهٔ پشتیبان');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
