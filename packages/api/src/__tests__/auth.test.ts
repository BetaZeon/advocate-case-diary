import { describe, expect, it } from 'vitest';
import { changePassword, isPhoneIdentifier, normalizePhone, setProfilePhone, signIn } from '../auth';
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

  it('maps phone-login 429 (lockout) to AUTH with the friendly message', async () => {
    const res = new Response(JSON.stringify({ error: 'TOO_MANY_ATTEMPTS' }), { status: 429, headers: { 'Content-Type': 'application/json' } });
    const { client, calls } = createMockClient({
      invoke: () => ({ data: null, error: { name: 'FunctionsHttpError', message: 'non-2xx', context: res } }),
    });
    await expect(signIn(client, '9876543210', 'whatever12')).rejects.toMatchObject({
      code: 'AUTH',
      message: 'Too many attempts. Try again in 15 minutes.',
      sqlState: '429',
    });
    expect(calls.setSession).toHaveLength(0);
  });

  it('maps a GoTrue 429 on email sign-in to the same friendly AUTH message', async () => {
    const { client } = createMockClient({
      signInWithPassword: () => ({
        data: { session: null },
        error: { __isAuthError: true, name: 'AuthApiError', code: 'over_request_rate_limit', status: 429, message: 'Request rate limit reached' },
      }),
    });
    await expect(signIn(client, 'a@b.com', 'whatever12')).rejects.toMatchObject({ code: 'AUTH', message: 'Too many attempts. Try again in 15 minutes.' });
  });
});

describe('changePassword', () => {
  it('re-authenticates with the current password, then updates', async () => {
    const { client, calls } = createMockClient({ email: 'adv@example.com' });
    await changePassword(client, 'OldPass123', 'NewPass456');
    expect(calls.signInWithPassword).toEqual([{ email: 'adv@example.com', password: 'OldPass123' }]);
    expect(calls.updateUser).toEqual([{ password: 'NewPass456' }]);
  });

  it('wrong current password → AUTH "Current password is incorrect" and no update', async () => {
    const { client, calls } = createMockClient({
      signInWithPassword: () => ({
        data: { session: null },
        error: { __isAuthError: true, name: 'AuthApiError', code: 'invalid_credentials', status: 400, message: 'Invalid login credentials' },
      }),
    });
    await expect(changePassword(client, 'wrong', 'NewPass456')).rejects.toMatchObject({ code: 'AUTH', message: 'Current password is incorrect' });
    expect(calls.updateUser).toHaveLength(0);
  });

  it('validates the new password length before any network call', async () => {
    const { client, calls } = createMockClient();
    await expect(changePassword(client, 'OldPass123', 'short')).rejects.toMatchObject({ code: 'VALIDATION' });
    expect(calls.signInWithPassword).toHaveLength(0);
  });

  it('requires a session with an email', async () => {
    const { client } = createMockClient({ email: null });
    await expect(changePassword(client, 'OldPass123', 'NewPass456')).rejects.toMatchObject({ code: 'AUTH' });
  });
});

describe('setProfilePhone', () => {
  it('calls rpc set_profile_phone and returns the stored E.164 value', async () => {
    const { client, calls } = createMockClient({ rpc: () => ({ data: '+919876543210', error: null }) });
    await expect(setProfilePhone(client, ' 98765 43210 ')).resolves.toBe('+919876543210');
    expect(calls.rpc).toEqual([{ name: 'set_profile_phone', args: { p_phone: '98765 43210' } }]);
  });

  it('clears with null for an empty value', async () => {
    const { client, calls } = createMockClient({ rpc: () => ({ data: null, error: null }) });
    await expect(setProfilePhone(client, '  ')).resolves.toBeNull();
    expect(calls.rpc).toEqual([{ name: 'set_profile_phone', args: { p_phone: null } }]);
  });

  it('surfaces DUPLICATE from the DB', async () => {
    const { client } = createMockClient({
      rpc: () => ({ data: null, error: { code: 'P0001', message: 'DUPLICATE: this mobile number is already registered to another account' } }),
    });
    await expect(setProfilePhone(client, '9876543210')).rejects.toMatchObject({ code: 'DUPLICATE' });
  });
});
