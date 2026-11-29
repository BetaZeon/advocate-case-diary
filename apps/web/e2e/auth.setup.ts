import { expect, test as setup } from '@playwright/test';
import { login } from './helpers';

setup('authenticate', async ({ page }) => {
  await login(page);
  await page.waitForURL('**/dashboard');
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  await page.context().storageState({ path: 'e2e/.auth/state.json' });
});
