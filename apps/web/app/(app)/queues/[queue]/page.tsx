import { notFound } from 'next/navigation';
import { QUEUE_LABELS, type QueueKey } from '@cms/shared';
import { QueueView } from '@/components/app/queue-view';

/** The six queues are pre-rendered at build time (static export); any other segment is a 404. */
export const dynamicParams = false;

export function generateStaticParams() {
  return (Object.keys(QUEUE_LABELS) as QueueKey[]).map((queue) => ({ queue }));
}

export default async function QueuePage({ params }: { params: Promise<{ queue: string }> }) {
  const { queue } = await params;
  if (!(queue in QUEUE_LABELS)) notFound();
  return <QueueView queue={queue as QueueKey} />;
}
