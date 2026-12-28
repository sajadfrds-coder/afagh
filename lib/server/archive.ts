// ============================================================
// آرشیو خودکار شواهد (Wayback Machine) — صف‌دار، نه هم‌زمان با درخواست
// چرا صف؟ ذخیرهٔ Wayback گاهی ۱۰–۳۰ ثانیه طول می‌کشد؛ اگر مستقیم در
// request handler صدا زده می‌شد، کل API کارگاه بلاک می‌شد. پس:
//   POST /api/archive  → فقط رکورد pending در archive_jobs می‌گذارد (202)
//   زمان‌بند (هر تیک ۶۰ثانیه‌ای) → processArchiveQueue() صف را می‌خواباند
// نتیجهٔ موفق: پیوند نزدیک‌ترین نسخهٔ آرشیو در فیلد archiveUrl همان
// EvidenceEntry داخل پروندهٔ cases نوشته می‌شود (updateRecord — با audit).
// ============================================================
import { db } from './db';
import { updateRecord } from './workspace';
import { normalizeEvidence } from '@/lib/evidence';
import { emit } from './bus';

const genJobId = (): string =>
  'aj' + Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4);

const MAX_PER_TICK = 2;      // هر تیک حداکثر ۲ کار — آرام و مؤدبانه با archive.org
const FETCH_TIMEOUT_MS = 25_000;

export interface EnqueueInput { url: string; caseId: string; evidenceId: string; }

export function enqueueArchive(input: EnqueueInput): { id: string } {
  const id = genJobId();
  db.prepare(`INSERT INTO archive_jobs (id, url, status, case_id, evidence_id, created_at)
              VALUES (?, ?, 'pending', ?, ?, ?)`)
    .run(id, input.url, input.caseId, input.evidenceId, Date.now());
  return { id };
}

export function jobsForCase(caseId: string): {
  id: string; url: string; status: string; evidenceId: string;
  resultUrl: string; error: string; createdAt: number;
}[] {
  const rows = db.prepare(`SELECT id, url, status, evidence_id, result_url, error, created_at
                           FROM archive_jobs WHERE case_id = ? ORDER BY created_at DESC LIMIT 50`)
    .all(caseId) as Record<string, string | number>[];
  return rows.map(r => ({
    id: String(r.id), url: String(r.url), status: String(r.status),
    evidenceId: String(r.evidence_id), resultUrl: String(r.result_url),
    error: String(r.error), createdAt: Number(r.created_at),
  }));
}

const fetchTimeout = (url: string, ms = FETCH_TIMEOUT_MS): Promise<Response> =>
  fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(ms) });

// نزدیک‌ترین نسخهٔ آرشیو موجود — API عمومی و JSONدار archive.org
async function closestSnapshot(url: string): Promise<string | null> {
  try {
    const res = await fetchTimeout(
      `https://archive.org/wayback/available?url=${encodeURIComponent(url)}`, 15_000);
    if (!res.ok) return null;
    const j = (await res.json()) as {
      archived_snapshots?: { closest?: { url?: string; status?: string; available?: boolean } };
    };
    const c = j.archived_snapshots?.closest;
    if (c?.url && c.status === '200') return c.url as string;
    return null;
  } catch { return null; }
}

async function processJob(jobId: string): Promise<void> {
  const job = db.prepare(`SELECT * FROM archive_jobs WHERE id = ?`).get(jobId) as
    { id: string; url: string; case_id: string; evidence_id: string } | undefined;
  if (!job) return;

  let resultUrl: string | null = await closestSnapshot(job.url);
  if (!resultUrl) {
    // نسخه‌ای نبود — درخواست ذخیرهٔ تازه (گرفتن پاسخ کافی است؛ خودش اسنپ‌شات می‌سازد)
    try {
      const save = await fetchTimeout(`https://web.archive.org/save/${job.url}`, 30_000);
      void save;
      // پس از save، چند لحظه صبر و پرس‌وجوی دوباره
      await new Promise(r => setTimeout(r, 3_000));
      resultUrl = await closestSnapshot(job.url);
    } catch { /* ذخیره ناموفق — پایین failed می‌شود */ }
  }

  if (resultUrl) {
    db.prepare(`UPDATE archive_jobs SET status = 'done', result_url = ?, error = '', finished_at = ?
                WHERE id = ?`).run(resultUrl, Date.now(), jobId);
    // نوشتن archiveUrl داخل خود EvidenceEntry پرونده
    if (job.case_id && job.evidence_id) {
      const cur = db.prepare(`SELECT doc FROM records WHERE bank = 'cases' AND id = ? AND deleted = 0`)
        .get(job.case_id) as { doc: string } | undefined;
      if (cur) {
        try {
          const doc = JSON.parse(cur.doc) as Record<string, unknown>;
          const entries = normalizeEvidence(doc.evidence);
          let touched = false;
          for (const e of entries) {
            if (e.id === job.evidence_id && !e.archiveUrl) { e.archiveUrl = resultUrl; touched = true; }
          }
          if (touched) updateRecord('cases', job.case_id, { evidence: entries }, 'سیستم (آرشیو خودکار)');
        } catch { /* سند خراب — کار انجام شده، فقط نوشتن ناموفق */ }
      }
    }
    emit('workspace', { action: 'archive', rev: -1, by: 'سیستم', jobId });
  } else {
    db.prepare(`UPDATE archive_jobs SET status = 'failed', error = ?, finished_at = ?
                WHERE id = ?`).run('آرشیو در دسترس نشد — بعداً دوباره تلاش کنید', Date.now(), jobId);
  }
}

export async function processArchiveQueue(): Promise<{ processed: number; done: number; failed: number }> {
  const pending = db.prepare(`SELECT id FROM archive_jobs WHERE status = 'pending'
                              ORDER BY created_at LIMIT ?`).all(MAX_PER_TICK) as { id: string }[];
  if (pending.length === 0) return { processed: 0, done: 0, failed: 0 };
  let done = 0, failed = 0;
  for (const p of pending) {
    db.prepare(`UPDATE archive_jobs SET status = 'running' WHERE id = ? AND status = 'pending'`).run(p.id);
    try {
      await processJob(p.id);
      const st = db.prepare(`SELECT status FROM archive_jobs WHERE id = ?`).get(p.id) as { status: string };
      if (st?.status === 'done') done++; else failed++;
    } catch {
      db.prepare(`UPDATE archive_jobs SET status = 'failed', error = ?, finished_at = ?
                  WHERE id = ?`).run('خطای پردازش صف', Date.now(), p.id);
      failed++;
    }
  }
  return { processed: pending.length, done, failed };
}
