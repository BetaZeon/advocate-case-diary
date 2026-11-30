/**
 * Phone simulator CLI.
 *   tsx src/main.ts [--fresh] [--data <dir>] [--static <dir>] [--port <n>] [--host <addr>] [--no-seed] [--verbose]
 * Env: PORT (8787), CMS_DEV_PAIRING_CODE (fixed 6-digit code), CMS_DEV_CORS_ORIGIN (e.g. http://localhost:3000),
 *      CMS_DEV_PIN (simulated app PIN for "Remember this laptop" unlocks, default 2580; 'none' = no PIN check),
 *      CMS_DEV_IDLE_MINUTES (token idle minutes, default 30).
 */
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { DEFAULT_DEV_PIN, startDevServer } from './app';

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

const pinEnv = process.env.CMS_DEV_PIN?.trim();
if (pinEnv && pinEnv !== 'none' && !/^\d{4,6}$/.test(pinEnv)) {
  console.error("CMS_DEV_PIN must be 4–6 digits (or 'none')");
  process.exit(2);
}
const pin = pinEnv === 'none' ? null : pinEnv || undefined;
const idleRaw = process.env.CMS_DEV_IDLE_MINUTES?.trim();
const idleMinutes = idleRaw ? Number(idleRaw) : undefined;
if (idleMinutes !== undefined && !(Number.isFinite(idleMinutes) && idleMinutes > 0)) {
  console.error('CMS_DEV_IDLE_MINUTES must be a positive number');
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
  pin,
  idleMinutes,
});

console.log('');
console.log('  Case Diary phone simulator');
console.log(`  Data:     ${dataDir}`);
console.log(`  Static:   ${staticDir}`);
for (const u of srv.urls) console.log(`  Portal:   ${u}`);
if (process.env.CMS_DEV_CORS_ORIGIN) console.log(`  CORS:     ${process.env.CMS_DEV_CORS_ORIGIN}`);
console.log(`  Pairing code: ${srv.pairing.currentCode()}${code ? ' (fixed)' : ''}`);
console.log(`  App PIN (unlock remembered laptops): ${pin === null ? 'off' : (pin ?? DEFAULT_DEV_PIN)}`);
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
