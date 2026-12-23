import { Capacitor } from '@capacitor/core';
import type {
  DrugSuggestion,
  LookupFocus,
  LookupStats,
  PublicLookupResponse,
  SpeciesFilter,
  UsagePlatform,
} from '../types/lookup';

function normalizeBaseUrl(raw?: string): string {
  return (raw || '').trim().replace(/\/+$/, '');
}

export const API_BASE_URL = normalizeBaseUrl(import.meta.env.VITE_API_BASE_URL);
export const IS_STANDALONE = import.meta.env.VITE_STANDALONE === '1';
export const APP_VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '1.0.0';

export function isNativeCapacitor(): boolean {
  try { return Capacitor.isNativePlatform(); } catch { return false; }
}

export function getUsagePlatform(): UsagePlatform {
  if (isNativeCapacitor()) return 'android';
  if (typeof navigator !== 'undefined' && /Electron\//i.test(navigator.userAgent)) return 'pc';
  return 'web';
}

export function isMissingNativeApiBaseUrl(): boolean {
  return !IS_STANDALONE && isNativeCapacitor() && !API_BASE_URL;
}

export function apiUrl(path: string): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return API_BASE_URL ? `${API_BASE_URL}${normalizedPath}` : normalizedPath;
}

async function fetchJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(apiUrl(path), init);
  const data = (await response.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!response.ok) {
    throw new Error(data?.error || 'Không thể xử lý yêu cầu lúc này. Vui lòng thử lại sau.');
  }
  if (!data) throw new Error('Phản hồi từ hệ thống không đầy đủ. Vui lòng thử lại.');
  return data;
}

export async function fetchLookupStats(signal?: AbortSignal): Promise<LookupStats | null> {
  if (IS_STANDALONE) {
    const { getStandaloneStats } = await import('./standalone/engine');
    return getStandaloneStats();
  }
  if (isMissingNativeApiBaseUrl()) return null;
  const data = await fetchJson<Partial<LookupStats> & { stats?: LookupStats }>('/api/stats', {
    cache: 'no-store', signal,
  });
  return data.stats ?? (typeof data.totalLookups === 'number' ? (data as LookupStats) : null);
}

export async function fetchDrugInitials(signal?: AbortSignal): Promise<string[]> {
  if (IS_STANDALONE) {
    const { standaloneDrugInitials } = await import('./standalone/engine');
    return standaloneDrugInitials();
  }
  const data = await fetchJson<{ initials?: string[] }>('/api/drugs/suggest?initials=1', {
    cache: 'no-store', signal,
  });
  return Array.isArray(data.initials) ? data.initials : [];
}

export async function fetchDrugSuggestions(
  query: string,
  limit = 8,
  signal?: AbortSignal
): Promise<{ suggestions: DrugSuggestion[]; hasExactOrPrefix: boolean }> {
  if (IS_STANDALONE) {
    const { standaloneDrugSuggestions } = await import('./standalone/engine');
    return standaloneDrugSuggestions(query, limit);
  }
  const data = await fetchJson<{ suggestions?: DrugSuggestion[]; hasExactOrPrefix?: boolean }>(
    `/api/drugs/suggest?q=${encodeURIComponent(query)}&limit=${limit}`,
    { cache: 'no-store', signal }
  );
  return {
    suggestions: Array.isArray(data.suggestions) ? data.suggestions : [],
    hasExactOrPrefix: Boolean(data.hasExactOrPrefix),
  };
}

export async function fetchDrugsByPrefix(prefix: string, limit = 48): Promise<DrugSuggestion[]> {
  if (IS_STANDALONE) {
    const { standaloneDrugsByPrefix } = await import('./standalone/engine');
    return standaloneDrugsByPrefix(prefix, limit);
  }
  const data = await fetchJson<{ suggestions?: DrugSuggestion[] }>(
    `/api/drugs/suggest?prefix=${encodeURIComponent(prefix)}&limit=${limit}`,
    { cache: 'no-store' }
  );
  return Array.isArray(data.suggestions) ? data.suggestions : [];
}

export interface LookupRequest {
  question: string;
  requestId: string;
  speciesFilter: SpeciesFilter;
  lookupFocus: LookupFocus;
  signal?: AbortSignal;
}

export async function performLookup(request: LookupRequest): Promise<PublicLookupResponse> {
  if (IS_STANDALONE) {
    const { standaloneLookup } = await import('./standalone/engine');
    return standaloneLookup(request.question, {
      speciesFilter: request.speciesFilter,
      lookupFocus: request.lookupFocus,
      signal: request.signal,
    });
  }
  return fetchJson<PublicLookupResponse>('/api/lookup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: request.signal,
    body: JSON.stringify({
      question: request.question,
      requestId: request.requestId,
      speciesFilter: request.speciesFilter,
      lookupFocus: request.lookupFocus,
    }),
  });
}
