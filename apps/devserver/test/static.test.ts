import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { createServer, request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStaticServer } from '../src/static';

let server: Server;
let port = 0;

/** Raw HTTP GET (fetch would normalise `..` segments away). */
function get(path: string, method = 'GET', host = `localhost:${port}`): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: string }> {
  return new Promise((resolve, reject) => {
    const r = request({ host: '127.0.0.1', port, path, method, headers: { host } }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => (body += c));
      res.on('end', () => resolve({ status: res.statusCode!, headers: res.headers, body }));
    });
    r.on('error', reject);
    r.end();
  });
}

before(async () => {
  const root = mkdtempSync(join(tmpdir(), 'static-'));
  mkdirSync(join(root, 'cases/view'), { recursive: true });
  mkdirSync(join(root, '_next/static/chunks'), { recursive: true });
  writeFileSync(join(root, 'index.html'), '<h1>home</h1>');
  writeFileSync(join(root, '404.html'), '<h1>missing</h1>');
  writeFileSync(join(root, 'about.html'), '<h1>about</h1>');
  writeFileSync(join(root, 'cases/view/index.html'), '<h1>case</h1>');
  writeFileSync(join(root, '_next/static/chunks/app.js'), 'console.log(1)');
  writeFileSync(join(root, 'logo.svg'), '<svg/>');
  writeFileSync(join(root, '.secret'), 'nope');
  writeFileSync(
    join(root, '_headers.json'),
    JSON.stringify({ '/': { 'Content-Security-Policy': 'csp-home' }, '/cases/view/': { 'Content-Security-Policy': 'csp-case' }, '/404.html': { 'Content-Security-Policy': 'csp-404' } }),
  );
  writeFileSync(join(tmpdir(), 'outside-static.txt'), 'outside');
  const statics = createStaticServer(root);
  server = createServer((req, res) => void statics.serve(req, res, (req.url ?? '/').split('?')[0]!));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  port = (server.address() as AddressInfo).port;
});
after(() => new Promise<void>((r) => server.close(() => r())));

describe('static server', () => {
  it('serves index.html for / with its headers', async () => {
    const r = await get('/');
    assert.equal(r.status, 200);
    assert.equal(r.body, '<h1>home</h1>');
    assert.equal(r.headers['content-type'], 'text/html; charset=utf-8');
    assert.equal(r.headers['content-security-policy'], 'csp-home');
    assert.equal(r.headers['x-content-type-options'], 'nosniff');
    assert.equal(r.headers['x-frame-options'], 'DENY');
  });
  it('directory, /x/index.html and /x.html fallbacks', async () => {
    const a = await get('/cases/view/?id=1');
    assert.equal(a.status, 200);
    assert.equal(a.body, '<h1>case</h1>');
    assert.equal(a.headers['content-security-policy'], 'csp-case');
    const b = await get('/cases/view');
    assert.equal(b.body, '<h1>case</h1>');
    assert.equal(b.headers['content-security-policy'], 'csp-case');
    const c = await get('/about');
    assert.equal(c.body, '<h1>about</h1>');
  });
  it('MIME types and immutable caching for _next/static', async () => {
    const js = await get('/_next/static/chunks/app.js');
    assert.equal(js.headers['content-type'], 'text/javascript; charset=utf-8');
    assert.match(String(js.headers['cache-control']), /immutable/);
    assert.equal((await get('/logo.svg')).headers['content-type'], 'image/svg+xml');
  });
  it('404.html for unknown paths, with status 404 and its headers', async () => {
    const r = await get('/nope/deeper');
    assert.equal(r.status, 404);
    assert.equal(r.body, '<h1>missing</h1>');
    assert.equal(r.headers['content-security-policy'], 'csp-404');
  });
  it('blocks traversal, dot-files and _headers.json', async () => {
    for (const p of ['/../outside-static.txt', '/%2e%2e/outside-static.txt', '/cases/..%2f..%2foutside-static.txt', '/.secret', '/_headers.json', '/a%00b', '/%E0%A4%A']) {
      const r = await get(p);
      assert.ok(r.status === 404 || r.status === 400, `${p} → ${r.status}`);
      assert.ok(!r.body.includes('outside') && !r.body.includes('nope') && !r.body.includes('csp-'), p);
    }
  });
  it('HEAD and 405', async () => {
    const h = await get('/', 'HEAD');
    assert.equal(h.status, 200);
    assert.equal(h.body, '');
    assert.equal((await get('/', 'POST')).status, 405);
  });
});
