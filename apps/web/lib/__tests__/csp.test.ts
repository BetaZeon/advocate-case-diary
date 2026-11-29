import { describe, expect, it } from 'vitest';
import { buildCsp, makeNonce } from '../csp';

describe('buildCsp', () => {
  it('uses a nonce + strict-dynamic and no unsafe-inline for scripts in production', () => {
    const csp = buildCsp('abc123==', { isDev: false, supabaseUrl: 'https://ref.supabase.co' });
    const script = csp.split('; ').find((d) => d.startsWith('script-src'))!;
    expect(script).toBe("script-src 'self' 'nonce-abc123==' 'strict-dynamic'");
    expect(csp).toContain("connect-src 'self' https://ref.supabase.co wss://ref.supabase.co");
    expect(csp).toContain("frame-src 'self' blob: https://ref.supabase.co");
    expect(csp).toContain('upgrade-insecure-requests');
  });
  it('allows eval and ws: only in development', () => {
    const csp = buildCsp('n', { isDev: true, supabaseUrl: 'http://127.0.0.1:54321' });
    expect(csp).toContain("'unsafe-eval'");
    expect(csp).toContain('ws://127.0.0.1:54321 ws: wss:');
    expect(csp).not.toContain('upgrade-insecure-requests');
  });
  it('makes distinct base64 nonces', () => {
    const a = makeNonce();
    expect(a).toMatch(/^[A-Za-z0-9+/]+={0,2}$/);
    expect(a).not.toBe(makeNonce());
  });
});
