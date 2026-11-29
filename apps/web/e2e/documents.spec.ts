import { readFileSync } from 'node:fs';
import { caseUrl, createCase, createCompany, uid } from './helpers';
import { expect, test, trackCsp } from './fixtures';

const PDF = Buffer.from(
  '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/MediaBox[0 0 200 200]/Parent 2 0 R>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n',
);
// 1×1 PNG
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

test('upload (with progress) → preview → download → delete to trash → restore', async ({ page }) => {
  const violations = await trackCsp(page);
  const company = `E2E Docs Co ${uid()}`;
  await createCompany(page, company);
  const { id } = await createCase(page, { title: `E2E Docs ${uid()}`, claimant: 'Doc Claimant', company });
  await page.goto(caseUrl(id, 'documents'));

  const fileName = `fir-${uid()}.pdf`;
  // category is required before files are accepted
  await page.getByTestId('file-input').setInputFiles({ name: fileName, mimeType: 'application/pdf', buffer: PDF });
  await expect(page.getByText('Select a category before adding files')).toBeVisible();

  await page.getByLabel('Category', { exact: true }).first().selectOption({ label: 'FIR' });
  // invalid type is rejected client-side
  await page.getByTestId('file-input').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
  await expect(page.getByText(/File type not allowed/)).toBeVisible();

  const imageName = `photo-${uid()}.png`;
  await page.getByTestId('file-input').setInputFiles([
    { name: fileName, mimeType: 'application/pdf', buffer: PDF },
    { name: imageName, mimeType: 'image/png', buffer: PNG },
  ]);
  await expect(page.getByRole('list', { name: 'Upload progress' }).getByText('Uploaded')).toHaveCount(2);
  const docRow = page.locator(`tr[data-doc-name="${fileName}"]`);
  await expect(docRow).toBeVisible();
  await expect(docRow.getByText('FIR', { exact: true })).toBeVisible();

  // PDF preview: bytes via a one-time ticket, shown from a blob: URL in an iframe
  await docRow.getByRole('button', { name: `Preview ${fileName}` }).click();
  const frame = page.getByTitle(`Preview of ${fileName}`);
  await expect(frame).toBeVisible();
  await expect(frame).toHaveAttribute('src', /^blob:/);
  await page.keyboard.press('Escape');

  // image preview straight from the ticket URL
  await page.locator(`tr[data-doc-name="${imageName}"]`).getByRole('button', { name: `Preview ${imageName}` }).click();
  const img = page.getByRole('dialog').getByRole('img', { name: imageName });
  await expect(img).toBeVisible();
  await expect(img).toHaveAttribute('src', /\/api\/files\//);
  expect(await img.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(1);
  await page.keyboard.press('Escape');

  // download through a ticket with Content-Disposition: attachment
  const downloadPromise = page.waitForEvent('download');
  await docRow.getByRole('button', { name: `Download ${fileName}` }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe(fileName);
  expect(readFileSync((await download.path())!).equals(PDF)).toBe(true);

  await page.waitForTimeout(500);
  expect(await violations()).toEqual([]);

  await docRow.getByRole('button', { name: `Delete ${fileName}` }).click();
  await expect(docRow).toHaveCount(0);
  const trashed = page.locator(`li[data-trash-name="${fileName}"]`);
  await expect(trashed).toBeVisible();

  await trashed.getByRole('button', { name: `Restore ${fileName}` }).click();
  await expect(trashed).toHaveCount(0);
  await expect(docRow).toBeVisible();

  await page.getByRole('tab', { name: 'Activity' }).click();
  await expect(page.getByText(/restored/i).first()).toBeVisible();
});

test('upload shows real progress for a larger file', async ({ page }) => {
  const company = `E2E Docs Big ${uid()}`;
  await createCompany(page, company);
  const { id } = await createCase(page, { title: `E2E BigDoc ${uid()}`, claimant: 'Doc Claimant', company });
  await page.goto(caseUrl(id, 'documents'));
  await page.getByLabel('Category', { exact: true }).first().selectOption({ label: 'FIR' });
  // record every aria-valuenow the progress bar shows
  await page.evaluate(() => {
    const seen: number[] = [];
    (window as unknown as { __progress: number[] }).__progress = seen;
    new MutationObserver(() => {
      document.querySelectorAll('[role="progressbar"]').forEach((el) => seen.push(Number(el.getAttribute('aria-valuenow'))));
    }).observe(document.body, { subtree: true, attributes: true, childList: true });
  });
  // throttle the upload (~4 MB/s) so XHR progress events are observable on localhost
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: 4 * 1024 * 1024 });
  const big = Buffer.concat([PDF, Buffer.alloc(6 * 1024 * 1024, 32)]);
  await page.getByTestId('file-input').setInputFiles({ name: `big-${uid()}.pdf`, mimeType: 'application/pdf', buffer: big });
  await expect(page.getByRole('list', { name: 'Upload progress' }).getByText('Uploaded')).toBeVisible({ timeout: 60_000 });
  const seen = await page.evaluate(() => (window as unknown as { __progress: number[] }).__progress);
  expect(seen.length).toBeGreaterThan(0);
  // intermediate values between 0 and 100 prove real (not just start/end) progress
  expect(seen.some((v) => v > 0 && v < 100)).toBe(true);
});
