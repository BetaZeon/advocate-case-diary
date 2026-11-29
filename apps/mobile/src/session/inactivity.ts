/**
 * Session inactivity timeout (BRD §17.2) — pure TypeScript, clock / timers / AppState injected for tests.
 *
 *  - Any user interaction calls `activity()` and restarts the countdown.
 *  - `warningMs` before the deadline `onWarn(deadline)` fires (UI: "Stay signed in"); `activity()` clears it.
 *  - At the deadline `onTimeout()` fires — but never while `isBusy()` (an upload is running): the sign-out is
 *    deferred and re-checked when `notifyIdle()` is called or every `busyRecheckMs`.
 *  - Time in the background counts as inactivity: JS timers do not run reliably there, so on return to
 *    'active' the elapsed time since the last interaction is evaluated immediately (30+ min → timeout).
 */

/** The one place the timeout is configured: 30 minutes without interaction (BRD §17.2). */
export const SESSION_IDLE_TIMEOUT_MS = 30 * 60_000;
/** Warning shown this long before the sign-out. */
export const SESSION_IDLE_WARNING_MS = 60_000;

export type AppStateName = 'active' | 'background' | 'inactive' | 'unknown' | 'extension';

export interface InactivityDeps {
  now: () => number;
  timers: { setTimeout(fn: () => void, ms: number): unknown; clearTimeout(h: unknown): void };
  appState: { current(): AppStateName; subscribe(listener: (s: AppStateName) => void): () => void };
  isBusy: () => boolean;
  onWarn: (deadline: number) => void;
  onWarnCleared: () => void;
  onTimeout: () => void;
  timeoutMs?: number;
  warningMs?: number;
  busyRecheckMs?: number;
}

export class InactivityMonitor {
  private lastActivity = 0;
  private timer: unknown = null;
  private warned = false;
  private expired = false;
  private running = false;
  private unsubscribe: (() => void) | null = null;
  private readonly timeoutMs: number;
  private readonly warningMs: number;
  private readonly busyRecheckMs: number;

  constructor(private readonly d: InactivityDeps) {
    this.timeoutMs = d.timeoutMs ?? SESSION_IDLE_TIMEOUT_MS;
    this.warningMs = Math.min(d.warningMs ?? SESSION_IDLE_WARNING_MS, this.timeoutMs);
    this.busyRecheckMs = d.busyRecheckMs ?? 15_000;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.expired = false;
    this.lastActivity = this.d.now();
    this.unsubscribe = this.d.appState.subscribe((s) => this.onAppState(s));
    this.schedule();
  }

  stop(): void {
    this.running = false;
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.clear();
    if (this.warned) {
      this.warned = false;
      this.d.onWarnCleared();
    }
  }

  /** User interaction (touch, "Stay signed in"). */
  activity(): void {
    if (!this.running || this.expired) return;
    this.lastActivity = this.d.now();
    if (this.warned) {
      this.warned = false;
      this.d.onWarnCleared();
    }
    this.schedule();
  }

  /** The busy condition ended (e.g. upload finished) — run a deferred timeout now. */
  notifyIdle(): void {
    if (this.running && !this.expired) this.evaluate();
  }

  get deadline(): number {
    return this.lastActivity + this.timeoutMs;
  }

  private onAppState(s: AppStateName): void {
    if (!this.running) return;
    if (s === 'active') this.evaluate();
    else this.clear(); // background: evaluated on return
  }

  /** Decide what is due now and schedule the next check. */
  private evaluate(): void {
    this.clear();
    if (!this.running || this.expired) return;
    const now = this.d.now();
    const idle = now - this.lastActivity;
    if (idle >= this.timeoutMs) {
      if (this.d.isBusy()) {
        this.timer = this.d.timers.setTimeout(() => this.evaluate(), this.busyRecheckMs);
        return;
      }
      this.expired = true;
      if (this.warned) {
        this.warned = false;
        this.d.onWarnCleared();
      }
      this.d.onTimeout();
      return;
    }
    if (idle >= this.timeoutMs - this.warningMs && !this.warned) {
      this.warned = true;
      this.d.onWarn(this.deadline);
    }
    const next = idle < this.timeoutMs - this.warningMs ? this.timeoutMs - this.warningMs - idle : this.timeoutMs - idle;
    this.timer = this.d.timers.setTimeout(() => this.evaluate(), next);
  }

  private schedule(): void {
    if (this.d.appState.current() === 'active' || this.d.appState.current() === 'unknown') this.evaluate();
    else this.clear();
  }

  private clear(): void {
    if (this.timer != null) {
      this.d.timers.clearTimeout(this.timer);
      this.timer = null;
    }
  }
}
