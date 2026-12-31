// ============================================================
// گراف روابط موجودیت‌ها — قلب تحلیل پیوندی (link analysis) اوسینت
// سؤال اصلی: «این فرد/نهاد در کدام پرونده‌های دیگر حضور دارد؟»
// دادهٔ رابطه‌ای در جدول entity_links (نه داخل سند پرونده) تا هر دو
// جهت با ایندکس جواب داده شود. رکوردهای حذف‌نرم (deleted=1) روی
// خواندن فیلتر می‌شوند — لینک آویزان نمایش داده نمی‌شود ولی از
// دفتر حذف نمی‌گردد (اگر رکورد بازگردد، پیوندش هم برمی‌گردد).
// مجوز: در API مسیر (route) با همان ماتریس ویرایش پرونده‌ها اعمال می‌شود.
// ============================================================
import { db, auditLog } from './db';
import { uid } from '@/lib/utils';

// بانک‌های مجاز به‌عنوان مقصد پیوند — موجودیت‌های واقعی، نه اسناد برنامه
export const LINK_BANKS = ['countries', 'people', 'institutions', 'partners'] as const;
export type LinkBank = (typeof LINK_BANKS)[number];

// نقش موجودیت در پرونده — واژگان کنترل‌شده، نه متن آزاد
export const LINK_ROLES = ['موضوع اصلی', 'ناظر', 'مرتبط'] as const;
export type LinkRole = (typeof LINK_ROLES)[number];

// کلید عنوان هر بانک — برای حل نام مقصد روی سرور
const TITLE_KEYS: Record<LinkBank, string> = {
  countries: 'nameFa', people: 'name', institutions: 'name', partners: 'name',
};

const isLinkBank = (b: string): b is LinkBank => (LINK_BANKS as readonly string[]).includes(b);
const isLinkRole = (r: string): r is LinkRole => (LINK_ROLES as readonly string[]).includes(r);

const recExists = (bank: string, id: string): boolean =>
  !!db.prepare(`SELECT 1 AS x FROM records WHERE bank = ? AND id = ? AND deleted = 0`).get(bank, id);

const recTitle = (bank: string, id: string): string => {
  const row = db.prepare(`SELECT doc FROM records WHERE bank = ? AND id = ? AND deleted = 0`)
    .get(bank, id) as { doc: string } | undefined;
  if (!row) return '';
  try {
    const doc = JSON.parse(row.doc) as Record<string, unknown>;
    const tk = bank === 'cases' ? 'title' : isLinkBank(bank) ? TITLE_KEYS[bank] : 'title';
    return String(doc[tk] ?? '');
  } catch { return ''; }
};

export interface LinkResult { ok: true; id: string }
export interface LinkError { ok: false; error: string; code: 'bank' | 'role' | 'case' | 'target' | 'dup' | 'weight' }

export function createLink(
  actor: string, caseId: string, targetBank: string, targetId: string,
  role = 'مرتبط', weight = 2,
): LinkResult | LinkError {
  if (!isLinkBank(targetBank)) return { ok: false, code: 'bank', error: `بانک مقصد «${targetBank}» برای پیوند مجاز نیست — فقط کشورها، چهره‌ها، نهادها و شرکا.` };
  if (!isLinkRole(role)) return { ok: false, code: 'role', error: `نقش «${role}» در واژگان کنترل‌شده نیست — موضوع اصلی / ناظر / مرتبط.` };
  if (!caseId || !recExists('cases', caseId)) return { ok: false, code: 'case', error: 'پروندهٔ اطلاعاتی مقصد یافت نشد.' };
  if (!targetId || !recExists(targetBank, targetId)) return { ok: false, code: 'target', error: 'موجودیت مقصد در بانک مربوط یافت نشد.' };
  const w = Math.max(1, Math.min(3, Math.round(Number(weight) || 2)));
  const dup = db.prepare(`SELECT 1 AS x FROM entity_links WHERE case_id = ? AND target_bank = ? AND target_id = ?`)
    .get(caseId, targetBank, targetId);
  if (dup) return { ok: false, code: 'dup', error: 'این موجودیت از قبل به این پرونده پیوند خورده است.' };
  const id = uid();
  db.prepare(`INSERT INTO entity_links (id, case_id, target_bank, target_id, role, weight, created_at, created_by)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, caseId, targetBank, targetId, role, w, Date.now(), actor);
  auditLog(actor, 'graph_link', 'cases', caseId, `پیوند ${targetBank}/${targetId} با نقش «${role}»`);
  return { ok: true, id };
}

export function removeLink(actor: string, linkId: string): boolean {
  const row = db.prepare(`SELECT case_id, target_bank, target_id FROM entity_links WHERE id = ?`)
    .get(linkId) as { case_id: string; target_bank: string; target_id: string } | undefined;
  if (!row) return false;
  db.prepare(`DELETE FROM entity_links WHERE id = ?`).run(linkId);
  auditLog(actor, 'graph_unlink', 'cases', row.case_id, `برداشتن پیوند ${row.target_bank}/${row.target_id}`);
  return true;
}

export interface CaseLinkRow {
  id: string; role: string; weight: number;
  targetBank: LinkBank; targetId: string; title: string;
}

// همهٔ پیوندهای زندهٔ یک پرونده — لینک به رکورد حذف‌نرم‌شده فیلتر می‌شود
export function linksForCase(caseId: string): CaseLinkRow[] {
  const rows = db.prepare(`SELECT id, target_bank, target_id, role, weight FROM entity_links WHERE case_id = ? ORDER BY created_at`)
    .all(caseId) as { id: string; target_bank: string; target_id: string; role: string; weight: number }[];
  const out: CaseLinkRow[] = [];
  for (const r of rows) {
    if (!isLinkBank(r.target_bank)) continue;
    const title = recTitle(r.target_bank, r.target_id);
    if (!title) continue;            // هدف حذف نرم شده — پیوند آویزان نمایش نمی‌گیرد
    out.push({ id: r.id, role: r.role, weight: r.weight, targetBank: r.target_bank, targetId: r.target_id, title });
  }
  return out;
}

export interface EntityCaseRow { linkId: string; caseId: string; title: string; role: string }

// جهت معکوس — «این موجودیت در کدام پرونده‌هاست؟» با ایندکس، بدون اسکن بانک
// قرینهٔ linksForCase: هم پرونده و هم موجودیتِ حذف‌نرم‌شده از پاسخ بیرون می‌مانند
export function casesForEntity(bank: string, id: string): EntityCaseRow[] {
  if (!isLinkBank(bank)) return [];
  const rows = db.prepare(`
    SELECT el.id AS linkId, el.case_id AS caseId, el.role AS role
    FROM entity_links el
    JOIN records c ON c.bank = 'cases' AND c.id = el.case_id AND c.deleted = 0
    JOIN records t ON t.bank = el.target_bank AND t.id = el.target_id AND t.deleted = 0
    WHERE el.target_bank = ? AND el.target_id = ?
    ORDER BY el.created_at`).all(bank, id) as { linkId: string; caseId: string; role: string }[];
  return rows
    .map(r => ({ ...r, title: recTitle('cases', r.caseId) }))
    .filter(r => !!r.title);
}
