// ============================================================
// لایهٔ دادهٔ پایدار بک‌اند — SQLite نهادی Node 24 (node:sqlite)
// الگو از Miniflux: همهٔ آیتم‌های دیده‌شده با شناسهٔ یکتا ذخیره می‌شوند؛
// نظرسنجی تکراری چیزی اضافه نمی‌کند، سلامت هر منبع ماندگار ثبت می‌شود
// و جست‌وجوی سمت سرور روی متنِ نرمال‌شده ممکن می‌شود.
// فایل پایگاه داده در DATA_DIR (در فضای ابر: $PWD/data، فرار per-instance).
// فقط سمت سرور استفاده شود (node: builtin).
// ============================================================
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';

const dir = process.env.DATA_DIR || path.join(process.cwd(), 'data');
fs.mkdirSync(dir, { recursive: true });

export const db = new DatabaseSync(path.join(dir, 'afagh-backend.db'));

// WAL: خوانندگان هم‌زمان (SSE / RSS / API) موقع نوشتن بلاک نمی‌شوند؛
// synchronous=NORMAL: با WAL همان دوام، نوشتن خیلی ارزان‌تر
db.exec(`PRAGMA journal_mode = WAL;`);
db.exec(`PRAGMA synchronous = NORMAL;`);

db.exec(`
CREATE TABLE IF NOT EXISTS items (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  guid      TEXT NOT NULL UNIQUE,
  src       TEXT NOT NULL,
  title     TEXT NOT NULL,
  link      TEXT DEFAULT '',
  pub       INTEGER NOT NULL,
  summary   TEXT DEFAULT '',
  img       TEXT DEFAULT '',
  lang      TEXT DEFAULT '',
  country   TEXT DEFAULT '',
  title_norm   TEXT DEFAULT '',
  summary_norm TEXT DEFAULT '',
  first_seen INTEGER NOT NULL,
  last_seen  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_items_pub ON items(pub DESC);
CREATE INDEX IF NOT EXISTS idx_items_src ON items(src);

CREATE TABLE IF NOT EXISTS feed_state (
  src           TEXT PRIMARY KEY,
  etag          TEXT DEFAULT '',
  last_modified TEXT DEFAULT '',
  last_fetch    INTEGER DEFAULT 0,
  last_ok       INTEGER DEFAULT 0,
  last_latency  INTEGER DEFAULT 0,
  ok_count      INTEGER DEFAULT 0,
  fail_count    INTEGER DEFAULT 0,
  last_error    TEXT DEFAULT ''
);

-- ---------- کارگاه سمت سرور: نسخهٔ ۶ بک‌اند ----------
-- رکوردهای همهٔ بانک‌ها (کشورها، چهره‌ها، نهادها، پروژه‌ها، …)
CREATE TABLE IF NOT EXISTS records (
  bank       TEXT NOT NULL,
  id         TEXT NOT NULL,
  doc        TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  updated_by TEXT DEFAULT '',
  deleted    INTEGER DEFAULT 0,
  PRIMARY KEY (bank, id)
);
CREATE INDEX IF NOT EXISTS idx_records_bank ON records(bank, deleted);

-- کاربران و نشست‌ها — ورود واقعی با کد شخصی و نقش ۵ سطحی
CREATE TABLE IF NOT EXISTS users (
  id        TEXT PRIMARY KEY,
  name      TEXT NOT NULL,
  role      INTEGER NOT NULL,
  code_hash TEXT NOT NULL,
  active    INTEGER DEFAULT 1,
  created   INTEGER NOT NULL,
  changed   INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL,
  created    INTEGER NOT NULL,
  expires    INTEGER NOT NULL,
  last_seen  INTEGER NOT NULL
);

-- دفتر ثبت رخدادها (audit trail) — هر تغییر روی داده ثبت می‌شود
CREATE TABLE IF NOT EXISTS audit_log (
  id     INTEGER PRIMARY KEY AUTOINCREMENT,
  ts     INTEGER NOT NULL,
  actor  TEXT NOT NULL,
  action TEXT NOT NULL,
  bank   TEXT DEFAULT '',
  rid    TEXT DEFAULT '',
  detail TEXT DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_audit_ts ON audit_log(ts);

-- کش ماندگار جست‌وجوی گیت‌هاب (پس از ری‌استارت سرور هم می‌ماند)
CREATE TABLE IF NOT EXISTS gh_cache (
  k    TEXT PRIMARY KEY,
  t    INTEGER NOT NULL,
  data TEXT NOT NULL
);

-- شمارندهٔ بازبینی workspace و نسخهٔ seed
CREATE TABLE IF NOT EXISTS meta (
  k TEXT PRIMARY KEY,
  v TEXT NOT NULL
);

-- صف آرشیو شواهد (Wayback) — خارج از request handler تا API بلاک نشود
-- وضعیت: pending | running | done | failed
CREATE TABLE IF NOT EXISTS archive_jobs (
  id          TEXT PRIMARY KEY,
  url         TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'pending',
  case_id     TEXT DEFAULT '',
  evidence_id TEXT DEFAULT '',
  result_url  TEXT DEFAULT '',
  error       TEXT DEFAULT '',
  created_at  INTEGER NOT NULL,
  finished_at INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_ajob_status ON archive_jobs(status, created_at);

-- گراف روابط موجودیت‌ها (اوسینت) — رابطه‌ای، نه سندی؛ جدای workspace records
-- تا پرس‌وجوی معکوس «این موجودیت در کدام پرونده‌هاست؟» با ایندکس جواب دهد،
-- نه اسکن کامل بانک پرونده‌ها. حذف رکوردها نرم است (deleted=1)؛ لینک‌های
-- آویزان روی خواندن فیلتر می‌شوند (graph.ts) تا هیچ چیزی از دفتر رخداد نیفتد.
CREATE TABLE IF NOT EXISTS entity_links (
  id          TEXT PRIMARY KEY,
  case_id     TEXT NOT NULL,
  target_bank TEXT NOT NULL,
  target_id   TEXT NOT NULL,
  role        TEXT NOT NULL DEFAULT 'مرتبط',
  weight      INTEGER NOT NULL DEFAULT 2,
  created_at  INTEGER NOT NULL,
  created_by  TEXT DEFAULT '',
  UNIQUE(case_id, target_bank, target_id)
);
CREATE INDEX IF NOT EXISTS idx_el_case ON entity_links(case_id);
CREATE INDEX IF NOT EXISTS idx_el_target ON entity_links(target_bank, target_id);

-- قفل ورود (rate-limit) — ضد جست‌وجوی کد شخصی از راه دور
-- ۵ شکست پیاپی در پنجرهٔ ۱۵ دقیقه → قفل تا پایان پنجره؛ پایدار در دیسک
CREATE TABLE IF NOT EXISTS login_throttle (
  member_id    TEXT PRIMARY KEY,
  fails        INTEGER NOT NULL DEFAULT 0,
  window_start INTEGER NOT NULL,
  last_fail    INTEGER NOT NULL DEFAULT 0
);

-- ---------- لایهٔ ریسک سیاسی (v13) ----------
-- از نام‌های نرمال‌شده؛ fetched_at برای تازگی و بچِ شبانه
CREATE TABLE IF NOT EXISTS sanctions_lists (
  list_source TEXT PRIMARY KEY,
  entry_count INTEGER NOT NULL DEFAULT 0,
  payload     TEXT NOT NULL DEFAULT '[]',
  fetched_at  INTEGER NOT NULL DEFAULT 0
);
-- کش تطبیق نامی — طرح کاربر: name_normalized, list_source, matched_entry, fetched_at
-- + bank/rid/actor_name برای ردگیری «کدام رکورد کدام بانک» و match_kind برای exact/similar
CREATE TABLE IF NOT EXISTS sanctions_cache (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  bank           TEXT NOT NULL DEFAULT '',
  rid            TEXT NOT NULL DEFAULT '',
  actor_name     TEXT NOT NULL DEFAULT '',
  name_normalized TEXT NOT NULL,
  list_source    TEXT NOT NULL,
  matched_entry  TEXT NOT NULL DEFAULT '',
  match_kind     TEXT NOT NULL DEFAULT 'exact',
  fetched_at     INTEGER NOT NULL DEFAULT 0
);
-- شاخص‌های سالانهٔ کشورها (V-Dem / Freedom House / …) — CSV واردشدهٔ تحلیل‌گر
CREATE TABLE IF NOT EXISTS country_metrics (
  country    TEXT NOT NULL,
  year       INTEGER NOT NULL,
  metric     TEXT NOT NULL,
  value      REAL,
  source     TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (country, year, metric)
);

-- ---------- لایهٔ هشدار (v14 — مرکز فرماندهی) ----------
-- هشدارها توسط موتور مانیتورها تولید می‌شوند (نه مستقیم از کاربر)؛
-- read برای «خوانده‌شده» و signature-based dedup در meta انجام می‌شود
CREATE TABLE IF NOT EXISTS alerts (
  id        TEXT PRIMARY KEY,
  ts        INTEGER NOT NULL,
  kind      TEXT NOT NULL,          -- sanctions | risk | case | rss
  watch_id  TEXT DEFAULT '',
  watch_label TEXT DEFAULT '',
  severity  TEXT DEFAULT 'info',    -- high | info
  title     TEXT NOT NULL,
  detail    TEXT DEFAULT '',
  read      INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_alerts_unread ON alerts(read, ts DESC);
`);

