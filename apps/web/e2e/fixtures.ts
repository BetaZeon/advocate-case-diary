import { test as base, expect, type APIRequestContext, type BrowserContext, type Page } from '@playwright/test';

/** Fixed devserver code; set E2E_PAIRING_CODE to run against a real phone (with E2E_BASE_URL). */
export const PAIRING_CODE = process.env.E2E_PAIRING_CODE ?? '123456';
/** sessionStorage key used by @cms/api's createHttpClient. */
export const TOKEN_KEY = 'cms.phone.token';

/** Pairs a new "device" through the API (as the portal does) and returns its bearer token. */
export async function pairToken(request: APIRequestContext, deviceName = 'Playwright API'): Promise<string> {
  const res = await request.post('/api/pair', { data: { code: PAIRING_CODE, device_name: deviceName } });
  expect(res.status(), await res.text()).toBe(200);
  return ((await res.json()) as { data: { token: string } }).data.token;
}

/** Puts the token into sessionStorage of every new tab in the context, once per tab (so a later logout sticks). */
export async function seedToken(context: BrowserContext, token: string) {
  await context.addInitScript(
    ([key, value]) => {
      try {
        if (!window.sessionStorage.getItem('e2e:seeded')) {
          window.sessionStorage.setItem('e2e:seeded', '1');
          window.sessionStorage.setItem(key, value);
        }
      } catch {
        /* about:blank */
      }
    },
    [TOKEN_KEY, token] as const,
  );
}

/** A second API client (e.g. "another browser"), straight over HTTP. */
export function apiClient(request: APIRequestContext, token: string) {
  return {
    async call<T = unknown>(method: string, args: Record<string, unknown> = {}): Promise<T> {
      const res = await request.post(`/api/call/${method}`, { data: args, headers: { Authorization: `Bearer ${token}` } });
      const text = await res.text();
      expect(res.ok(), `${method}: ${res.status()} ${text}`).toBe(true);
      return (JSON.parse(text) as { data: T }).data;
    },
    async logout() {
      await request.post('/api/logout', { headers: { Authorization: `Bearer ${token}` } });
    },
  };
}

/** Collects CSP violations reported by the browser (securitypolicyviolation events + console messages). */
export async function trackCsp(page: Page) {
  const logs: string[] = [];
  page.on('console', (m) => {
    if (/Content Security Policy|Refused to (execute|load|frame|connect|apply)/i.test(m.text())) logs.push(m.text());
  });
  await page.addInitScript(() => {
    (window as unknown as { __csp: string[] }).__csp = [];
    document.addEventListener('securitypolicyviolation', (e) => {
      (window as unknown as { __csp: string[] }).__csp.push(`${e.violatedDirective} ${e.blockedURI}`);
    });
  });
  return async () => [...(await page.evaluate(() => (window as unknown as { __csp: string[] }).__csp)), ...logs.splice(0)];
}

type Fixtures = { paired: boolean; token: string };

/**
 * `test` = paired by default: every tab of the test's browser context starts with a fresh pairing token.
 * Use `test.use({ paired: false })` for pairing / logout tests.
 */
export const test = base.extend<Fixtures>({
  paired: [true, { option: true }],
  token: async ({ request }, provide) => {
    await provide(await pairToken(request, 'Playwright browser'));
  },
  context: async ({ context, paired, token }, provide) => {
    if (paired) await seedToken(context, token);
    await provide(context);
  },
});

export { expect };
