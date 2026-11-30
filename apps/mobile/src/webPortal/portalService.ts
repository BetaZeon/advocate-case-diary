/**
 * The phone's web-portal server, as an app-wide singleton (it keeps serving while screens unmount and while the
 * app is PIN-locked — the laptop user is the advocate, and browsers have their own pairing + idle token expiry; a
 * remembered laptop locks after inactivity and is reopened with the same app PIN, checked by `verifyPin`).
 *
 * Kotlin (modules/local-server) serves the static portal and forwards every /api/* request here; each request is
 * answered by one long-lived `createHttpHandler` instance with a pairing store in the engine's SQLite DB.
 * Pure TypeScript: the native module, engine and handler factory are injected (tests use fakes).
 */
import type { Engine, Platform, RandomBytes } from '@cms/engine';
import type { HttpHandler, HttpRequest, HttpResponse, PairingStore, VerifyPin } from '@cms/engine/http';
import type { PairedDevice } from '@cms/shared';

export interface ServerAddress {
  iface: string;
  ip: string;
  kind?: string;
}
export interface NativeRequest extends HttpRequest {
  id: string;
}
export interface Subscription {
  remove(): void;
}

/** The subset of `modules/local-server` used here. */
export interface LocalServerApi {
  isAvailable: boolean;
  start(opts: { port?: number; webRootPath?: string | null }): Promise<{ port: number; addresses: ServerAddress[] }>;
  stop(): Promise<void>;
  isRunning(): boolean;
  getPort(): number | null;
  getAddresses(): Promise<ServerAddress[]>;
  addRequestListener(cb: (r: NativeRequest) => void): Subscription;
  addStateListener(cb: (e: { running: boolean; reason: string; port?: number; addresses?: ServerAddress[] }) => void): Subscription;
  respond(id: string, res: HttpResponse): boolean;
  requestNotificationPermission(): Promise<{ granted: boolean }>;
}

export interface PortalDeps {
  server: LocalServerApi;
  getEngine: () => Engine;
  /** Subscribe to engine replacement (restore) so handler + pairing store follow the new DB. */
  subscribeEngine?: (cb: (e: Engine) => void) => () => void;
  createHttpHandler: (opts: {
    engine: Engine;
    platform: Platform;
    pairing: PairingStore;
    appVersion: string;
    randomBytes: RandomBytes;
    fileSize?: (path: string) => Promise<number>;
    onError?: (err: unknown, req: HttpRequest) => void;
    verifyPin?: VerifyPin;
  }) => HttpHandler;
  createPairingStore: (db: Engine['db'], opts: { randomBytes: RandomBytes }) => PairingStore;
  platform: Platform;
  randomBytes: RandomBytes;
  appVersion: string;
  fileSize?: (path: string) => Promise<number>;
  log?: (msg: string, err?: unknown) => void;
  /** Folder with the web portal delivered by the latest over-the-air update (null → the copy inside the APK). */
  webRoot?: () => Promise<string | null>;
  /** The app PIN check for "Remember this laptop" unlocks (pinVault.verify; shares the app's PIN failure counter). */
  verifyPin?: VerifyPin;
}

export interface PortalState {
  available: boolean;
  running: boolean;
  starting: boolean;
  port: number | null;
  addresses: ServerAddress[];
  error: string | null;
  /** Bumped when the pairing code or device list changes. */
  pairingVersion: number;
  lastStopReason: string | null;
}

export const DEFAULT_PORTAL_PORT = 8080;


/**
 * Addresses a laptop can actually reach. Drops mobile-data interfaces (rmnet/wwan/ccmni/pdp) and the 464XLAT/CLAT
 * address 192.0.0.x that Android adds on IPv6-only carriers — a phone on mobile data is not reachable from a laptop.
 */
export function reachableAddresses(list: ServerAddress[] | undefined): ServerAddress[] {
  return (list ?? []).filter(
    (a) => a.kind !== 'cellular' && !/^(v4-)?(rmnet|wwan|ccmni|pdp|clat)/i.test(a.iface) && !a.ip.startsWith('192.0.0.'),
  );
}

export class PortalService {
  private state: PortalState;
  private listeners = new Set<(s: PortalState) => void>();
  private handler: HttpHandler | null = null;
  private pairingStore: PairingStore | null = null;
  private requestSub: Subscription | null = null;
  private stateSub: Subscription | null = null;
  private unsubDevices: (() => void) | null = null;
  private unsubEngine: (() => void) | null = null;

  constructor(private readonly d: PortalDeps) {
    this.state = {
      available: d.server.isAvailable,
      running: false,
      starting: false,
      port: null,
      addresses: [],
      error: null,
      pairingVersion: 0,
      lastStopReason: null,
    };
  }

  getState = (): PortalState => this.state;

  subscribe = (cb: (s: PortalState) => void): (() => void) => {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  };

  private set(patch: Partial<PortalState>) {
    this.state = { ...this.state, ...patch };
    for (const l of this.listeners) l(this.state);
  }

