// ============================================================
// لایهٔ احراز هویت و مجوز بک‌اند — نسخهٔ ۶
// نقش‌ها دیگر شبیه‌سازی مرورگر نیستند:
//   • کاربران در SQLite (کاربران از فهرست اعضای seed ساخته می‌شوند)
//   • کد شخصی با scrypt هش می‌شود — هیچ کدی خام ذخیره نمی‌شود
//   • نشست با توکن تصادفی ۳۲بایتی؛ کوکی httpOnly؛ انقضا ۷ روزه
//   • ماتریس مجوز ۵ سطحی سمت سرور اعمال می‌شود (نه فقط در UI)
//   • هر تغییر داده در audit_log ثبت می‌شود
// ============================================================
import { db, auditLog } from './db';
import { scryptSync, randomBytes, timingSafeEqual, createHash } from 'node:crypto';
import seedJson from '@/data/seed.json';

export const ROLE_NAMES = ['مدیر میز', 'مدیر واحد', 'پژوهشگر', 'عضو اجرایی', 'همکار مهمان'];

// ماتریس ویرایش — همان قرارداد سمت کلاینت (lib/store.tsx) اما الزام‌آور در سرور
// اوسینت: پژوهشگر پروندهٔ اطلاعاتی و واچ‌لیست را مدیریت می‌کند؛ عضو اجرایی فقط واچ‌لیست
// exported — تست رگرسیون auth-matrix برابری این ماتریس با ماتریس کلاینت را می‌بندد
export const EDIT_MAP: Record<number, string[] | 'all'> = {
  0: 'all',
  1: 'all',
  2: ['countries', 'people', 'institutions', 'topics', 'calendar', 'sources', 'products', 'partners', 'publications', 'cases', 'watchlist', 'politicalActors', 'monitors'],
  3: ['projects', 'events', 'members', 'publications', 'watchlist', 'monitors'],
  4: [],
};

export function canEditBank(role: number, bank: string): boolean {
  const m = EDIT_MAP[role];
  if (!m) return false;
  if (m === 'all') return true;
  return m.includes(bank);
}

export function canDeleteRow(role: number): boolean {
  return role <= 1;
}

export interface SessionUser { id: string; name: string; role: number; changed: number; }

// ---------- هش کد شخصی (scrypt با نمک تصادفی) ----------
const hashCode = (code: string, salt?: string): string => {
  const s = salt || randomBytes(16).toString('hex');
  const h = scryptSync(code, s, 32).toString('hex');
  return `${s}:${h}`;
};

