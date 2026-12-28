// ============================================================
// ثابت‌های گردش‌کار تأیید — مشترک کلاینت/سرور (بدون import سمت سرور)
// منبع حقیقت سرور: lib/server/review.ts که همین‌ها را re-export می‌کند.
// ============================================================

export const REVIEW_STATUSES = ['پیش‌نویس', 'در بررسی همکار', 'تأییدشده', 'بایگانی'] as const;
export type ReviewStatus = typeof REVIEW_STATUSES[number];

// بانک‌های «محتوا» که گردش‌کار دارند — بانک‌های عملیاتی (kpiLogs/plan/monitors) ندارند
export const REVIEW_BANKS = [
  'countries', 'people', 'institutions', 'topics', 'calendar', 'sources',
  'products', 'partners', 'publications', 'projects', 'events',
  'cases', 'politicalActors',
] as const;

export const isReviewBank = (bank: string): boolean =>
  (REVIEW_BANKS as readonly string[]).includes(bank);

export interface ReviewHistoryItem { s: ReviewStatus; by: string; at: number; note?: string }

// رنگ chip هر وضعیت — هماهنگ با toneOf کامپوننت ui
export const REVIEW_TONE: Record<ReviewStatus, string> = {
  'پیش‌نویس': 'amber',
  'در بررسی همکار': 'blue',
  'تأییدشده': 'green',
  'بایگانی': 'gray',
};

// گذارهای مجاز — برچسب فارسی برای دکمه‌ها
export interface FlowRule { from: ReviewStatus; to: ReviewStatus; action: string; label: string; managerOnly: boolean }
export const REVIEW_FLOW: FlowRule[] = [
  { action: 'submit',  from: 'پیش‌نویس',        to: 'در بررسی همکار', label: 'ارسال برای بررسی همکار', managerOnly: false },
  { action: 'approve', from: 'در بررسی همکار', to: 'تأییدشده',       label: 'تأیید و قفل',            managerOnly: true },
  { action: 'archive', from: 'تأییدشده',       to: 'بایگانی',        label: 'بایگانی',                managerOnly: true },
  { action: 'reopen',  from: 'بایگانی',        to: 'پیش‌نویس',       label: 'بازگشایی از بایگانی',    managerOnly: true },
];
