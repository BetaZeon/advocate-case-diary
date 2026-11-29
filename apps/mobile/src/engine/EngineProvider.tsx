import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { CmsClientProvider, createLocalClient } from '@cms/api';
import type { Engine } from '@cms/engine';
import { getEngine, subscribeEngine } from './index';
import { phonePlatform } from './platform';

export type EngineReady = { status: 'loading' } | { status: 'ready'; engine: Engine } | { status: 'error'; error: Error };

function openEngine(): EngineReady {
  try {
    return { status: 'ready', engine: getEngine() };
  } catch (e) {
    return { status: 'error', error: e instanceof Error ? e : new Error(String(e)) };
  }
}

/** Opens the engine (sync: open + migrate cms.db; the splash screen stays up meanwhile) and follows reopenEngine(). */
export function useEngineReady(): EngineReady {
  const [state, setState] = useState<EngineReady>(openEngine);
  useEffect(() => subscribeEngine((engine) => setState({ status: 'ready', engine })), []);
  return state;
}

/** Provides the local @cms/api client for an engine; clears cached queries when the engine instance changes. */
export function EngineClientProvider({ engine, children }: { engine: Engine; children: ReactNode }) {
  const qc = useQueryClient();
  const client = useMemo(() => createLocalClient(engine, { platform: phonePlatform }), [engine]);
  useEffect(() => {
    return () => qc.clear();
  }, [client, qc]);
  return <CmsClientProvider client={client}>{children}</CmsClientProvider>;
}
