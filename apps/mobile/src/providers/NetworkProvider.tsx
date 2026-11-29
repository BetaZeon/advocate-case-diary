import NetInfo from '@react-native-community/netinfo';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';

const NetworkContext = createContext<boolean>(true);

/** Online = connected and internet not known to be unreachable. */
export function NetworkProvider({ children }: { children: ReactNode }) {
  const [online, setOnline] = useState(true);
  useEffect(
    () =>
      NetInfo.addEventListener((s) => {
        setOnline(s.isConnected !== false && s.isInternetReachable !== false);
      }),
    [],
  );
  return <NetworkContext.Provider value={online}>{children}</NetworkContext.Provider>;
}

export function useIsOnline(): boolean {
  return useContext(NetworkContext);
}
