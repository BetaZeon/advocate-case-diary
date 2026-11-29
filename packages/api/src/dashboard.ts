import type { DashboardData } from '@cms/shared';
import type { CmsClient } from './client';
import { callRpc } from './internal';

/** All dashboard figures in one round-trip (rpc get_dashboard). */
export async function getDashboard(client: CmsClient): Promise<DashboardData> {
  return callRpc(client, 'get_dashboard', {});
}
