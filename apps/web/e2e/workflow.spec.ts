import { expect, test } from './fixtures';
import { caseUrl, CASE_URL, createCase, createCompany, expectInQueue, openQueue, queueRow, rowAction, submitActionDialog, submitCaseForm, uid } from './helpers';

const COMPANY = `E2E Insurance ${uid()}`;

test.describe.configure({ mode: 'serial' });

let companyReady = false;
test.beforeEach(async ({ page }) => {
  if (companyReady) return;
  await createCompany(page, COMPANY);
  companyReady = true;
});

test('new case appears in Vakalatnama Pending and Jawabdawa To Be Sent (not Jawabdawa Pending); Vakalatnama received removes it', async ({ page }) => {
  const title = `E2E Vak ${uid()} vs Insurer`;
  await createCase(page, { title, claimant: `Claimant ${uid()}`, company: COMPANY });
  await expect(page.getByTestId('lifecycle')).toHaveText('Allocated');

  await expectInQueue(page, 'jawabdawa_to_send', title, true);
  await expectInQueue(page, 'jawabdawa_pending', title, false);
  await expectInQueue(page, 'my_allocated', title, true);
  await expectInQueue(page, 'vakalatnama_pending', title, true);

  // days pending column is present on ageing queues
  await expect(page.getByRole('columnheader', { name: /Days Pending/ })).toBeVisible();
  await rowAction(page, title, 'Vakalatnama Received', { courier: 'Blue Dart' });
  await expect(queueRow(page, title)).toHaveCount(0);
  await expectInQueue(page, 'vakalatnama_pending', title, false);
});

test('Jawabdawa prepared → sent → received moves through the queues', async ({ page }) => {
  const title = `E2E Jaw ${uid()} vs Insurer`;
  const { id } = await createCase(page, { title, claimant: `Claimant ${uid()}`, company: COMPANY });

  await openQueue(page, 'jawabdawa_to_send', title);
  await rowAction(page, title, 'Mark Jawabdawa Prepared');
  await openQueue(page, 'jawabdawa_to_send', title);
  await expect(queueRow(page, title).getByText('Prepared', { exact: true })).toBeVisible();

  await rowAction(page, title, 'Mark as Sent to Company', { courier: 'India Post' });
  await expectInQueue(page, 'jawabdawa_to_send', title, false);
  await expectInQueue(page, 'jawabdawa_pending', title, true);
  await expect(page.getByRole('columnheader', { name: 'Sent to Company On' })).toBeVisible();

  await rowAction(page, title, 'Jawabdawa Received');
  await expectInQueue(page, 'jawabdawa_pending', title, false);

  await page.goto(caseUrl(id, 'tracking'));
  await expect(page.getByTestId('jawabdawa-stage')).toHaveText('Signed Copy Received');
  await expect(page.getByText('India Post')).toBeVisible();
  await page.getByRole('tab', { name: 'History' }).click();
  await expect(page.getByRole('list', { name: 'Case activity timeline' }).getByRole('listitem')).toHaveCount(4);
});

test('registration flow: Registration Pending → Registered Case Received → Transfer → My Allocated', async ({ page }) => {
  const title = `E2E Reg ${uid()} vs Insurer`;
  await createCase(page, { title, claimant: `Claimant ${uid()}`, company: COMPANY, needsRegistration: true });
  await expect(page.getByTestId('lifecycle')).toHaveText('Registration Pending');

  await expectInQueue(page, 'my_allocated', title, false);
  await expectInQueue(page, 'vakalatnama_pending', title, false);
  await expectInQueue(page, 'registration_pending', title, true);
  await expect(page.getByRole('columnheader', { name: 'Date Sent' })).toBeVisible();

  await rowAction(page, title, 'Registered Case Received');
  await openQueue(page, 'registration_pending', title);
  await expect(queueRow(page, title).getByText('Received – Decision Pending')).toBeVisible();

  await rowAction(page, title, 'Transfer to My Allocated Cases');
  await expectInQueue(page, 'registration_pending', title, false);
  await expectInQueue(page, 'my_allocated', title, true);
  await expectInQueue(page, 'vakalatnama_pending', title, true);
});

