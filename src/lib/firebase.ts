import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut } from 'firebase/auth';
import {
  doc,
  getDoc,
  getDocFromServer,
  getFirestore,
  onSnapshot,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  type DocumentData,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import type { LookupCategory, LookupStats, UsageDailyStats, UsageEvent } from '../types/lookup';

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

const ADMIN_EMAIL = 'trunghuynhvet@gmail.com';
const GLOBAL_STATS_COLLECTION = 'public_stats';
const GLOBAL_STATS_DOC_ID = 'global';
const LOOKUP_EVENTS_COLLECTION = 'lookup_events';
const USAGE_EVENTS_COLLECTION = 'usage_events';
const USAGE_DAILY_COLLECTION = 'usage_daily';
const MAX_COUNTER_VALUE = 100000000;
const REQUEST_ID_PATTERN = /^[a-zA-Z0-9_-]{8,128}$/;

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

function logFirestoreErrorGracefully(
  error: unknown,
  operationType: OperationType,
  path: string | null
): void {
  try {
    handleFirestoreError(error, operationType, path);
  } catch {
    // Already structured and logged cleanly
  }
}

function toSafeCount(value: unknown, max = MAX_COUNTER_VALUE): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.min(max, Math.floor(num));
}

function isSignedInVerifiedAdmin(): boolean {
  return (
    auth.currentUser?.email?.toLowerCase() === ADMIN_EMAIL &&
    auth.currentUser?.emailVerified === true
  );
}

function resolveUpdatedAtIso(rawUpdatedAt: unknown): string {
  if (rawUpdatedAt instanceof Timestamp) {
    return rawUpdatedAt.toDate().toISOString();
  }
  if (
    rawUpdatedAt &&
    typeof rawUpdatedAt === 'object' &&
    'toDate' in rawUpdatedAt &&
    typeof (rawUpdatedAt as { toDate?: unknown }).toDate === 'function'
  ) {
    try {
      return ((rawUpdatedAt as { toDate: () => Date }).toDate()).toISOString();
    } catch {
      // Fallback below
    }
  }
  return new Date().toISOString();
}

export function mapDocToLookupStats(data: DocumentData): LookupStats {
  const currentDrugLookups = toSafeCount(data.currentDrugLookups);
  const currentProtocolLookups = toSafeCount(data.currentProtocolLookups);
  const currentOtherLookups = toSafeCount(data.currentOtherLookups);
  const legacyDrugLookups = toSafeCount(data.legacyDrugLookups);
  const legacyProtocolLookups = toSafeCount(data.legacyProtocolLookups);
  const legacyOtherLookups = toSafeCount(data.legacyOtherLookups);

  const currentTotalLookups =
    currentDrugLookups + currentProtocolLookups + currentOtherLookups;
  const legacyLookups =
    legacyDrugLookups + legacyProtocolLookups + legacyOtherLookups;
  const drugLookups = currentDrugLookups + legacyDrugLookups;
  const protocolLookups = currentProtocolLookups + legacyProtocolLookups;
  const totalLookups = currentTotalLookups + legacyLookups;

  return {
    totalLookups,
    currentTotalLookups,
    drugLookups,
    protocolLookups,
    currentDrugLookups,
    currentProtocolLookups,
    currentOtherLookups,
    legacyLookups,
    legacyDrugLookups,
    legacyProtocolLookups,
    legacyOtherLookups,
    updatedAt: resolveUpdatedAtIso(data.updatedAt),
  };
}

function getCategoryFieldName(
  category: LookupCategory
): 'currentDrugLookups' | 'currentProtocolLookups' | 'currentOtherLookups' {
  if (category === 'drug') return 'currentDrugLookups';
  if (category === 'protocol') return 'currentProtocolLookups';
  return 'currentOtherLookups';
}

function buildInitialBuckets(seedStats?: LookupStats, reserveOneFor?: LookupCategory) {
  const isAdmin = isSignedInVerifiedAdmin();
  const maxPublicSeed = reserveOneFor ? 99 : 100;
  const currentCap = isAdmin ? MAX_COUNTER_VALUE : maxPublicSeed;

  return {
    currentDrugLookups: toSafeCount(seedStats?.currentDrugLookups, currentCap),
    currentProtocolLookups: toSafeCount(seedStats?.currentProtocolLookups, currentCap),
    currentOtherLookups: toSafeCount(seedStats?.currentOtherLookups, currentCap),
    legacyDrugLookups: isAdmin ? toSafeCount(seedStats?.legacyDrugLookups) : 0,
    legacyProtocolLookups: isAdmin ? toSafeCount(seedStats?.legacyProtocolLookups) : 0,
    legacyOtherLookups: isAdmin ? toSafeCount(seedStats?.legacyOtherLookups) : 0,
  };
}

