import { Ionicons } from '@expo/vector-icons';
import { memo, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import type { DashboardData, DashboardKpis } from '@cms/shared';
import type { IconName } from '@/components/ui';
import { colors, font, lineHeight, spacing } from '@/theme';

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const LONG_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const CARD_RADIUS = 16;
const SPARK_HEIGHT = 36;

function monthIndex(ym: string): number {
  const m = Number(ym.slice(5, 7));
  return Number.isFinite(m) && m >= 1 && m <= 12 ? m - 1 : 0;
}

const plural = (n: number, word = 'case') => `${n} ${word}${n === 1 ? '' : 's'}`;

/** "3 more than last month" / "2 fewer than last month" / "Same as last month". */
function trendWords(now: number, last: number): { text: string; dir: 'up' | 'down' | 'same' } {
  const diff = now - last;
  if (diff > 0) return { text: `${diff} more than last month`, dir: 'up' };
  if (diff < 0) return { text: `${-diff} fewer than last month`, dir: 'down' };
  return { text: 'Same as last month', dir: 'same' };
}

function KpiCard({
  label,
  icon,
  iconColor,
  iconBg,
  value,
  valueColor = colors.text,
  bg = colors.surface,
  borderColor = colors.border,
  a11yLabel,
  onPress,
  testID,
  children,
}: {
  label: string;
  icon: IconName;
  iconColor: string;
  iconBg: string;
  value: number | string;
  valueColor?: string;
  bg?: string;
  borderColor?: string;
  a11yLabel: string;
  onPress: () => void;
  testID?: string;
  children?: ReactNode;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={a11yLabel}
      onPress={onPress}
      testID={testID}
      android_ripple={{ color: 'rgba(15,23,42,0.06)', foreground: true }}
      style={({ pressed }) => [styles.card, { backgroundColor: bg, borderColor }, pressed && styles.pressed]}
    >
      <View style={styles.top}>
        <View style={[styles.iconBox, { backgroundColor: iconBg }]}>
          <Ionicons name={icon} size={22} color={iconColor} />
        </View>
        <Text style={styles.label} numberOfLines={2}>
          {label}
        </Text>
      </View>
      <Text style={[styles.value, { color: valueColor }]}>{value}</Text>
      {children}
    </Pressable>
  );
}

function SubLine({ children, color = colors.textMuted, icon, strong }: { children: ReactNode; color?: string; icon?: IconName; strong?: boolean }) {
  return (
    <View style={styles.subRow}>
      {icon ? <Ionicons name={icon} size={16} color={color} style={styles.subIcon} /> : null}
      <Text style={[styles.sub, { color }, strong && { fontWeight: '600' }]}>{children}</Text>
    </View>
  );
}

function Sparkline({ monthly }: { monthly: DashboardKpis['monthly'] }) {
  const max = Math.max(1, ...monthly.map((m) => m.new_cases));
  const summary = monthly.map((m) => `${LONG_MONTHS[monthIndex(m.month)]} ${m.new_cases}`).join(', ');
  return (
    <View accessible accessibilityRole="image" accessibilityLabel={`New cases in the last ${monthly.length} months: ${summary}`} style={styles.spark}>
      {monthly.map((m, i) => {
        const current = i === monthly.length - 1;
        const h = Math.max(4, Math.round((m.new_cases / max) * SPARK_HEIGHT));
        return (
          <View key={m.month} style={styles.sparkCol}>
            <View style={styles.sparkTrack}>
              <View style={[styles.sparkBar, { height: h, backgroundColor: current ? colors.primary : colors.primarySoft, borderColor: current ? colors.primary : colors.border }]} />
            </View>
            <Text style={[styles.sparkLabel, current && { color: colors.text, fontWeight: '700' }]} numberOfLines={1}>
              {SHORT_MONTHS[monthIndex(m.month)]?.charAt(0)}
            </Text>
          </View>
        );
      })}
    </View>
  );
}

export const KpiCards = memo(function KpiCards({
  counts,
  kpis,
  onOpenCases,
  onOpenOverdue,
  onOpenNew,
  onOpenCompleted,
}: {
  counts: DashboardData['counts'];
  kpis?: DashboardKpis;
  onOpenCases: () => void;
  onOpenOverdue: () => void;
  onOpenNew: () => void;
  onOpenCompleted: () => void;
}) {
  const { fontScale } = useWindowDimensions();
  const oneColumn = fontScale >= 1.3;
  const cellStyle = oneColumn ? styles.cellFull : styles.cellHalf;

  const active = counts.active;
  const overdue = counts.overdue;
  const pct = active > 0 ? Math.round((overdue / active) * 100) : 0;

  const newTrend = kpis ? trendWords(kpis.new_this_month, kpis.new_last_month) : null;
  const doneTrend = kpis ? trendWords(kpis.completed_this_month, kpis.completed_last_month) : null;
  const trendIcon = (dir: 'up' | 'down' | 'same'): IconName => (dir === 'up' ? 'arrow-up' : dir === 'down' ? 'arrow-down' : 'remove');

  return (
    <View style={styles.grid} testID="kpi-cards">
      <View style={cellStyle}>
        <KpiCard
          label="Active cases"
          icon="briefcase-outline"
          iconColor={colors.primary}
          iconBg={colors.primarySoft}
          value={active}
          a11yLabel={`Active cases: ${plural(active)}${kpis ? `, ${kpis.new_this_month} new this month` : ''}. Opens the Cases tab`}
          onPress={onOpenCases}
          testID="kpi-active"
        >
          {kpis ? <SubLine>{kpis.new_this_month} new this month</SubLine> : null}
          {kpis && kpis.monthly.length > 0 ? <Sparkline monthly={kpis.monthly} /> : null}
        </KpiCard>
      </View>

      <View style={cellStyle}>
        {overdue > 0 ? (
          <KpiCard
            label="Overdue"
            icon="alert-circle"
            iconColor={colors.danger}
            iconBg={colors.surface}
            value={overdue}
            valueColor={colors.danger}
            bg={colors.dangerSoft}
            borderColor="#FECACA"
            a11yLabel={`Overdue: ${plural(overdue)}, ${pct}% of active cases. Opens the overdue list`}
            onPress={onOpenOverdue}
            testID="overdue-attention"
          >
            <SubLine color={colors.textSecondary}>{pct}% of active cases</SubLine>
            <SubLine color={colors.danger} icon="chevron-forward" strong>
              See overdue cases
            </SubLine>
          </KpiCard>
        ) : (
          <KpiCard
            label="Overdue"
            icon="checkmark-circle"
            iconColor={colors.success}
            iconBg={colors.surface}
            value={0}
            valueColor={colors.success}
            bg={colors.successSoft}
            borderColor="#BBF7D0"
            a11yLabel="Overdue: 0 cases. Nothing overdue"
            onPress={onOpenOverdue}
            testID="kpi-overdue"
          >
            <SubLine color={colors.success} strong>
              Nothing overdue
            </SubLine>
          </KpiCard>
        )}
      </View>

      {kpis && newTrend && doneTrend ? (
        <>
          <View style={cellStyle}>
            <KpiCard
              label="New this month"
              icon="add-circle-outline"
              iconColor={colors.primary}
              iconBg={colors.primarySoft}
              value={kpis.new_this_month}
              a11yLabel={`New this month: ${plural(kpis.new_this_month)}. ${newTrend.text}. Opens the Cases tab`}
              onPress={onOpenNew}
              testID="kpi-new"
            >
              <SubLine icon={trendIcon(newTrend.dir)} color={newTrend.dir === 'up' ? colors.primary : colors.textMuted}>
                {newTrend.text}
              </SubLine>
            </KpiCard>
          </View>

          <View style={cellStyle}>
            <KpiCard
              label="Completed this month"
              icon="checkmark-done-outline"
              iconColor={colors.success}
              iconBg={colors.successSoft}
              value={kpis.completed_this_month}
              a11yLabel={`Completed this month: ${plural(kpis.completed_this_month)}, closed or transferred. ${doneTrend.text}. Opens the Cases tab`}
              onPress={onOpenCompleted}
              testID="kpi-completed"
            >
              <SubLine>Closed or transferred</SubLine>
              <SubLine icon={trendIcon(doneTrend.dir)} color={doneTrend.dir === 'up' ? colors.success : colors.textMuted}>
                {doneTrend.text}
              </SubLine>
            </KpiCard>
          </View>
        </>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md, marginTop: spacing.lg },
  // Two equal columns with a 12dp gap; flexBasis below 50% leaves room for the gap.
  cellHalf: { flexGrow: 1, flexShrink: 1, flexBasis: '45%', minWidth: 0 },
  cellFull: { flexBasis: '100%' },
  card: { flex: 1, minHeight: 150, borderWidth: 1, borderRadius: CARD_RADIUS, padding: spacing.lg, gap: spacing.sm, overflow: 'hidden' },
  pressed: { opacity: 0.85, transform: [{ scale: 0.98 }] },
  top: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  iconBox: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  label: { flex: 1, fontSize: font.caption, lineHeight: lineHeight.caption, fontWeight: '600', color: colors.textSecondary },
  value: { fontSize: font.display, lineHeight: lineHeight.display, fontWeight: '700', fontVariant: ['tabular-nums'] },
  subRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.xs },
  subIcon: { marginTop: 3 },
  sub: { flex: 1, fontSize: font.caption, lineHeight: lineHeight.caption },
  spark: { flexDirection: 'row', alignItems: 'flex-end', gap: 6, marginTop: spacing.xs },
  sparkCol: { flex: 1, alignItems: 'center', gap: 2 },
  sparkTrack: { height: SPARK_HEIGHT, width: '100%', justifyContent: 'flex-end' },
  sparkBar: { width: '100%', borderRadius: 3, borderWidth: 1 },
  sparkLabel: { fontSize: font.tab, color: colors.textMuted },
});
