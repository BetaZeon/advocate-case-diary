import { describe, expect, it } from 'vitest';
import { registerClientConfig } from '../client';
import { exportReport } from '../reports';
import { createMockClient } from './mockClient';

describe('exportReport', () => {
  it('POSTs to the edge function with the user token and returns raw bytes', async () => {
    const bytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0xff]);
    let seen: { url: string; init: RequestInit } | null = null;
    const fakeFetch = (async (url: string, init: RequestInit) => {
      seen = { url, init };
      return new Response(bytes, {
        status: 200,
        headers: {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': 'attachment; filename="ageing-2026-11-29.xlsx"',
        },
      });
    }) as unknown as typeof fetch;
    const { client } = createMockClient();
    registerClientConfig(client, { url: 'https://x.supabase.co/', anonKey: 'anon', fetch: fakeFetch });
    const out = await exportReport(client, { report: 'ageing', format: 'xlsx' });
    expect(seen!.url).toBe('https://x.supabase.co/functions/v1/export-report');
    expect((seen!.init.headers as Record<string, string>).Authorization).toBe('Bearer tok');
    expect(JSON.parse(String(seen!.init.body))).toEqual({ report: 'ageing', format: 'xlsx' });
    expect(new Uint8Array(out.data)).toEqual(bytes);
    expect(out.fileName).toBe('ageing-2026-11-29.xlsx');
    expect(out.mimeType).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  });

  it('validates the request', async () => {
    const { client } = createMockClient();
    await expect(exportReport(client, { report: 'nope' as never, format: 'pdf' })).rejects.toMatchObject({ code: 'VALIDATION' });
  });
});
