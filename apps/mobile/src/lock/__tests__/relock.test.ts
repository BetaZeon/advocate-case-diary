import { InactivityMonitor, type AppStateName } from '@/session/inactivity';
import { LOCK_IDLE_TIMEOUT_MS } from '../pin';

/** The lock uses the shared InactivityMonitor with no warning phase: it simply re-locks after 30 idle minutes. */
function setup() {
  let t = 0;
  let seq = 0;
  let state: AppStateName = 'active';
  const timers = new Map<number, { at: number; fn: () => void }>();
  const listeners = new Set<(s: AppStateName) => void>();
  const events: string[] = [];
  let busy = false;
  const m = new InactivityMonitor({
    now: () => t,
    timers: {
      setTimeout: (fn, ms) => (timers.set(++seq, { at: t + ms, fn }), seq),
      clearTimeout: (h) => void timers.delete(h as number),
    },
    appState: { current: () => state, subscribe: (l) => (listeners.add(l), () => listeners.delete(l)) },
    isBusy: () => busy,
    onWarn: () => events.push('warn'),
    onWarnCleared: () => {},
    onTimeout: () => events.push(`lock@${t}`),
    timeoutMs: LOCK_IDLE_TIMEOUT_MS,
    warningMs: 0,
  });
  const advance = (ms: number) => {
    const end = t + ms;
    for (;;) {
      if (state !== 'active') break;
      const due = [...timers.entries()].filter(([, v]) => v.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      timers.delete(due[0]);
      t = due[1].at;
      due[1].fn();
    }
    t = end;
  };
  const setState = (s: AppStateName) => {
    state = s;
    listeners.forEach((l) => l(s));
  };
  return { m, events, advance, setState, setBusy: (b: boolean) => (busy = b) };
}

const MIN = 60_000;

describe('re-lock after inactivity', () => {
  it('locks after 30 idle minutes without a warning; touches postpone it', () => {
    const s = setup();
    s.m.start();
    s.advance(20 * MIN);
    s.m.activity();
    s.advance(29 * MIN);
    expect(s.events).toEqual([]);
    s.advance(1 * MIN);
    expect(s.events).toEqual([`lock@${50 * MIN}`]);
  });

  it('time in the background counts (checked on return)', () => {
    const s = setup();
    s.m.start();
    s.setState('background');
    s.advance(45 * MIN);
    expect(s.events).toEqual([]);
    s.setState('active');
    expect(s.events).toEqual([`lock@${45 * MIN}`]);
  });

  it('a short trip to the scanner / share sheet does not lock', () => {
    const s = setup();
    s.m.start();
    s.setState('background');
    s.advance(5 * MIN);
    s.setState('active');
    expect(s.events).toEqual([]);
  });

  it('does not lock while busy (e.g. a picker is open), then locks when idle again', () => {
    const s = setup();
    s.m.start();
    s.setBusy(true);
    s.advance(31 * MIN);
    expect(s.events).toEqual([]);
    s.setBusy(false);
    s.m.notifyIdle();
    expect(s.events.length).toBe(1);
  });
});
