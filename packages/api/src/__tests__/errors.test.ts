import { describe, expect, it } from 'vitest';
import { CmsError, toCmsError } from '../errors';
import { companyInputSchema } from '@cms/shared';
import { deleteCompany } from '../companies';
import { createMockClient } from './mockClient';

describe('toCmsError', () => {
  it("parses 'INVALID_TRANSITION: ...' from a PostgrestError", () => {
    const e = toCmsError({ code: 'P0001', message: 'INVALID_TRANSITION: jawabdawa not sent yet', details: null, hint: null });
    expect(e).toBeInstanceOf(CmsError);
    expect(e.code).toBe('INVALID_TRANSITION');
    expect(e.detail).toBe('jawabdawa not sent yet');
    expect(e.message).toBe('Jawabdawa not sent yet');
    expect(e.sqlState).toBe('P0001');
  });

  it.each([
    ['COMPANY_INACTIVE: company is inactive', 'COMPANY_INACTIVE'],
    ['NOT_FOUND: case not found', 'NOT_FOUND'],
    ['VALIDATION: bad date', 'VALIDATION'],
    ['DUPLICATE: exists', 'DUPLICATE'],
  ])('%s → %s', (message, code) => {
    expect(toCmsError({ code: 'P0001', message }).code).toBe(code);
  });

  it('maps SQLSTATEs and transport errors', () => {
    expect(toCmsError({ code: '23505', message: 'duplicate key' }).code).toBe('DUPLICATE');
    expect(toCmsError({ code: '42501', message: 'permission denied' }).code).toBe('AUTH');
    expect(toCmsError({ code: 'PGRST116', message: 'no rows' }).code).toBe('NOT_FOUND');
    expect(toCmsError(new TypeError('Failed to fetch')).code).toBe('NETWORK');
    expect(toCmsError(new TypeError('Network request failed')).code).toBe('NETWORK');
    expect(toCmsError({ __isStorageError: true, name: 'StorageApiError', message: 'x' }).code).toBe('STORAGE');
    expect(toCmsError({ name: 'FunctionsFetchError', message: 'x' }).code).toBe('NETWORK');
    expect(toCmsError('weird').code).toBe('UNKNOWN');
    expect(toCmsError(null).code).toBe('UNKNOWN');
  });

  it('maps ZodError to VALIDATION with fieldErrors', () => {
    const r = companyInputSchema.safeParse({ name: '' });
    expect(r.success).toBe(false);
    const e = toCmsError(r.error);
    expect(e.code).toBe('VALIDATION');
    expect(e.fieldErrors?.name?.length).toBeGreaterThan(0);
  });

  it('returns CmsError instances unchanged', () => {
    const e = new CmsError('AUTH');
    expect(toCmsError(e)).toBe(e);
  });
});

describe('deleteCompany', () => {
  it('maps FK violation 23503 to a friendly VALIDATION error', async () => {
    const { client, calls } = createMockClient({
      from: () => ({ data: null, error: { code: '23503', message: 'update or delete on table "companies" violates foreign key constraint', details: 'Key is still referenced' } }),
    });
    const err = await deleteCompany(client, 'c1').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(CmsError);
    expect(err).toMatchObject({ code: 'VALIDATION', message: 'Company has cases; mark it Inactive instead.' });
    expect(calls.from[0]).toEqual({ table: 'companies', chain: [{ method: 'delete', args: [] }, { method: 'eq', args: ['id', 'c1'] }] });
  });

  it('resolves on success', async () => {
    const { client } = createMockClient({ from: () => ({ data: null, error: null }) });
    await expect(deleteCompany(client, 'c1')).resolves.toBeUndefined();
  });
});
