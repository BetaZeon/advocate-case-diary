import { expect, test } from '@playwright/test';

test('report preview renders on screen', async ({ page }) => {
  await page.goto('/reports');
  await page.getByLabel('Report', { exact: true }).selectOption({ label: 'Company-wise Cases' });
  await page.getByRole('button', { name: 'Preview' }).click();
  await expect(page.getByRole('table')).toBeVisible();
});

test('report export downloads an Excel file', async ({ page, request }) => {
  const probe = await request.post('http://127.0.0.1:54321/functions/v1/export-report', { data: {}, failOnStatusCode: false });
  test.skip(probe.status() === 404, 'export-report edge function is not deployed/served locally (404)');

  await page.goto('/reports');
  await page.getByLabel('Report', { exact: true }).selectOption({ label: 'Total Cases' });
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export Excel' }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/\.xlsx$/);
});
