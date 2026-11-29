/**
 * Daily jobs (overdue notifications, trash purge) — pure scheduling guard, deps injected for tests.
 * The engine's runDailyJobs is idempotent per IST day; this guard only avoids calling it more than hourly.
 */
import type { DailyJobsResult } from '@cms/shared';

export const DAILY_JOBS_MIN_INTERVAL_MS = 60 * 60_000;
export const DAILY_JOBS_LAST_RUN_KEY = 'cms_daily_jobs_last_run';

export function isDue(lastRunMs: number | null, nowMs: number, minIntervalMs = DAILY_JOBS_MIN_INTERVAL_MS): boolean {
  if (lastRunMs == null || !Number.isFinite(lastRunMs)) return true;
  if (lastRunMs > nowMs) return true; // clock moved backwards
  return nowMs - lastRunMs >= minIntervalMs;
}

export interface DailyJobDeps {
  runDailyJobs: () => Promise<DailyJobsResult>;
  getLastRun: () => Promise<string | null>;
  setLastRun: (v: string) => Promise<void>;
  notifyOverdue: (count: number) => Promise<void>;
  now: () => number;
}

let inFlight: Promise<DailyJobsResult | null> | null = null;

/** Runs the jobs when due (or `force`). Concurrent callers share one run. Returns null when skipped. */
export function runDailyJobsIfDue(d: DailyJobDeps, opts: { force?: boolean } = {}): Promise<DailyJobsResult | null> {
  if (inFlight) return inFlight;
  inFlight = (async () => {
    const raw = await d.getLastRun();
    const last = raw == null ? null : Number(raw);
    const now = d.now();
    if (!opts.force && !isDue(last, now)) return null;
    const res = await d.runDailyJobs();
    await d.setLastRun(String(now));
    if (res.overdue_created > 0) {
      try {
        await d.notifyOverdue(res.overdue_created);
      } catch {
        /* notification permission missing — the in-app list still has them */
      }
    }
    return res;
  })().finally(() => {
    inFlight = null;
  });
  return inFlight;
}