async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, GLOBAL_STATS_COLLECTION, GLOBAL_STATS_DOC_ID));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

void testConnection();

export function subscribeGlobalLookupStats(
  onStats: (stats: LookupStats | null) => void,
  onError?: (error: unknown) => void
): () => void {
  const statsRef = doc(db, GLOBAL_STATS_COLLECTION, GLOBAL_STATS_DOC_ID);
  const path = `${GLOBAL_STATS_COLLECTION}/${GLOBAL_STATS_DOC_ID}`;

  return onSnapshot(
    statsRef,
    (snapshot) => {
      if (!snapshot.exists()) {
        onStats(null);
        return;
      }
      onStats(mapDocToLookupStats(snapshot.data()));
    },
    (error) => {
      logFirestoreErrorGracefully(error, OperationType.GET, path);
      onError?.(error);
    }
  );
}

export async function ensureGlobalLookupStatsInitialized(
  seedStats: LookupStats
): Promise<LookupStats | null> {
  const statsRef = doc(db, GLOBAL_STATS_COLLECTION, GLOBAL_STATS_DOC_ID);
  const path = `${GLOBAL_STATS_COLLECTION}/${GLOBAL_STATS_DOC_ID}`;

  try {
    return await runTransaction(db, async (tx) => {
      const existingSnap = await tx.get(statsRef);
      if (existingSnap.exists()) {
        return mapDocToLookupStats(existingSnap.data());
      }

      const buckets = buildInitialBuckets(seedStats);
      tx.set(statsRef, {
        ...buckets,
        lastEventId: 'init',
        updatedAt: serverTimestamp(),
      });

      return mapDocToLookupStats(buckets);
    });
  } catch (error) {
    logFirestoreErrorGracefully(error, OperationType.CREATE, path);
    return null;
  }
}

export async function recordGlobalLookupIncrement(
  requestId: string,
  category: LookupCategory,
  seedStats?: LookupStats
): Promise<LookupStats | null> {
  if (!REQUEST_ID_PATTERN.test(requestId)) {
    return null;
  }

  const statsRef = doc(db, GLOBAL_STATS_COLLECTION, GLOBAL_STATS_DOC_ID);
  const eventRef = doc(db, LOOKUP_EVENTS_COLLECTION, requestId);
  const path = `${GLOBAL_STATS_COLLECTION}/${GLOBAL_STATS_DOC_ID}`;
  const bucketField = getCategoryFieldName(category);

  try {
    return await runTransaction(db, async (tx) => {
      const [eventSnap, statsSnap] = await Promise.all([
        tx.get(eventRef),
        tx.get(statsRef),
      ]);

      if (eventSnap.exists()) {
        return statsSnap.exists() ? mapDocToLookupStats(statsSnap.data()) : null;
      }

      tx.set(eventRef, {
        category,
        createdAt: serverTimestamp(),
      });

      if (statsSnap.exists()) {
        const currentData = statsSnap.data();
        const nextBucketValue = toSafeCount(currentData[bucketField]) + 1;

        tx.update(statsRef, {
          [bucketField]: nextBucketValue,
          lastEventId: requestId,
          updatedAt: serverTimestamp(),
        });

        return mapDocToLookupStats({
          ...currentData,
          [bucketField]: nextBucketValue,
        });
      }

      const baseBuckets = buildInitialBuckets(seedStats, category);
      const nextBucketValue = baseBuckets[bucketField] + 1;
      const nextDoc = {
        ...baseBuckets,
        [bucketField]: nextBucketValue,
      };

      tx.set(statsRef, {
        ...nextDoc,
        lastEventId: requestId,
        updatedAt: serverTimestamp(),
      });

      return mapDocToLookupStats(nextDoc);
    });
  } catch (error) {
    logFirestoreErrorGracefully(error, OperationType.WRITE, path);
    return null;
  }
}

