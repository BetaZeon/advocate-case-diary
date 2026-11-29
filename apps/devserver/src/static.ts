/**
 * Static file serving for the web export (apps/web/out), mirroring the phone's Kotlin server:
 * `/dir/` → dir/index.html, `/x` → x, x.html or x/index.html, unknown → 404.html (status 404), headers from
 * `_headers.json` ({ "<route key>": { header: value } }, keys as written by apps/web/scripts/generate-headers.mjs).
 */
import { createReadStream, promises as fsp, type Stats } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, join, relative, resolve, sep } from 'node:path';

export const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.wasm': 'application/wasm',
  '.pdf': 'application/pdf',
};

export const STATIC_SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
};

type HeaderMap = Record<string, Record<string, string>>;

export interface StaticServer {
  serve(req: IncomingMessage, res: ServerResponse, pathname: string): Promise<void>;
}

export function createStaticServer(rootDir: string): StaticServer {
  const root = resolve(rootDir);
  let headersCache: { mtimeMs: number; map: HeaderMap } | null = null;

  async function headerMap(): Promise<HeaderMap> {
    const file = join(root, '_headers.json');
    let st: Stats;
    try {
      st = await fsp.stat(file);
    } catch {
      headersCache = null;
      return {};
    }
    if (headersCache && headersCache.mtimeMs === st.mtimeMs) return headersCache.map;
    try {
      const parsed = JSON.parse(await fsp.readFile(file, 'utf8')) as unknown;
      const map: HeaderMap = {};
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
          if (v && typeof v === 'object' && !Array.isArray(v)) {
            map[k] = Object.fromEntries(Object.entries(v as Record<string, unknown>).filter(([, x]) => typeof x === 'string')) as Record<string, string>;
          }
        }
      }
      headersCache = { mtimeMs: st.mtimeMs, map };
      return map;
    } catch (e) {
      console.warn(`[devserver] ignoring invalid ${file}: ${(e as Error).message}`);
      return {};
    }
  }

  /** Absolute path inside root, or null for traversal / bad encodings. */
  function inside(rel: string): string | null {
    const abs = resolve(root, '.' + sep + rel);
    if (abs !== root && !abs.startsWith(root + sep)) return null;
    return abs;
  }

  async function fileAt(abs: string | null): Promise<{ abs: string; st: Stats } | null> {
    if (!abs) return null;
    try {
      const st = await fsp.stat(abs);
      return st.isFile() ? { abs, st } : null;
    } catch {
      return null;
    }
  }

  /** Route key of a resolved file (see generate-headers.mjs). */
  function routeKey(abs: string): string {
    const rel = relative(root, abs).split(sep).join('/');
    if (rel === 'index.html') return '/';
    if (rel.endsWith('/index.html')) return `/${rel.slice(0, -'index.html'.length)}`;
    return `/${rel}`;
  }

  async function resolveFile(pathname: string): Promise<{ abs: string; st: Stats } | null> {
    const rel = pathname.replace(/^\/+/, '');
    if (pathname.endsWith('/')) return fileAt(inside(join(rel, 'index.html')));
    return (
      (await fileAt(inside(rel))) ?? (await fileAt(inside(`${rel}.html`))) ?? (await fileAt(inside(join(rel, 'index.html'))))
    );
  }

  return {
    async serve(req, res, rawPath) {
      const method = req.method ?? 'GET';
      if (method !== 'GET' && method !== 'HEAD') {
        res.writeHead(405, { ...STATIC_SECURITY_HEADERS, Allow: 'GET, HEAD', 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Method not allowed');
        return;
      }
      let pathname: string;
      try {
        pathname = decodeURIComponent(rawPath);
      } catch {
        res.writeHead(400, { ...STATIC_SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Bad request');
        return;
      }
      const segments = pathname.split('/');
      const bad = pathname.includes('\0') || pathname.includes('\\') || segments.some((s) => s === '..' || s.startsWith('.'));
      // _headers.json and dot-files are never served
      let found = bad || /^\/?_headers\.json$/.test(pathname) ? null : await resolveFile(pathname);
      let status = 200;
      if (!found) {
        status = 404;
        found = await fileAt(join(root, '404.html'));
        if (!found) {
          res.writeHead(404, { ...STATIC_SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Not found');
          return;
        }
      }
      const map = await headerMap();
      const extra = { ...(map['/*'] ?? {}), ...(map[routeKey(found.abs)] ?? {}) };
      const type = MIME[extname(found.abs).toLowerCase()] ?? 'application/octet-stream';
      const immutable = /\/_next\/static\//.test(found.abs.split(sep).join('/'));
      res.writeHead(status, {
        ...STATIC_SECURITY_HEADERS,
        'Content-Type': type,
        'Content-Length': String(found.st.size),
        'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
        ...extra,
      });
      if (method === 'HEAD') {
        res.end();
        return;
      }
      createReadStream(found.abs)
        .on('error', () => res.destroy())
        .pipe(res);
    },
  };
}
