import { expect, test } from '@playwright/test';
import { ADVOCATE } from './helpers';

const MAILPIT = 'http://127.0.0.1:54324';

test.use({ storageState: { cookies: [], origins: [] } });

test('forgot password email link opens the reset page with a recovery session', async ({ page, request }) => {
  const probe = await request.get(`${MAILPIT}/api/v1/messages`, { failOnStatusCode: false }).catch(() => null);
  test.skip(!probe || !probe.ok(), 'Local mail catcher (Mailpit) is not reachable');
  const since = Date.now();

  await page.goto('/forgot-password');
  await page.getByLabel('Email').fill(ADVOCATE.email);
  await page.getByRole('button', { name: 'Send reset link' }).click();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();

  let link: string | null = null;
  await expect
    .poll(
      async () => {
        const res = await request.get(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${ADVOCATE.email}`)}`);
        const body = (await res.json()) as { messages: { ID: string; Created: string }[] };
        const msg = body.messages.find((m) => new Date(m.Created).getTime() >= since - 5_000);
        if (!msg) return null;
        const full = (await (await request.get(`${MAILPIT}/api/v1/message/${msg.ID}`)).json()) as { Text?: string; HTML?: string };
        const m = /(https?:\/\/[^\s"<>]+\/auth\/v1\/verify\?[^\s"<>]+)/.exec(`${full.Text ?? ''} ${full.HTML ?? ''}`);
        link = m?.[1]?.replace(/&amp;/g, '&') ?? null;
        return link;
      },
      { timeout: 20_000 },
    )
    .not.toBeNull();

  await page.goto(link!);
  await page.waitForURL(/\/reset-password/);
  await expect(page.getByRole('heading', { name: 'Choose a new password' })).toBeVisible();
  // Re-submit the same password so the seeded account keeps working; GoTrue may reject re-use, which is also fine.
  await page.getByLabel('New password', { exact: true }).fill(ADVOCATE.password);
  await page.getByLabel('Confirm new password').fill(ADVOCATE.password);
  await page.getByRole('button', { name: 'Set new password' }).click();
  await expect(page.getByText(/Password updated|different from the old password/i).first()).toBeVisible();
});
