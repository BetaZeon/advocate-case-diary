import { DAILY_JOBS_MIN_INTERVAL_MS, isDue, runDailyJobsIfDue, type DailyJobDeps } from '../schedule';

const H = 60 * 60_000;

function deps(over: Partial<DailyJobDeps> = {}) {
  let last: string | null = null;
  let now = 10 * H;
  const calls = { run: 0, notify: [] as number[] };
  const d: DailyJobDeps = {
    runDailyJobs: async () => {
      calls.run++;
      return { overdue_created: 2, documents_purged: 0 };
    },
    getLastRun: async () => last,
    setLastRun: async (v) => void (last = v),
    notifyOverdue: async (n) => void calls.notify.push(n),
    now: () => now,
    ...over,
  };
  return { d, calls, advance: (ms: number) => (now += ms), getLast: () => last };
}

describe('daily job guard', () => {
  it('isDue: first run, hourly, clock skew', () => {
    expect(isDue(null, 0)).toBe(true);
    expect(isDue(1000, 1000 + DAILY_JOBS_MIN_INTERVAL_MS - 1)).toBe(false);
    expect(isDue(1000, 1000 + DAILY_JOBS_MIN_INTERVAL_MS)).toBe(true);
    expect(isDue(5000, 1000)).toBe(true);
  });

  it('runs at most hourly and notifies when overdue items were created', async () => {
    const t = deps();
    expect(await runDailyJobsIfDue(t.d)).toEqual({ overdue_created: 2, documents_purged: 0 });
    expect(t.calls.notify).toEqual([2]);
    t.advance(30 * 60_000);
    expect(await runDailyJobsIfDue(t.d)).toBeNull();
    expect(t.calls.run).toBe(1);
    expect(await runDailyJobsIfDue(t.d, { force: true })).not.toBeNull();
    t.advance(H);
    await runDailyJobsIfDue(t.d);
    expect(t.calls.run).toBe(3);
  });

  it('does not notify when nothing new is overdue, and shares a concurrent run', async () => {
    const t = deps({ runDailyJobs: async () => ({ overdue_created: 0, documents_purged: 1 }) });
    const [a, b] = await Promise.all([runDailyJobsIfDue(t.d), runDailyJobsIfDue(t.d)]);
    expect(a).toBe(b);
    expect(t.calls.notify).toEqual([]);
  });

  it('a notification failure does not fail the run', async () => {
    const t = deps({ notifyOverdue: async () => Promise.reject(new Error('no permission')) });
    await expect(runDailyJobsIfDue(t.d)).resolves.toMatchObject({ overdue_created: 2 });
    expect(t.getLast()).not.toBeNull();
  });
});