const verifyCode = (code: string, stored: string): boolean => {
  const [salt, h] = stored.split(':');
  if (!salt || !h) return false;
  const test = scryptSync(code, salt, 32).toString('hex');
  const a = Buffer.from(h, 'hex');
  const b = Buffer.from(test, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
};

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

// ---------- ساخت خودکار کاربران از فهرست اعضای seed (یک‌بار) ----------
export function ensureUsers(): void {
  const done = db.prepare(`SELECT v FROM meta WHERE k = 'users_seeded'`).get();
  if (done) return;
  const ins = db.prepare(`INSERT OR IGNORE INTO users (id, name, role, code_hash, active, created, changed)
                          VALUES (?, ?, ?, ?, 1, ?, 0)`);
  for (const m of seedJson.members as { id: string; name: string; role: string }[]) {
    const idx = (seedJson.meta.memberRoles as string[]).indexOf(m.role);
    if (idx < 0) continue;
    // کد پیش‌فرض شفاف و مستند: afagh-<شناسهٔ عضو> — کاربر موظف است پس از ورود تغییرش دهد
    ins.run(m.id, m.name || m.id, idx, hashCode(`afagh-${m.id}`), Date.now());
  }
  db.prepare(`INSERT INTO meta (k, v) VALUES ('users_seeded', '1')
              ON CONFLICT(k) DO UPDATE SET v = excluded.v`).run();
  auditLog('سیستم', 'seed_users', '', '', `${(seedJson.members as unknown[]).length} کاربر از اعضای seed ساخته شد`);
}

// ---------- ورود / نشست ----------
export interface LoginResult { ok: boolean; error?: string; user?: SessionUser; token?: string; }

// ---------- قفل ورود (rate-limit) — ضد جست‌وجوی کد از راه دور ----------
// ۵ تلاش ناموفق پیاپی در هر ۱۵ دقیقه → قفل آن عضو تا پایان پنجره.
// پایدار در جدول (نه حافظه) تا با ری‌استارت سرور دور زده نشود؛
// ورود موفق پنجره را صفر می‌کند. هر قفل در audit ثبت می‌شود.
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_FAILS = 5;

interface FailRow { fails: number; window_start: number }
function loginFails(memberId: string): FailRow | undefined {
  return db.prepare(`SELECT fails, window_start AS 'window_start' FROM login_throttle
                    WHERE member_id = ?`).get(memberId) as unknown as FailRow | undefined;
}

function isLocked(memberId: string): { locked: boolean; retryAfterSec: number } {
  const r = loginFails(memberId);
  if (!r || r.fails < LOGIN_MAX_FAILS) return { locked: false, retryAfterSec: 0 };
  const elapsed = Date.now() - r.window_start;
  const remainMs = LOGIN_WINDOW_MS - elapsed;
  if (remainMs <= 0) {   // پنجره گذشته — شمارنده ریست
    db.prepare(`DELETE FROM login_throttle WHERE member_id = ?`).run(memberId);
    return { locked: false, retryAfterSec: 0 };
  }
  return { locked: true, retryAfterSec: Math.ceil(remainMs / 1000) };
}

function recordLoginFail(memberId: string): void {
  const r = loginFails(memberId);
  if (!r || Date.now() - r.window_start > LOGIN_WINDOW_MS) {
    db.prepare(`INSERT INTO login_throttle (member_id, fails, window_start, last_fail)
                VALUES (?, 1, ?, ?)
                ON CONFLICT(member_id) DO UPDATE SET fails = 1, window_start = excluded.window_start, last_fail = excluded.last_fail`)
      .run(memberId, Date.now(), Date.now());
    return;
  }
  db.prepare(`UPDATE login_throttle SET fails = fails + 1, last_fail = ? WHERE member_id = ?`)
    .run(Date.now(), memberId);
  const now = loginFails(memberId);
  if (now && now.fails === LOGIN_MAX_FAILS) {
    auditLog('سیستم', 'login_locked', '', memberId, '۵ تلاش ناموفق — قفل ۱۵ دقیقه‌ای');
  }
}

function clearLoginFails(memberId: string): void {
  db.prepare(`DELETE FROM login_throttle WHERE member_id = ?`).run(memberId);
}

export function login(memberId: string, code: string): LoginResult {
  ensureUsers();
  const lock = isLocked(memberId);
  if (lock.locked) {
    return { ok: false, error: `تلاش‌های ورود بیش از حد — عضو ${memberId} تا ${Math.ceil(lock.retryAfterSec / 60)} دقیقه قفل است. بعداً تلاش کنید.` };
  }
  const u = db.prepare(`SELECT id, name, role, code_hash, changed FROM users WHERE id = ? AND active = 1`)
    .get(memberId) as { id: string; name: string; role: number; code_hash: string; changed: number } | undefined;
  if (!u) return { ok: false, error: 'کاربر یافت نشد یا غیرفعال است.' };
  if (!verifyCode(code, u.code_hash)) {
    recordLoginFail(memberId);
    return { ok: false, error: 'کد شخصی نادرست است.' };
  }
  clearLoginFails(memberId);

  const token = randomBytes(32).toString('hex');
  const now = Date.now();
  db.prepare(`INSERT INTO sessions (token_hash, user_id, created, expires, last_seen)
              VALUES (?, ?, ?, ?, ?)`).run(sha256(token), u.id, now, now + 7 * 24 * 3600 * 1000, now);
  // نشست‌های منقضی با هر ورود پالایش می‌شوند — جدول sessions بدون رشد بی‌رویه
  db.prepare(`DELETE FROM sessions WHERE expires < ?`).run(now);
  auditLog(u.name, 'login', '', u.id, `نقش: ${ROLE_NAMES[u.role]}`);
  return { ok: true, user: { id: u.id, name: u.name, role: u.role, changed: u.changed }, token };
}

export function verifySession(token: string): SessionUser | null {
  if (!token || token.length < 32) return null;
  const row = db.prepare(`SELECT s.user_id, s.expires, u.name, u.role, u.changed, u.active
                          FROM sessions s JOIN users u ON u.id = s.user_id
                          WHERE s.token_hash = ?`).get(sha256(token)) as
    { user_id: string; expires: number; name: string; role: number; changed: number; active: number } | undefined;
  if (!row || row.expires < Date.now() || !row.active) return null;
  // لمس نشست (سرسرهٔ انقضا) — حداکثر هر دقیقه یک‌بار
  if (Date.now() - row.expires + 7 * 24 * 3600 * 1000 > 60_000) {
    db.prepare(`UPDATE sessions SET last_seen = ?, expires = ? WHERE token_hash = ?`)
      .run(Date.now(), Date.now() + 7 * 24 * 3600 * 1000, sha256(token));
  }
  return { id: row.user_id, name: row.name, role: row.role, changed: row.changed };
}

export function logout(token: string): void {
  const u = verifySession(token);
  db.prepare(`DELETE FROM sessions WHERE token_hash = ?`).run(sha256(token));
  if (u) auditLog(u.name, 'logout', '', u.id, '');
}

export function changeCode(user: SessionUser, oldCode: string, newCode: string): { ok: boolean; error?: string } {
  const u = db.prepare(`SELECT code_hash FROM users WHERE id = ?`).get(user.id) as { code_hash: string } | undefined;
  if (!u || !verifyCode(oldCode, u.code_hash)) return { ok: false, error: 'کد فعلی نادرست است.' };
  // v16: کد سفارت دست‌کم ۸ نویسه؛ کدهای ۴ نویسه‌ای قبلی معتبر می‌مانند تا ورود قفل نشود
  if (typeof newCode !== 'string' || newCode.length < 8) {
    return { ok: false, error: 'کد جدید باید دست‌کم ۸ نویسه باشد (ترکیب حرف و رقم توصیه می‌شود).' };
  }
  db.prepare(`UPDATE users SET code_hash = ?, changed = 1 WHERE id = ?`).run(hashCode(newCode), user.id);
  auditLog(user.name, 'change_code', '', user.id, '');
  return { ok: true };
}

// ---------- خواندنی‌های عمومی برای صفحهٔ ورود ----------
export function listUsers(): { id: string; name: string; role: number; changed: number }[] {
  ensureUsers();
  const rows = db.prepare(`SELECT id, name, role, changed FROM users WHERE active = 1 ORDER BY role`).all() as
    { id: string; name: string; role: number; changed: number }[];
  return rows;
}

// ---------- مدیریت کاربران (v17) — فقط مدیر میز از API ----------
// افزودن عضو جدید بدون دست به seed؛ غیرفعال‌سازی و ریست کد با audit کامل.
// محتوای کد هرگز در audit نمی‌آید — فقط رویداد.
export function listUsersAdmin(): { id: string; name: string; role: number; active: number; changed: number; created: number }[] {
  return db.prepare(`SELECT id, name, role, active, changed, created FROM users ORDER BY role, id`).all() as
    { id: string; name: string; role: number; active: number; changed: number; created: number }[];
}

export function createUser(actor: string, id: string, name: string, role: number, initialCode: string): { ok: boolean; error?: string } {
  if (!/^[a-z0-9][a-z0-9-]{1,23}$/.test(id)) return { ok: false, error: 'شناسهٔ کاربر باید ۲–۲۴ نویسهٔ لاتین کوچک، رقم یا خط تیره باشد.' };
  if (typeof name !== 'string' || !name.trim()) return { ok: false, error: 'نام کاربر لازم است.' };
  if (!Number.isInteger(role) || role < 0 || role >= ROLE_NAMES.length) return { ok: false, error: 'نقش نامعتبر است.' };
  if (typeof initialCode !== 'string' || initialCode.length < 8) return { ok: false, error: 'کد اولیه باید دست‌کم ۸ نویسه باشد.' };
  const dup = db.prepare(`SELECT id FROM users WHERE id = ?`).get(id);
  if (dup) return { ok: false, error: `شناسهٔ «${id}» قبلاً ثبت شده است.` };
  db.prepare(`INSERT INTO users (id, name, role, code_hash, active, created, changed)
              VALUES (?, ?, ?, ?, 1, ?, 0)`).run(id, name.trim(), role, hashCode(initialCode), Date.now());
  auditLog(actor, 'user_create', '', id, `نقش: ${ROLE_NAMES[role]}`);
  return { ok: true };
}

export function setUserActive(actor: string, targetId: string, active: boolean, selfId: string): { ok: boolean; error?: string } {
  const u = db.prepare(`SELECT id, role, active FROM users WHERE id = ?`).get(targetId) as { id: string; role: number; active: number } | undefined;
  if (!u) return { ok: false, error: 'کاربر یافت نشد.' };
  if (targetId === selfId) return { ok: false, error: 'نمی‌توانید نشست خودتان را غیرفعال کنید.' };
  if (!active) {
    // آخرین مدیر فعال را قفل نکن — راهی برای بیرون ماندن همه نیست
    const admins = db.prepare(`SELECT COUNT(*) AS c FROM users WHERE role = 0 AND active = 1`).get() as { c: number };
    if (u.role === 0 && admins.c <= 1) return { ok: false, error: 'حداقل یک مدیر فعال باید بماند.' };
  }
  db.prepare(`UPDATE users SET active = ? WHERE id = ?`).run(active ? 1 : 0, targetId);
  if (!active) db.prepare(`DELETE FROM sessions WHERE user_id = ?`).run(targetId);   // نشست‌های او هم باطل
  auditLog(actor, active ? 'user_activate' : 'user_deactivate', '', targetId, '');
  return { ok: true };
}

export function adminResetCode(actor: string, targetId: string, newCode: string): { ok: boolean; error?: string } {
  if (typeof newCode !== 'string' || newCode.length < 8) return { ok: false, error: 'کد جدید باید دست‌کم ۸ نویسه باشد.' };
  const u = db.prepare(`SELECT id, active FROM users WHERE id = ?`).get(targetId) as { id: string; active: number } | undefined;
  if (!u) return { ok: false, error: 'کاربر یافت نشد.' };
  if (!u.active) return { ok: false, error: 'کاربر غیرفعال است — اول فعالش کنید.' };
  db.prepare(`UPDATE users SET code_hash = ?, changed = 0 WHERE id = ?`).run(hashCode(newCode), targetId);
  db.prepare(`DELETE FROM sessions WHERE user_id = ?`).run(targetId);   // نشست کهنه باطل — ریست یعنی ریست
  auditLog(actor, 'user_reset_code', '', targetId, '');
  return { ok: true };
}

export function sessionFromReq(req: Request): SessionUser | null {
  const cookie = req.headers.get('cookie') || '';
  const m = cookie.match(/(?:^|;\s*)afagh_sess=([A-Za-z0-9]+)/);
  if (m) {
    const u = verifySession(m[1]);
    if (u) return u;
  }
  const auth = req.headers.get('authorization') || '';
  if (auth.startsWith('Bearer ')) return verifySession(auth.slice(7));
  return null;
}
