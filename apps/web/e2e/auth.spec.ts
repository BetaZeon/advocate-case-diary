import { expect, test } from '@playwright/test';
import { login } from './helpers';

test.describe('authentication', () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test('redirects to login when signed out', async ({ page }) => {
    await page.goto('/dashboard');
    await page.waitForURL(/\/login/);
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  });

  test('wrong password shows an error', async ({ page }) => {
    await login(page, 'advocate@example.com', 'WrongPassword!');
    await expect(page.getByRole('alert').filter({ hasText: 'Invalid email/mobile number or password' })).toBeVisible();
    await expect(page).toHaveURL(/\/login/);
  });

  test('valid login opens the dashboard', async ({ page }) => {
    await login(page);
    await page.waitForURL('**/dashboard');
    await expect(page.getByTestId('count-total')).toBeVisible();
  });
});
