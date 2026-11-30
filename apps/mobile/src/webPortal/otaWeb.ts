/**
 * The web portal that travels inside over-the-air updates.
 *
 * `scripts/bundle-web.mjs` zips the portal (apps/web/out) into assets/web-portal.zip, and Metro ships it as an asset
 * of every JS bundle: in the APK and in each EAS Update. Before the portal server starts, this unpacks the zip of
 * the running bundle into <documents>/web-portal/<asset hash>/ (once per update) and hands that folder to the
 * native server. If anything fails, the server falls back to the portal copy inside the APK.
 */
import { Asset } from 'expo-asset';
import { Directory, File, Paths } from 'expo-file-system';
import { unzipSync } from 'fflate';

const MARKER = '.complete';
let pending: Promise<string | null> | null = null;

function toPath(uri: string): string {
  return decodeURIComponent(uri.replace(/^file:\/\//, '')).replace(/\/$/, '');
}

/** Only plain relative paths (no traversal, no absolute paths, no backslashes). */
export function isSafeEntry(name: string): boolean {
  if (!name || name.startsWith('/') || name.includes('\\') || name.includes('\0')) return false;
  return name.split('/').every((seg) => seg !== '..' && seg !== '.');
}

async function unpack(): Promise<string | null> {
  const asset = Asset.fromModule(require('../../assets/web-portal.zip'));
  await asset.downloadAsync();
  if (!asset.localUri || !asset.hash) return null;

  const base = new Directory(Paths.document, 'web-portal');
  if (!base.exists) base.create({ intermediates: true });
  const root = new Directory(base, asset.hash);
  if (new File(root, MARKER).exists) return toPath(root.uri);

  const tmp = new Directory(base, `${asset.hash}.tmp`);
  if (tmp.exists) tmp.delete();
  tmp.create({ intermediates: true });

  const entries = unzipSync(await new File(asset.localUri).bytes());
  for (const [name, bytes] of Object.entries(entries)) {
    if (name.endsWith('/')) continue;
    if (!isSafeEntry(name)) throw new Error(`unsafe entry in web-portal.zip: ${name}`);
    const parts = name.split('/');
    const fileName = parts.pop()!;
    let dir = tmp;
    for (const seg of parts) {
      dir = new Directory(dir, seg);
      if (!dir.exists) dir.create();
    }
    const f = new File(dir, fileName);
    f.create({ overwrite: true });
    f.write(bytes);
  }
  if (!new File(tmp, 'index.html').exists || !new File(tmp, '_headers.json').exists) throw new Error('web-portal.zip is incomplete');
  new File(tmp, MARKER).create({ overwrite: true });

  if (root.exists) root.delete();
  tmp.move(root);
  // drop portals of older updates
  for (const item of base.list()) {
    if (item instanceof Directory && item.name !== asset.hash) {
      try {
        item.delete();
      } catch {
        /* ignore */
      }
    }
  }
  return toPath(new Directory(base, asset.hash).uri);
}

/** Absolute folder of the current bundle's portal, or null to use the APK copy. Never throws. */
export function prepareWebRoot(): Promise<string | null> {
  if (!pending) {
    pending = unpack().catch((e: unknown) => {
      console.warn('web portal from update not available, using the built-in copy', e);
      pending = null;
      return null;
    });
  }
  return pending;
}
