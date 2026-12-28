import type { FieldDef } from './types';
import seedJson from '@/data/seed.json';

// ============================================================
// حل‌کنندهٔ گزینه‌های سلکت «خودکار» — تنها مرجع حقیقت نگاشت (بانک، فیلد) ← meta
// قبلاً این نگاشت داخل EditModal به‌صورت زنجیرهٔ if تکرار می‌شد و هر فیلد
// خودکارِ بدون شاخه، دراپ‌داون «خالی» می‌گرفت (باگ کلاس «پوستهٔ خالی»).
// حالا یک تابع خالص بدون وابستگی به React — و تست رگرسیون
// tests/seed-options.test.ts هر فیلد options:'auto' را با آن می‌بندد:
// اگر فیلد جدیدی اضافه شود و نگاشتش را فراموش کنید، تست قرمز می‌شود.
// ============================================================

const meta = ((seedJson as Record<string, unknown>).meta ?? {}) as Record<string, unknown>;

const arr = (key: string): string[] => {
  const v = meta[key];
  return Array.isArray(v) ? v.map(String) : [];
};

export function selectOptionsFor(bankKey: string, f: Pick<FieldDef, 'k'>): string[] {
  const pair = `${bankKey}:${f.k}`;
  switch (pair) {
    // ---- بانک کشورها ----
    case 'countries:studyGroup': return Object.keys((meta.groups ?? {}) as Record<string, string>);
    case 'countries:status': return arr('cStatuses');
    case 'countries:verified': return arr('cVerified');
    // ---- چهره‌ها ----
    case 'people:status': return arr('peopleStatuses');
    case 'people:verified': return arr('verifiedLevels');
    // ---- نهادها ----
    case 'institutions:type': return arr('instTypes');
    case 'institutions:relationStatus': return arr('relStatuses');
    case 'institutions:verified': return arr('verifiedLevels');
    // ---- موضوعات پژوهشی ----
    case 'topics:priority': return arr('priorityLevels');
    case 'topics:status': return arr('topicStatuses');
    // ---- تقویم ----
    case 'calendar:type': return arr('calTypes');
    // ---- منابع داده ----
    case 'sources:category': return arr('sourceCategories');
    case 'sources:access': return arr('accessTypes');
    case 'sources:status': return arr('sourceStatuses');
    case 'sources:priority': return arr('priorityLevels');
    case 'sources:verified': return arr('verifiedLevels');
    // ---- محصولات پژوهشی ----
    case 'products:type': return arr('productTypes');
    case 'products:audience': return arr('productAudiences');
    case 'products:review': return arr('reviewTypes');
    case 'products:status': return arr('productStatuses');
    // ---- پروژه‌های جاری ----
    case 'projects:status': return arr('projectStatuses');
    // ---- شاخص‌ها و دفتر ثبت ----
    case 'kpis:period': return arr('kpiPeriods');
    case 'kpiStrategic:period': return arr('kpiPeriods');
    // ---- شرکا ----
    case 'partners:type': return arr('partnerTypes');
    case 'partners:engagement': return arr('engagementStatuses');
    // ---- بودجه ----
    case 'budget:category': return arr('budgetCategories');
    case 'budget:fundingSource': return arr('fundingModes');
    case 'budget:status': return arr('budgetStatuses');
    // ---- رویدادها ----
    case 'events:format': return arr('eventFormats');
    case 'events:status': return arr('eventStatuses');
    // ---- اعضا ----
    case 'members:role': return arr('memberRoles');
    case 'members:status': return ['فعال', 'غیرفعال'];
    // ---- انتشارات ----
    case 'publications:type':
      return ['خبر', 'گزارش پژوهشی', 'خبرنامه تخصصی', 'پرونده کشورشناسی', 'بریف کشوری', 'مقاله'];
    case 'publications:status': return arr('pubStatuses');
    // ---- پرونده‌های اطلاعاتی (اوسینت) ----
    case 'cases:status': return arr('caseStatuses');
    case 'cases:priority': return arr('casePriorities');
    case 'cases:reliability': return arr('reliabilityLevels');
    case 'cases:credibility': return arr('credibilityLevels');
    // ---- واچ‌لیست ----
    case 'watchlist:type': return arr('watchTypes');
    // ---- بازیگران سیاسی (ریسک سیاسی v13) ----
    case 'politicalActors:role': return arr('politicalRoles');
    case 'politicalActors:sanctionStatus': return arr('sanctionStatuses');
    default:
      // فیلد ماه (عددی) اگر روزی select شد — و هر نگاشت آینده
      if (f.k === 'month') return arr('monthsFa').map((_, i) => String(i + 1));
      if (f.k === 'role') return arr('memberRoles');
      return [];
  }
}
