/**
 * Google sign-in (drive.file scope only) and the React Native transport for the Drive client.
 */
import { GoogleSignin, isErrorWithCode, statusCodes } from '@react-native-google-signin/google-signin';
import { File, UploadType } from 'expo-file-system';
import { googleWebClientId, isDriveConfigured } from './config';
import { createDriveClient, DRIVE_SCOPE, DriveError, type DriveClient, type DriveTransport, type TokenProvider } from './drive';
import { updateStatus } from './status';

let configured = false;

function configure() {
  if (!isDriveConfigured()) throw new Error('Google Drive backup is not set up in this build.');
  if (configured) return;
  GoogleSignin.configure({ webClientId: googleWebClientId(), scopes: [DRIVE_SCOPE], offlineAccess: false });
  configured = true;
}

export class SignInCancelled extends Error {
  constructor() {
    super('Sign-in was cancelled.');
    this.name = 'SignInCancelled';
  }
}

function signInError(e: unknown): Error {
  if (isErrorWithCode(e)) {
    if (e.code === statusCodes.SIGN_IN_CANCELLED) return new SignInCancelled();
    if (e.code === statusCodes.PLAY_SERVICES_NOT_AVAILABLE) return new Error('Google Play services are not available or out of date on this phone.');
    if (e.code === statusCodes.IN_PROGRESS) return new Error('Google sign-in is already in progress.');
    // DEVELOPER_ERROR (code 10): the Android OAuth client's package name / SHA-1 does not match this build.
    if (String(e.code) === '10' || /DEVELOPER_ERROR/.test(e.message)) {
      return new Error('Google sign-in is misconfigured for this build (DEVELOPER_ERROR): the Android OAuth client must use this app’s package name and signing-key SHA-1.');
    }
  }
  return e instanceof Error ? e : new Error(String(e));
}

/** Interactive sign-in; asks for the drive.file permission. Saves the account in the backup status. */
export async function connectGoogle(): Promise<{ email: string; name: string | null }> {
  resetGoogleTokenCache();
  configure();
  try {
    await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
    const r = await GoogleSignin.signIn();
    if (r.type !== 'success') throw new SignInCancelled();
    if (!r.data.scopes.includes(DRIVE_SCOPE)) {
      const r2 = await GoogleSignin.addScopes({ scopes: [DRIVE_SCOPE] });
      if (!r2 || r2.type !== 'success' || !r2.data.scopes.includes(DRIVE_SCOPE)) {
        throw new Error('Case Diary needs permission to save its backup files in your Google Drive.');
      }
    }
    const account = { email: r.data.user.email, name: r.data.user.name };
    await updateStatus((s) => ({ ...s, drive: { ...s.drive, account, lastError: undefined } }));
    return account;
  } catch (e) {
    throw signInError(e);
  }
}

/** Signs out and revokes this app's access. Backups already on Drive stay there. */
export async function disconnectGoogle(): Promise<void> {
  resetGoogleTokenCache();
  try {
    configure();
    await GoogleSignin.revokeAccess().catch(() => null);
    await GoogleSignin.signOut().catch(() => null);
  } finally {
    await updateStatus((s) => ({ ...s, drive: { ...s.drive, account: undefined, lastError: undefined } }));
  }
}

/**
 * Access tokens for Drive. Restores the previous sign-in silently (also in the background task).
 * GoogleSignin.getTokens() rejects a second call while one is still running, and a backup uploads many files in
 * parallel, so all callers share ONE in-flight request and the token is cached for TOKEN_TTL_MS (Google access tokens
 * live ~60 min). A 401 from Drive calls invalidate(), which drops the cache and Google's cached token.
 */
const TOKEN_TTL_MS = 45 * 60_000;
let cached: { token: string; at: number } | null = null;
let inFlight: Promise<string> | null = null;

async function fetchAccessToken(): Promise<string> {
  configure();
  if (!GoogleSignin.getCurrentUser()) {
    let r;
    try {
      r = await GoogleSignin.signInSilently();
    } catch (e) {
      if (isErrorWithCode(e) && e.code === statusCodes.SIGN_IN_REQUIRED) {
        throw new DriveError(401, 'Google sign-in expired. Connect your Google account again.');
      }
      throw signInError(e);
    }
    if (r.type !== 'success') throw new DriveError(401, 'Google sign-in expired. Connect your Google account again.');
  }
  const t = await GoogleSignin.getTokens();
  return t.accessToken;
}

export const googleTokens: TokenProvider = {
  getAccessToken() {
    if (cached && Date.now() - cached.at < TOKEN_TTL_MS) return Promise.resolve(cached.token);
    if (!inFlight) {
      inFlight = fetchAccessToken()
        .then((token) => {
          cached = { token, at: Date.now() };
          return token;
        })
        .finally(() => {
          inFlight = null;
        });
    }
    return inFlight;
  },
  async invalidate(token) {
    if (cached?.token === token) cached = null;
    await GoogleSignin.clearCachedAccessToken(token).catch(() => null);
  },
};

/** Forget the cached token (on sign-out / account change). */
export function resetGoogleTokenCache(): void {
  cached = null;
  inFlight = null;
}

function httpStatusFrom(e: unknown): number | undefined {
  const m = /\b([1-5]\d\d)\b/.exec(e instanceof Error ? e.message : String(e));
  return m ? Number(m[1]) : undefined;
}

export const rnTransport: DriveTransport = {
  async fetch(url, init) {
    const res = await fetch(url, init);
    return { status: res.status, headers: res.headers, text: () => res.text() };
  },
  async uploadFile(url, fileUri, init) {
    const r = await new File(fileUri).upload(url, {
      httpMethod: init.method,
      uploadType: UploadType.BINARY_CONTENT,
      headers: init.headers,
      onProgress: init.onProgress ? (p) => init.onProgress!(p.bytesSent, p.totalBytes) : undefined,
    });
    return { status: r.status, body: r.body };
  },
  async downloadFile(url, destUri, init) {
    const dest = new File(destUri);
    if (!dest.parentDirectory.exists) dest.parentDirectory.create({ intermediates: true, idempotent: true });
    try {
      await File.downloadFileAsync(url, dest, {
        headers: init.headers,
        idempotent: true,
        onProgress: init.onProgress ? (p) => init.onProgress!(p.bytesWritten, p.totalBytes) : undefined,
      });
    } catch (e) {
      try {
        if (dest.exists) dest.delete();
      } catch {
        // ignore
      }
      const err = e instanceof Error ? e : new Error(String(e));
      (err as Error & { status?: number }).status = httpStatusFrom(e);
      throw err;
    }
  },
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
};

export function appDriveClient(): DriveClient {
  return createDriveClient({ transport: rnTransport, tokens: googleTokens });
}
