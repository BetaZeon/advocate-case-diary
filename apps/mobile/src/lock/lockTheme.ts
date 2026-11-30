/** Local design tokens for the lock screens (design-system/MASTER.md), with fallbacks while theme.ts is redesigned. */
import { colors } from '@/theme';

const c = colors as typeof colors & Partial<Record<'textSecondary' | 'primarySoft' | 'dangerSoft' | 'infoSoft' | 'warningSoft', string>>;

export const lockColors = {
  textSecondary: c.textSecondary ?? '#334155',
  infoSoft: c.infoSoft ?? '#EEF3FF',
  dangerSoft: c.dangerSoft ?? '#FEF2F2',
  warningSoft: c.warningSoft ?? '#FFF7E6',
};

export const type = { caption: 15, body: 17, bodyLarge: 19, title: 22, headline: 26 } as const;
export const PRIMARY_HEIGHT = 56;
