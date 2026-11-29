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
