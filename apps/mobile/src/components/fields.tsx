import { Ionicons } from '@expo/vector-icons';
import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { forwardRef, useMemo, useState, type ReactNode } from 'react';
import {
  FlatList,
  Platform,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
  type TextInputInstance,
  type TextInputProps,
} from 'react-native';
import { formatDate } from '@cms/shared';
import { colors, font, radius, spacing, touch } from '@/theme';
import { BottomSheet } from './BottomSheet';

function FieldError({ message }: { message: string }) {
  return (
    <View style={s.errorRow} accessibilityLiveRegion="polite" accessibilityRole="alert">
      <Ionicons name="alert-circle" size={18} color={colors.danger} />
      <Text style={s.error}>{message}</Text>
    </View>
  );
}

// ---------------------------------------------------------------- TextField

export interface TextFieldProps extends TextInputProps {
  label: string;
  error?: string;
  hint?: string;
  required?: boolean;
  right?: ReactNode;
}

export const TextField = forwardRef<TextInputInstance, TextFieldProps>(function TextField(
  { label, error, hint, required, right, style, multiline, ...rest },
  ref,
) {
  const [focused, setFocused] = useState(false);
  return (
    <View style={s.field}>
      <Text style={s.label}>
        {label}
        {required ? <Text style={s.required}> (required)</Text> : null}
      </Text>
      <View style={[s.inputWrap, focused && s.inputFocused, !!error && s.inputError, multiline && { alignItems: 'flex-start' }]}>
        <TextInput
          ref={ref}
          placeholderTextColor={colors.placeholder}
          accessibilityLabel={label}
          style={[s.input, multiline && s.multiline, style]}
          multiline={multiline}
          textAlignVertical={multiline ? 'top' : 'center'}
          {...rest}
          onFocus={(e) => {
            setFocused(true);
            rest.onFocus?.(e);
          }}
          onBlur={(e) => {
            setFocused(false);
            rest.onBlur?.(e);
          }}
        />
        {right}
      </View>
      {error ? <FieldError message={error} /> : hint ? <Text style={s.hint}>{hint}</Text> : null}
    </View>
  );
});

// ---------------------------------------------------------------- DateField

