import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { Linking, ScrollView, StyleSheet, Text, View } from 'react-native';
import QRCode from 'react-native-qrcode-svg';
import { formatDate, formatDateTime, type PairedDevice } from '@cms/shared';
import { showDialog } from '@/components/Dialog';
import { Screen } from '@/components/Screen';
import { Button, Card, InlineError, SectionTitle } from '@/components/ui';
import { useLockStatus } from '@/lock/LockProvider';
import { colors, font, lineHeight, radius, spacing } from '@/theme';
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
    showDialog(`Disconnect ${d.name}?`, 'That laptop will need to type the pairing code again to open Case Diary, even if it was remembered.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Disconnect laptop', style: 'destructive', onPress: () => (portal.disconnect(d.id), refresh()) },
    ]);

  const disconnectAll = () =>
    showDialog('Disconnect all laptops?', 'Every laptop will need to type the pairing code again to open Case Diary.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Disconnect all laptops', style: 'destructive', onPress: () => (portal.disconnectAll(), refresh()) },
    ]);

  const primary = s.addresses[0];
  const url = primary && s.port ? pairUrl(primary.ip, s.port) : null;

  return (
    <Screen banners={false}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <Card style={{ gap: spacing.md }}>
          <View style={styles.toggleRow}>
            <View style={[styles.statusIcon, { backgroundColor: s.running ? colors.successSoft : colors.neutralBg }]}>
              <Ionicons name={s.running ? 'wifi' : 'wifi-outline'} size={28} color={s.running ? colors.success : colors.textMuted} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.toggleTitle} accessibilityLiveRegion="polite">
                {s.starting ? 'Starting the web portal…' : s.running ? 'The web portal is on' : 'The web portal is off'}
              </Text>
              <Text style={styles.body}>
                {s.running ? 'A laptop connected to this phone can now open Case Diary. Follow the steps below.' : 'Turn it on to use Case Diary in a laptop’s web browser.'}
              </Text>
            </View>
          </View>
          {s.running ? (
            <Button title="Stop the web portal" icon="stop-circle-outline" variant="secondary" destructive fullWidth onPress={() => toggle(false)} testID="portal-switch" />
          ) : (
            <Button
              title="Start the web portal"
              icon="play-circle-outline"
              fullWidth
              onPress={() => toggle(true)}
              loading={s.starting}
              disabled={!s.available}
              testID="portal-switch"
            />
          )}
        </Card>
        {!s.available ? <InlineError message="The web portal needs the Android build of Case Diary." /> : null}
        <InlineError message={s.error ?? readError} />
        {!s.running && s.lastStopReason === 'notification' ? <Text style={styles.muted}>It was stopped from the notification.</Text> : null}

        {s.running ? (
          <>
            <SectionTitle title="1. Connect the laptop to this phone" />
            <Card style={{ gap: spacing.md }}>
              <Text style={styles.body}>
                Turn on this phone’s hotspot, then on the laptop choose this phone’s hotspot in the Wi-Fi list. No internet is needed. (Or put the
                laptop and phone on the same Wi-Fi.)
              </Text>
              <Button title="Open hotspot settings" icon="radio-outline" variant="secondary" fullWidth onPress={() => void openHotspotSettings()} />
            </Card>

            <SectionTitle title="2. On the laptop, open this address" subtitle="Type it in the address bar at the top of the web browser." />
            <Card style={styles.center}>
              {s.addresses.length === 0 ? (
                <Text style={styles.warn}>No network found yet. Turn on the hotspot or connect to Wi-Fi.</Text>
              ) : (
                s.addresses.map((a) => (
                  <View key={`${a.iface}-${a.ip}`} style={styles.center}>
                    <Text style={styles.address} selectable testID="portal-address">
                      http://{a.ip}:{s.port}
                    </Text>
                    <Text style={styles.muted}>{a.kind === 'hotspot' ? 'Through the hotspot' : a.kind === 'wifi' ? 'Through Wi-Fi' : a.iface}</Text>
                  </View>
                ))
              )}
              {url ? (
                <View style={styles.qr}>
                  <QRCode value={url} size={180} />
                  <Text style={styles.muted}>Or scan this with a tablet or laptop camera.</Text>
                </View>
              ) : null}
            </Card>

            <SectionTitle title="3. Type this code on the laptop" />
            <Card style={styles.center}>
              <Text style={styles.code} selectable testID="pairing-code" accessibilityLabel={`Pairing code ${code?.split('').join(' ')}`}>
                {code ? formatCode(code) : '— — —'}
              </Text>
              <Button title="Get a new code" icon="refresh" variant="secondary" onPress={newCode} />
            </Card>

            <SectionTitle
              title={`Connected laptops (${devices.length})`}
              right={devices.length > 1 ? <Button title="Disconnect all" variant="ghost" destructive compact onPress={disconnectAll} /> : undefined}
            />
            <Card style={{ padding: 0 }}>
              {devices.length === 0 ? (
                <Text style={styles.emptyLine}>No laptop connected yet.</Text>
              ) : (
                devices.map((d, i) => (
                  <View key={d.id} style={[styles.device, i < devices.length - 1 && styles.deviceBorder]}>
                    <View style={styles.deviceTop}>
                      <Ionicons name="laptop-outline" size={24} color={colors.primary} />
                      <View style={{ flex: 1 }}>
                        <Text style={styles.deviceName}>{d.name}</Text>
                        <Text style={styles.muted}>Last used {formatDateTime(d.last_seen_at)}</Text>
                        {d.trusted_until ? (
                          <View style={styles.remembered} testID="device-remembered">
                            <Ionicons name="shield-checkmark-outline" size={18} color={colors.success} />
                            <Text style={styles.rememberedText}>Remembered until {formatDate(d.trusted_until)}</Text>
                          </View>
                        ) : null}
                      </View>
                    </View>
                    <Button title="Disconnect" icon="close-circle-outline" variant="secondary" destructive compact onPress={() => disconnect(d)} />
                  </View>
                ))
              )}
            </Card>
          </>
        ) : null}

        <SectionTitle title="Good to know" />
        <Card style={{ gap: spacing.md }}>
          <Text style={styles.tip}>Keep this phone near the laptop and charged. You can stop the portal here or from the notification.</Text>
          <Text style={styles.tip}>
            If the portal stops by itself (common on Xiaomi, Oppo, Vivo and Realme phones), allow Case Diary to run in the background: set battery
            use to “Unrestricted” or “Don’t optimise”.
          </Text>
          <Button title="Allow running in background" icon="battery-charging-outline" variant="secondary" fullWidth onPress={() => void openBatterySettings()} />
          <Text style={styles.tip}>
            The portal keeps running while the app is locked{lockStatus ? ` (the app is ${lockStatus === 'unlocked' ? 'unlocked' : 'locked'} now)` : ''}. The laptop
            signs out after 30 minutes without use. A laptop that was “remembered” stays connected for 30 days: after 30 minutes without use it asks
            for your app PIN instead of a new code. Use Disconnect to make it forget.
          </Text>
        </Card>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  scroll: { padding: spacing.lg, paddingBottom: spacing.xxxl, gap: spacing.sm },
  toggleRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  statusIcon: { width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center' },
  toggleTitle: { fontSize: font.title, lineHeight: lineHeight.title, fontWeight: '700', color: colors.text },
  body: { color: colors.textSecondary, fontSize: font.body, lineHeight: lineHeight.body },
  muted: { color: colors.textMuted, fontSize: font.caption },
  warn: { color: colors.warning, fontSize: font.body, fontWeight: '600', textAlign: 'center' },
  center: { alignItems: 'center', gap: spacing.sm },
  address: { fontSize: 28, lineHeight: 36, fontWeight: '800', color: colors.primary, textAlign: 'center' },
  qr: { alignItems: 'center', gap: spacing.sm, padding: spacing.md, backgroundColor: colors.surface, borderRadius: radius.md },
  code: { fontSize: 56, lineHeight: 68, fontWeight: '800', letterSpacing: 8, color: colors.text, fontVariant: ['tabular-nums'] },
  emptyLine: { padding: spacing.lg, color: colors.textMuted, fontSize: font.body },
  device: { gap: spacing.sm, padding: spacing.lg },
  deviceBorder: { borderBottomWidth: 1, borderBottomColor: colors.border },
  deviceTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  deviceName: { fontSize: font.bodyLarge, fontWeight: '600', color: colors.text },
  remembered: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, marginTop: spacing.xs },
  rememberedText: { color: colors.success, fontSize: font.caption, fontWeight: '600', flexShrink: 1 },
  tip: { color: colors.text, fontSize: font.body, lineHeight: lineHeight.body },
});
