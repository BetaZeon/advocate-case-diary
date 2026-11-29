import { expect, test } from '@playwright/test';
import { login } from './helpers';

// Runs last: signing out revokes the session server-side, which would invalidate the shared storage state.
test.use({ storageState: { cookies: [], origins: [] } });

test('logout returns to the login page and protects app pages', async ({ page }) => {
  await login(page);
  await page.waitForURL('**/dashboard');
  await page.getByRole('button', { name: 'User menu' }).click();
  await page.getByRole('menuitem', { name: 'Log out' }).click();
  await page.waitForURL(/\/login/);
  await page.goto('/queues/my_allocated');
  await page.waitForURL(/\/login/);
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
});
