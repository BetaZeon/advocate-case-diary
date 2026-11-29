import { expect, test } from '@playwright/test';
import { createCase, createCompany, uid } from './helpers';

const PDF = Buffer.from(
  '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/MediaBox[0 0 200 200]/Parent 2 0 R>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n',
);

test('upload a PDF, delete it to trash and restore it', async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __csp: string[] }).__csp = [];
    document.addEventListener('securitypolicyviolation', (e) => {
      (window as unknown as { __csp: string[] }).__csp.push(`${e.violatedDirective} ${e.blockedURI}`);
    });
  });
  const company = `E2E Docs Co ${uid()}`;
  await createCompany(page, company);
  const { id } = await createCase(page, { title: `E2E Docs ${uid()}`, claimant: 'Doc Claimant', company });
  await page.goto(`/cases/${id}?tab=documents`);

  const fileName = `fir-${uid()}.pdf`;
  // category is required before files are accepted
  await page.getByTestId('file-input').setInputFiles({ name: fileName, mimeType: 'application/pdf', buffer: PDF });
  await expect(page.getByText('Select a category before adding files')).toBeVisible();

  await page.getByLabel('Category', { exact: true }).first().selectOption({ label: 'FIR' });
  // invalid type is rejected client-side
  await page.getByTestId('file-input').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
  await expect(page.getByText(/File type not allowed/)).toBeVisible();

  await page.getByTestId('file-input').setInputFiles({ name: fileName, mimeType: 'application/pdf', buffer: PDF });
  await expect(page.getByRole('list', { name: 'Upload progress' }).getByText('Uploaded')).toBeVisible();
  const docRow = page.locator(`tr[data-doc-name="${fileName}"]`);
  await expect(docRow).toBeVisible();
  await expect(docRow.getByText('FIR', { exact: true })).toBeVisible();

  // preview opens a signed-URL iframe
  await docRow.getByRole('button', { name: `Preview ${fileName}` }).click();
  await expect(page.getByTitle(`Preview of ${fileName}`)).toBeVisible();
  // the signed-URL preview (frame-src / connect-src) is allowed by the CSP
  await page.waitForTimeout(1_000);
  expect(await page.evaluate(() => (window as unknown as { __csp: string[] }).__csp)).toEqual([]);
  await page.keyboard.press('Escape');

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
