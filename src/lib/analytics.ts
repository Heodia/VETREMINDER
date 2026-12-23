import { APP_VERSION, getUsagePlatform } from './api';
import { recordUsageEvent } from './firebase';
import type { LookupCategory, LookupStats, LookupStatus, UsageEvent } from '../types/lookup';

const QUEUE_KEY = 'vetreminder.usageQueue.v1';
const MAX_QUEUE = 500;
let flushing: Promise<LookupStats | null> | null = null;
let onlineListenerInstalled = false;

export function saigonDateBucket(date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Saigon', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value || '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export function recentSaigonDates(days: number): string[] {
  const dates: string[] = [];
  const now = Date.now();
  for (let offset = days - 1; offset >= 0; offset--) {
    dates.push(saigonDateBucket(new Date(now - offset * 86400000)));
  }
  return [...new Set(dates)];
}

function readQueue(): UsageEvent[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(QUEUE_KEY) || '[]') as UsageEvent[];
    return Array.isArray(parsed) ? parsed.filter((e) => e && typeof e.requestId === 'string') : [];
  } catch { return []; }
}
function writeQueue(queue: UsageEvent[]): void {
  try { localStorage.setItem(QUEUE_KEY, JSON.stringify(queue.slice(-MAX_QUEUE))); } catch { /* ignore */ }
}

export async function flushUsageQueue(seedStats?: LookupStats): Promise<LookupStats | null> {
  if (flushing) return flushing;
  flushing = (async () => {
    let latestStats: LookupStats | null = null;
    let queue = readQueue();
    while (queue.length > 0) {
      const event = queue[0];
      try {
        latestStats = await recordUsageEvent(event, seedStats) ?? latestStats;
      } catch {
        break; // Keep the whole remaining queue for a later online flush.
      }
      queue = queue.slice(1);
      writeQueue(queue);
    }
    return latestStats;
  })().finally(() => { flushing = null; });
  return flushing;
}

export function installUsageQueueOnlineFlush(): void {
  if (onlineListenerInstalled || typeof window === 'undefined') return;
  onlineListenerInstalled = true;
  window.addEventListener('online', () => { void flushUsageQueue(); });
  void flushUsageQueue();
}

/**
 * Queue one anonymous completed lookup and try to send it immediately.
 * Only platform/version/category/status/date/requestId leave the device.
 */
export async function queueUsageEvent(input: {
  requestId: string;
  category: LookupCategory;
  status: LookupStatus;
  seedStats?: LookupStats;
}): Promise<LookupStats | null> {
  const event: UsageEvent = {
    requestId: input.requestId,
    platform: getUsagePlatform(),
    appVersion: APP_VERSION,
    category: input.category,
    status: input.status,
    date: saigonDateBucket(),
  };
  const queue = readQueue();
  if (!queue.some((item) => item.requestId === event.requestId)) {
    queue.push(event);
    writeQueue(queue);
  }
  return flushUsageQueue(input.seedStats);
}
