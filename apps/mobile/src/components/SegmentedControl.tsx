import { memo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, font, radius, spacing } from '@/theme';

export interface Segment<K extends string> {
  key: K;
  label: string;
  count?: number;
}

function SegmentedControlInner<K extends string>({ segments, value, onChange }: { segments: Segment<K>[]; value: K; onChange: (k: K) => void }) {
  return (
    <View style={styles.row} accessibilityRole="tablist">
      {segments.map((s) => {
        const active = s.key === value;
        return (
          <Pressable
            key={s.key}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            onPress={() => onChange(s.key)}
            style={[styles.seg, active && styles.segActive]}
          >
            <Text style={[styles.text, active && styles.textActive]} numberOfLines={2}>
              {s.label}
            </Text>
            {s.count !== undefined ? (
              <View style={[styles.count, active && styles.countActive]}>
                <Text style={[styles.countText, active && { color: colors.primary }]}>{s.count}</Text>
              </View>
            ) : null}
          </Pressable>
        );
      })}
    </View>
  );
}

export const SegmentedControl = memo(SegmentedControlInner) as typeof SegmentedControlInner;

const styles = StyleSheet.create({
  // All options stay visible (no sideways scrolling); they share the width and wrap to a new line at large text sizes.
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'stretch', marginHorizontal: spacing.lg, marginVertical: spacing.sm, gap: spacing.sm },
  seg: {
    flexGrow: 1,
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    borderRadius: radius.button,
    borderWidth: 1.5,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
  },
  segActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  text: { fontSize: font.body, fontWeight: '600', color: colors.text, textAlign: 'center', flexShrink: 1 },
  textActive: { color: colors.onPrimary },
  count: { minWidth: 22, paddingHorizontal: 6, minHeight: 24, borderRadius: 12, backgroundColor: colors.neutralBg, alignItems: 'center', justifyContent: 'center' },
  countActive: { backgroundColor: colors.surface },
  countText: { fontSize: font.caption, fontWeight: '700', color: colors.textMuted },
});
