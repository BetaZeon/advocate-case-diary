/**
 * Boots the phone simulator: engine on node:sqlite in a data dir, pairing store, HTTP handler, Node server.
 * Used by src/main.ts (CLI) and by the smoke test.
 */
import { randomBytes } from 'node:crypto';
import { existsSync, promises as fsp } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { join, resolve } from 'node:path';
import { createEngine, seedDemo, type Engine, type Platform } from '@cms/engine';
import { createNodeFileStore, nodePlatform, openNodeDatabase } from '@cms/engine/node';
import { createHttpHandler, createPairingStore, type PairingStore } from '@cms/engine/http';
import { createPdfRenderer } from './pdf';
import { startNodeServer, type RunningServer } from './server';

export interface DevServerOptions {
  dataDir: string;
  staticDir?: string;
  port: number;
  host?: string;
  fresh?: boolean;
  /** Seed demo data when the database has no cases (default true). */
  seed?: boolean;
  pairingCode?: string;
  devCorsOrigin?: string;
  appVersion?: string;
  log?: (line: string) => void;
  /** Log every request (default false). */
  verbose?: boolean;
}

export interface DevServer extends RunningServer {
  engine: Engine;
  pairing: PairingStore;
  urls: string[];
}

const rng = (n: number) => new Uint8Array(randomBytes(n));

export function lanAddresses(): { iface: string; ip: string }[] {
  const out: { iface: string; ip: string }[] = [];
  for (const [iface, list] of Object.entries(networkInterfaces())) {
    for (const a of list ?? []) if (a.family === 'IPv4' && !a.internal) out.push({ iface, ip: a.address });
  }
  return out;
}

export async function startDevServer(o: DevServerOptions): Promise<DevServer> {
  const log = o.log ?? ((l: string) => console.log(l));
  const dataDir = resolve(o.dataDir);
  if (o.fresh) await fsp.rm(dataDir, { recursive: true, force: true });
  const filesDir = join(dataDir, 'files');
  const tmpDir = join(dataDir, 'tmp');
  await fsp.mkdir(filesDir, { recursive: true });
  await fsp.rm(tmpDir, { recursive: true, force: true });
  await fsp.mkdir(tmpDir, { recursive: true });

  const db = openNodeDatabase(join(dataDir, 'cms.sqlite'));
  db.exec('PRAGMA journal_mode = WAL');
  const engine = createEngine({ db, files: createNodeFileStore(filesDir), closeDb: () => db.close() });

  if (o.seed !== false) {
    const cases = await engine.list_queue({ queue: 'all', page_size: 1 });
    if (cases.total === 0) {
      log('[devserver] empty database: seeding demo data…');
      await seedDemo(engine);
    }
  }
  try {
    await engine.runDailyJobs();
  } catch (e) {
    log(`[devserver] daily jobs failed: ${(e as Error).message}`);
  }
  const daily = setInterval(() => void engine.runDailyJobs().catch(() => undefined), 60 * 60 * 1000);
  daily.unref();

  const pdf = createPdfRenderer(join(tmpDir, 'pdf'));
  const base = nodePlatform(tmpDir);
  const platform: Platform = { ...base, writeTempFile: base.writeTempFile.bind(base), htmlToPdf: (html, name) => pdf.htmlToPdf(html, name) };

  const pairing = createPairingStore(db, { randomBytes: rng, fixedCode: o.pairingCode });
  const handler = createHttpHandler({
    engine,
    platform,
    pairing,
    appVersion: o.appVersion ?? '0.1.0-dev',
    devCorsOrigin: o.devCorsOrigin,
    randomBytes: rng,
    fileSize: async (p) => (await fsp.stat(p)).size,
    onError: (e, req) => log(`[devserver] ${req.method} ${req.path} unexpected error: ${(e as Error)?.stack ?? String(e)}`),
  });

  let lastCode = pairing.currentCode();
  const running = await startNodeServer({
    handler,
    uploadDir: join(tmpDir, 'uploads'),
    staticDir: o.staticDir && existsSync(o.staticDir) ? o.staticDir : undefined,
    port: o.port,
    host: o.host,
    log: o.verbose ? log : undefined,
    afterApi: (req) => {
      if (req.path === '/api/pair') {
        const code = pairing.currentCode();
        if (code !== lastCode) {
          lastCode = code;
          log(`[devserver] pairing locked after wrong codes; new pairing code: ${code}`);
        }
      }
    },
  });
  if (o.staticDir && !existsSync(o.staticDir)) log(`[devserver] static dir ${o.staticDir} not found: serving /api only`);

  const urls = [`http://localhost:${running.port}`, ...lanAddresses().map((a) => `http://${a.ip}:${running.port}`)];
  return {
    ...running,
    engine,
    pairing,
    urls,
    async close() {
      clearInterval(daily);
      await running.close();
      await pdf.close();
      engine.close();
    },
  };
}
