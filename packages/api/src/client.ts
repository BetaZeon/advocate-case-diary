import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@cms/db-types';

/** The typed Supabase client every @cms/api function takes as its first argument. */
export type CmsClient = SupabaseClient<Database>;

/**
 * Minimal key/value storage used to persist the auth session.
 * Web: omit (defaults to localStorage). Mobile: pass `AsyncStorage` from
 * `@react-native-async-storage/async-storage` (or an expo-secure-store adapter) — its
 * getItem/setItem/removeItem signatures match this interface as-is.
 */
export interface CmsAuthStorage {
  getItem(key: string): string | null | Promise<string | null>;
  setItem(key: string, value: string): void | Promise<void>;
  removeItem(key: string): void | Promise<void>;
}

export interface CmsClientConfig {
  url: string;
  anonKey: string;
  /** Session storage adapter (AsyncStorage on React Native). */
  storage?: CmsAuthStorage;
  /** true on web (password-reset / magic links land with tokens in the URL); false on mobile. Default true. */
  detectSessionInUrl?: boolean;
  /** Optional custom fetch (tests, RN polyfills). Defaults to global fetch. */
  fetch?: typeof fetch;
  /** Optional auth storage key override. */
  storageKey?: string;
}

interface ResolvedConfig {
  url: string;
  anonKey: string;
  fetch?: typeof fetch;
}

const configs = new WeakMap<object, ResolvedConfig>();

export function createCmsClient(config: CmsClientConfig): CmsClient {
  const url = config.url.replace(/\/+$/, '');
  const client = createClient<Database>(url, config.anonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: config.detectSessionInUrl ?? true,
      ...(config.storage ? { storage: config.storage } : {}),
      ...(config.storageKey ? { storageKey: config.storageKey } : {}),
    },
    ...(config.fetch ? { global: { fetch: config.fetch } } : {}),
  });
  configs.set(client, { url, anonKey: config.anonKey, fetch: config.fetch });
  return client;
}

/**
 * Internal: URL/key/fetch of a client. Works for clients created by createCmsClient and,
 * as a fallback, any supabase-js client (reads its protected supabaseUrl/supabaseKey).
 */
export function getClientConfig(client: CmsClient): ResolvedConfig {
  const known = configs.get(client);
  if (known) return known;
  const raw = client as unknown as { supabaseUrl?: unknown; supabaseKey?: unknown };
  if (typeof raw.supabaseUrl === 'string' && typeof raw.supabaseKey === 'string') {
    return { url: raw.supabaseUrl.replace(/\/+$/, ''), anonKey: raw.supabaseKey };
  }
  throw new Error('Unknown Supabase client: create it with createCmsClient()');
}

/** Register URL/key for a client not created by createCmsClient (e.g. a Next.js SSR client from @supabase/ssr). */
export function registerClientConfig(client: CmsClient, config: { url: string; anonKey: string; fetch?: typeof fetch }): void {
  configs.set(client, { url: config.url.replace(/\/+$/, ''), anonKey: config.anonKey, fetch: config.fetch });
}
