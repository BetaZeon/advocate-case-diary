import {
  PermanentUploadError,
  type EnqueueInput,
  type TimerApi,
  type UploadJob,
  type UploadQueueDeps,
} from './types';

export const DEFAULT_MAX_ATTEMPTS = 5;
export const DEFAULT_BASE_DELAY_MS = 2_000;
export const DEFAULT_MAX_DELAY_MS = 5 * 60_000;

/** Exponential backoff: base · 2^(attempt-1), capped. attempt is 1-based (the attempt that just failed). */
export function backoffDelay(attempt: number, baseMs = DEFAULT_BASE_DELAY_MS, maxMs = DEFAULT_MAX_DELAY_MS): number {
  const exp = Math.max(0, attempt - 1);
  return Math.min(maxMs, baseMs * 2 ** exp);
}

function errorMessage(e: unknown): string {
  if (e instanceof Error && e.message) return e.message;
  if (typeof e === 'string') return e;
  return 'Upload failed';
}

const defaultTimers: TimerApi = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
};

type Listener = (jobs: readonly UploadJob[]) => void;

/**
 * Sequential, persistent upload queue.
 *  - start(): load persisted jobs (an interrupted 'uploading' job becomes 'pending'), listen for
 *    reconnects, process.
 *  - Each failure increments `attempts`; retried with exponential backoff; after `maxAttempts`
 *    (or a PermanentUploadError) the job becomes 'failed' and waits for retry()/remove().
 *  - Failures that happen because the device went offline do not consume an attempt.
 *  - Success: job removed, local copy deleted, onJobSucceeded called.
 */
export class UploadQueue {
  private jobs: UploadJob[] = [];
  private listeners = new Set<Listener>();
  private readyPromise: Promise<void> | null = null;
  private running = false;
  private rerun = false;
  private timer: unknown = null;
  private unsubscribeNetwork: (() => void) | null = null;
  private saveChain: Promise<void> = Promise.resolve();
  private stopped = false;

  private readonly now: () => number;
  private readonly timers: TimerApi;
  private readonly maxAttempts: number;
  private readonly baseDelayMs: number;
  private readonly maxDelayMs: number;

  constructor(private readonly deps: UploadQueueDeps) {
    this.now = deps.now ?? Date.now;
    this.timers = deps.timers ?? defaultTimers;
    this.maxAttempts = deps.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
    this.baseDelayMs = deps.baseDelayMs ?? DEFAULT_BASE_DELAY_MS;
    this.maxDelayMs = deps.maxDelayMs ?? DEFAULT_MAX_DELAY_MS;
  }

  // ------------------------------------------------------------ lifecycle

  /** Idempotent. Resolves once persisted jobs are loaded (processing continues in the background). */
  start(): Promise<void> {
    if (!this.readyPromise) {
      this.stopped = false;
      this.readyPromise = (async () => {
        let loaded: UploadJob[] = [];
        try {
          loaded = await this.deps.storage.load();
        } catch (e) {
          this.deps.onError?.(e);
        }
        this.jobs = loaded.map((j) => (j.status === 'uploading' ? { ...j, status: 'pending', progress: 0 } : { ...j, progress: 0 }));
        this.emit();
        this.unsubscribeNetwork = this.deps.network.subscribe((online) => {
          if (online) this.onReconnect();
        });
      })();
      void this.readyPromise.then(() => this.process());
    }
    return this.readyPromise;
  }

  stop(): void {
    this.stopped = true;
    this.unsubscribeNetwork?.();
    this.unsubscribeNetwork = null;
    this.clearTimer();
    this.readyPromise = null;
  }

  /** Wait until all pending persistence writes have finished (tests / before app exit). */
  flush(): Promise<void> {
    return this.saveChain;
  }

  // ------------------------------------------------------------ public API

