import type { DashboardData } from '@cms/shared';
import type { CmsClient } from './client';
import { call } from './internal';

/** All dashboard figures in one call (engine `get_dashboard`). */
export async function getDashboard(client: CmsClient): Promise<DashboardData> {
  return call(client, 'get_dashboard', {});
}
