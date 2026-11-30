import { Ionicons } from '@expo/vector-icons';
import { memo, type ComponentProps, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { colors, font, lineHeight, radius, spacing, toneColors, touch, TOUCH, type Tone } from '@/theme';

export type IconName = ComponentProps<typeof Ionicons>['name'];

// ---------------------------------------------------------------- Button

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

export interface ButtonProps {
  title: string;
  onPress?: () => void;
  variant?: ButtonVariant;
  icon?: IconName;
  loading?: boolean;
  disabled?: boolean;
  /** 48 tall instead of 56 (primary) — for buttons inside cards, rows and sheets. Never smaller than 48. */
  compact?: boolean;
  /** Stretch to the full width of the parent (the main action of a screen). */
  fullWidth?: boolean;
  /** Danger text on a secondary/ghost button (e.g. "Delete" before the final confirm). */
  destructive?: boolean;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  testID?: string;
}

/** MASTER.md §5: icon (20) + label (17/600). Primary 56 tall, everything else at least 48. */
export function Button({
  title,
  onPress,
  variant = 'primary',
  icon,
  loading,
  disabled,
  compact,
  fullWidth,
  destructive,
  style,
  accessibilityLabel,
  accessibilityHint,
  testID,
}: ButtonProps) {
  const isDisabled = disabled || loading;
  const v = buttonVariants[variant];
  const fg = destructive && (variant === 'secondary' || variant === 'ghost') ? colors.danger : v.fg;
  const border = destructive && variant === 'secondary' ? colors.danger : v.border;
  const minHeight = variant === 'primary' || variant === 'danger' ? (compact ? touch.button : touch.primaryButton) : touch.button;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: !!isDisabled, busy: !!loading }}
      onPress={onPress}
      disabled={isDisabled}
      android_ripple={{ color: variant === 'primary' || variant === 'danger' ? 'rgba(255,255,255,0.2)' : 'rgba(29,78,216,0.12)' }}
      style={({ pressed }) => [
        styles.button,
        { minHeight, backgroundColor: v.bg, borderColor: border, borderWidth: variant === 'ghost' ? 0 : variant === 'secondary' ? 1.5 : 1 },
        compact && styles.buttonCompact,
        fullWidth && styles.fullWidth,
        pressed && { backgroundColor: v.pressed },
        isDisabled && styles.disabled,
        style,
      ]}
    >
      {loading ? <ActivityIndicator color={fg} /> : icon ? <Ionicons name={icon} size={20} color={fg} /> : null}
      <Text style={[styles.buttonText, { color: fg }]} numberOfLines={2}>
        {title}
      </Text>
    </Pressable>
  );
}

const buttonVariants: Record<ButtonVariant, { bg: string; fg: string; border: string; pressed: string }> = {
  primary: { bg: colors.primary, fg: colors.onPrimary, border: colors.primary, pressed: colors.primaryPressed },
  secondary: { bg: colors.surface, fg: colors.primary, border: colors.borderStrong, pressed: colors.primarySoft },
  ghost: { bg: 'transparent', fg: colors.primary, border: 'transparent', pressed: colors.primarySoft },
  danger: { bg: colors.danger, fg: colors.onPrimary, border: colors.danger, pressed: '#991B1B' },
};

/** Icon-only button: only for Close/Back-style controls. 48×48 hit area; `label` is the accessibility label. */
export function IconButton({
  icon,
  onPress,
  label,
  color = colors.primary,
  disabled,
  size = 24,
  testID,
}: {
  icon: IconName;
  onPress?: () => void;
  label: string;
  color?: string;
  disabled?: boolean;
  size?: number;
  testID?: string;
}) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      onPress={onPress}
      disabled={disabled}
      hitSlop={4}
      style={({ pressed }) => [styles.iconButton, pressed && { backgroundColor: colors.pressed }, disabled && styles.disabled]}
    >
      <Ionicons name={icon} size={size} color={color} />
    </Pressable>
  );
}

/** Labelled header action (icon + word), for `headerRight`. */
export function HeaderButton({ icon, label, onPress, disabled, loading }: { icon?: IconName; label: string; onPress: () => void; disabled?: boolean; loading?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled, busy: !!loading }}
      onPress={onPress}
      disabled={disabled || loading}
      hitSlop={4}
      style={({ pressed }) => [styles.headerButton, pressed && { backgroundColor: colors.primarySoft }, disabled && styles.disabled]}
    >
      {loading ? <ActivityIndicator color={colors.primary} /> : icon ? <Ionicons name={icon} size={20} color={colors.primary} /> : null}
      <Text style={styles.headerButtonText}>{label}</Text>
    </Pressable>
  );
}

