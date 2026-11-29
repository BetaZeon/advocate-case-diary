import { Ionicons } from '@expo/vector-icons';
import { memo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ACTION_LABELS, formatDate, type CaseAction, type CaseListItem } from '@cms/shared';
import { daysLabel, statusChips } from '@/lib/caseStatus';
import { colors, font, radius, spacing } from '@/theme';
import { Chip } from './ui';

/** Fixed height so FlatList can use getItemLayout. */
export const CASE_ROW_HEIGHT = 148;
export const CASE_ROW_WITH_ACTION_HEIGHT = 196;

export interface CaseListRowProps {
  item: CaseListItem;
  onPress: (item: CaseListItem) => void;
  /** Queue screens: one-tap primary action. */
  primaryAction?: CaseAction | null;
  onAction?: (item: CaseListItem, action: CaseAction) => void;
  actionDisabled?: boolean;
  showDays?: boolean;
}

export const CaseListRow = memo(function CaseListRow({ item, onPress, primaryAction, onAction, actionDisabled, showDays }: CaseListRowProps) {
  // 'Allocated' is implied in queue lists; show the tracking chips instead.
  const chips = statusChips(item)
    .filter((c) => !(c.key === 'lifecycle' && item.lifecycle === 'allocated'))
    .slice(0, 3);
  const days = showDays ? daysLabel(item.days_pending) : null;
  const hasAction = !!primaryAction && !!onAction;
  return (
    <View style={[styles.wrap, { height: hasAction ? CASE_ROW_WITH_ACTION_HEIGHT : CASE_ROW_HEIGHT }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Case ${item.case_code}, ${item.case_title}`}
        onPress={() => onPress(item)}
        android_ripple={{ color: 'rgba(0,0,0,0.05)' }}
        style={({ pressed }) => [styles.card, pressed && { opacity: 0.94 }]}
      >
        <View style={styles.topRow}>
          <Text style={styles.code}>{item.case_code}</Text>
          {item.case_number ? (
            <Text style={styles.number} numberOfLines={1}>
              {item.case_number}
            </Text>
          ) : null}
          <View style={{ flex: 1 }} />
          {days ? (
            <Chip label={item.is_overdue ? `Overdue · ${days}` : days} tone={item.is_overdue ? 'danger' : 'neutral'} icon={item.is_overdue ? 'alert-circle' : 'time-outline'} />
          ) : null}
        </View>
        <Text style={styles.title} numberOfLines={1}>
          {item.case_title}
        </Text>
        <Text style={styles.meta} numberOfLines={1}>
          {item.claimant_name}
          {item.opposite_party_name ? ` vs ${item.opposite_party_name}` : ''}
        </Text>
        <View style={styles.metaRow}>
          <Ionicons name="business-outline" size={13} color={colors.textMuted} />
          <Text style={styles.metaSmall} numberOfLines={1}>
            {item.company_name} · Appointed {formatDate(item.appointment_date)}
          </Text>
        </View>
        <View style={styles.chips}>
          {chips.map((c) => (
            <Chip key={c.key} label={c.label} tone={c.tone} style={{ maxWidth: '100%' }} />
          ))}
        </View>
        {hasAction ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={ACTION_LABELS[primaryAction]}
            disabled={actionDisabled}
            onPress={() => onAction(item, primaryAction)}
            style={({ pressed }) => [styles.action, pressed && { backgroundColor: colors.primaryDark }, actionDisabled && { opacity: 0.5 }]}
          >
            <Ionicons name="checkmark-circle-outline" size={18} color={colors.onPrimary} />
            <Text style={styles.actionText}>{ACTION_LABELS[primaryAction]}</Text>
          </Pressable>
        ) : null}
      </Pressable>
    </View>
  );
});

const styles = StyleSheet.create({
  wrap: { paddingHorizontal: spacing.lg, paddingBottom: spacing.sm },
  card: {
    flex: 1,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    padding: spacing.md,
    gap: 3,
    overflow: 'hidden',
  },
  topRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  code: { fontSize: font.xs, fontWeight: '700', color: colors.primary, letterSpacing: 0.3 },
  number: { fontSize: font.xs, color: colors.textMuted, flexShrink: 1 },
  title: { fontSize: font.md, fontWeight: '700', color: colors.text },
  meta: { fontSize: font.sm, color: colors.text },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  metaSmall: { fontSize: font.xs, color: colors.textMuted, flex: 1 },
  chips: { flexDirection: 'row', flexWrap: 'nowrap', gap: 6, marginTop: 4, overflow: 'hidden' },
  action: {
    marginTop: spacing.sm,
    minHeight: 44,
    borderRadius: radius.md,
    backgroundColor: colors.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
  },
  actionText: { color: colors.onPrimary, fontWeight: '700', fontSize: font.sm },
});
