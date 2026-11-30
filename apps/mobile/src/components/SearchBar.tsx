import { Ionicons } from '@expo/vector-icons';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { colors, font, radius, spacing } from '@/theme';

export function SearchBar({
  value,
  onChange,
  placeholder = 'Search',
  onFilterPress,
  filterCount = 0,
  label,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  onFilterPress?: () => void;
  filterCount?: number;
  /** Visible label above the box (MASTER.md: labels above fields). */
  label?: string;
}) {
  return (
    <View style={styles.wrap}>
      {label ? <Text style={styles.label}>{label}</Text> : null}
      <View style={styles.row}>
        <View style={styles.box}>
          <Ionicons name="search" size={22} color={colors.textMuted} />
          <TextInput
            value={value}
            onChangeText={onChange}
            placeholder={placeholder}
            placeholderTextColor={colors.placeholder}
            style={styles.input}
            returnKeyType="search"
            autoCorrect={false}
            accessibilityLabel={label ?? placeholder}
          />
          {value ? (
            <Pressable onPress={() => onChange('')} hitSlop={14} accessibilityRole="button" accessibilityLabel="Clear search">
              <Ionicons name="close-circle" size={24} color={colors.textMuted} />
            </Pressable>
          ) : null}
        </View>
        {onFilterPress ? (
          <Pressable onPress={onFilterPress} style={styles.filter} accessibilityRole="button" accessibilityLabel={`Filters${filterCount ? `, ${filterCount} active` : ''}`}>
            <Ionicons name="options-outline" size={22} color={colors.primary} />
            <Text style={styles.filterText}>Filters</Text>
            {filterCount > 0 ? (
              <View style={styles.badge}>
                <Text style={styles.badgeText}>{filterCount}</Text>
              </View>
            ) : null}
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { paddingHorizontal: spacing.lg, paddingTop: spacing.md, gap: spacing.xs },
  label: { fontSize: font.caption, fontWeight: '600', color: colors.textSecondary },
  row: { flexDirection: 'row', gap: spacing.sm },
  box: {
    flex: 1,
    minHeight: 54,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1.5,
    borderColor: colors.borderStrong,
  },
  input: { flex: 1, fontSize: font.body, color: colors.text, paddingVertical: 10 },
  filter: {
    minHeight: 54,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.md,
    borderRadius: radius.button,
    backgroundColor: colors.surface,
    borderWidth: 1.5,
    borderColor: colors.borderStrong,
  },
  filterText: { fontSize: font.body, fontWeight: '600', color: colors.primary },
  badge: { minWidth: 24, minHeight: 24, borderRadius: 12, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 5 },
  badgeText: { color: colors.onPrimary, fontSize: font.caption, fontWeight: '700' },
});
