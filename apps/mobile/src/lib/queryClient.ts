import { QueryClient, focusManager, onlineManager } from '@tanstack/react-query';
import NetInfo from '@react-native-community/netinfo';
import { AppState, type AppStateStatus } from 'react-native';
import { isCmsError } from '@cms/api';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: (count, error) => {
        // Don't retry validation / auth / not-found errors.
        if (isCmsError(error) && ['VALIDATION', 'AUTH', 'NOT_FOUND', 'INVALID_TRANSITION'].includes(error.code)) return false;
        return count < 2;
      },
    },
    mutations: { retry: false },
  },
});

// React Query ↔ NetInfo (pauses queries offline, refetches on reconnect).
onlineManager.setEventListener((setOnline) =>
  NetInfo.addEventListener((state) => {
    setOnline(state.isConnected !== false && state.isInternetReachable !== false);
  }),
);

// Refetch stale queries when the app returns to the foreground.
AppState.addEventListener('change', (status: AppStateStatus) => {
  focusManager.setFocused(status === 'active');
});
