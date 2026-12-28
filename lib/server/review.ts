// ============================================================
// گردش‌کار تأیید محتوا (لایهٔ ۴ — v18)
//   پیش‌نویس → در بررسی همکار → تأییدشده (قفل ویرایش) → بایگانی
//
// قانون سخت میز: گزارش‌های خروجی (بریف/پرونده/پروفایل) فقط رکوردهای
// «تأییدشده» را نشان می‌دهند، مگر صراحتاً با پرچم includeDrafts و فقط
// برای مدیر میز/واحد — تا هیچ رکورد «[ثبت شود]» مستقیم وارد بریف نهایی نشود.
//
// وضعیت تأیید (review) جدای وضعیت کاری (status) است:
//   status    = کارِ میز روی موضوع (در حال بررسی/فوری/…)
//   review    = سلامت محتوا برای بیرون رفتن (گردش‌کار رسمی)
// هر گذار در audit_log ثبت می‌شود؛ ویرایش رکورد تأییدشده آن را به
// «پیش‌نویس» برمی‌گرداند (نسخهٔ تأیید در دفتر رخداد ماندگار است).
// ============================================================
import { db, bumpRev, auditLog } from './db';
import { REVIEW_STATUSES, REVIEW_BANKS, isReviewBank, type ReviewStatus } from '../reviewShared';

export { REVIEW_STATUSES, REVIEW_BANKS, isReviewBank };
export type { ReviewStatus };

export interface ReviewHistoryItem { s: ReviewStatus; by: string; at: number; note?: string }

// رکورد تازه در بانک محتوایی همیشه «پیش‌نویس» می‌آید — حتی اگر فرم کامل نباشد
export function initReviewFields(bank: string, actor: string): { review: ReviewStatus; reviewHistory: ReviewHistoryItem[] } | null {
  if (!isReviewBank(bank)) return null;
  return { review: 'پیش‌نویس', reviewHistory: [{ s: 'پیش‌نویس', by: actor, at: Date.now() }] };
}

// تأیید فقط با مدیر میز / مدیر واحد (نقش ۰ و ۱)
export const canApprove = (role: number): boolean => role <= 1;

export type ReviewAction = 'submit' | 'approve' | 'archive' | 'reopen';

const FLOW: Record<ReviewAction, { from: ReviewStatus; to: ReviewStatus; maxRole: number; label: string }> = {
  submit:  { from: 'پیش‌نویس',        to: 'در بررسی همکار', maxRole: 9, label: 'ارسال برای بررسی همکار' },
  approve: { from: 'در بررسی همکار', to: 'تأییدشده',       maxRole: 1, label: 'تأیید و قفل' },
  archive: { from: 'تأییدشده',       to: 'بایگانی',        maxRole: 1, label: 'بایگانی' },
  reopen:  { from: 'بایگانی',        to: 'پیش‌نویس',       maxRole: 1, label: 'بازگشایی از بایگانی' },
};

// خطای مجوز گردش‌کار — API با کد ۴۰۹ پاسخ می‌دهد (نه ۵۰۰)
export class GuardError extends Error {}

export function reviewTransition(
  bank: string, id: string, action: ReviewAction,
  actor: string, role: number, note = '',
): { ok: boolean; error?: string; review?: ReviewStatus; history?: ReviewHistoryItem[] } {
  if (!isReviewBank(bank)) return { ok: false, error: 'این بانک گردش‌کار تأیید ندارد.' };
  const rule = FLOW[action];
  if (!rule) return { ok: false, error: 'عملیات گردش‌کار شناخته‌شده نیست.' };
  const row = db.prepare(`SELECT doc FROM records WHERE bank = ? AND id = ? AND deleted = 0`)
    .get(bank, id) as { doc: string } | undefined;
  if (!row) return { ok: false, error: 'رکورد یافت نشد.' };
  let doc: Record<string, unknown>;
  try { doc = JSON.parse(row.doc); } catch { return { ok: false, error: 'سند رکورد خراب است.' }; }
  const cur = ((doc.review as ReviewStatus) || 'پیش‌نویس');
  if (cur !== rule.from) {
    return { ok: false, error: `این عمل فقط از وضعیت «${rule.from}» ممکن است — وضعیت فعلی «${cur}» است.` };
  }
  if (role > rule.maxRole) {
    return { ok: false, error: rule.maxRole === 1
      ? `«${rule.label}» فقط با مدیر میز یا مدیر واحد ممکن است.`
      : `برای «${rule.label}» باید وارد شده باشید.` };
  }
  const hist: ReviewHistoryItem[] = Array.isArray(doc.reviewHistory) ? [...doc.reviewHistory as ReviewHistoryItem[]] : [];
  hist.push({ s: rule.to, by: actor, at: Date.now(), note: note.trim() || undefined });
  doc.review = rule.to;
  doc.reviewHistory = hist;
  db.prepare(`UPDATE records SET doc = ?, updated_at = ?, updated_by = ? WHERE bank = ? AND id = ?`)
    .run(JSON.stringify(doc), Date.now(), actor, bank, id);
  bumpRev();
  auditLog(actor, 'review_' + action, bank, id,
    `${cur} → ${rule.to}${note.trim() ? ' — ' + note.trim().slice(0, 160) : ''}`);
  return { ok: true, review: rule.to, history: hist };
}

