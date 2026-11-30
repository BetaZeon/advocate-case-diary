import { Ionicons } from '@expo/vector-icons';
import { memo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ACTION_LABELS, type CaseAction, type CaseListItem } from '@cms/shared';
import { daysLabel, statusChips } from '@/lib/caseStatus';
import { colors, font, lineHeight, radius, spacing, touch } from '@/theme';
import { Chip } from './ui';

/** @deprecated rows now size to their content (text wraps at large font sizes). Kept for old imports. */
export const CASE_ROW_HEIGHT = 148;
/** @deprecated see CASE_ROW_HEIGHT */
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

/**
 * One case card (MASTER.md §5): title (19/600, 2 lines) · claimant and company · case code + status chip, chevron.
 * Long-press runs the queue's main action, which is also shown as a labelled button.
 */
export const CaseListRow = memo(function CaseListRow({ item, onPress, primaryAction, onAction, actionDisabled, showDays }: CaseListRowProps) {
  // 'Allocated' is implied in queue lists; show the tracking chips instead.
  const chips = statusChips(item)
    .filter((c) => !(c.key === 'lifecycle' && item.lifecycle === 'allocated'))
    .slice(0, 2);
  const days = showDays ? daysLabel(item.days_pending) : null;
  const hasAction = !!primaryAction && !!onAction;
  return (
    <View style={styles.wrap}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Case ${item.case_code}, ${item.case_title}`}
        accessibilityHint={hasAction ? `Opens the case. Long-press to ${ACTION_LABELS[primaryAction]}.` : undefined}
        onPress={() => onPress(item)}
        onLongPress={hasAction && !actionDisabled ? () => onAction(item, primaryAction) : undefined}
        android_ripple={{ color: 'rgba(15,23,42,0.06)' }}
        style={({ pressed }) => [styles.card, pressed && { backgroundColor: colors.neutralBg }]}
      >
        <View style={styles.mainRow}>
          <View style={{ flex: 1, gap: 4 }}>
            <Text style={styles.title} numberOfLines={2}>
              {item.case_title}
            </Text>
            <Text style={styles.meta} numberOfLines={2}>
              {item.claimant_name}
              {item.company_name ? ` · ${item.company_name}` : ''}
            </Text>
            <View style={styles.chips}>
              <Text style={styles.code}>
                {item.case_code}
                {item.case_number ? ` · ${item.case_number}` : ''}
              </Text>
              {days ? (
                <Chip label={item.is_overdue ? `Overdue · ${days}` : `Waiting ${days}`} tone={item.is_overdue ? 'danger' : 'neutral'} icon={item.is_overdue ? 'alert-circle' : 'time-outline'} />
              ) : null}
              {chips.map((c) => (
                <Chip key={c.key} label={c.label} tone={c.tone} />
              ))}
            </View>
          </View>
          <Ionicons name="chevron-forward" size={22} color={colors.textMuted} />
        </View>
        {hasAction ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={ACTION_LABELS[primaryAction]}
            accessibilityState={{ disabled: !!actionDisabled }}
            disabled={actionDisabled}
            onPress={() => onAction(item, primaryAction)}
            style={({ pressed }) => [styles.action, pressed && { backgroundColor: colors.primarySoft }, actionDisabled && { opacity: 0.45 }]}
          >
            <Ionicons name="checkmark-circle-outline" size={20} color={colors.primary} />
            <Text style={styles.actionText}>{ACTION_LABELS[primaryAction]}</Text>
          </Pressable>
        ) : null}
      </Pressable>
    </View>
  );
});

const styles = StyleSheet.create({
  wrap: { paddingHorizontal: spacing.lg, paddingBottom: spacing.md },
  card: {
    minHeight: touch.row,
    backgroundColor: colors.surface,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    overflow: 'hidden',
  },
  mainRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  title: { fontSize: font.bodyLarge, lineHeight: lineHeight.bodyLarge, fontWeight: '600', color: colors.text },
  meta: { fontSize: font.caption, lineHeight: lineHeight.caption, color: colors.textMuted },
  code: { fontSize: font.caption, fontWeight: '600', color: colors.textSecondary },
  chips: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm, marginTop: 2 },
  action: {
    marginTop: spacing.md,
    minHeight: touch.button,
    borderRadius: radius.button,
    borderWidth: 1.5,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
  },
  actionText: { color: colors.primary, fontWeight: '600', fontSize: font.body, flexShrink: 1, textAlign: 'center' },
});
