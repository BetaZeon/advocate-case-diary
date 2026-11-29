import { Screen } from '@/components/Screen';
import { CaseForm } from '@/features/cases/CaseForm';

export default function NewCaseScreen() {
  return (
    <Screen>
      <CaseForm mode="create" />
    </Screen>
  );
}
