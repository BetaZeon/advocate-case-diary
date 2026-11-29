import type { ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { colors } from '@/theme';
import { OfflineBanner } from './OfflineBanner';
import { UploadsIndicator } from './UploadsIndicator';

/** Screen container: background + global offline / uploads banners under the header. */
export function Screen({ children, style, banners = true }: { children: ReactNode; style?: StyleProp<ViewStyle>; banners?: boolean }) {
  return (
    <View style={[styles.root, style]}>
      {banners ? (
        <>
          <OfflineBanner />
          <UploadsIndicator />
        </>
      ) : null}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({ root: { flex: 1, backgroundColor: colors.bg } });
