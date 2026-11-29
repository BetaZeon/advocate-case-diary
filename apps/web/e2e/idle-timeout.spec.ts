import { expect, test } from './fixtures';

test('inactivity: warning with "Stay connected", then automatic disconnect in every tab', async ({ page, context, token }) => {
  // test hook: shorten the 30-minute timeout to 8 s (the override can only shorten it); warning = last 4 s
  await context.addInitScript(() => window.localStorage.setItem('cms:idle-timeout-ms', '8000'));
  await page.goto('/dashboard/');
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();

  const second = await context.newPage();
  await second.goto('/notifications/');
  await expect(second.getByRole('heading', { name: 'Notifications' })).toBeVisible();

  const warning = page.getByRole('dialog', { name: /Still there/ });
  await expect(warning).toBeVisible({ timeout: 15_000 });
  await expect(second.getByRole('dialog', { name: /Still there/ })).toBeVisible();

  await warning.getByRole('button', { name: 'Stay connected' }).click();
  await expect(warning).toBeHidden();
  await expect(second.getByRole('dialog', { name: /Still there/ })).toBeHidden();
  await expect(page).toHaveURL(/\/dashboard\//);

  await page.waitForURL(/\/pair\/?\?reason=idle/, { timeout: 20_000 });
  await expect(page.getByText('You were disconnected after 30 minutes of inactivity')).toBeVisible();
  await second.waitForURL(/\/pair\/?\?/, { timeout: 15_000 });

  // the token is revoked on the phone
  const res = await page.request.get('/api/session', { headers: { Authorization: `Bearer ${token}` } });
  expect(res.status()).toBe(401);
});