  /** Call once at app start: re-attaches to a server that survived a JS reload. */
  init(): void {
    if (!this.d.server.isAvailable) return;
    this.attachStateListener();
    this.unsubEngine ??= this.d.subscribeEngine?.(() => this.resetHandler()) ?? null;
    if (this.d.server.isRunning()) {
      this.attachRequestListener();
      this.set({ running: true, port: this.d.server.getPort() });
      void this.refreshAddresses();
    }
  }

  pairing(): PairingStore {
    if (!this.pairingStore) {
      const engine = this.d.getEngine();
      this.pairingStore = this.d.createPairingStore(engine.db, { randomBytes: this.d.randomBytes });
      this.unsubDevices = this.pairingStore.onDevicesChanged(() => this.bumpPairing());
    }
    return this.pairingStore;
  }

  private getHandler(): HttpHandler {
    if (!this.handler) {
      this.handler = this.d.createHttpHandler({
        engine: this.d.getEngine(),
        platform: this.d.platform,
        pairing: this.pairing(),
        appVersion: this.d.appVersion,
        randomBytes: this.d.randomBytes,
        fileSize: this.d.fileSize,
        ...(this.d.verifyPin ? { verifyPin: this.d.verifyPin } : {}),
        onError: (err, req) => this.d.log?.(`portal ${req.method} ${req.path} failed`, err),
      });
    }
    return this.handler;
  }

  private resetHandler() {
    this.handler?.close();
    this.handler = null;
    this.unsubDevices?.();
    this.unsubDevices = null;
    this.pairingStore = null;
    this.bumpPairing();
  }

  private bumpPairing() {
    this.set({ pairingVersion: this.state.pairingVersion + 1 });
  }

  private attachStateListener() {
    if (this.stateSub) return;
    this.stateSub = this.d.server.addStateListener((e) => {
      if (e.reason === 'addresses') {
        this.set({ addresses: e.addresses ? reachableAddresses(e.addresses) : this.state.addresses });
        return;
      }
      if (!e.running) {
        this.handler?.close();
        this.handler = null;
        this.set({ running: false, starting: false, port: null, addresses: [], lastStopReason: e.reason });
      } else this.set({ running: true, port: e.port ?? this.state.port, addresses: e.addresses ? reachableAddresses(e.addresses) : this.state.addresses });
    });
  }

  private attachRequestListener() {
    if (this.requestSub) return;
    this.requestSub = this.d.server.addRequestListener((req) => void this.handle(req));
  }

  /** Bridge one forwarded request: handler.handle → respond (500 JSON if the handler itself throws). */
  async handle(req: NativeRequest): Promise<void> {
    let res: HttpResponse;
    try {
      const { id: _id, ...httpReq } = req;
      res = await this.getHandler().handle(httpReq);
    } catch (e) {
      this.d.log?.('portal handler crashed', e);
      res = {
        status: 500,
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
        bodyText: JSON.stringify({ error: { code: 'UNKNOWN', message: 'Something went wrong on the phone.' } }),
      };
    }
    try {
      this.d.server.respond(req.id, res);
    } catch (e) {
      this.d.log?.('portal respond failed', e);
    }
  }

  async start(port = DEFAULT_PORTAL_PORT): Promise<void> {
    if (!this.d.server.isAvailable) {
      this.set({ error: 'The web portal needs the Android build of Case Diary.' });
      return;
    }
    if (this.state.running || this.state.starting) return;
    this.set({ starting: true, error: null });
    try {
      try {
        await this.d.server.requestNotificationPermission();
      } catch {
        /* the server works without the notification */
      }
      this.init();
      this.getHandler();
      this.attachRequestListener();
      const webRootPath = this.d.webRoot ? await this.d.webRoot().catch(() => null) : null;
      const r = await this.d.server.start({ port, webRootPath });
      this.set({ running: true, starting: false, port: r.port, addresses: reachableAddresses(r.addresses), lastStopReason: null });
    } catch (e) {
      this.set({ starting: false, running: this.d.server.isRunning(), error: e instanceof Error ? e.message : String(e) });
    }
  }

  async stop(): Promise<void> {
    try {
      await this.d.server.stop();
    } finally {
      this.handler?.close();
      this.handler = null;
      this.set({ running: false, starting: false, port: null, addresses: [], lastStopReason: 'stopped' });
    }
  }

  async refreshAddresses(): Promise<void> {
    try {
      this.set({ addresses: reachableAddresses(await this.d.server.getAddresses()) });
    } catch {
      /* ignore */
    }
  }

  currentCode(): string {
    return this.pairing().currentCode();
  }
  newCode(): string {
    const c = this.pairing().rotateCode();
    this.bumpPairing();
    return c;
  }
  devices(): PairedDevice[] {
    return this.pairing().listDevices();
  }
  disconnect(id: string): void {
    this.pairing().revokeDevice(id);
    this.bumpPairing();
  }
  disconnectAll(): void {
    this.pairing().revokeAll();
    this.bumpPairing();
  }
}

/** `http://<ip>:<port>/pair/` — the address a laptop opens (and the QR code encodes). */
export function pairUrl(ip: string, port: number): string {
  return `http://${ip}:${port}/pair/`;
}
