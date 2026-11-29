import { isResetPasswordLink, parseRecoveryLink } from '../recoveryLink';

describe('parseRecoveryLink', () => {
  it('implicit flow: tokens in the fragment', () => {
    expect(parseRecoveryLink('cmsmobile://reset-password#access_token=a.b.c&expires_in=3600&refresh_token=r1&token_type=bearer&type=recovery')).toEqual({
      kind: 'tokens',
      accessToken: 'a.b.c',
      refreshToken: 'r1',
      type: 'recovery',
    });
  });

  it('PKCE flow: code in the query', () => {
    expect(parseRecoveryLink('cmsmobile://reset-password?code=abc-123')).toEqual({ kind: 'code', code: 'abc-123' });
  });

  it('errors (expired / used link) win over everything else', () => {
    const r = parseRecoveryLink('cmsmobile://reset-password#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired');
    expect(r).toEqual({ kind: 'error', code: 'otp_expired', message: expect.stringContaining('expired') });
    expect(parseRecoveryLink('cmsmobile://reset-password?error=server_error&error_description=Boom%21')).toEqual({ kind: 'error', code: 'server_error', message: 'Boom!' });
  });

  it('no params / no url', () => {
    expect(parseRecoveryLink('cmsmobile://reset-password')).toEqual({ kind: 'none' });
    expect(parseRecoveryLink(null)).toEqual({ kind: 'none' });
  });

  it('recognises reset-password links', () => {
    expect(isResetPasswordLink('cmsmobile://reset-password#access_token=x')).toBe(true);
    expect(isResetPasswordLink('exp+case-diary://reset-password?code=1')).toBe(true);
    expect(isResetPasswordLink('cmsmobile://case/1')).toBe(false);
  });
});
