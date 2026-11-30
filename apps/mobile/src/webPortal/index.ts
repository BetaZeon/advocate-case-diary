import Constants from 'expo-constants';
import { File } from 'expo-file-system';
import { useSyncExternalStore } from 'react';
import { createHttpHandler, createPairingStore } from '@cms/engine/http';
import * as LocalServer from '../../modules/local-server';
import { getEngine, subscribeEngine } from '@/engine';
import { toUri } from '@/engine/paths';
import { phonePlatform } from '@/engine/platform';
import { randomBytes } from '@/engine/random';
import { pinVault } from '@/lock/vault';
import { prepareWebRoot } from './otaWeb';
import { PortalService, type LocalServerApi, type PortalState } from './portalService';

export { pairUrl, DEFAULT_PORTAL_PORT } from './portalService';
export type { PortalState, ServerAddress } from './portalService';

export const portal = new PortalService({
  server: LocalServer as unknown as LocalServerApi,
  getEngine,
  subscribeEngine,
  createHttpHandler,
  createPairingStore,
  platform: phonePlatform,
  randomBytes,
  appVersion: Constants.expoConfig?.version ?? '1.0.0',
  fileSize: async (p) => {
    const f = new File(toUri(p));
    return f.exists ? f.size : 0;
  },
  log: (msg, err) => console.warn(msg, err),
  // "Remember this laptop": a locked laptop is reopened with the app PIN (same failure counter and lockout as the app)
  verifyPin: (pin) => pinVault.verify(pin),
  webRoot: prepareWebRoot,
});

export function usePortal(): PortalState {
  return useSyncExternalStore(portal.subscribe, portal.getState, portal.getState);
}