// ---------------------------------------------------------------- Card / layout

export function Card({
  children,
  style,
  onPress,
  accessibilityLabel,
  accessibilityHint,
  testID,
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  onPress?: () => void;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  testID?: string;
}) {
  if (onPress) {
    return (
      <Pressable
        testID={testID}
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        accessibilityHint={accessibilityHint}
        android_ripple={{ color: 'rgba(15,23,42,0.06)' }}
        style={({ pressed }) => [styles.card, pressed && { backgroundColor: colors.neutralBg }, style]}
      >
        {children}
      </Pressable>
    );
  }
  return (
    <View testID={testID} style={[styles.card, style]}>
      {children}
    </View>
  );
}

/** Section heading, 22/700 with the header role. */
export function SectionTitle({ title, subtitle, right }: { title: string; subtitle?: string; right?: ReactNode }) {
  return (
    <View style={styles.sectionTitleWrap}>
      <View style={styles.sectionTitleRow}>
        <Text style={styles.sectionTitle} accessibilityRole="header">
          {title}
        </Text>
        {right}
      </View>
      {subtitle ? <Text style={styles.sectionSubtitle}>{subtitle}</Text> : null}
    </View>
  );
}

/** Label above value (wraps cleanly at large system font sizes). */
export const InfoRow = memo(function InfoRow({ label, value }: { label: string; value: ReactNode }) {
  const empty = value === null || value === undefined || value === '';
  return (
    <View style={styles.infoRow}>
      <Text style={styles.infoLabel}>{label}</Text>
      {typeof value === 'string' || typeof value === 'number' || empty ? (
        <Text style={[styles.infoValue, empty && { color: colors.textMuted }]} selectable={!empty}>
          {empty ? 'Not added' : String(value)}
        </Text>
      ) : (
        <View>{value}</View>
      )}
    </View>
  );
});

export function Divider({ style }: { style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.divider, style]} />;
}

/**
 * Tappable list row for menus and settings: icon, label (17/600), optional description, right detail, chevron.
 * At least 64 tall (72 with a description).
 */
export function ListRow({
  icon,
  label,
  description,
  detail,
  onPress,
  tone = 'primary',
  chevron = true,
  last,
  testID,
  accessibilityLabel,
}: {
  icon?: IconName;
  label: string;
  description?: string;
  detail?: string;
  onPress?: () => void;
  tone?: 'primary' | 'danger';
  chevron?: boolean;
  last?: boolean;
  testID?: string;
  accessibilityLabel?: string;
}) {
  const fg = tone === 'danger' ? colors.danger : colors.primary;
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? [label, detail, description].filter(Boolean).join('. ')}
      android_ripple={{ color: 'rgba(15,23,42,0.06)' }}
      style={({ pressed }) => [styles.listRow, description ? { minHeight: touch.row } : null, !last && styles.listRowBorder, pressed && { backgroundColor: colors.neutralBg }]}
    >
      {icon ? (
        <View style={[styles.listIcon, { backgroundColor: tone === 'danger' ? colors.dangerSoft : colors.primarySoft }]}>
          <Ionicons name={icon} size={22} color={fg} />
        </View>
      ) : null}
      <View style={{ flex: 1 }}>
        <Text style={[styles.listLabel, tone === 'danger' && { color: colors.danger }]}>{label}</Text>
        {description ? <Text style={styles.listDescription}>{description}</Text> : null}
      </View>
      {detail ? <Text style={styles.listDetail}>{detail}</Text> : null}
      {chevron && onPress ? <Ionicons name="chevron-forward" size={22} color={colors.textMuted} /> : null}
    </Pressable>
  );
}

/** A white card that groups ListRows (no inner padding). */
export function ListGroup({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.listGroup, style]}>{children}</View>;
}

// ---------------------------------------------------------------- Chip / badge

const TONE_ICONS: Partial<Record<Tone, IconName>> = {
  success: 'checkmark-circle',
  warning: 'time',
  danger: 'alert-circle',
};

