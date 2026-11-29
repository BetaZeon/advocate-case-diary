import { QueryClient, focusManager, onlineManager } from '@tanstack/react-query';
import { AppState, type AppStateStatus } from 'react-native';
import { isCmsError } from '@cms/api';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // The engine is in-process: data is never stale for long, and live updates invalidate on every write.
      staleTime: 10_000,
      networkMode: 'always',
      retry: (count, error) => {
        if (isCmsError(error) && ['VALIDATION', 'AUTH', 'NOT_FOUND', 'INVALID_TRANSITION', 'STORAGE'].includes(error.code)) return false;
        return count < 1;
      },
    },
    mutations: { retry: false, networkMode: 'always' },
  },
});

// All data is local: never pause queries for "offline".
onlineManager.setOnline(true);

// Refetch stale queries when the app returns to the foreground.
AppState.addEventListener('change', (status: AppStateStatus) => {
  focusManager.setFocused(status === 'active');
});
