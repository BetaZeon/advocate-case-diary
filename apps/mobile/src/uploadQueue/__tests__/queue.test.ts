import { UploadQueue, backoffDelay } from '../queue';
import { PermanentUploadError, type UploadJob, type Uploader, type UploadQueueDeps } from '../types';

/** Manual clock + timers so backoff can be tested without real waiting. */
function fakeClock() {
  let t = 1_000_000;
  let seq = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  return {
    now: () => t,
    timers: {
      setTimeout: (fn: () => void, ms: number) => {
        const id = ++seq;
        timers.set(id, { at: t + ms, fn });
        return id;
      },
      clearTimeout: (h: unknown) => {
        timers.delete(h as number);
      },
    },
    pending: () => [...timers.values()].map((x) => x.at - t),
    /** Advance time and fire due timers. */
    advance: async (ms: number) => {
      t += ms;
      for (const [id, x] of [...timers.entries()]) {
        if (x.at <= t) {
          timers.delete(id);
          x.fn();
        }
      }
      await settle();
    },
  };
}

async function settle(): Promise<void> {
  for (let i = 0; i < 20; i++) await Promise.resolve();
  await new Promise<void>((r) => setImmediate(() => r()));
  for (let i = 0; i < 20; i++) await Promise.resolve();
}

function setup(opts: { online?: boolean; uploader?: Uploader; persisted?: UploadJob[]; maxAttempts?: number } = {}) {
  const clock = fakeClock();
  let online = opts.online ?? true;
  const netListeners = new Set<(o: boolean) => void>();
  let stored: UploadJob[] = opts.persisted ?? [];
  const files = new Map<string, number>();
  const removed: string[] = [];
  const succeeded: UploadJob[] = [];
  let idSeq = 0;
  const uploader: Uploader = opts.uploader ?? { upload: jest.fn(async () => undefined) };

  for (const j of stored) files.set(j.localUri, j.sizeBytes);

  const deps: UploadQueueDeps = {
    storage: {
      load: async () => stored.map((j) => ({ ...j })),
      save: async (jobs) => {
        stored = jobs.map((j) => ({ ...j }));
      },
    },
    files: {
      importFile: async (source, jobId, fileName) => {
        const uri = `file:///docs/uploads/${jobId}-${fileName}`;
        files.set(uri, 1234);
        return { uri, sizeBytes: 1234 };
      },
      remove: async (uri) => {
        removed.push(uri);
        files.delete(uri);
      },
      deleteSource: async () => undefined,
    },
    network: {
      isOnline: () => online,
      subscribe: (l) => {
        netListeners.add(l);
        return () => netListeners.delete(l);
      },
    },
    uploader,
    newId: () => `job-${++idSeq}`,
    now: clock.now,
    timers: clock.timers,
    maxAttempts: opts.maxAttempts ?? 5,
    baseDelayMs: 1000,
    maxDelayMs: 60_000,
    onJobSucceeded: (j) => succeeded.push(j),
  };
  const queue = new UploadQueue(deps);
  return {
    queue,
    clock,
    files,
    removed,
    succeeded,
    stored: () => stored,
    setOnline: (o: boolean) => {
      online = o;
      for (const l of netListeners) l(o);
    },
  };
}

const input = {
  caseId: 'case-1',
  categoryId: 'cat-1',
  fileName: 'scan.pdf',
  mimeType: 'application/pdf',
  sourceUri: 'file:///cache/scan.pdf',
};

describe('backoffDelay', () => {
  it('doubles per attempt and caps', () => {
    expect(backoffDelay(1, 1000, 60_000)).toBe(1000);
    expect(backoffDelay(2, 1000, 60_000)).toBe(2000);
    expect(backoffDelay(3, 1000, 60_000)).toBe(4000);
    expect(backoffDelay(10, 1000, 60_000)).toBe(60_000);
  });
});

