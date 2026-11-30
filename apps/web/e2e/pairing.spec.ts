import { apiClient, expect, PAIRING_CODE, pairToken, test, TOKEN_KEY } from './fixtures';

test.describe('pairing', () => {
  test.use({ paired: false });

  test('unpaired → /pair with next; wrong code errors; right code opens the requested page', async ({ page }) => {
    await page.goto('/queues/archived/?q=x');
    await page.waitForURL(/\/pair\/?\?next=/);
    expect(new URL(page.url()).searchParams.get('next')).toBe('/queues/archived/?q=x');
    await expect(page.getByRole('heading', { name: 'Connect to your phone' })).toBeVisible();

    const code = page.getByLabel('Pairing code');
    await expect(code).toBeFocused();
    await expect(page.getByLabel('Name for this computer')).toHaveValue(/Chrome/);

    // too short → field error, no request
    await code.fill('12');
    await page.getByRole('button', { name: 'Connect' }).click();
    await expect(page.getByText('Enter the 6-digit code shown on your phone')).toBeVisible();

    // non-digits are dropped
    await code.fill('12a3');
    await expect(code).toHaveValue('123');

    await code.fill('000000');
    await page.getByRole('button', { name: 'Connect' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'That code is not correct' })).toBeVisible();
    await expect(code).toHaveValue('');

    // paste support (spaces/dashes stripped)
    await code.focus();
    await page.evaluate((pasted) => {
      const el = document.activeElement as HTMLInputElement;
      const dt = new DataTransfer();
      dt.setData('text/plain', pasted);
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    }, `${PAIRING_CODE.slice(0, 3)}-${PAIRING_CODE.slice(3)}`);
    await expect(code).toHaveValue(PAIRING_CODE);
    await page.getByRole('button', { name: 'Connect' }).click();
    await page.waitForURL('**/queues/archived/?q=x');
    await expect(page.getByRole('heading', { name: 'Archived / Closed' })).toBeVisible();
    await expect(page.getByTestId('connection-status')).toBeVisible();
  });

  test('open redirects in ?next= are ignored', async ({ page }) => {
    await page.goto('/pair/?next=//evil.example/x');
    await page.getByLabel('Pairing code').fill(PAIRING_CODE);
    await page.getByRole('button', { name: 'Connect' }).click();
    await page.waitForURL('**/dashboard/');
  });

  test('lockout and unreachable phone show helpful errors', async ({ page }) => {
    await page.goto('/pair/');
    await page.route('**/api/pair', (r) =>
      r.fulfill({
        status: 429,
        headers: { 'Retry-After': '240', 'Content-Type': 'application/json' },
        body: JSON.stringify({ error: { code: 'TOO_MANY_ATTEMPTS', message: 'Too many wrong codes.' } }),
      }),
    );
    await page.getByLabel('Pairing code').fill('111111');
    await page.getByRole('button', { name: 'Connect' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'try again in 4 minutes' })).toBeVisible();

    await page.unroute('**/api/pair');
    await page.route('**/api/pair', (r) => r.abort('connectionrefused'));
    await page.getByLabel('Pairing code').fill('111111');
    await page.getByRole('button', { name: 'Connect' }).click();
    const alert = page.getByRole('alert').filter({ hasText: 'Cannot reach your phone' });
    await expect(alert).toBeVisible();
    await expect(alert).toContainText('same Wi-Fi');
    await expect(alert).toContainText('Web portal');
  });

  test('Disconnect logs out on the phone and protects app pages', async ({ page }) => {
    await page.goto('/pair/');
    await page.getByLabel('Pairing code').fill(PAIRING_CODE);
    await page.getByRole('button', { name: 'Connect' }).click();
    await page.waitForURL('**/dashboard/');
    // "Remember this laptop" is ticked by default → the token is in localStorage
    const token = await page.evaluate((k) => localStorage.getItem(k) ?? sessionStorage.getItem(k), TOKEN_KEY);
    expect(token).toBeTruthy();

    await page.getByRole('button', { name: 'Disconnect' }).click();
    await page.waitForURL(/\/pair\/?\?reason=logout/);
    await expect(page.getByText('This browser is disconnected from your phone.')).toBeVisible();
    // cleared from both storages
    expect(await page.evaluate((k) => [sessionStorage.getItem(k), localStorage.getItem(k)], TOKEN_KEY)).toEqual([null, null]);
    // the token is revoked on the phone
    const res = await page.request.get('/api/session', { headers: { Authorization: `Bearer ${token}` } });
    expect(res.status()).toBe(401);

    await page.goto('/queues/my_allocated/');
    await page.waitForURL(/\/pair\/?\?/);
    await expect(page.getByRole('heading', { name: 'Connect to your phone' })).toBeVisible();
  });

  test('a 401 from any call (token revoked elsewhere) sends the portal back to /pair', async ({ page, context, request }) => {
    const token = await pairToken(request, 'Revoked later');
    await context.addInitScript(([k, v]) => {
      if (!sessionStorage.getItem('e2e:seeded')) {
        sessionStorage.setItem('e2e:seeded', '1');
        sessionStorage.setItem(k, v);
      }
    }, [TOKEN_KEY, token] as const);
    await page.goto('/companies/');
    await expect(page.getByRole('heading', { name: 'Companies' })).toBeVisible();

    await apiClient(request, token).logout(); // e.g. "Disconnect all" on the phone
    // the next API call (the live-update long-poll, or any click) gets 401 → /pair
    await page.getByRole('link', { name: /^Reports/ }).click({ timeout: 2_000 }).catch(() => undefined);
    await page.waitForURL(/\/pair\/?\?next=/, { timeout: 40_000 });
    await expect(page.getByText(/connection to the phone has ended/)).toBeVisible();
  });
});
