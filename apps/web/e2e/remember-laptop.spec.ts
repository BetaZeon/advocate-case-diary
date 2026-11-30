import { expect, PAIRING_CODE, test, TOKEN_KEY } from './fixtures';

/** Simulated app PIN of the devserver (CMS_DEV_PIN in playwright.config.ts). */
const PIN = process.env.E2E_APP_PIN ?? '2580';
const WELCOME = 'Welcome back — enter your app PIN to continue';

test.describe('remember this laptop', () => {
  test.use({ paired: false });

  test('remember this laptop → idle → PIN screen → unlock', async ({ page, context }) => {
    // test hook: shorten the 30-minute idle timeout to 8 s (the override can only shorten it); warning = last 4 s
    await context.addInitScript(() => window.localStorage.setItem('cms:idle-timeout-ms', '8000'));
    await page.goto('/pair/');
    const remember = page.getByRole('checkbox', { name: /Remember this laptop for 30 days/ });
    await expect(remember).toBeChecked();
    const box = await page.locator('label[for="pair-remember"]').boundingBox();
    expect(box!.height).toBeGreaterThanOrEqual(44);
    await page.getByLabel('Pairing code').fill(PAIRING_CODE);
    await page.getByRole('button', { name: 'Connect' }).click();
    await page.waitForURL('**/dashboard/');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

    // kept in localStorage (survives a browser restart), not in sessionStorage
    const stored = await page.evaluate((k) => [localStorage.getItem(k), sessionStorage.getItem(k)], TOKEN_KEY);
    expect(stored[0]).toBeTruthy();
    expect(stored[1]).toBeNull();
    const token = stored[0]!;

    // idle: the warning says "locked", not "disconnected"
    const warning = page.getByRole('dialog', { name: /Still there/ });
    await expect(warning).toBeVisible({ timeout: 15_000 });
    await expect(warning).toContainText('locked');

    const welcome = page.getByRole('heading', { name: WELCOME });
    await expect(welcome).toBeVisible({ timeout: 15_000 });
    await expect(page).toHaveURL(/\/dashboard\//); // no trip to /pair
    // locked on the phone too
    const locked = await page.request.get('/api/session', { headers: { Authorization: `Bearer ${token}` } });
    expect(locked.status()).toBe(401);
    expect(((await locked.json()) as { error: { detail?: string } }).error.detail).toBe('LOCKED');

    const pin = page.getByLabel('App PIN', { exact: true });
    await expect(pin).toBeFocused();
    await page.getByRole('button', { name: 'Unlock' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'Enter your app PIN' })).toBeVisible();

    await pin.fill('1111');
    await page.getByRole('button', { name: 'Unlock' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'Wrong PIN' })).toBeVisible();
    await expect(pin).toHaveValue('');

    await pin.fill(PIN);
    await page.getByRole('button', { name: 'Unlock' }).click();
    await expect(welcome).toBeHidden();
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.getByTestId('connection-status')).toBeVisible();
    expect((await page.request.get('/api/session', { headers: { Authorization: `Bearer ${token}` } })).status()).toBe(200);

    // a new tab (or a reopened browser) uses the remembered token without a code
    const second = await context.newPage();
    await second.goto('/notifications/');
    await expect(second.getByRole('heading', { name: 'Reminders' })).toBeVisible();
    await second.close();

    // locks again after the next idle period; "Use a pairing code instead" forgets the laptop
    await expect(welcome).toBeVisible({ timeout: 20_000 });
    await page.getByRole('button', { name: 'Use a pairing code instead' }).click();
    await page.waitForURL(/\/pair\/?/);
    await expect(page.getByRole('heading', { name: 'Connect to your phone' })).toBeVisible();
    expect(await page.evaluate((k) => [localStorage.getItem(k), sessionStorage.getItem(k)], TOKEN_KEY)).toEqual([null, null]);
    expect((await page.request.get('/api/session', { headers: { Authorization: `Bearer ${token}` } })).status()).toBe(401);
  });

  test('unticked: the token stays in this tab only', async ({ page }) => {
    await page.goto('/pair/');
    await page.getByRole('checkbox', { name: /Remember this laptop/ }).uncheck();
    await expect(page.getByText('This computer will forget the connection when you close the browser.')).toBeVisible();
    await page.getByLabel('Pairing code').fill(PAIRING_CODE);
    await page.getByRole('button', { name: 'Connect' }).click();
    await page.waitForURL('**/dashboard/');
    const stored = await page.evaluate((k) => [localStorage.getItem(k), sessionStorage.getItem(k)], TOKEN_KEY);
    expect(stored[0]).toBeNull();
    expect(stored[1]).toBeTruthy();
  });
});
