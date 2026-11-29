/**
 * Node adapter: node:http ⇄ @cms/engine/http HttpRequest/HttpResponse, plus static files for everything else.
 * Behaves like the phone's Kotlin module: upload bodies are streamed to a temp file (max MAX_UPLOAD_BYTES + 1, else
 * 413 without reaching the router), other bodies are read as text (max 1 MB + 1).
 */
import { randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream, promises as fsp } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { once } from 'node:events';
import { pipeline } from 'node:stream/promises';
import { MAX_UPLOAD_BYTES, PHONE_SERVER_DEFAULTS } from '@cms/shared';
import { isAllowedHost, type HttpHandler, type HttpRequest, type HttpResponse } from '@cms/engine/http';
import { createStaticServer, STATIC_SECURITY_HEADERS } from './static';

export interface NodeServerOptions {
  handler: HttpHandler;
  /** Where raw upload bodies are spooled. */
  uploadDir: string;
  /** Web export directory; omit to serve /api only. */
  staticDir?: string;
  port: number;
  host?: string;
  log?: (line: string) => void;
  /** Called after every /api response (e.g. to print a rotated pairing code). */
  afterApi?: (req: HttpRequest, res: HttpResponse) => void;
}

export interface RunningServer {
  server: Server;
  port: number;
  close(): Promise<void>;
}

class TooLarge extends Error {}

/**
 * Streams the request body to `path`. Past `max` bytes it stops writing, deletes the file and drains the rest (so a
 * 413 can still be sent on the same socket); absurdly large bodies (> 4×max) are cut off.
 */
async function spoolUpload(req: IncomingMessage, path: string, max: number): Promise<'ok' | 'too_large'> {
  const out = createWriteStream(path);
  let n = 0;
  let over = false;
  try {
    for await (const chunk of req as AsyncIterable<Buffer>) {
      n += chunk.length;
      if (over) {
        if (n > max * 4) {
          req.destroy();
          break;
        }
        continue;
      }
      if (n > max) {
        over = true;
        continue;
      }
      if (!out.write(chunk)) await once(out, 'drain');
    }
  } finally {
    out.end();
    await once(out, 'close').catch(() => undefined);
  }
  return over ? 'too_large' : 'ok';
}

async function drain(req: IncomingMessage, max: number): Promise<void> {
  let n = 0;
  for await (const c of req as AsyncIterable<Buffer>) {
    n += c.length;
    if (n > max) {
      req.destroy();
      return;
    }
  }
}

