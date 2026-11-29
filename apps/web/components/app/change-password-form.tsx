'use client';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { z } from 'zod';
import { toast } from 'sonner';
import { changePasswordSchema } from '@cms/shared';
import { useUpdatePassword } from '@cms/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Field } from '@/components/ui/field';

type Values = z.input<typeof changePasswordSchema>;

export function ChangePasswordForm({ onDone, submitLabel = 'Change password' }: { onDone?: () => void; submitLabel?: string }) {
  const update = useUpdatePassword();
  const form = useForm<Values>({ resolver: zodResolver(changePasswordSchema), defaultValues: { password: '', confirm: '' } });
  const onSubmit = form.handleSubmit((v) =>
    update.mutate(v.password, {
      onSuccess: () => {
        toast.success('Password updated');
        form.reset();
        onDone?.();
      },
      onError: (e) => toast.error(e.message),
    }),
  );
  const { errors } = form.formState;
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <Field id="new-password" label="New password" error={errors.password?.message} hint="At least 8 characters" required>
        {(p) => <Input {...p} type="password" autoComplete="new-password" {...form.register('password')} />}
      </Field>
      <Field id="confirm-password" label="Confirm new password" error={errors.confirm?.message} required>
        {(p) => <Input {...p} type="password" autoComplete="new-password" {...form.register('confirm')} />}
      </Field>
      <div>
        <Button type="submit" disabled={update.isPending}>
          {update.isPending ? 'Saving…' : submitLabel}
        </Button>
      </div>
    </form>
  );
}
