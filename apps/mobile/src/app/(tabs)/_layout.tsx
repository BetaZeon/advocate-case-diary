import { Ionicons } from '@expo/vector-icons';
import { Tabs } from 'expo-router/tabs';
import type { ColorValue } from 'react-native';
import { useRealtimeNotifications, useSession, useUnreadCount } from '@cms/api';
import type { IconName } from '@/components/ui';
import { colors } from '@/theme';

function icon(name: IconName, focusedName: IconName) {
  // eslint-disable-next-line react/display-name
  return ({ color, size, focused }: { color: ColorValue; size: number; focused: boolean }) => (
    <Ionicons name={focused ? focusedName : name} size={size} color={color as string} />
  );
}

export default function TabsLayout() {
  const { user } = useSession();
  useRealtimeNotifications(user?.id);
  const unread = useUnreadCount({ refetchInterval: 60_000 });
  const badge = unread.data ? (unread.data > 99 ? '99+' : unread.data) : undefined;

  return (
    <Tabs
      screenOptions={{
        headerStyle: { backgroundColor: colors.primary },
        headerTintColor: colors.onPrimary,
        headerTitleStyle: { fontWeight: '700' },
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.textFaint,
        tabBarStyle: { backgroundColor: colors.surface, borderTopColor: colors.border },
        tabBarLabelStyle: { fontSize: 12, fontWeight: '600' },
        sceneStyle: { backgroundColor: colors.bg },
      }}
    >
      <Tabs.Screen name="index" options={{ title: 'Dashboard', tabBarIcon: icon('grid-outline', 'grid') }} />
      <Tabs.Screen name="cases" options={{ title: 'Cases', tabBarIcon: icon('folder-outline', 'folder') }} />
      <Tabs.Screen name="queues" options={{ title: 'Queues', tabBarIcon: icon('list-outline', 'list') }} />
      <Tabs.Screen
        name="notifications"
        options={{
          title: 'Notifications',
          tabBarLabel: 'Alerts',
          tabBarIcon: icon('notifications-outline', 'notifications'),
          tabBarBadge: badge,
          tabBarBadgeStyle: { backgroundColor: colors.danger, color: colors.onPrimary, fontSize: 11 },
        }}
      />
      <Tabs.Screen name="more" options={{ title: 'More', tabBarIcon: icon('menu-outline', 'menu') }} />
    </Tabs>
  );
}