async function readText(req: IncomingMessage, max: number): Promise<string> {
  const chunks: Buffer[] = [];
  let n = 0;
  for await (const c of req as AsyncIterable<Buffer>) {
    n += c.length;
    if (n > max) throw new TooLarge();
    chunks.push(c);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function plainHeaders(req: IncomingMessage): Record<string, string> {
  const h: Record<string, string> = {};
  for (const [k, v] of Object.entries(req.headers)) {
    if (v === undefined) continue;
    h[k.toLowerCase()] = Array.isArray(v) ? v.join(', ') : v;
  }
  return h;
}

function remote(req: IncomingMessage): string {
  const a = req.socket.remoteAddress ?? '';
  return a.startsWith('::ffff:') ? a.slice(7) : a;
}

function sendJsonError(res: ServerResponse, status: number, code: string, message: string) {
  if (res.headersSent) return res.destroy();
  res.writeHead(status, {
    ...STATIC_SECURITY_HEADERS,
    'Cache-Control': 'no-store',
    'Content-Type': 'application/json; charset=utf-8',
    Connection: 'close',
  });
  res.end(JSON.stringify({ error: { code, message } }));
}

async function writeResponse(res: ServerResponse, out: HttpResponse, isHead: boolean) {
  if (out.bodyFilePath) {
    const path = out.bodyFilePath;
    try {
      const st = await fsp.stat(path);
      res.writeHead(out.status, { ...out.headers, 'Content-Length': String(st.size) });
      if (isHead) res.end();
      else await pipeline(createReadStream(path), res);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT' && !res.headersSent) {
        sendJsonError(res, 500, 'STORAGE', 'The file is missing on the phone.');
      } else res.destroy();
    } finally {
      if (out.deleteFileAfter) await fsp.rm(path, { force: true }).catch(() => undefined);
    }
    return;
  }
  const body = out.bodyText ?? '';
  res.writeHead(out.status, { ...out.headers, 'Content-Length': String(Buffer.byteLength(body)) });
  res.end(isHead ? undefined : body);
}

export async function startNodeServer(opts: NodeServerOptions): Promise<RunningServer> {
  const log = opts.log ?? (() => undefined);
  const statics = opts.staticDir ? createStaticServer(opts.staticDir) : null;
  await fsp.mkdir(opts.uploadDir, { recursive: true });

  const server = createServer(async (req, res) => {
    const started = Date.now();
    const url = new URL(req.url ?? '/', 'http://localhost');
    const pathname = url.pathname;
    const isApi = pathname === '/api' || pathname.startsWith('/api/');
    try {
      if (!isApi) {
        if (!isAllowedHost(req.headers.host)) {
          res.writeHead(421, { ...STATIC_SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Misdirected request');
          return;
        }
        if (!statics) {
          res.writeHead(404, { ...STATIC_SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('No static directory configured');
          return;
        }
        await statics.serve(req, res, pathname);
        return;
      }

      const query: Record<string, string> = {};
      for (const [k, v] of url.searchParams) if (!(k in query)) query[k] = v;
      const hr: HttpRequest = { method: req.method ?? 'GET', path: pathname, query, headers: plainHeaders(req), remoteAddress: remote(req) };
      let uploadPath: string | undefined;
      try {
        if (pathname === '/api/upload' && req.method === 'POST') {
          const declared = Number(req.headers['content-length']);
          if (Number.isFinite(declared) && declared > MAX_UPLOAD_BYTES) {
            // Read (and discard) the body so the client sees the 413 instead of a reset connection.
            await drain(req, MAX_UPLOAD_BYTES * 4);
            return sendJsonError(res, 413, 'VALIDATION', 'File is larger than 25 MB.');
          }
          uploadPath = join(opts.uploadDir, `upload-${randomUUID()}`);
          if ((await spoolUpload(req, uploadPath, MAX_UPLOAD_BYTES)) === 'too_large') {
            return sendJsonError(res, 413, 'VALIDATION', 'File is larger than 25 MB.');
          }
          hr.bodyFilePath = uploadPath;
        } else if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS') {
          try {
            hr.bodyText = await readText(req, PHONE_SERVER_DEFAULTS.maxJsonBodyBytes);
          } catch (e) {
            if (e instanceof TooLarge) return sendJsonError(res, 413, 'VALIDATION', 'Request body is too large.');
            throw e;
          }
        }
        const out = await opts.handler.handle(hr);
        opts.afterApi?.(hr, out);
        await writeResponse(res, out, req.method === 'HEAD');
        log(`${req.method} ${pathname} ${out.status} ${Date.now() - started}ms`);
      } finally {
        if (uploadPath) await fsp.rm(uploadPath, { force: true }).catch(() => undefined);
      }
    } catch (e) {
      log(`${req.method} ${pathname} failed: ${(e as Error).stack ?? e}`);
      sendJsonError(res, 500, 'UNKNOWN', 'Something went wrong on the phone. Please try again.');
    }
  });
  // long-polls run up to 25 s; keep sockets alive comfortably beyond that
  server.requestTimeout = 120_000;
  server.headersTimeout = 30_000;
  server.keepAliveTimeout = 30_000;

  await new Promise<void>((resolveListen, reject) => {
    server.once('error', reject);
    server.listen(opts.port, opts.host ?? '0.0.0.0', () => resolveListen());
  });
  const port = (server.address() as AddressInfo).port;
  return {
    server,
    port,
    close: () =>
      new Promise<void>((r) => {
        opts.handler.close();
        server.close(() => r());
        server.closeAllConnections();
      }),
  };
}