describe('UploadQueue', () => {
  it('enqueue copies the file, persists a pending job, uploads it, then removes job + local copy', async () => {
    const upload = jest.fn(async (_job: UploadJob, onProgress: (f: number) => void) => {
      onProgress(0.5);
      onProgress(1);
    });
    const t = setup({ uploader: { upload } });
    await t.queue.start();
    const job = await t.queue.enqueue(input);
    expect(job.localUri).toBe('file:///docs/uploads/job-1-scan.pdf');
    expect(job.status).toBe('pending');
    await settle();
    await t.queue.flush();

    expect(upload).toHaveBeenCalledTimes(1);
    expect(upload.mock.calls[0]![0]).toMatchObject({ id: 'job-1', caseId: 'case-1', categoryId: 'cat-1', status: 'uploading' });
    expect(t.queue.getJobs()).toHaveLength(0);
    expect(t.stored()).toHaveLength(0);
    expect(t.removed).toEqual(['file:///docs/uploads/job-1-scan.pdf']);
    expect(t.files.size).toBe(0);
    expect(t.succeeded.map((j) => j.id)).toEqual(['job-1']);
  });

  it('retries with exponential backoff and succeeds on a later attempt', async () => {
    let calls = 0;
    const upload = jest.fn(async () => {
      calls++;
      if (calls < 3) throw new Error('HTTP 500');
    });
    const t = setup({ uploader: { upload } });
    await t.queue.start();
    await t.queue.enqueue(input);
    await settle();

    expect(upload).toHaveBeenCalledTimes(1);
    let [j] = t.queue.getJobs();
    expect(j).toMatchObject({ status: 'pending', attempts: 1, error: 'HTTP 500' });
    expect(t.clock.pending()).toEqual([1000]);

    await t.clock.advance(999);
    expect(upload).toHaveBeenCalledTimes(1); // not yet due
    await t.clock.advance(1);
    expect(upload).toHaveBeenCalledTimes(2);
    [j] = t.queue.getJobs();
    expect(j).toMatchObject({ attempts: 2 });
    expect(t.clock.pending()).toEqual([2000]); // doubled

    await t.clock.advance(2000);
    expect(upload).toHaveBeenCalledTimes(3);
    expect(t.queue.getJobs()).toHaveLength(0);
    expect(t.succeeded).toHaveLength(1);
  });

  it('marks the job failed after max attempts and keeps the local file; retry() resets it', async () => {
    let fail = true;
    const upload = jest.fn(async () => {
      if (fail) throw new Error('server down');
    });
    const t = setup({ uploader: { upload }, maxAttempts: 5 });
    await t.queue.start();
    await t.queue.enqueue(input);
    await settle();
    for (let i = 0; i < 10; i++) await t.clock.advance(60_000);

    expect(upload).toHaveBeenCalledTimes(5);
    const [j] = t.queue.getJobs();
    expect(j).toMatchObject({ status: 'failed', attempts: 5, error: 'server down' });
    expect(t.clock.pending()).toEqual([]); // nothing scheduled for failed jobs
    expect(t.removed).toEqual([]); // local copy kept for retry
    await t.queue.flush();
    expect(t.stored()[0]).toMatchObject({ status: 'failed', attempts: 5 });

    fail = false;
    await t.queue.retry(j!.id);
    await settle();
    expect(upload).toHaveBeenCalledTimes(6);
    expect(t.queue.getJobs()).toHaveLength(0);
  });

  it('PermanentUploadError fails immediately without retries', async () => {
    const upload = jest.fn(async () => {
      throw new PermanentUploadError('File type not allowed');
    });
    const t = setup({ uploader: { upload } });
    await t.queue.start();
    await t.queue.enqueue(input);
    await settle();
    expect(upload).toHaveBeenCalledTimes(1);
    expect(t.queue.getJobs()[0]).toMatchObject({ status: 'failed', attempts: 1, error: 'File type not allowed' });
  });

  it('does not upload while offline and resumes automatically on reconnect', async () => {
    const upload = jest.fn(async () => undefined);
    const t = setup({ uploader: { upload }, online: false });
    await t.queue.start();
    await t.queue.enqueue(input);
    await t.queue.enqueue({ ...input, fileName: 'photo.jpg', mimeType: 'image/jpeg' });
    await settle();
    expect(upload).not.toHaveBeenCalled();
    expect(t.queue.getJobs().map((j) => j.status)).toEqual(['pending', 'pending']);

    t.setOnline(true);
    await settle();
    expect(upload).toHaveBeenCalledTimes(2);
    expect(t.queue.getJobs()).toHaveLength(0);
  });

  it('a failure caused by going offline does not consume an attempt; reconnect skips the backoff', async () => {
    let t: ReturnType<typeof setup>;
    let calls = 0;
    const upload = jest.fn(async () => {
      calls++;
      if (calls === 1) {
        t.setOnline(false);
        throw new Error('Network request failed');
      }
    });
    t = setup({ uploader: { upload } });
    await t.queue.start();
    await t.queue.enqueue(input);
    await settle();
    expect(t.queue.getJobs()[0]).toMatchObject({ status: 'pending', attempts: 0 });

    t.setOnline(true);
    await settle();
    expect(upload).toHaveBeenCalledTimes(2);
    expect(t.queue.getJobs()).toHaveLength(0);
  });

  it('resumes persisted jobs on start; an interrupted "uploading" job is retried', async () => {
    const persisted: UploadJob[] = [
      {
        id: 'old-1',
        caseId: 'case-9',
        categoryId: 'cat-1',
        fileName: 'a.pdf',
        mimeType: 'application/pdf',
        localUri: 'file:///docs/uploads/old-1-a.pdf',
        sizeBytes: 10,
        attempts: 1,
        status: 'uploading',
        error: null,
        nextAttemptAt: 0,
        createdAt: 1,
        progress: 0.4,
      },
    ];
    const upload = jest.fn(async () => undefined);
    const t = setup({ uploader: { upload }, persisted });
    await t.queue.start();
    await settle();
    expect(upload).toHaveBeenCalledTimes(1);
    expect(upload.mock.calls[0]).toBeDefined();
    expect(t.removed).toEqual(['file:///docs/uploads/old-1-a.pdf']);
    expect(t.queue.getJobs()).toHaveLength(0);
  });

  it('remove() deletes a failed job and its local file', async () => {
    const upload = jest.fn(async () => {
      throw new PermanentUploadError('bad');
    });
    const t = setup({ uploader: { upload } });
    await t.queue.start();
    const job = await t.queue.enqueue(input);
    await settle();
    await t.queue.remove(job.id);
    await t.queue.flush();
    expect(t.queue.getJobs()).toHaveLength(0);
    expect(t.stored()).toHaveLength(0);
    expect(t.removed).toEqual([job.localUri]);
  });

  it('notifies subscribers with progress', async () => {
    const upload = jest.fn(async (_j: UploadJob, onProgress: (f: number) => void) => {
      onProgress(0.25);
    });
    const t = setup({ uploader: { upload } });
    const seen: string[] = [];
    t.queue.subscribe((jobs) => {
      const j = jobs[0];
      if (j) seen.push(`${j.status}:${j.progress}`);
    });
    await t.queue.start();
    await t.queue.enqueue(input);
    await settle();
    expect(seen).toContain('pending:0');
    expect(seen).toContain('uploading:0');
    expect(seen).toContain('uploading:0.25');
  });
});
