import { seedDemo } from '@cms/engine';
import { showDialog } from '@/components/Dialog';
import { getEngine } from '@/engine';

/** True when the DB has no cases at all (the only time sample data may be loaded). */
export async function hasNoCases(): Promise<boolean> {
  const r = await getEngine().list_queue({ queue: 'all', page: 1, page_size: 1 });
  return r.total === 0;
}

/** Confirm, then fill the empty DB with demo companies, cases and documents. */
export function confirmLoadSampleData(onDone?: () => void) {
  showDialog(
    'Load sample data?',
    'This adds 6 practice companies and 40 practice cases so you can try every screen; it only works while the diary has no cases.',
    [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Load sample data',
        onPress: () => {
          void (async () => {
            try {
              if (!(await hasNoCases())) {
                showDialog('Sample data was not loaded', 'Sample data can only be added while the diary has no cases.', [{ text: 'OK' }]);
                return;
              }
              await seedDemo(getEngine());
              onDone?.();
              showDialog('Sample data added', 'You can now look around the Home screen, work lists and cases.', [{ text: 'OK' }], { icon: 'checkmark-circle-outline' });
            } catch (e) {
              showDialog('Could not add sample data', e instanceof Error ? e.message : String(e), [{ text: 'OK' }]);
            }
          })();
        },
      },
    ],
  );
}
