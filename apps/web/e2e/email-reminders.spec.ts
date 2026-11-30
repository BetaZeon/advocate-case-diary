import { expect, test, trackCsp } from './fixtures';
import { caseUrl, uid } from './helpers';

type OpenedWindow = { __opened: string[] };

test('company contact → compose reminder → Gmail compose URL → email_prepared in case history', async ({ page }) => {
  const violations = await trackCsp(page);
  // Capture window.open instead of really opening Gmail.
  await page.addInitScript(() => {
    (window as unknown as OpenedWindow).__opened = [];
    window.open = ((url?: string | URL) => {
      (window as unknown as OpenedWindow).__opened.push(String(url));
      return null;
    }) as typeof window.open;
  });

  // a demo-seed company with Jawabdawa Pending cases
  await page.goto('/email/');
  await expect(page.getByRole('heading', { level: 1, name: 'Signed WS reminders' })).toBeVisible();
  const firstRow = page.getByRole('list', { name: 'Companies waiting for signed Jawabdawa' }).getByRole('listitem').first();
  await expect(firstRow).toBeVisible();
  const companyId = (await firstRow.getAttribute('data-company-id')) ?? '';
  const companyName = (await firstRow.getAttribute('data-company-name')) ?? '';
  expect(companyId).not.toBe('');

  // add an email contact on the company page, put in To by default
  const email = `e2e-${uid().toLowerCase()}@insurer.test`;
  await page.goto(`/companies/view/?id=${companyId}`);
  await page.getByRole('button', { name: 'Add email contact' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Email').fill(email);
  await dialog.getByLabel('Name').fill('E2E Claims Desk');
  await dialog.getByLabel('Put in by default').selectOption('to');
  await dialog.getByRole('button', { name: 'Add contact' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator(`li[data-contact-email="${email}"]`)).toBeVisible();

  // compose
  await page.goto('/email/');
  await page.getByRole('link', { name: `Write reminder to ${companyName}` }).click();
  await expect(page).toHaveURL(/\/email\/compose\/\?company=/);
  await expect(page.getByRole('heading', { level: 1, name: `Reminder to ${companyName}` })).toBeVisible();
  await expect(page.getByTestId('recipients-to').locator(`li[data-email="${email}"]`)).toBeVisible();
  const caseRow = page.getByRole('list', { name: 'Cases in this email' }).getByRole('listitem').first();
  const caseId = (await caseRow.getAttribute('data-case-id')) ?? '';
  expect(caseId).not.toBe('');
  await expect(page.getByLabel('Subject')).not.toHaveValue('');

  await page.getByTestId('open-gmail').click();
  await expect(page.getByTestId('email-success')).toBeVisible();
  const reference = (await page.getByTestId('email-reference').textContent())?.trim() ?? '';
  expect(reference).toMatch(/^WS-[0-9A-Z]{5}$/);

  const opened = await page.evaluate(() => (window as unknown as OpenedWindow).__opened);
  expect(opened).toHaveLength(1);
  const url = new URL(opened[0]!);
  expect(url.origin).toBe('https://mail.google.com');
  expect(url.searchParams.get('view')).toBe('cm');
  expect(url.searchParams.get('to')?.split(',')).toContain(email);
  expect(url.searchParams.get('su')).toBeTruthy();
  expect(url.searchParams.get('body')).toBeTruthy();
  expect(`${url.searchParams.get('su')}\n${url.searchParams.get('body')}`).toContain(reference);
  await expect(page.getByRole('link', { name: 'Find replies in Gmail' })).toHaveAttribute('href', new RegExp(reference));

  // the case history shows the prepared email
  await page.goto(caseUrl(caseId, 'activity'));
  const entry = page.getByRole('list', { name: 'Case activity timeline' }).locator('li[data-event="email_prepared"]').last();
  await expect(entry).toBeVisible();
  await expect(entry).toContainText(reference);

  // and the compose screen now lists the reminder for that case
  await page.goto(`/email/compose/?company=${companyId}&cases=${caseId}`);
  await expect(page.locator(`li[data-case-id="${caseId}"]`).getByTestId('reminder-history')).toContainText(`Ref ${reference}`);
  expect(await violations()).toEqual([]);
});
