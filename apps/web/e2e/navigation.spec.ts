import { apiClient, expect, test } from './fixtures';
import { uid } from './helpers';

test('sidebar menu lists every BRD §16 entry with count badges; header shows the phone connection', async ({ page }) => {
  await page.goto('/dashboard/');
  const nav = page.getByRole('navigation', { name: 'Main' });
  for (const label of [
    'Dashboard',
    'My Allocated Cases',
    'All Cases',
    'Vakalatnama Pending',
    'Jawabdawa Pending',
    'Jawabdawa To Be Sent',
    'Registration Pending',
    'Archived / Closed',
    'Companies',
    'Reports',
    'Notifications',
    'Settings',
  ]) {
    await expect(nav.getByRole('link', { name: new RegExp(`^${label.replace('/', '\\/')}`) })).toBeVisible();
  }
  await expect(page.getByTestId('nav-count-total')).toHaveText(/^\d+$/);
  await expect(page.getByTestId('connection-status')).toHaveText('Connected to phone');
  await expect(page.getByRole('button', { name: 'Disconnect' })).toBeVisible();
});

test('dashboard counts match the phone’s data', async ({ page, request, token }) => {
  const api = apiClient(request, token);
  const dash = await api.call<{ counts: Record<string, number> }>('get_dashboard');
  await page.goto('/dashboard/');
  for (const key of ['total', 'my_allocated', 'vakalatnama_pending', 'jawabdawa_to_send', 'jawabdawa_pending', 'registration_pending', 'archived']) {
    await expect(page.getByTestId(`count-value-${key}`)).toHaveText(String(dash.counts[key]));
  }
  expect(dash.counts.total).toBeGreaterThan(0); // seeded demo data
});

test('notifications: bell, mark one read, mark all read', async ({ page, request, token }) => {
  const api = apiClient(request, token);
  const companies = await api.call<{ id: string; status: string }[]>('list_companies', { status: 'active' });
  const res = await api.call<{ case_code: string }>('create_case', {
    p_case: { company_id: companies[0]!.id, appointment_date: new Date().toISOString().slice(0, 10), case_title: `E2E Notif ${uid()}`, claimant_name: 'Notif Claimant' },
    p_needs_registration: false,
    p_allow_duplicate: true,
  });
  const title = `New case added: ${res.case_code}`;

  await page.goto('/notifications/');
  await expect(page.getByRole('heading', { name: 'Notifications' })).toBeVisible();
  const item = page.getByRole('list', { name: 'Notifications' }).getByRole('listitem').filter({ hasText: title });
  await expect(item).toHaveCount(1);
  await item.getByRole('button', { name: `Mark “${title}” as read` }).click();
  await expect(item.getByRole('button', { name: /as read/ })).toHaveCount(0);

  await page.getByRole('button', { name: /Notifications, \d+ unread/ }).click();
  await expect(page.getByRole('menuitem', { name: 'View all notifications' })).toBeVisible();
  await page.keyboard.press('Escape');

  const markAll = page.getByRole('main').getByRole('button', { name: 'Mark all read' });
  if (await markAll.isEnabled()) {
    await markAll.click();
    await expect(page.getByRole('button', { name: 'Notifications, 0 unread' })).toBeVisible();
  }
  expect(await api.call<number>('unread_notification_count')).toBe(0);
});

test('settings: thresholds load and save', async ({ page, request, token }) => {
  await page.goto('/settings/');
  const vak = page.getByLabel('Vakalatnama (days)');
  await expect(vak).not.toHaveValue('');
  const before = Number(await vak.inputValue());
  await vak.fill(String(before + 1));
  await page.getByRole('button', { name: 'Save thresholds' }).click();
  await expect(page.getByText('Reminder thresholds saved')).toBeVisible();
  const api = apiClient(request, token);
  expect((await api.call<{ vakalatnama_days: number }>('get_settings')).vakalatnama_days).toBe(before + 1);
  // invalid value is rejected client-side
  await vak.fill('0');
  await page.getByRole('button', { name: 'Save thresholds' }).click();
  await expect(page.getByRole('alert').first()).toBeVisible();
  await vak.fill(String(before));
  await page.getByRole('button', { name: 'Save thresholds' }).click();
  await expect(page.getByText('Reminder thresholds saved').first()).toBeVisible();
});

test('settings: profile saves through update_profile; connection box shows the phone address', async ({ page, request, token }) => {
  await page.goto('/settings/');
  const name = `Adv. E2E ${uid()}`;
  await page.getByLabel('Advocate name').fill(name);
  await page.getByLabel('Mobile number').fill('abc');
  await page.getByRole('button', { name: 'Save profile' }).click();
  await expect(page.getByText('Enter a valid mobile number')).toBeVisible();
  await page.getByLabel('Mobile number').fill('098765 43210');
  await page.getByRole('button', { name: 'Save profile' }).click();
  await expect(page.getByText('Profile saved')).toBeVisible();
  await expect(page.getByLabel('Mobile number')).toHaveValue('+919876543210');
  const profile = await apiClient(request, token).call<{ full_name: string; phone: string }>('get_profile');
  expect(profile).toMatchObject({ full_name: name, phone: '+919876543210' });

  await expect(page.getByTestId('phone-address')).toHaveText(new URL(page.url()).host);
  await expect(page.getByText('Playwright browser')).toBeVisible();
});

test('mobile width shows the drawer menu', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto('/dashboard/');
  await page.getByRole('button', { name: 'Open menu' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('link', { name: /^Companies/ }).click();
  await page.waitForURL('**/companies/');
  await expect(dialog).toBeHidden();
});
