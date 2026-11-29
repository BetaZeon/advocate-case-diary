import { useLocalSearchParams } from 'expo-router';
import { useMemo } from 'react';
import { useCase } from '@cms/api';
import { Screen } from '@/components/Screen';
import { ErrorState, LoadingView } from '@/components/ui';
import { CaseForm, caseToForm } from '@/features/cases/CaseForm';
import { errorMessage } from '@/lib/errors';

export default function EditCaseScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const q = useCase(id, { staleTime: Infinity, refetchOnWindowFocus: false });
  const initial = useMemo(() => (q.data ? caseToForm(q.data) : undefined), [q.data]);
  if (q.isPending) return <LoadingView />;
  if (q.isError || !initial) return <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />;
  return (
    <Screen>
      <CaseForm mode="edit" initial={initial} caseId={id} />
    </Screen>
  );
}
