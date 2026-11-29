/** Platform.htmlToPdf for the devserver: Playwright Chromium, launched lazily and reused. */
import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { Browser } from 'playwright';

export interface PdfRenderer {
  htmlToPdf(html: string, fileName: string): Promise<string>;
  close(): Promise<void>;
}

export function createPdfRenderer(outDir: string): PdfRenderer {
  let browser: Promise<Browser> | null = null;

  const getBrowser = () => {
    if (!browser) {
      browser = import('playwright')
        .then(({ chromium }) => chromium.launch({ headless: true }))
        .then((b) => {
          b.on('disconnected', () => {
            browser = null;
          });
          return b;
        })
        .catch((e: unknown) => {
          browser = null;
          throw new Error(`Could not start Chromium for PDF export (run \`pnpm exec playwright install chromium\`): ${(e as Error).message}`);
        });
    }
    return browser;
  };

  return {
    async htmlToPdf(html, fileName) {
      const b = await getBrowser();
      const context = await b.newContext({ javaScriptEnabled: false, offline: true });
      try {
        const page = await context.newPage();
        await page.setContent(html, { waitUntil: 'load' });
        await page.evaluate(() => document.fonts.ready).catch(() => undefined);
        await mkdir(outDir, { recursive: true });
        const path = join(outDir, `${randomUUID()}-${fileName.replace(/[^\w.\-]+/g, '_')}`);
        await page.pdf({ path, format: 'A4', landscape: true, printBackground: true, preferCSSPageSize: true });
        return path;
      } finally {
        await context.close().catch(() => undefined);
      }
    },
    async close() {
      const b = browser;
      browser = null;
      if (b) await (await b.catch(() => null))?.close().catch(() => undefined);
    },
  };
}
