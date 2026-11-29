/** Navy / neutral professional palette, 4-pt spacing grid, large touch targets. */
export const colors = {
  primary: '#1E3A5F',
  primaryDark: '#152A45',
  primaryLight: '#E8EEF6',
  accent: '#C9A227',
  bg: '#F4F6F9',
  surface: '#FFFFFF',
  border: '#DDE2EA',
  borderStrong: '#C3CAD5',
  text: '#1A2230',
  textMuted: '#5E6B7D',
  textFaint: '#8A95A5',
  onPrimary: '#FFFFFF',
  danger: '#B42318',
  dangerBg: '#FDECEA',
  warning: '#B54708',
  warningBg: '#FEF3E2',
  success: '#027A48',
  successBg: '#E6F6EE',
  info: '#175CD3',
  infoBg: '#EAF1FD',
  neutralBg: '#EEF1F5',
  overlay: 'rgba(16, 24, 40, 0.45)',
} as const;

export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;
export const radius = { sm: 6, md: 10, lg: 14, pill: 999 } as const;
export const font = { xs: 12, sm: 13, md: 15, lg: 17, xl: 20, xxl: 26 } as const;
/** Minimum touch target height (Material: 48dp). */
export const TOUCH = 48;

export type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger' | 'primary';

export const toneColors: Record<Tone, { bg: string; fg: string }> = {
  neutral: { bg: colors.neutralBg, fg: colors.textMuted },
  info: { bg: colors.infoBg, fg: colors.info },
  success: { bg: colors.successBg, fg: colors.success },
  warning: { bg: colors.warningBg, fg: colors.warning },
  danger: { bg: colors.dangerBg, fg: colors.danger },
  primary: { bg: colors.primaryLight, fg: colors.primary },
};