test('Assigned to Another Advocate → Archived → Restore', async ({ page }) => {
  const title = `E2E Other ${uid()} vs Insurer`;
  const { id } = await createCase(page, { title, claimant: `Claimant ${uid()}`, company: COMPANY, needsRegistration: true });

  await openQueue(page, 'registration_pending', title);
  await rowAction(page, title, 'Registered Case Received');
  await openQueue(page, 'registration_pending', title);
  // the reason is mandatory (BRD §9 Option B)
  await queueRow(page, title).getByRole('button', { name: 'Assigned to Another Advocate' }).click();
  const assignDialog = page.getByRole('dialog');
  await assignDialog.getByRole('button', { name: 'Mark as given to another advocate' }).click();
  await expect(assignDialog.getByText(/Enter the reason/)).toBeVisible();
  await submitActionDialog(page, { assignReason: 'Company assigned it to its regional panel advocate' });

  await expectInQueue(page, 'registration_pending', title, false);
  await expectInQueue(page, 'archived', title, true);
  await expect(queueRow(page, title).getByText('Assigned to Another Advocate')).toBeVisible();
  await page.goto(caseUrl(id, 'activity'));
  await expect(page.getByText(/regional panel advocate/).first()).toBeVisible();
  await openQueue(page, 'archived', title);

  await rowAction(page, title, 'Restore Case');
  await expectInQueue(page, 'archived', title, false);
  await expectInQueue(page, 'registration_pending', title, true);

  // archive from the detail page requires a reason
  await page.goto(caseUrl(id));
  await page.getByRole('button', { name: 'More options' }).click();
  await page.getByRole('menuitem', { name: 'Archive Case' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Archive case' }).click();
  await expect(dialog.getByRole('alert').filter({ hasText: 'Select a reason' })).toBeVisible();
  await submitActionDialog(page, { reason: 'No longer required' });
  await expect(page.getByTestId('lifecycle')).toHaveText('Archived');
});

test('duplicate claim number shows a warning and can be overridden', async ({ page }) => {
  const claim = `CLM-${uid()}`;
  const first = `E2E Dup A ${uid()}`;
  const { code } = await createCase(page, { title: first, claimant: 'Dup Claimant', company: COMPANY, claimNumber: claim });

  const second = `E2E Dup B ${uid()}`;
  await submitCaseForm(page, { title: second, claimant: 'Dup Claimant', company: COMPANY, claimNumber: claim });
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('Possible duplicate case')).toBeVisible();
  await expect(dialog.getByText(code)).toBeVisible();
  await expect(dialog.getByText('Matches on claim number')).toBeVisible();
  await dialog.getByRole('button', { name: 'Add case anyway' }).click();
  await page.waitForURL(CASE_URL);
  await expect(page.getByRole('heading', { name: second })).toBeVisible();
});

test('editing a case into a duplicate claim number warns, then saves with "Save anyway"', async ({ page }) => {
  const claim = `CLM-${uid()}`;
  const { code: firstCode } = await createCase(page, { title: `E2E EditDup A ${uid()}`, claimant: 'Dup Claimant', company: COMPANY, claimNumber: claim });
  const second = `E2E EditDup B ${uid()}`;
  const { id } = await createCase(page, { title: second, claimant: 'Dup Claimant', company: COMPANY, claimNumber: `CLM-${uid()}` });

  await page.goto(`/cases/edit/?id=${id}`);
  await page.getByLabel('Claim number', { exact: true }).fill(claim.toLowerCase());
  await page.getByRole('button', { name: 'Save case', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('Possible duplicate case')).toBeVisible();
  await expect(dialog.getByText(firstCode)).toBeVisible();
  await dialog.getByRole('button', { name: 'Save anyway' }).click();
  await page.waitForURL((u) => u.pathname === '/cases/view/' && u.searchParams.get('id') === id);
  await page.getByRole('tab', { name: 'History' }).click();
  await expect(page.getByText(/Case details updated: claim_number/)).toBeVisible();
});

test('required fields show field-level errors', async ({ page }) => {
  await page.goto('/cases/new/');
  await page.getByRole('button', { name: 'Add case', exact: true }).click();
  await expect(page.getByText('Select a company')).toBeVisible();
  await expect(page.getByText('Case title is required')).toBeVisible();
  await expect(page.getByText('Claimant name is required')).toBeVisible();
});

test('dashboard counts update after an action', async ({ page }) => {
  const title = `E2E Dash ${uid()} vs Insurer`;
  await createCase(page, { title, claimant: `Claimant ${uid()}`, company: COMPANY });

  await page.goto('/dashboard/');
  const vak = page.getByTestId('count-value-vakalatnama_pending');
  await expect(vak).toHaveText(/^\d+$/);
  const before = Number(await vak.textContent());
  const sidebarBefore = Number(await page.getByTestId('nav-count-vakalatnama_pending').textContent());
  expect(sidebarBefore).toBe(before);

  await openQueue(page, 'vakalatnama_pending', title);
  await rowAction(page, title, 'Vakalatnama Received');
  await expect(page.getByTestId('nav-count-vakalatnama_pending')).toHaveText(String(before - 1));

  await page.getByRole('link', { name: /^Dashboard$/ }).click();
  await expect(page.getByTestId('count-value-vakalatnama_pending')).toHaveText(String(before - 1));
  await page.getByTestId('count-vakalatnama_pending').click();
  await page.waitForURL('**/queues/vakalatnama_pending/');
});

test('global search finds a case by claimant name', async ({ page }) => {
  const claimant = `Ramesh Searchable ${uid()}`;
  const title = `E2E Search ${uid()} vs Insurer`;
  await createCase(page, { title, claimant, company: COMPANY });
  await page.goto('/dashboard/');
  const search = page.getByRole('searchbox', { name: 'Search cases' });
  await search.fill(claimant);
  await search.press('Enter');
  await page.waitForURL(/\/cases\/\?q=/);
  await expect(queueRow(page, title)).toHaveCount(1);
  await expect(page.locator('tbody tr')).toHaveCount(1);
});
