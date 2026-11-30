import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

export const badgeVariants = cva('inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-sm font-semibold whitespace-nowrap [&_svg]:size-4 [&_svg]:shrink-0', {
  variants: {
    variant: {
      default: 'border-transparent bg-primary text-primary-foreground',
      secondary: 'border-slate-300 bg-slate-100 text-text-secondary',
      outline: 'text-text-secondary bg-white border-border-strong',
      success: 'border-green-300 bg-success-soft text-green-800',
      warning: 'border-amber-300 bg-warning-soft text-amber-900',
      danger: 'border-red-300 bg-danger-soft text-red-800',
      info: 'border-blue-300 bg-info-soft text-blue-800',
      muted: 'border-slate-300 bg-slate-50 text-muted-foreground',
    },
  },
  defaultVariants: { variant: 'default' },
});

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement>, VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}
