import { expect, type Page } from '@playwright/test';

export const ADVOCATE = { email: 'advocate@example.com', password: 'Password123!' };

export function uid(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`.toUpperCase();
}

export async function login(page: Page, email = ADVOCATE.email, password = ADVOCATE.password) {
  await page.goto('/login');
  await page.getByLabel('Email or mobile number').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

export async function createCompany(page: Page, name: string) {
  await page.goto('/companies');
  await page.getByRole('button', { name: 'Add company' }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Company name').fill(name);
  await dialog.getByLabel('Contact person').fill('E2E Contact');
  await dialog.getByRole('button', { name: 'Add company' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator(`tr[data-company-name="${name}"]`)).toBeVisible();
}

export interface NewCase {
  title: string;
  claimant: string;
  company: string;
  needsRegistration?: boolean;
  claimNumber?: string;
  appointmentDate?: string;
}

/** Fills and submits the New Case form. Does not wait for navigation (duplicate dialog may appear). */
export async function submitCaseForm(page: Page, c: NewCase) {
  await page.goto('/cases/new');
  await page.getByLabel('Company', { exact: true }).selectOption({ label: c.company });
  if (c.appointmentDate) await page.getByLabel('Appointment date', { exact: true }).fill(c.appointmentDate);
  await page.getByLabel('Case title', { exact: true }).fill(c.title);
  await page.getByLabel('Claimant name', { exact: true }).fill(c.claimant);
  await page.getByLabel('Vehicle reg. no.').fill('UP32 AB 1234');
  if (c.claimNumber) await page.getByLabel('Claim number', { exact: true }).fill(c.claimNumber);
  if (c.needsRegistration) await page.getByLabel(/Needs registration/).check();
  await page.getByRole('button', { name: 'Create case' }).click();
}

/** Creates a case via the UI and returns its id + code (lands on the case detail page). */
export async function createCase(page: Page, c: NewCase): Promise<{ id: string; code: string }> {
  await submitCaseForm(page, c);
  await page.waitForURL(/\/cases\/[0-9a-f-]{36}$/);
  const code = (await page.getByTestId('case-code').textContent())?.trim() ?? '';
  const id = page.url().split('/').pop() ?? '';
  expect(code).toMatch(/^CMS-\d{4}-\d+$/);
  return { id, code };
}

export function queueRow(page: Page, title: string) {
  return page.locator('tbody tr', { hasText: title });
}

export async function openQueue(page: Page, queue: string, search: string) {
  await page.goto(`/queues/${queue}?q=${encodeURIComponent(search)}`);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
}

/** Asserts presence/absence of a case in a queue (waits for the list to load). */
export async function expectInQueue(page: Page, queue: string, title: string, present: boolean) {
  await openQueue(page, queue, title);
  if (present) {
    await expect(queueRow(page, title)).toHaveCount(1);
  } else {
    await expect(page.getByText('No cases match your search')).toBeVisible();
    await expect(queueRow(page, title)).toHaveCount(0);
  }
}

/** Clicks a row action button in the current list and submits the action dialog. */
export interface ActionOpts {
  /** Select option label of the Reason dropdown (archive / close). */
  reason?: string;
  courier?: string;
  /** Text for the required "Reason for reassignment" (assign to another advocate). */
  assignReason?: string;
}

export async function rowAction(page: Page, title: string, actionName: string, opts: ActionOpts = {}) {
  const row = queueRow(page, title);
  await row.getByRole('button', { name: actionName }).click();
  await submitActionDialog(page, opts);
}

export async function submitActionDialog(page: Page, opts: ActionOpts = {}) {
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  if (opts.reason) await dialog.getByLabel('Reason', { exact: true }).selectOption({ label: opts.reason });
  if (opts.assignReason) await dialog.getByLabel('Reason for reassignment').fill(opts.assignReason);
  if (opts.courier) await dialog.getByLabel('Courier name').fill(opts.courier);
  await dialog.getByRole('button', { name: /^(Save|Confirm)$/ }).click();
  await expect(dialog).toBeHidden();
}
