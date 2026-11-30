import { Modal, ScrollView, StyleSheet, Text } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button } from '@/components/ui';
import { colors, spacing } from '@/theme';
import { lockColors, type } from './lockTheme';
import { RecoveryCodeView } from './RecoveryCodeView';

/** Shown once after an unlock on installs that have no recovery code yet. */
export function RecoveryOfferModal({ code, onSaved, onLater }: { code: string | null; onSaved: (code: string) => Promise<void>; onLater: () => void }) {
  return (
    <Modal visible={!!code} animationType="slide" onRequestClose={onLater}>
      <SafeAreaView style={s.root} edges={['top', 'bottom']}>
        <ScrollView contentContainerStyle={s.scroll}>
          {code ? (
            <RecoveryCodeView
              code={code}
              title="New: a recovery code for your PIN"
              intro="If you ever forget your PIN, this code lets you set a new one without losing your cases."
              onDone={() => onSaved(code)}
            />
          ) : null}
          <Button title="Not now" variant="ghost" onPress={onLater} />
          <Text style={s.note}>You can make a recovery code later in Settings → Recovery code.</Text>
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  scroll: { padding: spacing.lg, gap: spacing.md },
  note: { fontSize: type.caption, color: lockColors.textSecondary, textAlign: 'center' },
});
