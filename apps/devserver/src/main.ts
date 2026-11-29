/**
 * Phone simulator CLI.
 *   tsx src/main.ts [--fresh] [--data <dir>] [--static <dir>] [--port <n>] [--host <addr>] [--no-seed] [--verbose]
 * Env: PORT (8787), CMS_DEV_PAIRING_CODE (fixed 6-digit code), CMS_DEV_CORS_ORIGIN (e.g. http://localhost:3000).
 */
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { startDevServer } from './app';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

const { values } = parseArgs({
  // `pnpm start -- --fresh` forwards the literal `--`
  args: process.argv.slice(2).filter((a) => a !== '--'),
  options: {
    fresh: { type: 'boolean', default: false },
    data: { type: 'string' },
    static: { type: 'string' },
    port: { type: 'string' },
    host: { type: 'string' },
    'no-seed': { type: 'boolean', default: false },
    verbose: { type: 'boolean', short: 'v', default: false },
  },
  allowPositionals: false,
});

const port = Number(values.port ?? process.env.PORT ?? 8787);
if (!Number.isInteger(port) || port < 0 || port > 65535) {
  console.error(`Invalid port: ${values.port ?? process.env.PORT}`);
  process.exit(2);
}
const code = process.env.CMS_DEV_PAIRING_CODE?.trim() || undefined;
if (code && !/^\d{6}$/.test(code)) {
  console.error('CMS_DEV_PAIRING_CODE must be 6 digits');
  process.exit(2);
}

const dataDir = resolve(values.data ?? resolve(repoRoot, '.devdata'));
const staticDir = resolve(values.static ?? resolve(repoRoot, 'apps/web/out'));

const srv = await startDevServer({
  dataDir,
  staticDir,
  port,
  host: values.host,
  fresh: values.fresh,
  seed: !values['no-seed'],
  pairingCode: code,
  devCorsOrigin: process.env.CMS_DEV_CORS_ORIGIN?.trim() || undefined,
  verbose: values.verbose,
});

console.log('');
console.log('  Case Diary phone simulator');
console.log(`  Data:     ${dataDir}`);
console.log(`  Static:   ${staticDir}`);
for (const u of srv.urls) console.log(`  Portal:   ${u}`);
if (process.env.CMS_DEV_CORS_ORIGIN) console.log(`  CORS:     ${process.env.CMS_DEV_CORS_ORIGIN}`);
console.log(`  Pairing code: ${srv.pairing.currentCode()}${code ? ' (fixed)' : ''}`);
console.log('');

let stopping = false;
const stop = async () => {
  if (stopping) return;
  stopping = true;
  console.log('\n[devserver] shutting down…');
  await srv.close().catch((e: unknown) => console.error(e));
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
