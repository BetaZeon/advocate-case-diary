import { forwardRef } from 'react';
import { StyleSheet, Text, TextInput, View, type TextInputInstance } from 'react-native';
import { colors, font, radius, spacing } from '@/theme';
import { PIN_MAX_LENGTH } from './pin';

export interface PinInputProps {
  label: string;
  value: string;
  onChangeText: (v: string) => void;
  onSubmitEditing?: () => void;
  autoFocus?: boolean;
  editable?: boolean;
  testID?: string;
}

/** Large numeric, masked PIN field (4–6 digits). */
export const PinInput = forwardRef<TextInputInstance, PinInputProps>(function PinInput(
  { label, value, onChangeText, onSubmitEditing, autoFocus, editable = true, testID },
  ref,
) {
  return (
    <View style={s.wrap}>
      <Text style={s.label}>{label}</Text>
      <TextInput
        ref={ref}
        testID={testID}
        accessibilityLabel={label}
        value={value}
        onChangeText={(t) => onChangeText(t.replace(/\D/g, '').slice(0, PIN_MAX_LENGTH))}
        onSubmitEditing={onSubmitEditing}
        keyboardType="number-pad"
        secureTextEntry
        maxLength={PIN_MAX_LENGTH}
        autoFocus={autoFocus}
        editable={editable}
        returnKeyType="done"
        style={[s.input, !editable && s.disabled]}
      />
    </View>
  );
});

const s = StyleSheet.create({
  wrap: { gap: spacing.xs, alignSelf: 'stretch' },
  label: { fontSize: font.sm, fontWeight: '600', color: colors.textMuted },
  input: {
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    fontSize: 28,
    letterSpacing: 12,
    textAlign: 'center',
    paddingVertical: spacing.md,
    color: colors.text,
  },
  disabled: { opacity: 0.5 },
});
