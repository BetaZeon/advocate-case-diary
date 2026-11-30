import type { ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { colors } from '@/theme';
import { PortalBanner } from './PortalBanner';

/** Screen container: background + the "web portal running" banner under the header. */
export function Screen({ children, style, banners = true }: { children: ReactNode; style?: StyleProp<ViewStyle>; banners?: boolean }) {
  return (
    <View style={[styles.root, style]}>
      {banners ? <PortalBanner /> : null}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({ root: { flex: 1, backgroundColor: colors.bg, borderTopWidth: 1, borderTopColor: colors.border } });
