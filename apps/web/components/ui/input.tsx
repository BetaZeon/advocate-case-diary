import * as React from 'react';
import { cn } from '@/lib/utils';

export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(({ className, type, ...props }, ref) => (
  <input
    type={type}
    ref={ref}
    className={cn(
      'flex min-h-[3rem] w-full rounded-lg border-[1.5px] border-input bg-white px-3.5 py-2 text-base text-foreground focus-visible:border-primary focus-visible:shadow-[inset_0_0_0_1px_var(--color-primary)] disabled:cursor-not-allowed disabled:opacity-50 aria-[invalid=true]:border-destructive aria-[invalid=true]:border-2',
      className,
    )}
    {...props}
  />
));
Input.displayName = 'Input';

export const Textarea = React.forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(({ className, ...props }, ref) => (
  <textarea
    ref={ref}
    className={cn(
      'flex min-h-24 w-full rounded-lg border-[1.5px] border-input bg-white px-3.5 py-2.5 text-base text-foreground focus-visible:border-primary focus-visible:shadow-[inset_0_0_0_1px_var(--color-primary)] disabled:opacity-50 aria-[invalid=true]:border-destructive aria-[invalid=true]:border-2',
      className,
    )}
    {...props}
  />
));
Textarea.displayName = 'Textarea';

/** Native select (accessible, keyboard friendly, works on every device). */
export const NativeSelect = React.forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement>>(({ className, ...props }, ref) => (
  <select
    ref={ref}
    className={cn(
      'flex min-h-[3rem] w-full cursor-pointer rounded-lg border-[1.5px] border-input bg-white px-3 py-2 text-base text-foreground focus-visible:border-primary focus-visible:shadow-[inset_0_0_0_1px_var(--color-primary)] disabled:opacity-50 aria-[invalid=true]:border-destructive aria-[invalid=true]:border-2',
      className,
    )}
    {...props}
  />
));
NativeSelect.displayName = 'NativeSelect';