export async function updateGlobalLegacyStats(
  legacy: {
    legacyDrugLookups: number;
    legacyProtocolLookups: number;
    legacyOtherLookups: number;
  },
  fallbackCurrent?: LookupStats | null
): Promise<LookupStats> {
  const statsRef = doc(db, GLOBAL_STATS_COLLECTION, GLOBAL_STATS_DOC_ID);
  const path = `${GLOBAL_STATS_COLLECTION}/${GLOBAL_STATS_DOC_ID}`;

  const legacyDrugLookups = toSafeCount(legacy.legacyDrugLookups);
  const legacyProtocolLookups = toSafeCount(legacy.legacyProtocolLookups);
  const legacyOtherLookups = toSafeCount(legacy.legacyOtherLookups);

  try {
    return await runTransaction(db, async (tx) => {
      const statsSnap = await tx.get(statsRef);

      if (statsSnap.exists()) {
        const existingData = statsSnap.data();
        tx.update(statsRef, {
          legacyDrugLookups,
          legacyProtocolLookups,
          legacyOtherLookups,
          updatedAt: serverTimestamp(),
        });

        return mapDocToLookupStats({
          ...existingData,
          legacyDrugLookups,
          legacyProtocolLookups,
          legacyOtherLookups,
        });
      }

      const initialDoc = {
        currentDrugLookups: toSafeCount(fallbackCurrent?.currentDrugLookups),
        currentProtocolLookups: toSafeCount(fallbackCurrent?.currentProtocolLookups),
        currentOtherLookups: toSafeCount(fallbackCurrent?.currentOtherLookups),
        legacyDrugLookups,
        legacyProtocolLookups,
        legacyOtherLookups,
      };

      tx.set(statsRef, {
        ...initialDoc,
        lastEventId: 'init',
        updatedAt: serverTimestamp(),
      });

      return mapDocToLookupStats(initialDoc);
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function signInWithGoogle(): Promise<void> {
  await signInWithPopup(auth, googleProvider);
}

export async function signOutAdmin(): Promise<void> {
  await signOut(auth);
}

export type AdminActivityAction =
  | 'document_added'
  | 'document_updated'
  | 'document_deleted'
  | 'document_toggled'
  | 'reindexed';

export async function recordAdminActivity(
  action: AdminActivityAction,
  summary: string,
  documentCount: number
): Promise<void> {
  const user = auth.currentUser;
  if (!user) return;

  const activityId = `act_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const path = `admin_activity/${activityId}`;

  try {
    await setDoc(doc(db, 'admin_activity', activityId), {
      actorUid: user.uid,
      action,
      summary: summary.slice(0, 240),
      documentCount: Math.max(0, Math.min(100000, Math.floor(documentCount))),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    logFirestoreErrorGracefully(error, OperationType.CREATE, path);
  }
}


const USAGE_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const USAGE_VERSION_PATTERN = /^[0-9A-Za-z][0-9A-Za-z._+-]{0,31}$/;

function isValidUsageEvent(event: UsageEvent): boolean {
  return REQUEST_ID_PATTERN.test(event.requestId)
    && USAGE_DATE_PATTERN.test(event.date)
    && USAGE_VERSION_PATTERN.test(event.appVersion)
    && ['web', 'pc', 'android'].includes(event.platform)
    && ['drug', 'protocol', 'other'].includes(event.category)
    && ['found', 'not_found', 'policy_blocked'].includes(event.status);
}

function dailyCounters(event: UsageEvent): Record<string, number> {
  return {
    total: 1,
    web: event.platform === 'web' ? 1 : 0,
    pc: event.platform === 'pc' ? 1 : 0,
    android: event.platform === 'android' ? 1 : 0,
    drug: event.category === 'drug' ? 1 : 0,
    protocol: event.category === 'protocol' ? 1 : 0,
    other: event.category === 'other' ? 1 : 0,
    found: event.status === 'found' ? 1 : 0,
    notFound: event.status === 'not_found' ? 1 : 0,
    policyBlocked: event.status === 'policy_blocked' ? 1 : 0,
  };
}

/**
 * Records one anonymous completed lookup. The usage event, daily aggregate,
 * and (for found results) the legacy global counter are updated in one
 * Firestore transaction. No question, answer, key, or identity is stored.
 * Returns global stats when available; throws on transient failure so the
 * offline queue can retry. A duplicate requestId is a successful no-op.
 */
export async function recordUsageEvent(
  event: UsageEvent,
  seedStats?: LookupStats
): Promise<LookupStats | null> {
  if (!isValidUsageEvent(event)) return null;
  const usageEventRef = doc(db, USAGE_EVENTS_COLLECTION, event.requestId);
  const dailyRef = doc(db, USAGE_DAILY_COLLECTION, event.date);
  const statsRef = doc(db, GLOBAL_STATS_COLLECTION, GLOBAL_STATS_DOC_ID);
  const lookupEventRef = doc(db, LOOKUP_EVENTS_COLLECTION, event.requestId);

  return runTransaction(db, async (tx) => {
    const [usageSnap, dailySnap, statsSnap, lookupSnap] = await Promise.all([
      tx.get(usageEventRef),
      tx.get(dailyRef),
      tx.get(statsRef),
      tx.get(lookupEventRef),
    ]);
    if (usageSnap.exists()) {
      return statsSnap.exists() ? mapDocToLookupStats(statsSnap.data()) : null;
    }

    tx.set(usageEventRef, {
      platform: event.platform,
      appVersion: event.appVersion,
      category: event.category,
      status: event.status,
      date: event.date,
      createdAt: serverTimestamp(),
    });

    const increments = dailyCounters(event);
    if (dailySnap.exists()) {
      const current = dailySnap.data();
      const next: Record<string, unknown> = {
        lastEventId: event.requestId,
        updatedAt: serverTimestamp(),
      };
      for (const [field, increment] of Object.entries(increments)) {
        next[field] = toSafeCount(current[field]) + increment;
      }
      tx.update(dailyRef, next);
    } else {
      tx.set(dailyRef, {
        date: event.date,
        ...increments,
        lastEventId: event.requestId,
        updatedAt: serverTimestamp(),
      });
    }

    if (event.status !== 'found' || lookupSnap.exists()) {
      return statsSnap.exists() ? mapDocToLookupStats(statsSnap.data()) : null;
    }

    tx.set(lookupEventRef, {
      category: event.category,
      createdAt: serverTimestamp(),
    });
    const bucketField = getCategoryFieldName(event.category);
    if (statsSnap.exists()) {
      const currentData = statsSnap.data();
      const nextBucketValue = toSafeCount(currentData[bucketField]) + 1;
      tx.update(statsRef, {
        [bucketField]: nextBucketValue,
        lastEventId: event.requestId,
        updatedAt: serverTimestamp(),
      });
      return mapDocToLookupStats({ ...currentData, [bucketField]: nextBucketValue });
    }

    const baseBuckets = buildInitialBuckets(seedStats, event.category);
    const nextDoc = { ...baseBuckets, [bucketField]: baseBuckets[bucketField] + 1 };
    tx.set(statsRef, {
      ...nextDoc,
      lastEventId: event.requestId,
      updatedAt: serverTimestamp(),
    });
    return mapDocToLookupStats(nextDoc);
  });
}

export function isVerifiedAdminUser(): boolean {
  return isSignedInVerifiedAdmin();
}

function mapUsageDaily(date: string, data?: DocumentData): UsageDailyStats {
  return {
    date,
    total: toSafeCount(data?.total),
    web: toSafeCount(data?.web),
    pc: toSafeCount(data?.pc),
    android: toSafeCount(data?.android),
    drug: toSafeCount(data?.drug),
    protocol: toSafeCount(data?.protocol),
    other: toSafeCount(data?.other),
    found: toSafeCount(data?.found),
    notFound: toSafeCount(data?.notFound),
    policyBlocked: toSafeCount(data?.policyBlocked),
    updatedAt: data ? resolveUpdatedAtIso(data.updatedAt) : '',
  };
}

export async function fetchUsageDailyStats(dates: string[]): Promise<UsageDailyStats[]> {
  if (!isSignedInVerifiedAdmin()) throw new Error('Chỉ quản trị viên đã xác thực mới xem được thống kê.');
  const snapshots = await Promise.all(
    dates.map((date) => getDoc(doc(db, USAGE_DAILY_COLLECTION, date)))
  );
  return dates.map((date, index) =>
    mapUsageDaily(date, snapshots[index].exists() ? snapshots[index].data() : undefined)
  );
}
