import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { Platform, Share, StyleSheet, Text, View } from 'react-native';
import { Button } from '@/components/ui';
import { colors, radius, spacing } from '@/theme';
import { lockColors, PRIMARY_HEIGHT, type } from './lockTheme';
import { formatRecoveryCode } from './pin';

/** Big recovery code + "write it down" advice + buttons. */
export function RecoveryCodeView({
  code,
  title = 'Your recovery code',
  intro = 'If you ever forget your PIN, this code lets you set a new one.',
  onDone,
  doneTitle = 'I’ve written it down',
  extra,
}: {
  code: string;
  title?: string;
  intro?: string;
  onDone: () => void | Promise<void>;
  doneTitle?: string;
  extra?: React.ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const shown = formatRecoveryCode(code);
  return (
    <View style={s.wrap}>
      <Text style={s.title} accessibilityRole="header">
        {title}
      </Text>
      <Text style={s.body}>{intro}</Text>
      <View style={s.codeBox} accessible accessibilityLabel={`Recovery code: ${shown.split('').join(' ')}`}>
        <Text style={s.code} selectable>
          {shown}
        </Text>
      </View>
      <View style={s.warn}>
        <Ionicons name="create-outline" size={22} color={colors.warning} />
        <Text style={s.warnText}>Write this down and keep it safe (not on this phone).</Text>
      </View>
      {extra}
      <Button
        title={doneTitle}
        icon="checkmark"
        loading={busy}
        style={{ minHeight: PRIMARY_HEIGHT }}
        onPress={async () => {
          setBusy(true);
          try {
            await onDone();
          } finally {
            setBusy(false);
          }
        }}
      />
      <Button
        title="Share or copy the code"
        icon="share-outline"
        variant="secondary"
        onPress={() => void Share.share({ message: `Case Diary recovery code: ${shown}` }).catch(() => undefined)}
      />
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { gap: spacing.md },
  title: { fontSize: type.title, fontWeight: '700', color: colors.text },
  body: { fontSize: type.body, lineHeight: 25, color: lockColors.textSecondary },
  codeBox: { borderWidth: 1.5, borderColor: colors.borderStrong, borderRadius: radius.md, paddingVertical: spacing.lg, paddingHorizontal: spacing.sm, backgroundColor: colors.bg, alignItems: 'center' },
  code: { fontSize: 30, fontWeight: '700', letterSpacing: 2, color: colors.text, fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo', default: 'monospace' }), textAlign: 'center' },
  warn: { flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-start', backgroundColor: lockColors.warningSoft, borderRadius: radius.md, padding: spacing.md },
  warnText: { flex: 1, fontSize: type.body, fontWeight: '600', color: colors.text },
});
