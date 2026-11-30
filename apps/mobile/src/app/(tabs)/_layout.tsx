import { Ionicons } from '@expo/vector-icons';
import { Tabs } from 'expo-router/tabs';
import { StyleSheet, View, type ColorValue } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useUnreadCount } from '@cms/api';
import type { IconName } from '@/components/ui';
import { colors, font, touch } from '@/theme';

function icon(name: IconName, focusedName: IconName) {
  // eslint-disable-next-line react/display-name
  return ({ color, focused }: { color: ColorValue; size: number; focused: boolean }) => (
    <View style={[styles.pill, focused && styles.pillActive]}>
      <Ionicons name={focused ? focusedName : name} size={26} color={color as string} />
    </View>
  );
}

/** Five labelled tabs: Home · Cases · Work to do · Reminders · More (MASTER.md §6). */
export default function TabsLayout() {
  // Kept fresh by useLiveUpdates (root layout) on every engine write, including writes from the web portal.
  const unread = useUnreadCount();
  const badge = unread.data ? (unread.data > 99 ? '99+' : unread.data) : undefined;
  const insets = useSafeAreaInsets();

  return (
    <Tabs
      screenOptions={{
        headerStyle: { backgroundColor: colors.surface },
        headerTintColor: colors.primary,
        headerTitleStyle: { fontWeight: '700', fontSize: font.title, color: colors.text },
        headerShadowVisible: false,
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.textMuted,
        tabBarLabelPosition: 'below-icon',
        tabBarStyle: {
          backgroundColor: colors.surface,
          borderTopColor: colors.border,
          borderTopWidth: 1,
          minHeight: touch.tabBar + 8 + insets.bottom,
          paddingTop: 6,
          paddingBottom: insets.bottom + 6,
        },
        tabBarItemStyle: { minHeight: touch.tabBar },
        tabBarLabelStyle: { fontSize: font.tab, fontWeight: '600' },
        sceneStyle: { backgroundColor: colors.bg },
      }}
    >
      <Tabs.Screen name="index" options={{ title: 'Home', tabBarIcon: icon('home-outline', 'home') }} />
      <Tabs.Screen name="cases" options={{ title: 'Cases', tabBarIcon: icon('folder-outline', 'folder') }} />
      <Tabs.Screen name="queues" options={{ title: 'Work to do', tabBarIcon: icon('checkbox-outline', 'checkbox') }} />
      <Tabs.Screen
        name="notifications"
        options={{
          title: 'Reminders',
          tabBarLabel: 'Reminders',
          tabBarAccessibilityLabel: unread.data ? `Reminders, ${unread.data} unread` : 'Reminders',
          tabBarIcon: icon('notifications-outline', 'notifications'),
          tabBarBadge: badge,
          tabBarBadgeStyle: { backgroundColor: colors.danger, color: colors.onPrimary, fontSize: font.tab, fontWeight: '700' },
        }}
      />
      <Tabs.Screen name="more" options={{ title: 'More', tabBarIcon: icon('ellipsis-horizontal-circle-outline', 'ellipsis-horizontal-circle') }} />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  pill: { width: 60, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  pillActive: { backgroundColor: colors.primarySoft },
});
