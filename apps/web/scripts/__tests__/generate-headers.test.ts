import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';
import { buildCsp, extractInlineScripts, generateHeaders, hashSource, routeKey } from '../generate-headers.mjs';

const sha = (s: string) => `'sha256-${createHash('sha256').update(s, 'utf8').digest('base64')}'`;
const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('generate-headers', () => {
  it('extracts inline executable scripts only (exact text, no src, no data blocks)', () => {
    const html = [
      '<script src="/_next/static/chunks/a.js" async=""></script>',
      '<script>self.__next_f=self.__next_f||[]</script>',
      '<script type="application/json">{"a":1}</script>',
      "<script type='module'>import('/x.js')</script>",
      '<SCRIPT nonce="x">\n  a < b && c\n</SCRIPT>',
    ].join('');
    expect(extractInlineScripts(html)).toEqual(['self.__next_f=self.__next_f||[]', "import('/x.js')", '\n  a < b && c\n']);
  });

  it('hashes with sha256/base64 in CSP source syntax', () => {
    expect(hashSource('alert(1)')).toBe(sha('alert(1)'));
    expect(hashSource('é')).toBe(sha('é'));
  });

  it('maps files to directory-style route keys plus /404.html', () => {
    expect(routeKey('index.html')).toBe('/');
    expect(routeKey('cases/view/index.html')).toBe('/cases/view/');
    expect(routeKey('queues/archived/index.html')).toBe('/queues/archived/');
    expect(routeKey('404.html')).toBe('/404.html');
  });

  it('builds a strict policy without unsafe-inline scripts', () => {
    const csp = buildCsp([sha('b'), sha('a'), sha('a')]);
    const scriptSrc = csp.split('; ').find((d) => d.startsWith('script-src'))!;
    expect(scriptSrc.split(' ').filter((t) => t.startsWith("'sha256-"))).toHaveLength(2);
    expect(scriptSrc).not.toContain('unsafe');
    for (const d of ["default-src 'self'", "connect-src 'self'", "frame-ancestors 'none'", "base-uri 'none'", "form-action 'self'", "frame-src 'self' blob:", "object-src 'none'"]) {
      expect(csp).toContain(d);
    }
  });

  it('walks an export dir and writes out/_headers.json via the CLI', () => {
    const out = mkdtempSync(join(tmpdir(), 'cms-headers-'));
    dirs.push(out);
    mkdirSync(join(out, 'cases', 'view'), { recursive: true });
    mkdirSync(join(out, '_next', 'static'), { recursive: true });
    writeFileSync(join(out, 'index.html'), '<html><script>one()</script></html>');
    writeFileSync(join(out, 'cases', 'view', 'index.html'), '<script>two()</script><script>three()</script>');
    writeFileSync(join(out, '404.html'), '<p>nope</p>');
    writeFileSync(join(out, '_next', 'static', 'x.js'), 'ignored()');

    const headers = generateHeaders(out);
    expect(Object.keys(headers).sort()).toEqual(['/', '/404.html', '/cases/view/']);
    expect(headers['/cases/view/']!['Content-Security-Policy']).toContain(sha('two()'));
    expect(headers['/cases/view/']!['Content-Security-Policy']).toContain(sha('three()'));
    expect(headers['/']!['Content-Security-Policy']).not.toContain(sha('two()'));

    execFileSync(process.execPath, [join(__dirname, '..', 'generate-headers.mjs'), out]);
    expect(JSON.parse(readFileSync(join(out, '_headers.json'), 'utf8'))).toEqual(headers);
  });
});
