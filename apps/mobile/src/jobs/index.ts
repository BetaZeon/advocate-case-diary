import AsyncStorage from '@react-native-async-storage/async-storage';
import * as BackgroundTask from 'expo-background-task';
import * as Notifications from 'expo-notifications';
import * as TaskManager from 'expo-task-manager';
import { getEngine } from '@/engine';
import { DAILY_JOBS_LAST_RUN_KEY, runDailyJobsIfDue } from './schedule';

export const DAILY_JOBS_TASK = 'cms-daily-jobs';
const CHANNEL_ID = 'overdue';

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }),
});

async function ensureChannel() {
  await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
    name: 'Overdue reminders',
    importance: 3, // AndroidImportance.DEFAULT
  });
}

async function notifyOverdue(count: number) {
  const perm = await Notifications.getPermissionsAsync();
  if (!perm.granted) return;
  await ensureChannel();
  await Notifications.scheduleNotificationAsync({
    content: {
      title: count === 1 ? '1 case is overdue' : `${count} cases are overdue`,
      body: 'Open Case Diary to see the overdue items.',
      data: { url: '/notifications' },
    },
    trigger: { channelId: CHANNEL_ID },
  });
}

/** Run the engine's daily jobs if the last run was more than an hour ago. */
export function runDailyJobsNow(opts: { force?: boolean } = {}) {
  return runDailyJobsIfDue(
    {
      runDailyJobs: () => getEngine().runDailyJobs(),
      getLastRun: () => AsyncStorage.getItem(DAILY_JOBS_LAST_RUN_KEY),
      setLastRun: (v) => AsyncStorage.setItem(DAILY_JOBS_LAST_RUN_KEY, v),
      notifyOverdue,
      now: Date.now,
    },
    opts,
  );
}

// Must be defined at module scope (imported from the app entry) so the OS can run it without the UI.
TaskManager.defineTask(DAILY_JOBS_TASK, async () => {
  try {
    await runDailyJobsNow();
    return BackgroundTask.BackgroundTaskResult.Success;
  } catch {
    return BackgroundTask.BackgroundTaskResult.Failed;
  }
});

/** Register the background task (about twice a day; the engine dedupes per IST day). */
export async function registerDailyJobsTask(): Promise<void> {
  try {
    if ((await BackgroundTask.getStatusAsync()) !== BackgroundTask.BackgroundTaskStatus.Available) return;
    if (await TaskManager.isTaskRegisteredAsync(DAILY_JOBS_TASK)) return;
    await BackgroundTask.registerTaskAsync(DAILY_JOBS_TASK, { minimumInterval: 12 * 60 });
  } catch {
    /* background work unavailable (e.g. Expo Go) */
  }
}

export async function requestNotificationPermission(): Promise<void> {
  try {
    await ensureChannel();
    const p = await Notifications.getPermissionsAsync();
    if (!p.granted && p.canAskAgain) await Notifications.requestPermissionsAsync();
  } catch {
    /* ignore */
  }
}
