import { apiClient, expect, test } from './fixtures';

/**
 * The devserver never reports a phone backup status, so the portal must warn that nothing is backed up to Google Drive.
 * Tolerant of a phone that does report one (E2E_BASE_URL): then the banner may be amber or hidden.
 */
test('backup banner warns when Google Drive backup is not set up', async ({ page, request, token }) => {
  const api = apiClient(request, token);
  const status = await api.call<{ drive_connected: boolean; last_backup_at: string | null; updated_at: string | null }>('get_backup_status');

  // set_backup_status is phone-only: 404 over HTTP
  const set = await request.post('/api/call/set_backup_status', {
    data: { drive_connected: true, drive_configured: true, last_backup_at: new Date().toISOString(), last_file_backup_at: null },
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(set.status()).toBe(404);

  await page.goto('/dashboard/');
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
  const banner = page.getByTestId('backup-banner');
  if (!status.drive_connected) {
    await expect(banner).toBeVisible();
    await expect(banner).toHaveAttribute('data-tone', 'danger');
    await expect(banner).toContainText('Your cases are not backed up to Google Drive. On the phone, open More → Backup and restore to set it up.');
    // shown on every page, inside the main content
    await page.goto('/cases/');
    await expect(page.getByRole('main').getByTestId('backup-banner')).toBeVisible();
  } else if (await banner.isVisible()) {
    await expect(banner).toHaveAttribute('data-tone', 'warning'); // connected: only the "old backup" variant may show
  }
});
