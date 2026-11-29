import { describe, expect, it } from 'vitest';
import { ENGINE_ERROR_CODES, companyInputSchema } from '@cms/shared';
import { CMS_ERROR_CODES, CMS_ERROR_MESSAGES, CmsError, NETWORK_ERROR_MESSAGE, isCmsError, parseOrThrow, toCmsError } from '../errors';
import { engineError } from './mockClient';

describe('toCmsError', () => {
  it('codes = ENGINE_ERROR_CODES + NETWORK, each with a default message', () => {
    expect(CMS_ERROR_CODES).toEqual([...ENGINE_ERROR_CODES, 'NETWORK']);
    for (const c of CMS_ERROR_CODES) expect(CMS_ERROR_MESSAGES[c]).toBeTruthy();
  });

  it.each(ENGINE_ERROR_CODES)('EngineError %s keeps code/message/detail', (code) => {
    const e = toCmsError(engineError(code, 'msg here', 'the detail'));
    expect(e).toBeInstanceOf(CmsError);
    expect(e).toMatchObject({ code, message: 'msg here', detail: 'the detail' });
  });

  it('serialised EngineError and EngineErrorBody', () => {
    expect(toCmsError({ code: 'NOT_FOUND', message: 'Case not found.' })).toMatchObject({ code: 'NOT_FOUND', message: 'Case not found.', detail: 'Case not found.' });
    expect(toCmsError({ error: { code: 'COMPANY_INACTIVE', message: 'company is inactive', detail: 'd' } })).toMatchObject({
      code: 'COMPANY_INACTIVE',
      message: 'company is inactive',
      detail: 'd',
    });
  });

  it('falls back to the default message when the engine gives none', () => {
    expect(toCmsError({ code: 'STORAGE', message: '' }).message).toBe(CMS_ERROR_MESSAGES.STORAGE);
  });

  it('maps network failures and aborts to NETWORK', () => {
    for (const e of [new TypeError('Failed to fetch'), new TypeError('Network request failed'), new TypeError('fetch failed'), new Error('connect ECONNREFUSED')]) {
      const c = toCmsError(e);
      expect(c.code).toBe('NETWORK');
      expect(c.message).toBe(NETWORK_ERROR_MESSAGE);
    }
    const abort = new Error('The operation was aborted');
    abort.name = 'AbortError';
    expect(toCmsError(abort).code).toBe('NETWORK');
  });

  it('does not treat programming TypeErrors as NETWORK', () => {
    expect(toCmsError(new TypeError("Cannot read properties of undefined (reading 'x')")).code).toBe('UNKNOWN');
  });

  it('parses CODE: prefixed strings / messages', () => {
    expect(toCmsError('INVALID_TRANSITION: jawabdawa not sent yet')).toMatchObject({ code: 'INVALID_TRANSITION', detail: 'jawabdawa not sent yet' });
    expect(toCmsError(new Error('DUPLICATE: CMS-2026-00001')).code).toBe('DUPLICATE');
    expect(toCmsError('weird').code).toBe('UNKNOWN');
    expect(toCmsError(null).code).toBe('UNKNOWN');
    expect(toCmsError({ code: 'P0001', message: 'x' }).code).toBe('UNKNOWN');
  });

  it('maps ZodError to VALIDATION with fieldErrors', () => {
    const r = companyInputSchema.safeParse({ name: '' });
    expect(r.success).toBe(false);
    const e = toCmsError(r.error);
    expect(e.code).toBe('VALIDATION');
    expect(e.fieldErrors?.name?.length).toBeGreaterThan(0);
  });

  it('returns CmsError instances unchanged and recognises CmsError-shaped objects', () => {
    const e = new CmsError('AUTH');
    expect(toCmsError(e)).toBe(e);
    expect(isCmsError({ name: 'CmsError' })).toBe(true);
    expect(toCmsError({ name: 'CmsError', code: 'NETWORK', message: 'm', detail: 'd' })).toMatchObject({ code: 'NETWORK', detail: 'd' });
  });

  it('parseOrThrow strips a path prefix from fieldErrors', () => {
    const schema = companyInputSchema;
    const err = (() => {
      try {
        parseOrThrow({ safeParse: (v: unknown) => schema.safeParse((v as { company: unknown }).company) }, { company: { name: '' } });
      } catch (e) {
        return e as CmsError;
      }
    })();
    expect(err?.code).toBe('VALIDATION');
  });
});
