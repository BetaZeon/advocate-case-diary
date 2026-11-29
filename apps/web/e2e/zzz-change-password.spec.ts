import { expect, test } from '@playwright/test';

// Runs LAST (file name): a real password change makes GoTrue revoke the user's other sessions, including the shared
// e2e storage-state session, which would break later specs that call GoTrue-validated endpoints (export-report).
test('settings: change password requires the current password', async ({ page }) => {
  const ORIGINAL = 'Password123!';
  const TEMP = `Temp-${Date.now()}!`;
  await page.goto('/settings');
  const current = page.getByLabel('Current password');
  const next = page.getByLabel('New password', { exact: true });
  const confirm = page.getByLabel('Confirm new password');
  const submit = page.getByRole('button', { name: 'Change password' });

  await current.fill('definitely-wrong');
  await next.fill(TEMP);
  await confirm.fill(TEMP);
  await submit.click();
  await expect(page.getByText('Current password is incorrect')).toBeVisible();

  await current.fill(ORIGINAL);
  await submit.click();
  await expect(page.getByText('Password updated')).toBeVisible();

  // restore the seeded password so the other specs keep working
  await current.fill(TEMP);
  await next.fill(ORIGINAL);
  await confirm.fill(ORIGINAL);
  await submit.click();
  await expect(page.getByText('Password updated').first()).toBeVisible();
  await expect(current).toHaveValue('');
});
