import { expect, test } from '@playwright/test';

test('sidebar menu lists every BRD §16 entry with count badges', async ({ page }) => {
  await page.goto('/dashboard');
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
});

test('notifications page and bell work', async ({ page }) => {
  await page.goto('/notifications');
  await expect(page.getByRole('heading', { name: 'Notifications' })).toBeVisible();
  await page.getByRole('button', { name: /Notifications, \d+ unread/ }).click();
  await expect(page.getByRole('menuitem', { name: 'View all notifications' })).toBeVisible();
});

test('settings thresholds load and save', async ({ page }) => {
  await page.goto('/settings');
  const vak = page.getByLabel('Vakalatnama (days)');
  await expect(vak).not.toHaveValue('');
  const value = await vak.inputValue();
  await vak.fill(value);
  await page.getByRole('button', { name: 'Save thresholds' }).click();
  await expect(page.getByText('Reminder thresholds saved')).toBeVisible();
});

test('mobile width shows the drawer menu', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto('/dashboard');
  await page.getByRole('button', { name: 'Open menu' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('link', { name: /^Companies/ }).click();
  await page.waitForURL('**/companies');
  await expect(dialog).toBeHidden();
});

test('settings: mobile number is saved in E.164 through set_profile_phone', async ({ page }) => {
  await page.goto('/settings');
  const phone = page.getByLabel('Mobile number');
  await expect(phone).toHaveValue('+919876543210');
  await phone.fill('abc');
  await page.getByRole('button', { name: 'Save number' }).click();
  await expect(page.getByText('Enter a valid mobile number')).toBeVisible();
  // same number in a local format: normalised back to the seeded E.164 value (keeps phone login working)
  await phone.fill('098765 43210');
  await page.getByRole('button', { name: 'Save number' }).click();
  await expect(page.getByText('Mobile number saved: +919876543210')).toBeVisible();
  await expect(page.getByTestId('profile-phone-value')).toHaveText('+919876543210');
});
