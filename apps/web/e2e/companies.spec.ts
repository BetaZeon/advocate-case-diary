import { expect, test } from './fixtures';
import { createCase, createCompany, uid } from './helpers';

test('create, deactivate and reactivate a company; inactive companies are not offered for new cases', async ({ page }) => {
  const name = `E2E Co ${uid()}`;
  await createCompany(page, name);
  const row = page.locator(`tr[data-company-name="${name}"]`);
  await expect(row.getByTestId('company-status')).toHaveText('Active');

  await row.getByRole('button', { name: `Actions for ${name}` }).click();
  await page.getByRole('menuitem', { name: 'Deactivate' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Deactivate' }).click();
  await expect(row.getByTestId('company-status')).toHaveText('Inactive');

  await page.goto('/cases/new/');
  const select = page.getByLabel('Company', { exact: true });
  await expect(select.locator('option', { hasText: 'Select company' })).toHaveCount(1);
  await expect(select.locator('option', { hasText: name })).toHaveCount(0);

  await page.goto('/companies/');
  await row.getByRole('button', { name: `Actions for ${name}` }).click();
  await page.getByRole('menuitem', { name: 'Activate' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Activate' }).click();
  await expect(row.getByTestId('company-status')).toHaveText('Active');
});

test('deleting a company with cases is blocked with a friendly message', async ({ page }) => {
  const name = `E2E Co Del ${uid()}`;
  await createCompany(page, name);
  await createCase(page, { title: `E2E CoCase ${uid()}`, claimant: 'X Claimant', company: name });
  await page.goto('/companies/');
  const row = page.locator(`tr[data-company-name="${name}"]`);
  await row.getByRole('button', { name: `Actions for ${name}` }).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByText('Company has cases; mark it Inactive instead.')).toBeVisible();
  await expect(row).toBeVisible();

  // company detail lists its cases
  await row.getByRole('link', { name }).click();
  await expect(page.getByRole('heading', { name: 'Cases from this company' })).toBeVisible();
  await expect(page.locator('tbody tr')).toHaveCount(1);
});

test('a company without cases can be deleted', async ({ page }) => {
  const name = `E2E Co Empty ${uid()}`;
  await createCompany(page, name);
  const row = page.locator(`tr[data-company-name="${name}"]`);
  await row.getByRole('button', { name: `Actions for ${name}` }).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(row).toHaveCount(0);
});

test('edit a company and open its detail page', async ({ page }) => {
  const name = `E2E Co Edit ${uid()}`;
  const renamed = `${name} Renamed`;
  await createCompany(page, name);
  const row = page.locator(`tr[data-company-name="${name}"]`);
  await row.getByRole('button', { name: `Actions for ${name}` }).click();
  await page.getByRole('menuitem', { name: 'Edit' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Company name').fill(renamed);
  await dialog.getByLabel('Contact person').fill('Edited Person');
  await dialog.getByRole('button', { name: /^Save/ }).click();
  await expect(dialog).toBeHidden();
  const renamedRow = page.locator(`tr[data-company-name="${renamed}"]`);
  await expect(renamedRow).toBeVisible();
  await renamedRow.getByRole('link', { name: renamed }).click();
  await page.waitForURL(/\/companies\/view\/\?id=[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading', { level: 1 })).toContainText(renamed);
  await expect(page.getByText('Edited Person')).toBeVisible();
});
