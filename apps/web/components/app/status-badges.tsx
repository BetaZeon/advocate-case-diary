import { Archive, CheckCircle2, CircleDot, Clock, MinusCircle, type LucideIcon } from 'lucide-react';
import {
  LABELS,
  type CaseLifecycle,
  type JawabdawaStage,
  type RegistrationStatus,
  type VakalatnamaStatus,
} from '@cms/shared';
import { Badge, type BadgeProps } from '@/components/ui/badge';

type V = NonNullable<BadgeProps['variant']>;

/** Status is never colour alone: every chip has an icon plus its words (MASTER.md §1.5). */
const ICON: Record<V, LucideIcon> = {
  default: CircleDot,
  info: CircleDot,
  success: CheckCircle2,
  warning: Clock,
  danger: Clock,
  muted: MinusCircle,
  secondary: Archive,
  outline: CircleDot,
};

function Chip({ variant, label }: { variant: V; label: string }) {
  const Icon = ICON[variant];
  return (
    <Badge variant={variant}>
      <Icon aria-hidden />
      {label}
    </Badge>
  );
}

const LIFECYCLE_V: Record<CaseLifecycle, V> = { allocated: 'info', registration_pending: 'warning', closed: 'muted', archived: 'secondary' };
const VAK_V: Record<VakalatnamaStatus, V> = { pending_receipt: 'warning', received: 'success' };
const JAW_V: Record<JawabdawaStage, V> = { pending_preparation: 'warning', prepared: 'info', sent_to_company: 'info', signed_received: 'success' };
const REG_V: Record<RegistrationStatus, V> = {
  not_sent: 'muted',
  sent: 'warning',
  received_awaiting_decision: 'warning',
  transferred: 'success',
  assigned_to_other: 'secondary',
};

export function LifecycleBadge({ value }: { value: CaseLifecycle }) {
  return <Chip variant={LIFECYCLE_V[value]} label={LABELS.lifecycle[value]} />;
}
export function VakalatnamaBadge({ value }: { value: VakalatnamaStatus }) {
  return <Chip variant={VAK_V[value]} label={LABELS.vakalatnama[value]} />;
}
export function JawabdawaBadge({ value }: { value: JawabdawaStage }) {
  return <Chip variant={JAW_V[value]} label={LABELS.jawabdawa[value]} />;
}
export function RegistrationBadge({ value }: { value: RegistrationStatus }) {
  return <Chip variant={REG_V[value]} label={LABELS.registration[value]} />;
}