/**
 * Status pill, 15/600 with an icon so status is never colour alone. success/warning/danger get a default icon;
 * pass `icon={null}` to hide it.
 */
export const Chip = memo(function Chip({
  label,
  tone = 'neutral',
  icon,
  style,
  textStyle,
}: {
  label: string;
  tone?: Tone;
  icon?: IconName | null;
  style?: StyleProp<ViewStyle>;
  textStyle?: StyleProp<TextStyle>;
}) {
  const t = toneColors[tone];
  const shown = icon === null ? undefined : (icon ?? TONE_ICONS[tone]);
  return (
    <View style={[styles.chip, { backgroundColor: t.bg }, style]}>
      {shown ? <Ionicons name={shown} size={16} color={t.fg} /> : null}
      <Text style={[styles.chipText, { color: t.fg }, textStyle]} numberOfLines={2}>
        {label}
      </Text>
    </View>
  );
});

// ---------------------------------------------------------------- notices

/** Calm tinted card with an icon and a sentence (backup warnings, tips, success messages). Tappable when onPress is set. */
export function Notice({
  tone = 'info',
  icon,
  title,
  message,
  onPress,
  action,
  style,
  testID,
}: {
  tone?: Tone;
  icon?: IconName;
  title: string;
  message?: string;
  onPress?: () => void;
  action?: ReactNode;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}) {
  const t = toneColors[tone];
  const defaultIcon: IconName =
    tone === 'danger' ? 'alert-circle' : tone === 'warning' ? 'warning' : tone === 'success' ? 'checkmark-circle' : 'information-circle';
  const body = (
    <>
      <View style={styles.noticeRow}>
        <Ionicons name={icon ?? defaultIcon} size={24} color={t.fg} />
        <View style={{ flex: 1 }}>
          <Text style={[styles.noticeTitle, { color: tone === 'neutral' ? colors.text : t.fg }]}>{title}</Text>
          {message ? <Text style={styles.noticeMessage}>{message}</Text> : null}
        </View>
        {onPress ? <Ionicons name="chevron-forward" size={22} color={t.fg} /> : null}
      </View>
      {action ? <View style={{ marginTop: spacing.md }}>{action}</View> : null}
    </>
  );
  const boxStyle = [styles.notice, { backgroundColor: t.bg, borderColor: tone === 'neutral' ? colors.border : t.fg }, style];
  if (onPress) {
    return (
      <Pressable
        testID={testID}
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={[title, message].filter(Boolean).join('. ')}
        style={({ pressed }) => [...boxStyle, pressed && { opacity: 0.85 }]}
      >
        {body}
      </Pressable>
    );
  }
  return (
    <View testID={testID} style={boxStyle} accessibilityLiveRegion={tone === 'danger' || tone === 'success' ? 'polite' : undefined}>
      {body}
    </View>
  );
}

// ---------------------------------------------------------------- states

/** Whole-screen loading: centred spinner with a sentence. */
export function LoadingView({ label = 'Loading…' }: { label?: string }) {
  return (
    <View style={styles.center} accessibilityLiveRegion="polite" accessibilityLabel={label}>
      <ActivityIndicator size="large" color={colors.primary} />
      <Text style={styles.stateMessage}>{label}</Text>
    </View>
  );
}

/** Icon (48), title (19/600), one helpful sentence and one button. */
export function EmptyState({ icon = 'file-tray-outline', title, message, action }: { icon?: IconName; title: string; message?: string; action?: ReactNode }) {
  return (
    <View style={styles.center}>
      <Ionicons name={icon} size={48} color={colors.textMuted} />
      <Text style={styles.stateTitle} accessibilityRole="header">
        {title}
      </Text>
      {message ? <Text style={styles.stateMessage}>{message}</Text> : null}
      {action ? <View style={{ marginTop: spacing.md, alignSelf: 'stretch', alignItems: 'center' }}>{action}</View> : null}
    </View>
  );
}

export function ErrorState({ message, onRetry, title = 'Could not load this' }: { message: string; onRetry?: () => void; title?: string }) {
  return (
    <View style={styles.center} accessibilityLiveRegion="polite">
      <Ionicons name="alert-circle-outline" size={48} color={colors.danger} />
      <Text style={styles.stateTitle} accessibilityRole="header">
        {title}
      </Text>
      <Text style={styles.stateMessage}>{message}</Text>
      {onRetry ? <Button title="Try again" variant="secondary" icon="refresh" onPress={onRetry} style={{ marginTop: spacing.md }} /> : null}
    </View>
  );
}

