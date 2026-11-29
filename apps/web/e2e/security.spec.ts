import { createHash } from 'node:crypto';
import { apiClient, expect, test, trackCsp } from './fixtures';
import { uid } from './helpers';

const directive = (csp: string, name: string) => csp.split(';').map((d) => d.trim()).find((d) => d.startsWith(`${name} `)) ?? '';

test('every page gets a hash-based CSP from _headers.json that matches its inline scripts', async ({ page }) => {
  for (const path of ['/pair/', '/dashboard/', '/cases/view/', '/queues/archived/']) {
    const res = (await page.request.get(path))!;
    expect(res.status()).toBe(200);
    const h = res.headers();
    expect(h['x-content-type-options']).toBe('nosniff');
    expect(h['x-frame-options']).toBe('DENY');
    const csp = h['content-security-policy'] ?? '';
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(directive(csp, 'connect-src')).toBe("connect-src 'self'");
    const scriptSrc = directive(csp, 'script-src');
    expect(scriptSrc).not.toContain('unsafe-inline');
    expect(scriptSrc).not.toContain('unsafe-eval');
    // every inline script of the HTML is allowed by hash
    const html = await res.text();
    const inline = [...html.matchAll(/<script(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]!);
    expect(inline.length).toBeGreaterThan(0);
    for (const s of inline) expect(scriptSrc).toContain(`'sha256-${createHash('sha256').update(s).digest('base64')}'`);
  }
  // the headers file itself is not served
  expect((await page.request.get('/_headers.json')).status()).toBe(404);
});

test('main pages load without CSP violations', async ({ page }) => {
  const violations = await trackCsp(page);
  for (const path of ['/dashboard/', '/cases/', '/queues/jawabdawa_pending/', '/companies/', '/reports/', '/notifications/', '/settings/', '/overdue/', '/cases/new/']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await page.waitForTimeout(400);
    expect(await violations(), path).toEqual([]);
  }
  // client-side navigation + a case detail page
  await page.goto('/cases/');
  await page.locator('tbody tr a').first().click();
  await page.waitForURL(/\/cases\/view\/\?id=/);
  await expect(page.getByTestId('case-code')).toBeVisible();
  await page.getByRole('tab', { name: 'Documents' }).click();
  await page.waitForTimeout(400);
  expect(await violations(), 'case detail').toEqual([]);
});

test('pair page has no CSP violations', async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  const violations = await trackCsp(page);
  await page.goto('/pair/');
  await expect(page.getByRole('heading', { name: 'Connect to your phone' })).toBeVisible();
  await page.waitForTimeout(400);
  expect(await violations()).toEqual([]);
  await context.close();
});

test('live update: a change made by another client shows up without reload', async ({ page, request, token }) => {
  const violations = await trackCsp(page);
  const other = apiClient(request, token);
  const companies = await other.call<{ id: string }[]>('list_companies', { status: 'active' });
  await page.goto('/queues/vakalatnama_pending/');
  await expect(page.getByRole('heading', { name: 'Vakalatnama Pending' })).toBeVisible();
  const navCount = page.getByTestId('nav-count-vakalatnama_pending');
  await expect(navCount).toHaveText(/^\d+$/);
  const before = Number(await navCount.textContent());
  await page.waitForTimeout(1_500); // let the long-poll start

  const title = `E2E Live ${uid()} vs Insurer`;
  const created = await other.call<{ case_code: string }>('create_case', {
    p_case: { company_id: companies[0]!.id, appointment_date: new Date().toISOString().slice(0, 10), case_title: title, claimant_name: 'Live Claimant' },
    p_needs_registration: false,
    p_allow_duplicate: true,
  });

  await expect(navCount).toHaveText(String(before + 1), { timeout: 20_000 });
  await expect(page.locator('tbody tr', { hasText: title })).toHaveCount(1);
  await expect(page.getByText(`New case added: ${created.case_code}`).first()).toBeVisible();
  expect(await violations()).toEqual([]);
});
