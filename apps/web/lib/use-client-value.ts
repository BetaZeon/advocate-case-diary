'use client';
import { useSyncExternalStore } from 'react';

const noopSubscribe = () => () => undefined;

/** A browser-only value (e.g. location.host) that renders `fallback` during prerender/hydration, then the real value. */
export function useClientValue<T>(read: () => T, fallback: T): T {
  return useSyncExternalStore(noopSubscribe, read, () => fallback);
}
