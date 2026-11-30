#!/usr/bin/env node
/**
 * Bundles the web portal (apps/web static export) into the APK assets served by modules/local-server.
 *
 *   pnpm --filter mobile bundle:web              # next build + _headers.json, then copy
 *   pnpm --filter mobile bundle:web --skip-build # copy an existing apps/web/out
 *
 * Copies apps/web/out/** (including the generated _headers.json with the CSP hashes) to
 * modules/local-server/android/src/main/assets/web/. Run before `./gradlew assembleRelease`.
 */
import { execSync } from 'node:child_process';
import { cpSync, existsSync, readdirSync, rmSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const mobileDir = resolve(here, '..');
const repoRoot = resolve(mobileDir, '../..');
const outDir = join(repoRoot, 'apps/web/out');
const destDir = join(mobileDir, 'modules/local-server/android/src/main/assets/web');
const skipBuild = process.argv.includes('--skip-build');

if (!skipBuild) {
  console.log('› pnpm --filter web build');
  // Same-origin API in production: the phone serves both the portal and /api.
  const env = { ...process.env };
  delete env.NEXT_PUBLIC_API_BASE;
  execSync('pnpm --filter web build', { cwd: repoRoot, stdio: 'inherit', env });
}

for (const f of ['index.html', '_headers.json']) {
  if (!existsSync(join(outDir, f))) {
    console.error(`✗ ${join(outDir, f)} is missing. Run without --skip-build (pnpm --filter web build).`);
    process.exit(1);
  }
}

rmSync(destDir, { recursive: true, force: true });
cpSync(outDir, destDir, { recursive: true });

let files = 0;
let bytes = 0;
const walk = (d) => {
  for (const e of readdirSync(d)) {
    const p = join(d, e);
    const st = statSync(p);
    if (st.isDirectory()) walk(p);
    else {
      files++;
      bytes += st.size;
    }
  }
};
walk(destDir);
console.log(`✓ web portal bundled: ${files} files, ${(bytes / 1024 / 1024).toFixed(1)} MB → ${destDir}`);

// The same portal as one zip asset for over-the-air updates (src/webPortal/otaWeb.ts unpacks it on the phone).
const zipPath = join(mobileDir, 'assets/web-portal.zip');
rmSync(zipPath, { force: true });
execSync(`zip -q -r -X ${JSON.stringify(zipPath)} .`, { cwd: outDir, stdio: 'inherit' });
console.log(`✓ ${zipPath} (${(statSync(zipPath).size / 1024).toFixed(0)} KB)`);
