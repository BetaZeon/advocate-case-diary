import { expect, test } from '@playwright/test';
import { login } from './helpers';

// Signs out (revoking its own session), so it uses a fresh login instead of the shared storage state and runs late.
test.use({ storageState: { cookies: [], origins: [] } });

test('inactivity: warning with "Stay signed in", then automatic sign-out in every tab', async ({ page, context }) => {
  // test hook: shorten the 30-minute timeout to 8 s (the override can only shorten it); warning = last 4 s
  await context.addInitScript(() => window.localStorage.setItem('cms:idle-timeout-ms', '8000'));
  await login(page);
  await page.waitForURL('**/dashboard');

  const second = await context.newPage();
  await second.goto('/notifications');
  await expect(second.getByRole('heading', { name: 'Notifications' })).toBeVisible();

  // no activity → warning appears in both tabs
  const warning = page.getByRole('dialog', { name: /Still there/ });
  await expect(warning).toBeVisible({ timeout: 15_000 });
  await expect(second.getByRole('dialog', { name: /Still there/ })).toBeVisible();

  // "Stay signed in" in one tab resets the timer for all tabs
  await warning.getByRole('button', { name: 'Stay signed in' }).click();
  await expect(warning).toBeHidden();
  await expect(second.getByRole('dialog', { name: /Still there/ })).toBeHidden();
  await expect(page).toHaveURL(/\/dashboard/);

  // still no activity → signed out everywhere
  await page.waitForURL(/\/login/, { timeout: 20_000 });
  await expect(page.getByText('You were signed out after 30 minutes of inactivity')).toBeVisible();
  await second.waitForURL(/\/login/, { timeout: 10_000 });

  // the session is really gone
  await page.goto('/dashboard');
  await page.waitForURL(/\/login/);
});