const sha1 = (s: string) => createHash('sha1').update(s).digest('hex');

// نرمال‌سازی متن برای جست‌وجو — هماهنگ با norm سمت کلاینت (بدون وابستگی به React)
export const normText = (s: string) =>
  (s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

export interface RawItem {
  title: string;
  link: string;
  pub: number;
  summary: string;
  img: string;
}
export interface ItemMeta { lang?: string; country?: string; }

// درج آیتم‌ها؛ برمی‌گرداند چند مورد واقعاً تازه بود
export function upsertItems(srcId: string, meta: ItemMeta, raws: RawItem[]): number {
  const now = Date.now();
  const ins = db.prepare(`
    INSERT OR IGNORE INTO items (guid, src, title, link, pub, summary, img, lang, country, title_norm, summary_norm, first_seen, last_seen)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const touch = db.prepare('UPDATE items SET last_seen = ?, summary = ? WHERE guid = ?');
  let added = 0;
  for (const r of raws) {
    const title = (r.title || '').trim().slice(0, 400);
    if (!title) continue;
    const link = (r.link || '').trim();
    const guid = `${srcId}|${link ? link : 't:' + sha1(normText(title)).slice(0, 24)}`;
    const summary = (r.summary || '').slice(0, 900);
    const pub = Number.isFinite(r.pub) && r.pub > 0 ? r.pub : now;
    const res = ins.run(
      guid, srcId, title, link, pub,
      summary, (r.img || '').slice(0, 600),
      meta.lang || '', meta.country || '',
      normText(title), normText(summary),
      now, now,
    );
    if (Number(res.changes) > 0) added++; // درج واقعی
    else touch.run(now, summary, guid);   // دیده‌شده — فقط لمس
  }
  return added;
}

export interface ItemRow {
  id: number; src: string; title: string; link: string; pub: number;
  summary: string; img: string; lang: string; country: string;
}

export interface QueryOpts { src?: string; q?: string; since?: number; until?: number; offset?: number; limit?: number; }

function whereFor(opts: QueryOpts): { sql: string; args: (string | number)[] } {
  const where: string[] = [];
  const args: (string | number)[] = [];
  if (opts.src) { where.push('src = ?'); args.push(opts.src); }
  if (opts.q) {
    const n = '%' + normText(opts.q).slice(0, 100) + '%';
    where.push('(title_norm LIKE ? OR summary_norm LIKE ?)');
    args.push(n, n);
  }
  if (opts.since && opts.since > 0) { where.push('pub > ?'); args.push(opts.since); }
  if (opts.until && opts.until > 0) { where.push('pub <= ?'); args.push(opts.until); }
  return { sql: where.length ? 'WHERE ' + where.join(' AND ') : '', args };
}

export function queryItems(opts: QueryOpts = {}): ItemRow[] {
  const { sql, args } = whereFor(opts);
  const limit = Math.min(Math.max(opts.limit || 60, 1), 200);
  const offset = Math.max(opts.offset || 0, 0);
  return db.prepare(`SELECT id, src, title, link, pub, summary, img, lang, country
               FROM items ${sql}
               ORDER BY pub DESC LIMIT ${limit} OFFSET ${offset}`).all(...args) as unknown as ItemRow[];
}

// شمارش کل ردیف‌های منطبق — برای «N خبر یافت شد» و hasMore در آرشیو
export function countMatched(opts: QueryOpts = {}): number {
  const { sql, args } = whereFor(opts);
  return Number((db.prepare(`SELECT COUNT(*) AS c FROM items ${sql}`).get(...args) as { c: number }).c);
}

// شمارش خبر به تفکیک روز — ریل روزشمار آرشیو (مرز روز: UTC، نمایش سمت کلاینت فارسی می‌شود)
export function groupDays(opts: QueryOpts = {}, limit = 14): { d: number; n: number }[] {
  const { sql, args } = whereFor(opts);
  return db.prepare(`SELECT (pub - (pub % 86400000)) AS d, COUNT(*) AS n
               FROM items ${sql}
               GROUP BY d ORDER BY d DESC LIMIT ${limit}`).all(...args) as unknown as { d: number; n: number }[];
}

export function countItems(): number {
  return Number((db.prepare('SELECT COUNT(*) AS c FROM items').get() as { c: number }).c);
}

export function perSourceCounts(): Record<string, number> {
  const rows = db.prepare('SELECT src, COUNT(*) AS c FROM items GROUP BY src').all() as { src: string; c: number }[];
  return Object.fromEntries(rows.map(r => [r.src, Number(r.c)]));
}

// ---------- سلامت منبع‌ها (ماندگار) ----------
export interface FeedState {
  etag: string; last_modified: string; last_fetch: number; last_ok: number;
  last_latency: number; ok_count: number; fail_count: number; last_error: string;
}

export function getFeedState(srcId: string): FeedState | null {
  const r = db.prepare('SELECT * FROM feed_state WHERE src = ?').get(srcId);
  return (r as unknown as FeedState) || null;
}

export function markOk(srcId: string, latency: number, fetched: number, etag?: string | null, lastModified?: string | null) {
  void fetched; // شمارندهٔ ok فقط تعداد واکشی موفق را می‌شمارد
  db.prepare(`
    INSERT INTO feed_state (src, etag, last_modified, last_fetch, last_ok, last_latency, ok_count, fail_count, last_error)
    VALUES (?, ?, ?, ?, ?, ?, 1, 0, '')
    ON CONFLICT(src) DO UPDATE SET
      etag = excluded.etag, last_modified = excluded.last_modified,
      last_fetch = excluded.last_fetch, last_ok = excluded.last_ok,
      last_latency = excluded.last_latency, ok_count = ok_count + 1,
      fail_count = 0, last_error = ''
  `).run(srcId, etag || '', lastModified || '', Date.now(), Date.now(), latency);
}

export function markFail(srcId: string, latency: number, error: string) {
  db.prepare(`
    INSERT INTO feed_state (src, last_fetch, last_latency, fail_count, last_error)
    VALUES (?, ?, ?, 1, ?)
    ON CONFLICT(src) DO UPDATE SET
      last_fetch = excluded.last_fetch, last_latency = excluded.last_latency,
      fail_count = fail_count + 1, last_error = excluded.last_error
  `).run(srcId, Date.now(), latency, error);
}

// ---------- پالایش: آرشیو با عمق واقعی — حداکثر ۳۰ روز / ۲۰ هزار ردیف ----------
// آرشیو باید عمیق بماند؛ حذف زودهنگام یعنی «آرشیو نداریم»
export function pruneItems(maxAgeDays = 30, maxRows = 20000): void {
  const cutoff = Date.now() - maxAgeDays * 24 * 60 * 60 * 1000;
  db.prepare(`DELETE FROM items WHERE pub < ?
              AND id NOT IN (SELECT id FROM items ORDER BY pub DESC LIMIT 500)`).run(cutoff);
  db.prepare(`DELETE FROM items WHERE id NOT IN (SELECT id FROM items ORDER BY pub DESC LIMIT ?)`).run(maxRows);
}

// ---------- شمارندهٔ بازبینی workspace — برای ETag و همگام‌سازی زنده ----------
export function getRev(): number {
  const r = db.prepare(`SELECT v FROM meta WHERE k = 'rev'`).get() as { v: string } | undefined;
  return r ? Number(r.v) : 0;
}

export function bumpRev(): number {
  const next = getRev() + 1;
  db.prepare(`INSERT INTO meta (k, v) VALUES ('rev', ?)
              ON CONFLICT(k) DO UPDATE SET v = excluded.v`).run(String(next));
  return next;
}

// ---------- دفتر ثبت رخدادها ----------
export function auditLog(actor: string, action: string, bank = '', rid = '', detail = ''): void {
  db.prepare(`INSERT INTO audit_log (ts, actor, action, bank, rid, detail)
              VALUES (?, ?, ?, ?, ?, ?)`).run(Date.now(), actor, action, bank, rid, detail.slice(0, 400));
}

export function getAudit(limit = 200): { ts: number; actor: string; action: string; bank: string; rid: string; detail: string }[] {
  return db.prepare(`SELECT ts, actor, action, bank, rid, detail
                     FROM audit_log ORDER BY id DESC LIMIT ?`).all(Math.min(limit, 500)) as
    { ts: number; actor: string; action: string; bank: string; rid: string; detail: string }[];
}

// ---------- نگهداری دوره‌ای (زمان‌بند صدا می‌زند) ----------
// جدول‌های پیوستِ زمانی بدون پالایش بی‌رویه بزرگ می‌شوند:
//   • audit_log: سقف ۲۰هزار رخداد اخیر (پاسخ‌گویی، نه انبار بی‌انتها)
//   • sessions: نشست‌های منقضی/غیرفعال حذف می‌شوند (اسلاید ۷روزه خودش تمدید می‌کند)
//   • archive_jobs: کارهای تمام‌شدهٔ قدیمی‌تر از ۱۴ روز
export function dbMaintenance(): void {
  const now = Date.now();
  db.prepare(`DELETE FROM audit_log WHERE id NOT IN (SELECT id FROM audit_log ORDER BY id DESC LIMIT 20000)`).run();
  db.prepare(`DELETE FROM sessions WHERE expires < ?`).run(now);
  db.prepare(`DELETE FROM archive_jobs WHERE status IN ('done', 'failed') AND created_at < ?`).run(now - 14 * 24 * 3600 * 1000);
  // هشدارها: سقف ۵۰۰ — قدیمی‌ترین‌ها حذف (خوانده‌شده‌ها ارزش ردگیری بلندمدت ندارند)
  db.prepare(`DELETE FROM alerts WHERE id NOT IN (SELECT id FROM alerts ORDER BY ts DESC LIMIT 500)`).run();
}
