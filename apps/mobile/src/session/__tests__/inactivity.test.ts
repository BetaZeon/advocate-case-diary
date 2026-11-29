import { InactivityMonitor, SESSION_IDLE_TIMEOUT_MS, SESSION_IDLE_WARNING_MS, type AppStateName } from '../inactivity';

const MIN = 60_000;

function setup(opts: { busy?: boolean } = {}) {
  let t = 0;
  let seq = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  let state: AppStateName = 'active';
  const listeners = new Set<(s: AppStateName) => void>();
  let busy = opts.busy ?? false;
  const events: string[] = [];

  const monitor = new InactivityMonitor({
    now: () => t,
    timers: {
      setTimeout: (fn, ms) => {
        const id = ++seq;
        timers.set(id, { at: t + ms, fn });
        return id;
      },
      clearTimeout: (h) => {
        timers.delete(h as number);
      },
    },
    appState: {
      current: () => state,
      subscribe: (l) => {
        listeners.add(l);
        return () => listeners.delete(l);
      },
    },
    isBusy: () => busy,
    onWarn: (deadline) => events.push(`warn@${t}:deadline=${deadline}`),
    onWarnCleared: () => events.push(`cleared@${t}`),
    onTimeout: () => events.push(`timeout@${t}`),
  });

  /** Advance the clock, firing due timers in order. Timers do not fire while backgrounded (like RN). */
  const advance = (ms: number) => {
    const end = t + ms;
    for (;;) {
      const due = [...timers.entries()].filter(([, x]) => x.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due || state !== 'active') break;
      t = due[1].at;
      timers.delete(due[0]);
      due[1].fn();
    }
    t = end;
  };
  const setState = (s: AppStateName) => {
    state = s;
    for (const l of listeners) l(s);
  };
  return { monitor, advance, setState, events, setBusy: (b: boolean) => (busy = b), now: () => t, pendingTimers: () => timers.size };
}

describe('InactivityMonitor', () => {
  it('uses a 30-minute timeout with a 1-minute warning by default', () => {
    expect(SESSION_IDLE_TIMEOUT_MS).toBe(30 * MIN);
    expect(SESSION_IDLE_WARNING_MS).toBe(MIN);
  });

  it('warns 1 minute before and signs out at 30 minutes of no interaction', () => {
    const s = setup();
    s.monitor.start();
    s.advance(29 * MIN - 1);
    expect(s.events).toEqual([]);
    s.advance(1);
    expect(s.events).toEqual([`warn@${29 * MIN}:deadline=${30 * MIN}`]);
    s.advance(MIN);
    expect(s.events).toEqual([`warn@${29 * MIN}:deadline=${30 * MIN}`, `cleared@${30 * MIN}`, `timeout@${30 * MIN}`]);
    s.advance(60 * MIN);
    expect(s.events.filter((e) => e.startsWith('timeout'))).toHaveLength(1); // fires once
  });

  it('interaction restarts the countdown; "Stay signed in" clears the warning', () => {
    const s = setup();
    s.monitor.start();
    s.advance(20 * MIN);
    s.monitor.activity();
    s.advance(29 * MIN - 1);
    expect(s.events).toEqual([]);
    s.advance(1); // 20 + 29 min → warning
    expect(s.events).toHaveLength(1);
    s.monitor.activity(); // Stay signed in
    expect(s.events[1]).toBe(`cleared@${49 * MIN}`);
    s.advance(29 * MIN - 1);
    expect(s.events).toHaveLength(2);
    s.advance(MIN + 1);
    expect(s.events.at(-1)).toBe(`timeout@${79 * MIN}`);
  });

  it('signs out on resume after 30+ minutes in the background', () => {
    const s = setup();
    s.monitor.start();
    s.advance(5 * MIN);
    s.setState('background');
    s.advance(31 * MIN); // timers do not run while backgrounded
    expect(s.events).toEqual([]);
    s.setState('active');
    expect(s.events).toEqual([`timeout@${36 * MIN}`]);
  });

  it('a short background stay keeps the session and resumes the countdown', () => {
    const s = setup();
    s.monitor.start();
    s.setState('background');
    s.advance(10 * MIN);
    s.setState('active');
    expect(s.events).toEqual([]);
    s.advance(19 * MIN); // 29 min idle in total → warning
    expect(s.events).toEqual([`warn@${29 * MIN}:deadline=${30 * MIN}`]);
  });

  it('resuming inside the warning window shows the warning immediately', () => {
    const s = setup();
    s.monitor.start();
    s.setState('background');
    s.advance(29 * MIN + 30_000);
    s.setState('active');
    expect(s.events).toEqual([`warn@${29 * MIN + 30_000}:deadline=${30 * MIN}`]);
  });

  it('defers the sign-out while an upload is running, then signs out once idle', () => {
    const s = setup({ busy: true });
    s.monitor.start();
    s.advance(30 * MIN);
    expect(s.events.some((e) => e.startsWith('timeout'))).toBe(false);
    s.advance(10 * MIN); // still uploading: rechecked, still deferred
    expect(s.events.some((e) => e.startsWith('timeout'))).toBe(false);
    s.setBusy(false);
    s.monitor.notifyIdle();
    expect(s.events.at(-1)).toBe(`timeout@${40 * MIN}`);
  });

  it('a deferred sign-out also happens on the periodic recheck when the upload ends', () => {
    const s = setup({ busy: true });
    s.monitor.start();
    s.advance(30 * MIN);
    s.setBusy(false);
    s.advance(15_000);
    expect(s.events.at(-1)).toBe(`timeout@${30 * MIN + 15_000}`);
  });

  it('stop() clears timers and an active warning', () => {
    const s = setup();
    s.monitor.start();
    s.advance(29 * MIN);
    s.monitor.stop();
    expect(s.events.at(-1)).toBe(`cleared@${29 * MIN}`);
    expect(s.pendingTimers()).toBe(0);
    s.advance(60 * MIN);
    expect(s.events.some((e) => e.startsWith('timeout'))).toBe(false);
  });
});
