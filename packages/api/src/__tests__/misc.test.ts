import { describe, expect, it } from 'vitest';
import { companyInputSchema } from '@cms/shared';
import { companyCaseCount, createCompany, deleteCompany, getCompany, listCompanies, setCompanyStatus, updateCompany } from '../companies';
import { getDashboard } from '../dashboard';
import { listNotifications, markAllNotificationsRead, markNotificationRead, unreadNotificationCount } from '../notifications';
import { getSettings, updateSettings } from '../settings';
import { exportReport, getReportData } from '../reports';
import { getChangeVersion, getProfile, isPhoneIdentifier, normalizePhone, pair, updateProfile } from '../profile';
import { CmsError } from '../errors';
import { createMockClient, engineError } from './mockClient';

const COMPANY = '22222222-2222-4222-8222-222222222222';

describe('companies', () => {
  it('list/get/count map to engine methods', async () => {
    const { client, calls } = createMockClient({ call: (m) => (m === 'company_case_count' ? 3 : []) });
    await listCompanies(client, { status: 'active', search: '  tata ' });
    await listCompanies(client);
    await getCompany(client, COMPANY);
    await expect(companyCaseCount(client, COMPANY)).resolves.toBe(3);
    expect(calls.call).toEqual([
      { method: 'list_companies', args: { status: 'active', search: 'tata' } },
      { method: 'list_companies', args: {} },
      { method: 'get_company', args: { id: COMPANY } },
      { method: 'company_case_count', args: { company_id: COMPANY } },
    ]);
  });

  it('createCompany validates before calling', async () => {
    const { client, calls } = createMockClient();
    const err = (await createCompany(client, { name: '' } as never).catch((e: unknown) => e)) as CmsError;
    expect(err.code).toBe('VALIDATION');
    expect(err.fieldErrors?.name?.length).toBeGreaterThan(0);
    expect(calls.call).toHaveLength(0);
    const input = companyInputSchema.parse({ name: 'Tata AIG' });
    await createCompany(client, input);
    expect(calls.call[0]).toMatchObject({ method: 'create_company', args: { input: { name: 'Tata AIG' } } });
  });

  it('createCompany passes the engine DUPLICATE message through', async () => {
    const { client } = createMockClient({
      call: () => {
        throw engineError('DUPLICATE', 'A company with this name already exists.');
      },
    });
    await expect(createCompany(client, companyInputSchema.parse({ name: 'Tata' }))).rejects.toMatchObject({
      code: 'DUPLICATE',
      message: 'A company with this name already exists.',
    });
  });

  it('updateCompany sends only provided keys; setCompanyStatus wraps it', async () => {
    const { client, calls } = createMockClient();
    await updateCompany(client, COMPANY, { name: '  New name ' });
    await setCompanyStatus(client, COMPANY, 'inactive');
    expect(calls.call).toEqual([
      { method: 'update_company', args: { id: COMPANY, patch: { name: 'New name' } } },
      { method: 'update_company', args: { id: COMPANY, patch: { status: 'inactive' } } },
    ]);
  });

  it('deleteCompany surfaces the engine VALIDATION message', async () => {
    const { client, calls } = createMockClient({
      call: () => {
        throw engineError('VALIDATION', 'Company has cases; mark it Inactive instead.');
      },
    });
    const err = await deleteCompany(client, 'c1').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(CmsError);
    expect(err).toMatchObject({ code: 'VALIDATION', message: 'Company has cases; mark it Inactive instead.' });
    expect(calls.call).toEqual([{ method: 'delete_company', args: { id: 'c1' } }]);
  });

  it('deleteCompany resolves on success', async () => {
    const { client } = createMockClient();
    await expect(deleteCompany(client, 'c1')).resolves.toBeUndefined();
  });
});

describe('settings', () => {
  it('getSettings → get_settings', async () => {
    const s = { owner_id: 'o', vakalatnama_days: 7, jawabdawa_sent_days: 15, registration_days: 30, updated_at: 'x' };
    const { client, calls } = createMockClient({ call: () => s });
    await expect(getSettings(client)).resolves.toBe(s);
    expect(calls.call).toEqual([{ method: 'get_settings', args: {} }]);
  });

  it('updateSettings coerces and validates', async () => {
    const { client, calls } = createMockClient();
    await updateSettings(client, { vakalatnama_days: '10' as never, jawabdawa_sent_days: 20, registration_days: 30 });
    expect(calls.call).toEqual([{ method: 'update_settings', args: { vakalatnama_days: 10, jawabdawa_sent_days: 20, registration_days: 30 } }]);
    await expect(updateSettings(client, { vakalatnama_days: 0, jawabdawa_sent_days: 20, registration_days: 30 })).rejects.toMatchObject({
      code: 'VALIDATION',
    });
    await expect(updateSettings(client, { vakalatnama_days: 5, jawabdawa_sent_days: 400, registration_days: 30 })).rejects.toMatchObject({
      code: 'VALIDATION',
    });
    expect(calls.call).toHaveLength(1);
  });
});