/** Error message under a form or action: alert icon + sentence, announced to screen readers. */
export function InlineError({ message }: { message?: string | null }) {
  if (!message) return null;
  return (
    <View style={styles.inlineError} accessibilityLiveRegion="polite" accessibilityRole="alert">
      <Ionicons name="alert-circle" size={20} color={colors.danger} />
      <Text style={styles.inlineErrorText}>{message}</Text>
    </View>
  );
}

export const styles = StyleSheet.create({
  button: {
    minHeight: touch.primaryButton,
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.sm,
    borderRadius: radius.button,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
  },
  buttonCompact: { paddingHorizontal: spacing.lg },
  fullWidth: { alignSelf: 'stretch' },
  buttonText: { fontSize: font.body, fontWeight: '600', textAlign: 'center', flexShrink: 1 },
  disabled: { opacity: 0.45 },
  iconButton: { width: TOUCH, height: TOUCH, borderRadius: TOUCH / 2, alignItems: 'center', justifyContent: 'center' },
  headerButton: { minHeight: TOUCH, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: spacing.md, borderRadius: radius.button },
  headerButtonText: { color: colors.primary, fontSize: font.body, fontWeight: '600' },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
  },
  sectionTitleWrap: { marginTop: spacing.xl, marginBottom: spacing.md },
  sectionTitleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm, flexWrap: 'wrap' },
  sectionTitle: { fontSize: font.title, lineHeight: lineHeight.title, fontWeight: '700', color: colors.text, flexShrink: 1 },
  sectionSubtitle: { fontSize: font.caption, color: colors.textMuted, marginTop: 2 },
  infoRow: { paddingVertical: spacing.sm, gap: 2 },
  infoLabel: { fontSize: font.caption, fontWeight: '600', color: colors.textMuted },
  infoValue: { fontSize: font.body, lineHeight: lineHeight.body, color: colors.text },
  divider: { height: 1, backgroundColor: colors.border, marginVertical: spacing.sm },
  listGroup: { backgroundColor: colors.surface, borderRadius: radius.card, borderWidth: 1, borderColor: colors.border, overflow: 'hidden' },
  listRow: { minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.lg, paddingVertical: spacing.md },
  listRowBorder: { borderBottomWidth: 1, borderBottomColor: colors.border },
  listIcon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  listLabel: { fontSize: font.body, fontWeight: '600', color: colors.text },
  listDescription: { fontSize: font.caption, color: colors.textMuted, marginTop: 2, lineHeight: lineHeight.caption },
  listDetail: { fontSize: font.caption, fontWeight: '600', color: colors.textSecondary },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.md,
    paddingVertical: 4,
    minHeight: 30,
    borderRadius: radius.pill,
    alignSelf: 'flex-start',
    maxWidth: '100%',
  },
  chipText: { fontSize: font.caption, fontWeight: '600', flexShrink: 1 },
  notice: { borderRadius: radius.card, borderWidth: 1, padding: spacing.lg },
  noticeRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  noticeTitle: { fontSize: font.body, fontWeight: '600' },
  noticeMessage: { fontSize: font.caption, lineHeight: lineHeight.caption, color: colors.textSecondary, marginTop: 2 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xl, gap: spacing.sm, minHeight: 260 },
  muted: { color: colors.textMuted, fontSize: font.caption },
  stateTitle: { fontSize: font.bodyLarge, fontWeight: '600', color: colors.text, marginTop: spacing.sm, textAlign: 'center' },
  stateMessage: { fontSize: font.body, lineHeight: lineHeight.body, color: colors.textMuted, textAlign: 'center' },
  /** @deprecated use stateTitle */
  emptyTitle: { fontSize: font.bodyLarge, fontWeight: '600', color: colors.text, marginTop: spacing.sm },
  inlineError: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    padding: spacing.md,
    backgroundColor: colors.dangerSoft,
    borderRadius: radius.button,
    borderWidth: 1,
    borderColor: colors.danger,
  },
  inlineErrorText: { color: colors.danger, fontSize: font.caption, lineHeight: lineHeight.caption, fontWeight: '600', flex: 1 },
});
