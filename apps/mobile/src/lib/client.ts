import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState } from 'react-native';
import { createCmsClient, type CmsClient } from '@cms/api';
import { SUPABASE_ANON_KEY, SUPABASE_URL } from './env';

/** The single Supabase client for the app (session persisted in AsyncStorage). */
export const cmsClient: CmsClient = createCmsClient({
  url: SUPABASE_URL || 'http://invalid.local',
  anonKey: SUPABASE_ANON_KEY || 'missing-anon-key',
  storage: AsyncStorage,
  detectSessionInUrl: false,
});

// Supabase recommends pausing token auto-refresh while the app is backgrounded on RN.
AppState.addEventListener('change', (state) => {
  if (state === 'active') void cmsClient.auth.startAutoRefresh();
  else void cmsClient.auth.stopAutoRefresh();
});
