import { Alert } from 'react-native';
import { seedDemo } from '@cms/engine';
import { getEngine } from '@/engine';

/** True when the DB has no cases at all (the only time sample data may be loaded). */
export async function hasNoCases(): Promise<boolean> {
  const r = await getEngine().list_queue({ queue: 'all', page: 1, page_size: 1 });
  return r.total === 0;
}

/** Confirm, then fill the empty DB with demo companies, cases and documents. */
export function confirmLoadSampleData(onDone?: () => void) {
  Alert.alert(
    'Load sample data?',
    'Adds 6 demo companies and 40 demo cases with a few small documents, so you can try every screen. Only possible while there are no cases. You can delete the demo companies/cases later or restore a backup.',
    [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Load sample data',
        onPress: () => {
          void (async () => {
            try {
              if (!(await hasNoCases())) {
                Alert.alert('Not loaded', 'Sample data can only be loaded while there are no cases.');
                return;
              }
              await seedDemo(getEngine());
              onDone?.();
              Alert.alert('Sample data loaded', 'Explore the dashboard, queues and cases.');
            } catch (e) {
              Alert.alert('Could not load sample data', e instanceof Error ? e.message : String(e));
            }
          })();
        },
      },
    ],
  );
}
