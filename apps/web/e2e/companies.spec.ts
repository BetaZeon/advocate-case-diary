import { expect, test } from '@playwright/test';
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

  await page.goto('/cases/new');
  const select = page.getByLabel('Company', { exact: true });
  await expect(select.locator('option', { hasText: 'Select company' })).toHaveCount(1);
  await expect(select.locator('option', { hasText: name })).toHaveCount(0);

  await page.goto('/companies');
  await row.getByRole('button', { name: `Actions for ${name}` }).click();
  await page.getByRole('menuitem', { name: 'Activate' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Activate' }).click();
  await expect(row.getByTestId('company-status')).toHaveText('Active');
});

test('deleting a company with cases is blocked with a friendly message', async ({ page }) => {
  const name = `E2E Co Del ${uid()}`;
  await createCompany(page, name);
  await createCase(page, { title: `E2E CoCase ${uid()}`, claimant: 'X Claimant', company: name });
  await page.goto('/companies');
  const row = page.locator(`tr[data-company-name="${name}"]`);
  await row.getByRole('button', { name: `Actions for ${name}` }).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByText('Company has cases; mark it Inactive instead.')).toBeVisible();
  await expect(row).toBeVisible();

  // company detail lists its cases
  await row.getByRole('link', { name }).click();
  await expect(page.getByRole('heading', { name: 'Cases of this company' })).toBeVisible();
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
