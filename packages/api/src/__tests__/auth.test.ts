import { describe, expect, it } from 'vitest';
import { isPhoneIdentifier, normalizePhone, signIn } from '../auth';
import { createMockClient } from './mockClient';

describe('phone detection / normalisation', () => {
  it.each([
    ['9876543210', '+919876543210'],
    ['98765 43210', '+919876543210'],
    ['098765-43210', '+919876543210'],
    ['919876543210', '+919876543210'],
    ['+91 98765 43210', '+919876543210'],
    ['+44 7700 900123', '+447700900123'],
  ])('%s → %s', (input, out) => {
    expect(isPhoneIdentifier(input)).toBe(true);
    expect(normalizePhone(input)).toBe(out);
  });

  it.each(['advocate@example.com', '12345', 'abc9876543210', '98765'])('%s is not a phone', (v) => {
    expect(isPhoneIdentifier(v)).toBe(false);
  });
});

describe('signIn', () => {
  it('routes a 10-digit mobile to phone-login with +91 and sets the session', async () => {
    const { client, calls } = createMockClient({
      invoke: () => ({ data: { access_token: 'A', refresh_token: 'R' }, error: null }),
    });
    await signIn(client, ' 98765 43210 ', 'secret123');
    expect(calls.invoke).toEqual([{ name: 'phone-login', opts: { body: { phone: '+919876543210', password: 'secret123' } } }]);
    expect(calls.setSession).toEqual([{ access_token: 'A', refresh_token: 'R' }]);
    expect(calls.signInWithPassword).toHaveLength(0);
  });

  it('routes an email to signInWithPassword', async () => {
    const { client, calls } = createMockClient();
    await signIn(client, 'Advocate@Example.com', 'secret123');
    expect(calls.signInWithPassword).toEqual([{ email: 'advocate@example.com', password: 'secret123' }]);
    expect(calls.invoke).toHaveLength(0);
  });

  it('maps phone-login 401 to AUTH', async () => {
    const res = new Response(JSON.stringify({ error: 'INVALID_CREDENTIALS' }), { status: 401, headers: { 'Content-Type': 'application/json' } });
    const { client, calls } = createMockClient({
      invoke: () => ({ data: null, error: { name: 'FunctionsHttpError', message: 'non-2xx', context: res } }),
    });
    await expect(signIn(client, '9876543210', 'badpass12')).rejects.toMatchObject({ code: 'AUTH', message: 'Invalid mobile number or password.' });
    expect(calls.setSession).toHaveLength(0);
  });

  it('maps bad email credentials to AUTH', async () => {
    const { client } = createMockClient({
      signInWithPassword: () => ({
        data: { session: null },
        error: { __isAuthError: true, name: 'AuthApiError', code: 'invalid_credentials', status: 400, message: 'Invalid login credentials' },
      }),
    });
    await expect(signIn(client, 'a@b.com', 'badpass12')).rejects.toMatchObject({ code: 'AUTH' });
  });
});
