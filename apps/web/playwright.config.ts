import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, devices } from '@playwright/test';

const here = dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.E2E_PORT ?? 8787);
const baseURL = process.env.E2E_BASE_URL ?? `http://localhost:${PORT}`;

/**
 * E2E against the phone simulator (apps/devserver) serving the static export (apps/web/out) + /api on :8787, with
 * fresh seeded demo data in e2e/.tmp/devdata, the fixed pairing code 123456 and the simulated app PIN 2580.
 *   pnpm --filter web e2e                 builds the export first
 *   E2E_SKIP_BUILD=1 pnpm --filter web e2e  reuses an existing out/
 * Tests are self-contained (unique names) and run serially because some assert on global counts.
 */
const outDir = join(here, 'out');
const dataDir = join(here, 'e2e', '.tmp', 'devdata');
const build = process.env.E2E_SKIP_BUILD ? '' : 'pnpm run build && ';

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    actionTimeout: 15_000,
    navigationTimeout: 45_000,
    acceptDownloads: true,
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: `${build}pnpm --filter devserver start --fresh --static "${outDir}" --data "${dataDir}"`,
    cwd: here,
    env: { CMS_DEV_PAIRING_CODE: '123456', CMS_DEV_PIN: '2580', PORT: String(PORT) },
    url: `${baseURL}/api/health`,
    reuseExistingServer: !process.env.CI,
    timeout: 300_000,
    stdout: 'pipe',
  },
});
