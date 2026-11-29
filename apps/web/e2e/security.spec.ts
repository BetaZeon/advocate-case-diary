import { expect, test, type Page } from '@playwright/test';
import { createCase, createCompany, uid } from './helpers';

/** Collects CSP violations reported by the browser (securitypolicyviolation events). */
async function trackCsp(page: Page) {
  await page.addInitScript(() => {
    (window as unknown as { __csp: string[] }).__csp = [];
    document.addEventListener('securitypolicyviolation', (e) => {
      (window as unknown as { __csp: string[] }).__csp.push(`${e.violatedDirective} ${e.blockedURI}`);
    });
  });
  return async () => page.evaluate(() => (window as unknown as { __csp: string[] }).__csp);
}

test('security headers are sent on every page', async ({ page }) => {
  for (const path of ['/login', '/dashboard']) {
    const res = await page.goto(path);
    const h = res!.headers();
    expect(h['x-content-type-options']).toBe('nosniff');
    expect(h['referrer-policy']).toBe('strict-origin-when-cross-origin');
    expect(h['x-frame-options']).toBe('DENY');
    expect(h['permissions-policy']).toContain('camera=()');
    const csp = h['content-security-policy'] ?? '';
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toMatch(/connect-src [^;]*http:\/\/127\.0\.0\.1:54321/);
    expect(csp).toMatch(/connect-src [^;]*ws:\/\/127\.0\.0\.1:54321/);
    // nonce-based script policy, no inline-script allowance
    const scriptSrc = csp.split(';').map((d) => d.trim()).find((d) => d.startsWith('script-src')) ?? '';
    const nonce = /'nonce-([A-Za-z0-9+/=_-]+)'/.exec(scriptSrc)?.[1];
    expect(nonce, scriptSrc).toBeTruthy();
    expect(scriptSrc).toContain("'strict-dynamic'");
    expect(scriptSrc).not.toContain("'unsafe-inline'");
    // Next.js put the same nonce on its scripts
    const html = await res!.text();
    expect(html).toContain(`nonce="${nonce}"`);
  }
  // a new nonce per response
  const a = (await page.goto('/login'))!.headers()['content-security-policy'];
  const b = (await page.goto('/login'))!.headers()['content-security-policy'];
  expect(a).not.toBe(b);
});

test('main pages load without CSP violations', async ({ page }) => {
  const violations = await trackCsp(page);
  for (const path of ['/dashboard', '/cases', '/queues/jawabdawa_pending', '/companies', '/reports', '/notifications', '/settings']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await page.waitForTimeout(500);
    // the init script re-arms the collector on every navigation, so check per page
    expect(await violations(), path).toEqual([]);
  }
});

test('realtime notifications arrive under the CSP (no violations)', async ({ page, context }) => {
  const violations = await trackCsp(page);
  await page.goto('/dashboard');
  await expect(page.getByTestId('count-total')).toBeVisible();
  // give the realtime channel a moment to subscribe
  await page.waitForTimeout(2_000);

  const other = await context.newPage();
  const company = `E2E RT Co ${uid()}`;
  await createCompany(other, company);
  const { code } = await createCase(other, { title: `E2E Realtime ${uid()}`, claimant: 'RT Claimant', company });
  await other.close();

  // toast pushed by the realtime INSERT on notifications (case_added) in the first tab
  await expect(page.getByText(`New case added: ${code}`)).toBeVisible({ timeout: 20_000 });
  expect(await violations()).toEqual([]);
});
