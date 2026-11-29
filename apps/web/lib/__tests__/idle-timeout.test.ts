import { describe, expect, it } from 'vitest';
import { IDLE_TIMEOUT_MS, effectiveTimeout, idlePhase, warningLead } from '../idle-timeout';

describe('idle timeout', () => {
  it('defaults to 30 minutes and only accepts overrides that shorten it', () => {
    expect(IDLE_TIMEOUT_MS).toBe(30 * 60 * 1000);
    expect(effectiveTimeout(null)).toBe(IDLE_TIMEOUT_MS);
    expect(effectiveTimeout('5000')).toBe(5000);
    expect(effectiveTimeout(String(IDLE_TIMEOUT_MS * 2))).toBe(IDLE_TIMEOUT_MS);
    expect(effectiveTimeout('-1')).toBe(IDLE_TIMEOUT_MS);
    expect(effectiveTimeout('abc')).toBe(IDLE_TIMEOUT_MS);
  });

  it('warns one minute before expiry (half the timeout when shorter)', () => {
    expect(warningLead(IDLE_TIMEOUT_MS)).toBe(60_000);
    expect(warningLead(6000)).toBe(3000);
    const t = IDLE_TIMEOUT_MS;
    expect(idlePhase(1_000, 0, t)).toEqual({ phase: 'active' });
    expect(idlePhase(t - 30_000, 0, t)).toEqual({ phase: 'warning', remainingMs: 30_000 });
    expect(idlePhase(t, 0, t)).toEqual({ phase: 'expired' });
  });
});
