/**
 * "Clear & Calm" design tokens (design-system/MASTER.md). Light theme only.
 * Big, high-contrast type for advocates aged 50-75+; no text colour is lighter than textMuted (#475569).
 *
 * Older key names (primaryLight, dangerBg, textFaint, font.xs/sm/md/...) are kept as aliases so existing imports
 * keep working; new code should prefer the MASTER.md names.
 */
export const colors = {
  primary: '#1D4ED8',
  primaryPressed: '#1E40AF',
  primarySoft: '#EEF3FF',
  /** @deprecated alias of primaryPressed */
  primaryDark: '#1E40AF',
  /** @deprecated alias of primarySoft */
  primaryLight: '#EEF3FF',
  accent: '#B45309',

  text: '#0F172A',
  textSecondary: '#334155',
  /** Meta lines and captions: the lightest colour any text may use. */
  textMuted: '#475569',
  /** @deprecated kept for icons/chevrons; same as textMuted so no text gets lighter than #475569. */
  textFaint: '#475569',
  /** Input placeholders only. */
  placeholder: '#64748B',
  onPrimary: '#FFFFFF',

  bg: '#F4F6F9',
  surface: '#FFFFFF',
  border: '#CBD5E1',
  borderStrong: '#94A3B8',
  neutralBg: '#F1F5F9',
  pressed: '#E2E8F0',

  success: '#15803D',
  successSoft: '#ECFDF3',
  warning: '#B45309',
  warningSoft: '#FFF7E6',
  danger: '#B91C1C',
  dangerSoft: '#FEF2F2',
  info: '#1D4ED8',
  infoSoft: '#EEF3FF',
  /** @deprecated aliases of the *Soft colours */
  successBg: '#ECFDF3',
  warningBg: '#FFF7E6',
  dangerBg: '#FEF2F2',
  infoBg: '#EEF3FF',

  overlay: 'rgba(15,23,42,0.55)',
} as const;

/** 4/8 grid. Screen padding 16 (lg); card padding 16-20; gaps between cards 12-16. */
export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32, xxxl: 40 } as const;

/** 12 for cards and sheets, 10 for buttons and inputs, 999 for chips. */
export const radius = { sm: 8, md: 10, lg: 12, card: 12, button: 10, input: 10, sheet: 16, pill: 999 } as const;

/**
 * Mobile type scale (dp). caption 15 is the minimum anywhere (tab labels are 13 by spec).
 * Legacy keys map onto the new scale: xs/sm → caption, md → body, lg → bodyLarge, xl → title, xxl → headline.
 */
export const font = {
  caption: 15,
  body: 17,
  bodyLarge: 19,
  title: 22,
  headline: 26,
  display: 34,
  /** Big counts on dashboard rows. */
  count: 28,
  /** Bottom-tab labels and badges only. */
  tab: 13,
  xs: 15,
  sm: 15,
  md: 17,
  lg: 19,
  xl: 22,
  xxl: 26,
} as const;

/** Line heights to pair with the font sizes above (≈ MASTER.md ratios). */
export const lineHeight = {
  caption: 21,
  body: 25,
  bodyLarge: 27,
  title: 29,
  headline: 32,
  display: 38,
} as const;

/** Minimum touch target height for anything tappable. */
export const TOUCH = 48;

/** Touch sizes from MASTER.md §4. */
export const touch = {
  min: 48,
  primaryButton: 56,
  button: 48,
  input: 54,
  row: 72,
  tabBar: 64,
} as const;

export type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger' | 'primary';

export const toneColors: Record<Tone, { bg: string; fg: string }> = {
  neutral: { bg: colors.neutralBg, fg: colors.textSecondary },
  info: { bg: colors.infoSoft, fg: colors.info },
  success: { bg: colors.successSoft, fg: colors.success },
  warning: { bg: colors.warningSoft, fg: colors.warning },
  danger: { bg: colors.dangerSoft, fg: colors.danger },
  primary: { bg: colors.primarySoft, fg: colors.primary },
};
