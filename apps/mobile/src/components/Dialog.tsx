import { Ionicons } from '@expo/vector-icons';
import { useEffect, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View, type AlertButton } from 'react-native';
import { colors, font, lineHeight, radius, spacing } from '@/theme';
import { Button, type IconName } from './ui';

/**
 * Large, readable replacement for React Native's `Alert.alert`, with the same call signature:
 *   showDialog('Delete document?', 'It moves to Trash for 30 days.', [
 *     { text: 'Cancel', style: 'cancel' },
 *     { text: 'Delete document', style: 'destructive', onPress: () => del() },
 *   ]);
 * Buttons stack full width, the action on top, then cancel. 'destructive' renders red.
 * Works from anywhere (also outside React): `<DialogHost />` is mounted once in the root layout.
 */
export interface DialogOptions {
  /** Optional icon above the title; defaults by tone (alert icon when a destructive button exists). */
  icon?: IconName;
  /** Called when dismissed with Back or by tapping outside (only when a 'cancel' button exists). */
  onDismiss?: () => void;
}

interface DialogState {
  id: number;
  title: string;
  message?: string;
  buttons: AlertButton[];
  options?: DialogOptions;
}

let nextId = 1;
let queue: DialogState[] = [];
const listeners = new Set<(q: DialogState[]) => void>();
const emit = () => listeners.forEach((l) => l(queue));

export function showDialog(title: string, message?: string, buttons?: AlertButton[], options?: DialogOptions): void {
  queue = [...queue, { id: nextId++, title, message, buttons: buttons?.length ? buttons : [{ text: 'OK' }], options }];
  emit();
}

/** Promise form for simple yes/no questions. Resolves true when the action button is pressed. */
export function confirmDialog(opts: { title: string; message?: string; confirmText: string; cancelText?: string; destructive?: boolean }): Promise<boolean> {
  return new Promise((resolve) => {
    showDialog(
      opts.title,
      opts.message,
      [
        { text: opts.cancelText ?? 'Cancel', style: 'cancel', onPress: () => resolve(false) },
        { text: opts.confirmText, style: opts.destructive ? 'destructive' : 'default', onPress: () => resolve(true) },
      ],
      { onDismiss: () => resolve(false) },
    );
  });
}

function close(id: number) {
  queue = queue.filter((d) => d.id !== id);
  emit();
}

/** Test helper. */
export function __resetDialogs() {
  queue = [];
  emit();
}

export function DialogHost() {
  const [items, setItems] = useState<DialogState[]>(queue);
  useEffect(() => {
    listeners.add(setItems);
    return () => {
      listeners.delete(setItems);
    };
  }, []);
  const d = items[0];
  if (!d) return null;

  const cancel = d.buttons.find((b) => b.style === 'cancel');
  const actions = d.buttons.filter((b) => b !== cancel);
  const destructive = actions.some((b) => b.style === 'destructive');
  const icon: IconName | undefined = d.options?.icon ?? (destructive ? 'alert-circle-outline' : undefined);

  const press = (b?: AlertButton) => {
    close(d.id);
    b?.onPress?.();
  };
  const dismiss = () => {
    if (!cancel) return;
    close(d.id);
    cancel.onPress?.();
    d.options?.onDismiss?.();
  };

  return (
    <Modal visible transparent animationType="fade" statusBarTranslucent onRequestClose={dismiss}>
      <Pressable style={styles.scrim} onPress={dismiss} accessibilityLabel="Close" accessible={false}>
        <Pressable style={styles.card} onPress={() => {}} accessibilityViewIsModal>
          <ScrollView contentContainerStyle={styles.content} bounces={false}>
            {icon ? (
              <View style={[styles.iconWrap, { backgroundColor: destructive ? colors.dangerSoft : colors.primarySoft }]}>
                <Ionicons name={icon} size={30} color={destructive ? colors.danger : colors.primary} />
              </View>
            ) : null}
            <Text style={styles.title} accessibilityRole="header">
              {d.title}
            </Text>
            {d.message ? <Text style={styles.message}>{d.message}</Text> : null}
            <View style={styles.buttons}>
              {actions.map((b, i) => (
                <Button
                  key={`${b.text}-${i}`}
                  title={b.text ?? 'OK'}
                  variant={b.style === 'destructive' ? 'danger' : i === 0 ? 'primary' : 'secondary'}
                  fullWidth
                  onPress={() => press(b)}
                />
              ))}
              {cancel ? <Button title={cancel.text ?? 'Cancel'} variant="secondary" fullWidth onPress={() => press(cancel)} /> : null}
            </View>
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  scrim: { flex: 1, backgroundColor: colors.overlay, justifyContent: 'center', padding: spacing.lg },
  card: { backgroundColor: colors.surface, borderRadius: radius.sheet, maxHeight: '90%', width: '100%', maxWidth: 520, alignSelf: 'center' },
  content: { padding: spacing.xl, gap: spacing.md },
  iconWrap: { width: 56, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: font.title, lineHeight: lineHeight.title, fontWeight: '700', color: colors.text },
  message: { fontSize: font.body, lineHeight: lineHeight.body, color: colors.textSecondary },
  buttons: { gap: spacing.md, marginTop: spacing.sm },
});
