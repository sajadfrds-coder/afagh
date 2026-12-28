// ============================================================
// موتور اعلان «پست خارجی» (v15) — برای کارمند سفارت در مسکو
// سناریو: تب اغلب در پس‌زمینه است، شبکه گاه قطع می‌شود و اختلاف
// منطقهٔ زمانی هست. این ماژول تصمیم می‌گیرد کدام رخدام ارزش
// اعلان سیستم‌عامل دارد و صدای کوتاه (بدون فایل) می‌نوازد.
// همهٔ APIهای مرورگر گارد دارند — ماژول هم در SSR هم در تستِ node خشک است.
// ============================================================
import type { PostProfile } from './types';

export const DEFAULT_POST: PostProfile = {
  name: 'تهران (ستاد)', tz: 'Asia/Tehran',
  notify: false,   // اعلان OS با رضایت آگاهانهٔ کاربر روشن می‌شود
  sound: false,
};

// پست‌های متعارف میز — پایتخت‌های مرتبط + ستاد؛ کارمند یکی را انتخاب می‌کند
export const POST_TZ_OPTIONS: { label: string; tz: string }[] = [
  { label: 'مسکو', tz: 'Europe/Moscow' },
  { label: 'کاراکاس', tz: 'America/Caracas' },
  { label: 'هاوانا', tz: 'America/Havana' },
  { label: 'مکزیکوسیتی', tz: 'America/Mexico_City' },
  { label: 'بوگوتا', tz: 'America/Bogota' },
  { label: 'برازیلیا', tz: 'America/Sao_Paulo' },
  { label: 'بوئنوس‌آیرس', tz: 'America/Argentina/Buenos_Aires' },
  { label: 'لاپاز', tz: 'America/La_Paz' },
  { label: 'سانتیاگو', tz: 'America/Santiago' },
  { label: 'تهران (ستاد)', tz: 'Asia/Tehran' },
];

// ---------- تصمیم اعلان سیستم‌عامل — تابع خالص، تست‌پذیر ----------
// خبر فوری: همیشه (کارمند سفارت دقیقاً برای همین نشسته)؛
// هشدار: فقط «فوری» (تطبیق قطعی تحریم / تشدید باند ریسک) —
// هشدارهای عادی فقط زنگ داخل اپ را می‌زنند تا اسپم نشود.
export function decideNotify(
  post: PostProfile | undefined,
  kind: 'breaking' | 'alerts',
  severity?: string,
): boolean {
  if (!post?.notify) return false;
  if (kind === 'breaking') return true;
  return severity === 'high';
}

// ---------- مجوز اعلان مرورگر ----------
export type PermState = NotificationPermission | 'unsupported';

export function notifPermission(): PermState {
  try {
    return typeof Notification !== 'undefined' ? Notification.permission : 'unsupported';
  } catch { return 'unsupported'; }
}

export async function ensurePermission(): Promise<PermState> {
  try {
    if (typeof Notification === 'undefined') return 'unsupported';
    if (Notification.permission === 'default') await Notification.requestPermission();
    return Notification.permission;
  } catch { return 'unsupported'; }
}

// ---------- اعلان سیستم‌عامل ----------
// کلیک روی اعلان: پنجره فوکوس + ناوبری به نمای مربوط (از طریق رخداد درونی)
export function osNotify(title: string, body: string, hash: string): void {
  try {
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    const n = new Notification(title, {
      body: body.slice(0, 180), dir: 'rtl', lang: 'fa', tag: 'afagh-' + hash,
    });
    n.onclick = () => {
      try { window.focus(); } catch { /* خشک */ }
      try { window.dispatchEvent(new CustomEvent('latam-live-open', { detail: { hash } })); } catch { /* خشک */ }
      try { n.close(); } catch { /* خشک */ }
    };
  } catch { /* برخی مرورگرها/PWAها سازندهٔ Notification را نمی‌دهند */ }
}

// ---------- صدای کوتاه WebAudio — بدون فایل صوتی؛ urgent دو بوق ----------
let audioCtx: AudioContext | null = null;
export function playPing(urgent = false): void {
  try {
    const AC = window.AudioContext
      || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    audioCtx = audioCtx || new AC();
    if (audioCtx.state === 'suspended') void audioCtx.resume();
    const beep = (at: number, freq: number) => {
      const o = audioCtx!.createOscillator();
      const g = audioCtx!.createGain();
      o.connect(g); g.connect(audioCtx!.destination);
      o.frequency.value = freq; o.type = 'sine';
      g.gain.setValueAtTime(0.0001, audioCtx!.currentTime + at);
      g.gain.exponentialRampToValueAtTime(0.12, audioCtx!.currentTime + at + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, audioCtx!.currentTime + at + 0.35);
      o.start(audioCtx!.currentTime + at);
      o.stop(audioCtx!.currentTime + at + 0.4);
    };
    beep(0, 880);
    if (urgent) beep(0.18, 1100);
  } catch { /* بی‌صدای بی‌صدا */ }
}
