#!/usr/bin/env node
/**
 * Writes out/_headers.json after `next build` (static export): a Content-Security-Policy per HTML page whose
 * script-src lists the sha256 hash of every inline <script> in that page, so no 'unsafe-inline' is needed.
 *
 * File format (read by the phone's Kotlin static server and by apps/devserver):
 *   { "<route key>": { "Content-Security-Policy": "<policy>" }, … }
 *
 * Route keys:
 *   - `out/index.html`            → "/"
 *   - `out/<dir>/index.html`      → "/<dir>/"            (trailingSlash: true, e.g. "/cases/view/", "/queues/archived/")
 *   - any other `out/<path>.html` → "/<path>.html"       (e.g. "/404.html", served for unknown paths)
 * Keys always start with "/" and use "/" separators; query strings are not part of the key (a server looks up the
 * request path, adding the trailing slash for directories it resolved to index.html).
 *
 * Usage: node scripts/generate-headers.mjs [outDir]   (default: ./out next to this package)
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Script types the browser executes (and CSP therefore checks). Data blocks (application/json …) are skipped. */
const JS_TYPES = new Set(['', 'text/javascript', 'application/javascript', 'module', 'text/ecmascript', 'application/ecmascript']);

/**
 * Directives besides script-src. Document previews: images load from the same-origin one-time ticket URL
 * (img-src 'self'); PDFs are fetched through the ticket (connect-src 'self') and shown from a blob: URL in an
 * <iframe> (frame-src blob:), because the phone sends X-Frame-Options: DENY on every response. Chrome's PDF viewer
 * in an iframe is not a plugin load, so object-src stays 'none' (verified with Chromium's built-in viewer).
 */
export const BASE_DIRECTIVES = [
  "default-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "frame-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
];

/** Inline (no src) executable scripts of an HTML document, as the exact text the browser hashes. */
export function extractInlineScripts(html) {
  const out = [];
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
  let m;
  while ((m = re.exec(html))) {
    const attrs = m[1] ?? '';
    if (/\ssrc\s*=/i.test(` ${attrs}`)) continue;
    const type = /\stype\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(` ${attrs}`);
    const t = (type ? (type[2] ?? type[3] ?? type[4] ?? '') : '').trim().toLowerCase();
    if (!JS_TYPES.has(t)) continue;
    out.push(m[2] ?? '');
  }
  return out;
}

/** CSP source expression for one inline script. */
export function hashSource(text) {
  return `'sha256-${createHash('sha256').update(text, 'utf8').digest('base64')}'`;
}

/** Route key for an HTML file path relative to out/ (any separator). */
export function routeKey(relPath) {
  const p = relPath.split(sep).join('/').replace(/^\/+/, '');
  if (p === 'index.html') return '/';
  if (p.endsWith('/index.html')) return `/${p.slice(0, -'index.html'.length)}`;
  return `/${p}`;
}

export function buildCsp(hashes) {
  const scriptSrc = ["script-src 'self'", ...[...new Set(hashes)].sort()].join(' ');
  return [BASE_DIRECTIVES[0], scriptSrc, ...BASE_DIRECTIVES.slice(1)].join('; ');
}

function* htmlFiles(dir) {
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) yield* htmlFiles(full);
    else if (name.endsWith('.html')) yield full;
  }
}

/** Builds the headers map for an export directory (does not write it). */
export function generateHeaders(outDir) {
  const headers = {};
  for (const file of htmlFiles(outDir)) {
    const html = readFileSync(file, 'utf8');
    const hashes = extractInlineScripts(html).map(hashSource);
    headers[routeKey(relative(outDir, file))] = { 'Content-Security-Policy': buildCsp(hashes) };
  }
  return headers;
}

function main() {
  const here = dirname(fileURLToPath(import.meta.url));
  const outDir = resolve(process.argv[2] ?? join(here, '..', 'out'));
  let st;
  try {
    st = statSync(outDir);
  } catch {
    st = null;
  }
  if (!st?.isDirectory()) {
    console.error(`generate-headers: ${outDir} does not exist — run \`next build\` (output: 'export') first.`);
    process.exit(1);
  }
  const headers = generateHeaders(outDir);
  const keys = Object.keys(headers);
  if (keys.length === 0) {
    console.error(`generate-headers: no HTML files in ${outDir}`);
    process.exit(1);
  }
  writeFileSync(join(outDir, '_headers.json'), `${JSON.stringify(headers, null, 2)}\n`);
  console.log(`generate-headers: wrote ${keys.length} routes to ${join(outDir, '_headers.json')}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
