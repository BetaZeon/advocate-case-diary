/** One IPv4 address of the phone that a laptop can try (`http://<ip>:<port>`). */
export interface ServerAddress {
  /** Interface name as Android reports it, e.g. `ap0`, `swlan0`, `wlan0`, `eth0`. */
  iface: string;
  ip: string;
  /** Best guess from the interface name. Hotspot and Wi-Fi addresses come first in every list. */
  kind?: 'hotspot' | 'wifi' | 'ethernet' | 'usb' | 'bluetooth' | 'cellular' | 'other';
}

export interface StartOptions {
  /** Default 8080 (PHONE_SERVER_DEFAULTS.port). If busy, the next 10 ports are tried. */
  port?: number;
  /** Folder inside the APK assets holding the static web portal. Default `web`. */
  assetsDir?: string;
  /** Absolute filesystem folder (no file:// prefix) with an unpacked web portal from an OTA update; default: APK assets. */
  webRootPath?: string | null;
}

export interface StartResult {
  port: number;
  addresses: ServerAddress[];
}

/** An `/api/*` request forwarded from Kotlin. Same shape as `HttpRequest` in `@cms/engine/http` plus `id`. */
export interface NativeRequest {
  id: string;
  method: string;
  /** URL-decoded path, e.g. `/api/call/list_cases`. */
  path: string;
  query: Record<string, string>;
  /** Lower-case header names. */
  headers: Record<string, string>;
  remoteAddress: string;
  /** UTF-8 body (max 1 MB) for everything except `POST /api/upload`. */
  bodyText?: string;
  /**
   * `POST /api/upload` only: absolute path of the raw body on disk (≤ 25 MB + 1 byte).
   * Kotlin deletes it after respond(): copy/move it before responding.
   */
  bodyFilePath?: string;
}

export interface NativeResponse {
  status: number;
  headers: Record<string, string>;
  bodyText?: string;
  /** Absolute path (or file:// URI) of a file to stream as the body. */
  bodyFilePath?: string;
  /** Delete bodyFilePath once it has been sent (or the client went away). */
  deleteFileAfter?: boolean;
}

export interface ServerStateEvent {
  running: boolean;
  /**
   * `stopped` stop() or the service ended, `notification` the user tapped Stop, `destroyed` the JS runtime
   * went away, `addresses` the phone's addresses changed while running (e.g. hotspot switched on).
   */
  reason: 'stopped' | 'notification' | 'destroyed' | 'error' | 'addresses';
  port?: number;
  addresses?: ServerAddress[];
}

export interface PermissionResult {
  granted: boolean;
  status: 'granted' | 'denied' | 'undetermined';
  canAskAgain: boolean;
}

export type LocalServerEvents = {
  onRequest: (request: NativeRequest) => void;
  onStateChange: (event: ServerStateEvent) => void;
};
