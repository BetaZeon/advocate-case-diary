import {
  LABELS,
  type CaseLifecycle,
  type JawabdawaStage,
  type RegistrationStatus,
  type VakalatnamaStatus,
} from '@cms/shared';
import { Badge, type BadgeProps } from '@/components/ui/badge';

type V = NonNullable<BadgeProps['variant']>;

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
  return <Badge variant={LIFECYCLE_V[value]}>{LABELS.lifecycle[value]}</Badge>;
}
export function VakalatnamaBadge({ value }: { value: VakalatnamaStatus }) {
  return <Badge variant={VAK_V[value]}>{LABELS.vakalatnama[value]}</Badge>;
}
export function JawabdawaBadge({ value }: { value: JawabdawaStage }) {
  return <Badge variant={JAW_V[value]}>{LABELS.jawabdawa[value]}</Badge>;
}
export function RegistrationBadge({ value }: { value: RegistrationStatus }) {
  return <Badge variant={REG_V[value]}>{LABELS.registration[value]}</Badge>;
}
