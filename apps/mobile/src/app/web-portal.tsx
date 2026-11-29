import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Linking, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import QRCode from 'react-native-qrcode-svg';
import { formatDateTime, type PairedDevice } from '@cms/shared';
import { Screen } from '@/components/Screen';
import { Button, Card, InlineError, SectionTitle } from '@/components/ui';
import { useLockStatus } from '@/lock/LockProvider';
import { colors, font, radius, spacing } from '@/theme';
import { DEFAULT_PORTAL_PORT, pairUrl, portal, usePortal } from '@/webPortal';

async function openHotspotSettings() {
  for (const action of ['android.settings.TETHER_SETTINGS', 'android.settings.WIRELESS_SETTINGS']) {
    try {
      await Linking.sendIntent(action);
      return;
    } catch {
      /* try the next one */
    }
  }
  await Linking.openSettings();
}

async function openBatterySettings() {
  try {
    await Linking.sendIntent('android.settings.IGNORE_BATTERY_OPTIMIZATION_SETTINGS');
  } catch {
    await Linking.openSettings();
  }
}

function formatCode(code: string) {
  return code.length === 6 ? `${code.slice(0, 3)} ${code.slice(3)}` : code;
}

/** Start/stop the phone's web server and pair a laptop with it. */
export default function WebPortalScreen() {
  const s = usePortal();
  const lockStatus = useLockStatus();
  const [tick, setTick] = useState(0);
  const refresh = useCallback(() => setTick((t) => t + 1), []);

  const { code, devices, readError } = useMemo((): { code: string | null; devices: PairedDevice[]; readError: string | null } => {
    void tick;
    try {
      return { code: portal.currentCode(), devices: portal.devices(), readError: null };
    } catch (e) {
      return { code: null, devices: [], readError: e instanceof Error ? e.message : String(e) };
    }
    // Re-read when the pairing state changes (portal events) or on the refresh tick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick, s.pairingVersion, s.running]);

  // Pairing code rotates after failed attempts; device "last seen" changes with every request.
  useFocusEffect(
    useCallback(() => {
      if (!s.running) return;
      void portal.refreshAddresses();
      const t = setInterval(refresh, 3000);
      return () => clearInterval(t);
    }, [s.running, refresh]),
  );

  const toggle = (on: boolean) => {
    if (on) void portal.start(DEFAULT_PORTAL_PORT);
    else void portal.stop();
  };

  const newCode = () => {
    portal.newCode();
  };

  const disconnect = (d: PairedDevice) =>
    Alert.alert('Disconnect browser?', `${d.name} will need the pairing code again.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Disconnect', style: 'destructive', onPress: () => (portal.disconnect(d.id), refresh()) },
    ]);

  const disconnectAll = () =>
    Alert.alert('Disconnect all browsers?', 'Every paired laptop will need the pairing code again.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Disconnect all', style: 'destructive', onPress: () => (portal.disconnectAll(), refresh()) },
    ]);

  const primary = s.addresses[0];
  const url = primary && s.port ? pairUrl(primary.ip, s.port) : null;

  return (
    <Screen banners={false}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <Card style={styles.toggleCard}>
          <Ionicons name={s.running ? 'wifi' : 'wifi-outline'} size={28} color={s.running ? colors.success : colors.textMuted} />
          <View style={{ flex: 1 }}>
            <Text style={styles.toggleTitle}>{s.running ? 'Web portal is on' : 'Web portal is off'}</Text>
            <Text style={styles.muted}>{s.running ? 'Laptops on the same network can open Case Diary.' : 'Turn on to use Case Diary from a laptop browser.'}</Text>
          </View>
          {s.starting ? (
            <ActivityIndicator color={colors.primary} />
          ) : (
            <Switch value={s.running} onValueChange={toggle} disabled={!s.available} accessibilityLabel="Web portal" testID="portal-switch" trackColor={{ true: colors.success }} />
          )}
        </Card>
        {!s.available ? <InlineError message="The web portal needs the Android build of Case Diary." /> : null}
        <InlineError message={s.error ?? readError} />
        {!s.running && s.lastStopReason === 'notification' ? <Text style={styles.muted}>Stopped from the notification.</Text> : null}

        {s.running ? (
          <>
            <SectionTitle title="1. On the laptop, open" />
            <Card style={styles.center}>
              {s.addresses.length === 0 ? (
                <Text style={styles.warn}>No network found. Turn on the hotspot or connect to Wi-Fi.</Text>
              ) : (
                s.addresses.map((a) => (
                  <View key={`${a.iface}-${a.ip}`} style={styles.center}>
                    <Text style={styles.address} selectable testID="portal-address">
                      http://{a.ip}:{s.port}
                    </Text>
                    <Text style={styles.muted}>{a.kind === 'hotspot' ? 'Hotspot' : a.kind === 'wifi' ? 'Wi-Fi' : a.iface}</Text>
                  </View>
                ))
              )}
              {url ? (
                <View style={styles.qr}>
                  <QRCode value={url} size={180} />
                  <Text style={styles.muted}>Scan with the laptop or tablet camera</Text>
                </View>
              ) : null}
            </Card>

            <SectionTitle title="2. Enter this pairing code" />
            <Card style={styles.center}>
              <Text style={styles.code} selectable testID="pairing-code" accessibilityLabel={`Pairing code ${code?.split('').join(' ')}`}>
                {code ? formatCode(code) : '— — —'}
              </Text>
              <Button title="New code" icon="refresh" variant="secondary" compact onPress={newCode} />
            </Card>

            <SectionTitle
              title={`Connected browsers (${devices.length})`}
              right={devices.length > 1 ? <Button title="Disconnect all" variant="ghost" compact onPress={disconnectAll} /> : undefined}
            />
            <Card style={{ padding: 0 }}>
              {devices.length === 0 ? (
                <Text style={styles.emptyLine}>No browser paired yet.</Text>
              ) : (
                devices.map((d) => (
                  <View key={d.id} style={styles.device}>
                    <Ionicons name="laptop-outline" size={22} color={colors.primary} />
                    <View style={{ flex: 1 }}>
                      <Text style={styles.deviceName} numberOfLines={1}>
                        {d.name}
                      </Text>
                      <Text style={styles.muted} numberOfLines={1}>
                        {d.last_ip ?? '—'} · last seen {formatDateTime(d.last_seen_at)}
                      </Text>
                    </View>
                    <Button title="Disconnect" variant="ghost" compact onPress={() => disconnect(d)} />
                  </View>
                ))
              )}
            </Card>
          </>
        ) : null}

        <SectionTitle title="Tips" />
        <Card style={{ gap: spacing.sm }}>
          <Text style={styles.tip}>• Turn on the phone&apos;s Hotspot and connect the laptop to it. No internet is needed.</Text>
          <Button title="Open hotspot settings" icon="radio-outline" variant="secondary" compact onPress={() => void openHotspotSettings()} />
          <Text style={styles.tip}>• Or put both on the same Wi-Fi network.</Text>
          <Text style={styles.tip}>• Keep this phone nearby and charged. Stop the portal from here or from the notification.</Text>
          <Text style={styles.tip}>
            • If the portal stops by itself (common on Xiaomi, Oppo, Vivo, Realme phones), allow Case Diary to run in the background: set battery
            use to &quot;Unrestricted&quot; / &quot;Don&apos;t optimise&quot;. If Android closes the app, press Start again.
          </Text>
          <Button title="Allow running in background" icon="battery-charging-outline" variant="secondary" compact onPress={() => void openBatterySettings()} />
          <Text style={styles.tip}>
            • The portal keeps running while the app is locked{lockStatus ? ` (now ${lockStatus === 'unlocked' ? 'unlocked' : 'locked'})` : ''}. Browsers sign out after 30 idle minutes.
          </Text>
        </Card>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  scroll: { padding: spacing.lg, paddingBottom: spacing.xxl, gap: spacing.sm },
  toggleCard: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  toggleTitle: { fontSize: font.lg, fontWeight: '700', color: colors.text },
  muted: { color: colors.textMuted, fontSize: font.sm },
  warn: { color: colors.warning, fontWeight: '600', textAlign: 'center' },
  center: { alignItems: 'center', gap: spacing.sm },
  address: { fontSize: 24, fontWeight: '800', color: colors.primary, textAlign: 'center' },
  qr: { alignItems: 'center', gap: spacing.sm, padding: spacing.md, backgroundColor: colors.surface, borderRadius: radius.md },
  code: { fontSize: 44, fontWeight: '800', letterSpacing: 6, color: colors.text, fontVariant: ['tabular-nums'] },
  emptyLine: { padding: spacing.lg, color: colors.textMuted },
  device: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingLeft: spacing.lg, paddingRight: spacing.xs, minHeight: 60, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  deviceName: { fontSize: font.md, fontWeight: '600', color: colors.text },
  tip: { color: colors.text, fontSize: font.md },
});
