import { describe, expect, it } from 'vitest';
import { safeNext } from '../safe-next';

const ORIGIN = 'https://cms.example.in';

describe('safeNext', () => {
  it.each([
    ['/cases/view/?id=123&tab=documents#x', '/cases/view/?id=123&tab=documents#x'],
    ['/dashboard', '/dashboard'],
    ['/queues/vakalatnama_pending?q=ram%20kumar', '/queues/vakalatnama_pending?q=ram%20kumar'],
    ['/a/../settings', '/settings'],
    // percent-encoded CR/LF stay inert path characters
    ['/%0d%0a', '/%0d%0a'],
  ])('keeps same-origin path %s', (input, out) => {
    expect(safeNext(input, ORIGIN)).toBe(out);
  });

  it.each([
    null,
    undefined,
    '',
    '//evil.com',
    '/\\evil.com',
    '/\\t/evil.com',
    '/\t/evil.com',
    '/\n/evil.com',
    '\\\\evil.com',
    'https://evil.com/dashboard',
    'javascript:alert(1)',
    'dashboard',
    ' /dashboard',
    `/${'a'.repeat(3000)}`,
  ])('falls back to /dashboard/ for %j', (input) => {
    expect(safeNext(input as string | null | undefined, ORIGIN)).toBe('/dashboard/');
  });
});