function parseIso(v: string | null | undefined): Date | null {
  if (!v || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const [y, m, d] = v.split('-').map(Number) as [number, number, number];
  return new Date(y, m - 1, d);
}

function toIso(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export interface DateFieldProps {
  label: string;
  value: string | null | undefined;
  onChange: (v: string | null) => void;
  error?: string;
  required?: boolean;
  maximumDate?: Date;
  placeholder?: string;
  clearable?: boolean;
}

/** YYYY-MM-DD value, displayed in Indian format (15 Jun 2025). Native Android date dialog. */
export function DateField({ label, value, onChange, error, required, maximumDate, placeholder = 'Select date', clearable = true }: DateFieldProps) {
  const [iosOpen, setIosOpen] = useState(false);
  const current = parseIso(value);
  const open = () => {
    if (Platform.OS === 'android') {
      DateTimePickerAndroid.open({
        value: current ?? new Date(),
        mode: 'date',
        maximumDate,
        onValueChange: (_event, date) => onChange(toIso(date)),
      });
    } else {
      setIosOpen(true);
    }
  };
  return (
    <View style={s.field}>
      <Text style={s.label}>
        {label}
        {required ? <Text style={s.required}> (required)</Text> : null}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${value ? formatDate(value) : 'not set'}`}
        onPress={open}
        style={[s.inputWrap, !!error && s.inputError]}
      >
        <Ionicons name="calendar-outline" size={20} color={colors.textMuted} />
        <Text style={[s.input, s.pressText, !value && { color: colors.placeholder }]}>{value ? formatDate(value) : placeholder}</Text>
        {clearable && value ? (
          <Pressable accessibilityLabel={`Clear ${label}`} hitSlop={10} onPress={() => onChange(null)}>
            <Ionicons name="close-circle" size={18} color={colors.placeholder} />
          </Pressable>
        ) : null}
      </Pressable>
      {error ? <FieldError message={error} /> : null}
      {iosOpen ? (
        <DateTimePicker
          value={current ?? new Date()}
          mode="date"
          maximumDate={maximumDate}
          onValueChange={(_e, d) => {
            setIosOpen(false);
            onChange(toIso(d));
          }}
          onDismiss={() => setIosOpen(false)}
        />
      ) : null}
    </View>
  );
}

// ---------------------------------------------------------------- SelectField

export interface SelectOption {
  value: string;
  label: string;
  description?: string;
}

export interface SelectFieldProps {
  label: string;
  value: string | null | undefined;
  options: SelectOption[];
  onChange: (v: string | null) => void;
  placeholder?: string;
  error?: string;
  required?: boolean;
  searchable?: boolean;
  allowClear?: boolean;
  loading?: boolean;
  footer?: ReactNode;
}

/** Tap → bottom sheet with (optionally searchable) option list. */
export function SelectField({
  label,
  value,
  options,
  onChange,
  placeholder = 'Select…',
  error,
  required,
  searchable,
  allowClear,
  loading,
  footer,
}: SelectFieldProps) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const selected = options.find((o) => o.value === value);
  const filtered = useMemo(() => {
    const t = q.trim().toLowerCase();
    return t ? options.filter((o) => o.label.toLowerCase().includes(t)) : options;
  }, [options, q]);

  return (
    <View style={s.field}>
      <Text style={s.label}>
        {label}
        {required ? <Text style={s.required}> (required)</Text> : null}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${selected?.label ?? 'not selected'}`}
        onPress={() => setOpen(true)}
        style={[s.inputWrap, !!error && s.inputError]}
      >
        <Text style={[s.input, s.pressText, !selected && { color: colors.placeholder }]} numberOfLines={1}>
          {loading ? 'Loading…' : (selected?.label ?? placeholder)}
        </Text>
        <Ionicons name="chevron-down" size={20} color={colors.textMuted} />
      </Pressable>
      {error ? <FieldError message={error} /> : null}
      <BottomSheet visible={open} onClose={() => setOpen(false)} title={label}>
        {searchable ? (
          <View style={[s.inputWrap, { marginBottom: spacing.sm }]}>
            <Ionicons name="search" size={20} color={colors.textMuted} />
            <TextInput value={q} onChangeText={setQ} placeholder="Search" style={s.input} placeholderTextColor={colors.placeholder} autoFocus />
          </View>
        ) : null}
        {allowClear && value ? (
          <Pressable
            style={s.option}
            onPress={() => {
              onChange(null);
              setOpen(false);
            }}
          >
            <Text style={[s.optionText, { color: colors.textMuted }]}>Clear selection</Text>
          </Pressable>
        ) : null}
        <FlatList
          data={filtered}
          keyExtractor={(o) => o.value}
          keyboardShouldPersistTaps="handled"
          style={{ maxHeight: 420 }}
          ListEmptyComponent={<Text style={[s.hint, { padding: spacing.lg }]}>No options</Text>}
          renderItem={({ item }) => {
            const active = item.value === value;
            return (
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                style={({ pressed }) => [s.option, pressed && { backgroundColor: colors.neutralBg }]}
                onPress={() => {
                  onChange(item.value);
                  setOpen(false);
                  setQ('');
                }}
              >
                <View style={{ flex: 1 }}>
                  <Text style={[s.optionText, active && { color: colors.primary, fontWeight: '700' }]}>{item.label}</Text>
                  {item.description ? <Text style={s.hint}>{item.description}</Text> : null}
                </View>
                {active ? <Ionicons name="checkmark" size={20} color={colors.primary} /> : null}
              </Pressable>
            );
          }}
        />
        {footer}
      </BottomSheet>
    </View>
  );
}

// ---------------------------------------------------------------- SwitchRow

export function SwitchRow({ label, description, value, onChange, disabled }: { label: string; description?: string; value: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityState={{ checked: value, disabled }}
      onPress={() => !disabled && onChange(!value)}
      style={s.switchRow}
    >
      <View style={{ flex: 1 }}>
        <Text style={[s.optionText, { fontWeight: '600' }]}>{label}</Text>
        {description ? <Text style={s.hint}>{description}</Text> : null}
      </View>
      <Switch
        value={value}
        onValueChange={onChange}
        disabled={disabled}
        trackColor={{ true: colors.primary, false: colors.borderStrong }}
        thumbColor={colors.surface}
      />
    </Pressable>
  );
}

export const fieldStyles = StyleSheet.create({
  field: { marginBottom: spacing.lg },
  label: { fontSize: font.caption, fontWeight: '600', color: colors.textSecondary, marginBottom: 6 },
  required: { fontSize: font.caption, fontWeight: '400', color: colors.textMuted },
  inputWrap: {
    minHeight: touch.input,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    backgroundColor: colors.surface,
    borderWidth: 1.5,
    borderColor: colors.borderStrong,
    borderRadius: radius.input,
  },
  inputFocused: { borderColor: colors.primary, borderWidth: 2 },
  inputError: { borderColor: colors.danger, borderWidth: 2 },
  input: { flex: 1, fontSize: font.body, color: colors.text, paddingVertical: 12 },
  pressText: { paddingVertical: 14 },
  multiline: { minHeight: 110, paddingTop: 12 },
  errorRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 6, marginTop: 6 },
  error: { color: colors.danger, fontSize: font.caption, fontWeight: '600', flex: 1 },
  hint: { color: colors.textMuted, fontSize: font.caption, marginTop: 6, lineHeight: 21 },
  option: { minHeight: 56, flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderRadius: radius.input, gap: spacing.sm },
  optionText: { fontSize: font.body, color: colors.text },
  switchRow: { minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: spacing.sm },
});
const s = fieldStyles;