// ویرایشِ رکورد «تأییدشده»: نقش ≤۱ مجاز است اما رکورد به «پیش‌نویس» برمی‌گردد
// (قفل بدون مسیر ویرایش یعنی دادهٔ مرده — دموت خودکار نسخهٔ پیشین را در تاریخ حفظ می‌کند).
// نقش‌های بالاتر: رکورد تأییدشده برایشان قفل است.
export function guardApprovedEdit(bank: string, doc: Record<string, unknown>, actor: string, role: number):
  { ok: boolean; error?: string; demote?: { review: ReviewStatus; reviewHistory: ReviewHistoryItem[] } } {
  if (!isReviewBank(bank)) return { ok: true };
  const cur = ((doc?.review as ReviewStatus) || 'پیش‌نویس');
  if (cur !== 'تأییدشده') return { ok: true };
  if (!canApprove(role)) {
    return { ok: false, error: 'این رکورد «تأییدشده» و قفل ویرایش است. برای تغییر، مدیر میز/واحد باید آن را بازگشایی کند (ویرایشِ تأییدشده = برگشت به پیش‌نویس).' };
  }
  const hist: ReviewHistoryItem[] = Array.isArray(doc.reviewHistory) ? [...doc.reviewHistory as ReviewHistoryItem[]] : [];
  hist.push({ s: 'پیش‌نویس', by: actor, at: Date.now(), note: 'ویرایشِ رکورد تأییدشده — نسخهٔ پیشین در دفتر رخداد ثبت است' });
  return { ok: true, demote: { review: 'پیش‌نویس', reviewHistory: hist } };
}

// قانون سخت خروجی: بدون پرچم، فقط تأییدشده‌ها + رکوردهای گردش‌کارندار (قدیمی/عملیاتی)
export function approvedOnly<T extends Record<string, unknown>>(docs: T[], includeDrafts = false): T[] {
  if (includeDrafts) return docs;
  return docs.filter(d => !d.review || d.review === 'تأییدشده');
}

// ---------- خلاصهٔ گردش‌کار — برای مرکز فرماندهی و API review ----------
export interface ReviewBankSummary { bank: string; drafts: number; inReview: number; approved: number; archived: number; }
export interface PendingItem { bank: string; id: string; title: string; country: string; by: string; ts: number; }

const titleOf = (d: Record<string, unknown>): string =>
  String(d.title || d.name || d.nameFa || d.term || d.summary || '—');

export function reviewSummary(): { banks: ReviewBankSummary[]; pending: PendingItem[] } {
  const rows = db.prepare(`SELECT bank, doc, updated_at, updated_by FROM records WHERE deleted = 0`).all() as
    { bank: string; doc: string; updated_at: number; updated_by: string }[];
  const map = new Map<string, ReviewBankSummary>();
  const pending: PendingItem[] = [];
  for (const r of rows) {
    if (!isReviewBank(r.bank)) continue;
    let d: Record<string, unknown>;
    try { d = JSON.parse(r.doc); } catch { continue; }
    if (!map.has(r.bank)) map.set(r.bank, { bank: r.bank, drafts: 0, inReview: 0, approved: 0, archived: 0 });
    const s = map.get(r.bank)!;
    const rev = ((d.review as ReviewStatus) || 'پیش‌نویس');
    if (rev === 'پیش‌نویس') s.drafts++;
    else if (rev === 'در بررسی همکار') s.inReview++;
    else if (rev === 'تأییدشده') s.approved++;
    else s.archived++;
    if (rev === 'در بررسی همکار') {
      pending.push({ bank: r.bank, id: String(d.id || ''), title: titleOf(d), country: String(d.country || d.nameFa || ''), by: r.updated_by, ts: r.updated_at });
    }
  }
  pending.sort((a, b) => b.ts - a.ts);
  return { banks: [...map.values()], pending: pending.slice(0, 25) };
}
