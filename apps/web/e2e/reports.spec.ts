import { readFileSync } from 'node:fs';
import { expect, test } from './fixtures';

test('report preview renders on screen', async ({ page }) => {
  await page.goto('/reports/');
  await page.getByLabel('Report', { exact: true }).selectOption({ label: 'Company-wise Cases' });
  await page.getByRole('button', { name: 'Preview' }).click();
  await expect(page.getByRole('table')).toBeVisible();
});

for (const [button, ext, magic] of [
  ['Download Excel', 'xlsx', 'PK'],
  ['Download PDF', 'pdf', '%PDF'],
] as const) {
  test(`report export downloads a ${ext} file from the phone`, async ({ page }) => {
    await page.goto('/reports/');
    await page.getByLabel('Report', { exact: true }).selectOption({ label: 'Total Cases' });
    const downloadPromise = page.waitForEvent('download', { timeout: 90_000 });
    await page.getByRole('button', { name: button }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(new RegExp(`\\.${ext}$`));
    const bytes = readFileSync((await download.path())!);
    expect(bytes.subarray(0, magic.length).toString('latin1')).toBe(magic);
    await expect(page.getByText(`Downloaded ${download.suggestedFilename()}`)).toBeVisible();
  });
}
