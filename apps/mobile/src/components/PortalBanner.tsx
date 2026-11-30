import { Ionicons } from '@expo/vector-icons';
import { router, usePathname } from 'expo-router';
import { Pressable, StyleSheet, Text } from 'react-native';
import { colors, font, spacing } from '@/theme';
import { usePortal } from '@/webPortal';

/** Thin banner while the web portal is serving, so the advocate always knows the phone is reachable. */
export function PortalBanner() {
  const s = usePortal();
  const path = usePathname();
  if (!s.running || path === '/web-portal') return null;
  const ip = s.addresses[0]?.ip;
  return (
    <Pressable onPress={() => router.push('/web-portal')} style={styles.bar} accessibilityRole="button" accessibilityLabel="The web portal is on. Open the web portal screen">
      <Ionicons name="wifi" size={20} color={colors.success} />
      <Text style={styles.text} numberOfLines={1}>
        Web portal is on{ip && s.port ? ` · http://${ip}:${s.port}` : ''}
      </Text>
      <Ionicons name="chevron-forward" size={20} color={colors.success} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm, minHeight: 44, backgroundColor: colors.successSoft, borderBottomWidth: 1, borderBottomColor: colors.border },
  text: { flex: 1, color: colors.success, fontSize: font.caption, fontWeight: '600' },
});
