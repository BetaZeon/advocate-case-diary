/**
 * `local-server` — the phone's LAN web server (Android only).
 *
 * Static web portal files are served by Kotlin from the APK assets folder `web/`; every `/api/*` request is
 * forwarded to JS through `addRequestListener` and must be answered with `respond(id, …)` within 60 s
 * (else the client gets 504). With no request listener registered, `/api/*` answers 503.
 */
import { NativeModule, Platform, requireOptionalNativeModule, type EventSubscription } from 'expo';

import type {
  LocalServerEvents,
  NativeRequest,
  NativeResponse,
  PermissionResult,
  ServerAddress,
  ServerStateEvent,
  StartOptions,
  StartResult,
} from './LocalServer.types';

export type * from './LocalServer.types';

declare class LocalServerNativeModule extends NativeModule<LocalServerEvents> {
  start(options: { port: number; assetsDir: string; webRootPath: string | null }): Promise<StartResult>;
  stop(): Promise<void>;
  isRunning(): boolean;
  getPort(): number | null;
  getAddresses(): Promise<ServerAddress[]>;
  respond(id: string, response: NativeResponse): boolean;
  requestNotificationPermission(): Promise<PermissionResult>;
}

const native = requireOptionalNativeModule<LocalServerNativeModule>('LocalServer');

/** False on iOS / web / Expo Go, where the module is not linked. */
export const isAvailable = Platform.OS === 'android' && native != null;

function mod(): LocalServerNativeModule {
  if (!native) throw new Error('local-server is only available in an Android build of Case Diary.');
  return native;
}

export const DEFAULT_PORT = 8080;

/** Starts the server + foreground service. Resolves with the port actually bound (8080…8090). */
export function start(options: StartOptions = {}): Promise<StartResult> {
  return mod().start({ port: options.port ?? DEFAULT_PORT, assetsDir: options.assetsDir ?? 'web', webRootPath: options.webRootPath ?? null });
}

export function stop(): Promise<void> {
  return mod().stop();
}

export function isRunning(): boolean {
  return native?.isRunning() ?? false;
}

/** The bound port while running, else null. */
export function getPort(): number | null {
  return native?.getPort() ?? null;
}

/** Up, non-loopback IPv4 addresses; hotspot (ap0/swlan0/…) first, then Wi-Fi (wlan0), then the rest. */
export function getAddresses(): Promise<ServerAddress[]> {
  return native ? native.getAddresses() : Promise.resolve([]);
}

/** Receives every `/api/*` request. Answer each one exactly once with `respond(request.id, …)`. */
export function addRequestListener(listener: (request: NativeRequest) => void): EventSubscription {
  return mod().addListener('onRequest', listener);
}

/** Server stopped (from JS, the notification's Stop action, or the runtime going away) or addresses changed. */
export function addStateListener(listener: (event: ServerStateEvent) => void): EventSubscription {
  return mod().addListener('onStateChange', listener);
}

/**
 * Answers a forwarded request. Returns false when the id is unknown (already answered or timed out after
 * 60 s). Content-Length / Transfer-Encoding are set by Kotlin; all other headers are passed through.
 */
export function respond(id: string, response: NativeResponse): boolean {
  return mod().respond(id, {
    status: response.status,
    headers: response.headers ?? {},
    bodyText: response.bodyText,
    bodyFilePath: response.bodyFilePath,
    deleteFileAfter: response.deleteFileAfter ?? false,
  });
}

/**
 * Android 13+: asks for POST_NOTIFICATIONS so the "Web portal running" notification (and its Stop action) is
 * visible. The server works without it, but the user then has no notification to stop it from.
 */
export function requestNotificationPermission(): Promise<PermissionResult> {
  return native
    ? native.requestNotificationPermission()
    : Promise.resolve({ granted: false, status: 'denied', canAskAgain: false });
}