describe('notifications / dashboard', () => {
  it('maps paging and flags', async () => {
    const { client, calls } = createMockClient({ call: (m) => (m === 'unread_notification_count' ? 4 : m === 'mark_all_notifications_read' ? 2 : null) });
    await listNotifications(client);
    await listNotifications(client, { page: 2, pageSize: 10, unreadOnly: true });
    await expect(unreadNotificationCount(client)).resolves.toBe(4);
    await markNotificationRead(client, 'n1');
    await expect(markAllNotificationsRead(client)).resolves.toBe(2);
    await getDashboard(client);
    expect(calls.call).toEqual([
      { method: 'list_notifications', args: { page: 1, page_size: 20 } },
      { method: 'list_notifications', args: { page: 2, page_size: 10, unread_only: true } },
      { method: 'unread_notification_count', args: {} },
      { method: 'mark_notification_read', args: { p_id: 'n1' } },
      { method: 'mark_all_notifications_read', args: {} },
      { method: 'get_dashboard', args: {} },
    ]);
  });
});

describe('reports', () => {
  it('getReportData maps empty filters to null', async () => {
    const { client, calls } = createMockClient();
    await getReportData(client, { report: 'ageing', from: '', company_id: COMPANY });
    expect(calls.call).toEqual([{ method: 'get_report', args: { p_report: 'ageing', p_from: null, p_to: null, p_company_id: COMPANY } }]);
  });

  it('exportReport validates then uses the transport', async () => {
    const { client, calls } = createMockClient();
    await expect(exportReport(client, { report: 'nope' as never, format: 'pdf' })).rejects.toMatchObject({ code: 'VALIDATION' });
    const out = await exportReport(client, { report: 'ageing', format: 'pdf' });
    expect(calls.exportReport).toEqual([{ report: 'ageing', format: 'pdf' }]);
    expect(out).toMatchObject({ fileName: 'ageing.pdf', uri: 'file:///tmp/r.pdf' });
  });
});

describe('profile', () => {
  it('getProfile / getChangeVersion', async () => {
    const { client, calls } = createMockClient({ call: (m) => (m === 'get_change_version' ? 9 : { id: 'u' }) });
    await getProfile(client);
    await expect(getChangeVersion(client)).resolves.toBe(9);
    expect(calls.call.map((c) => c.method)).toEqual(['get_profile', 'get_change_version']);
  });

  it('updateProfile sends only given keys, normalises phone/email, clears with empty strings', async () => {
    const { client, calls } = createMockClient();
    await updateProfile(client, { full_name: '  A. Tripathi ', phone: '98765 43210' });
    await updateProfile(client, { email: ' Adv@Example.COM ' });
    await updateProfile(client, { phone: '', email: null });
    expect(calls.call.map((c) => c.args)).toEqual([
      { full_name: 'A. Tripathi', phone: '+919876543210' },
      { email: 'adv@example.com' },
      { phone: null, email: null },
    ]);
  });

  it('updateProfile rejects bad email / phone', async () => {
    const { client, calls } = createMockClient();
    await expect(updateProfile(client, { email: 'nope' })).rejects.toMatchObject({ code: 'VALIDATION', fieldErrors: { email: expect.any(Array) } });
    await expect(updateProfile(client, { phone: '123' })).rejects.toMatchObject({ code: 'VALIDATION' });
    expect(calls.call).toHaveLength(0);
  });

  it('pair goes through client.auth', async () => {
    const { client } = createMockClient();
    await expect(pair(client, '123456')).resolves.toEqual({ idleTimeoutMinutes: 30 });
  });

  it.each([
    ['9876543210', '+919876543210'],
    ['098765-43210', '+919876543210'],
    ['+44 7700 900123', '+447700900123'],
  ])('phone helpers %s → %s', (input, out) => {
    expect(isPhoneIdentifier(input)).toBe(true);
    expect(normalizePhone(input)).toBe(out);
  });
});