  getJobs(): readonly UploadJob[] {
    return this.jobs;
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    listener(this.jobs);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** Copies the file into queue storage, persists the job and kicks the processor. */
  async enqueue(input: EnqueueInput): Promise<UploadJob> {
    await this.start();
    const id = this.deps.newId();
    const { uri, sizeBytes } = await this.deps.files.importFile(input.sourceUri, id, input.fileName);
    if (input.deleteSource && this.deps.files.deleteSource) {
      try {
        await this.deps.files.deleteSource(input.sourceUri);
      } catch {
        /* temp file; ignore */
      }
    }
    const job: UploadJob = {
      id,
      caseId: input.caseId,
      caseLabel: input.caseLabel ?? null,
      categoryId: input.categoryId,
      categoryName: input.categoryName ?? null,
      fileName: input.fileName,
      mimeType: input.mimeType,
      localUri: uri,
      sizeBytes,
      attempts: 0,
      status: 'pending',
      error: null,
      nextAttemptAt: 0,
      createdAt: this.now(),
      progress: 0,
    };
    this.jobs = [...this.jobs, job];
    this.persist();
    void this.process();
    return job;
  }

  /** Reset a failed (or waiting) job and try it now. */
  async retry(id: string): Promise<void> {
    await this.start();
    this.update(id, { status: 'pending', attempts: 0, error: null, nextAttemptAt: 0, progress: 0 });
    void this.process();
  }

  async retryAllFailed(): Promise<void> {
    await this.start();
    this.jobs = this.jobs.map((j) => (j.status === 'failed' ? { ...j, status: 'pending', attempts: 0, error: null, nextAttemptAt: 0 } : j));
    this.persist();
    void this.process();
  }

  /** Remove a job (not while it is uploading) and delete its local copy. */
  async remove(id: string): Promise<void> {
    await this.start();
    const job = this.jobs.find((j) => j.id === id);
    if (!job || job.status === 'uploading') return;
    this.jobs = this.jobs.filter((j) => j.id !== id);
    this.persist();
    try {
      await this.deps.files.remove(job.localUri);
    } catch (e) {
      this.deps.onError?.(e);
    }
  }

  /** Run the processor now (e.g. on app foreground). Due jobs only, unless `force`. */
  async processNow(force = false): Promise<void> {
    await this.start();
    if (force) {
      this.jobs = this.jobs.map((j) => (j.status === 'pending' ? { ...j, nextAttemptAt: 0 } : j));
    }
    await this.process();
  }

  // ------------------------------------------------------------ internals

  private onReconnect(): void {
    // Connectivity is back: waiting jobs should not sit out the rest of their backoff.
    this.jobs = this.jobs.map((j) => (j.status === 'pending' ? { ...j, nextAttemptAt: 0 } : j));
    void this.process();
  }

  private async process(): Promise<void> {
    if (this.stopped || !this.readyPromise) return;
    if (this.running) {
      this.rerun = true;
      return;
    }
    this.running = true;
    try {
      do {
        this.rerun = false;
        await this.drain();
      } while (this.rerun && !this.stopped);
    } finally {
      this.running = false;
      this.scheduleNext();
    }
  }

  private async drain(): Promise<void> {
    for (;;) {
      if (this.stopped) return;
      const now = this.now();
      const job = this.jobs.find((j) => j.status === 'pending' && j.nextAttemptAt <= now);
      if (!job) return;
      if (!(await this.deps.network.isOnline())) return; // resumes via network.subscribe
      await this.runJob(job);
    }
  }

  private async runJob(job: UploadJob): Promise<void> {
    this.update(job.id, { status: 'uploading', progress: 0, error: null });
    let lastEmit = 0;
    try {
      await this.deps.uploader.upload({ ...job, status: 'uploading' }, (fraction) => {
        const t = this.now();
        if (fraction < 1 && t - lastEmit < 150) return; // throttle UI updates
        lastEmit = t;
        this.setProgress(job.id, fraction);
      });
    } catch (e) {
      await this.handleFailure(job.id, e);
      return;
    }
    // success
    const done = this.jobs.find((j) => j.id === job.id) ?? job;
    this.jobs = this.jobs.filter((j) => j.id !== job.id);
    this.persist();
    try {
      await this.deps.files.remove(done.localUri);
    } catch (e) {
      this.deps.onError?.(e);
    }
    try {
      this.deps.onJobSucceeded?.(done);
    } catch (e) {
      this.deps.onError?.(e);
    }
  }

  private async handleFailure(id: string, e: unknown): Promise<void> {
    const job = this.jobs.find((j) => j.id === id);
    if (!job) return;
    const message = errorMessage(e);
    let online = true;
    try {
      online = await this.deps.network.isOnline();
    } catch {
      online = true;
    }
    if (!online && !(e instanceof PermanentUploadError)) {
      // Lost connection mid-upload: does not count as an attempt.
      this.update(id, { status: 'pending', progress: 0, error: 'Waiting for connection', nextAttemptAt: 0 });
      return;
    }
    const attempts = job.attempts + 1;
    if (e instanceof PermanentUploadError || attempts >= this.maxAttempts) {
      this.update(id, { status: 'failed', attempts, progress: 0, error: message });
      return;
    }
    this.update(id, {
      status: 'pending',
      attempts,
      progress: 0,
      error: message,
      nextAttemptAt: this.now() + backoffDelay(attempts, this.baseDelayMs, this.maxDelayMs),
    });
  }

  private scheduleNext(): void {
    this.clearTimer();
    if (this.stopped) return;
    const waiting = this.jobs.filter((j) => j.status === 'pending');
    if (waiting.length === 0) return;
    const next = Math.min(...waiting.map((j) => j.nextAttemptAt));
    const delay = Math.max(0, next - this.now());
    if (delay === 0) return; // due now → only blocked by being offline; reconnect resumes
    this.timer = this.timers.setTimeout(() => {
      this.timer = null;
      void this.process();
    }, delay);
  }

  private clearTimer(): void {
    if (this.timer != null) {
      this.timers.clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private update(id: string, patch: Partial<UploadJob>): void {
    this.jobs = this.jobs.map((j) => (j.id === id ? { ...j, ...patch } : j));
    this.persist();
  }

  private setProgress(id: string, progress: number): void {
    this.jobs = this.jobs.map((j) => (j.id === id ? { ...j, progress } : j));
    this.emit(); // transient — not persisted
  }

  private persist(): void {
    this.emit();
    const snapshot = this.jobs;
    this.saveChain = this.saveChain
      .then(() => this.deps.storage.save(snapshot))
      .catch((e: unknown) => {
        this.deps.onError?.(e);
      });
  }

  private emit(): void {
    for (const l of this.listeners) l(this.jobs);
  }
}
