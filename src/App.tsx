import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, ClipboardList, KeyRound, Pill, ShieldCheck } from 'lucide-react';
import { AdminView } from './components/AdminView';
import { DrugLookupScreen } from './components/DrugLookupScreen';
import { ErrorBoundary } from './components/ErrorBoundary';
import { OfflineNoticeBanner, PWAInstallButton } from './components/PWAInstallButton';
import { ProtocolLookupScreen } from './components/ProtocolLookupScreen';
import { StandaloneSettingsView } from './components/StandaloneSettingsView';
import { fetchLookupStats, IS_STANDALONE, isMissingNativeApiBaseUrl } from './lib/api';
import { installUsageQueueOnlineFlush } from './lib/analytics';
import {
  ensureGlobalLookupStatsInitialized,
  subscribeGlobalLookupStats,
} from './lib/firebase';
import type { LookupStats } from './types/lookup';

type AppTab = 'protocol' | 'drug' | 'admin' | 'settings';

function resolveInitialTab(): AppTab {
  if (typeof window !== 'undefined') {
    if (!IS_STANDALONE && window.location.pathname.endsWith('/admin')) {
      return 'admin';
    }
    const params = new URLSearchParams(window.location.search);
    if (params.get('tab') === 'thuoc') {
      return 'drug';
    }
    if (params.get('tab')==='phacdo') return 'protocol';
    if (IS_STANDALONE && params.get('tab') === 'caidat') return 'settings';
  }
  return 'drug';
}

export default function App() {
  const [activeTab, setActiveTab] = useState<AppTab>(() => resolveInitialTab());
  const [firestoreStats, setFirestoreStats] = useState<LookupStats | null>(null);
  const [firestoreStatus, setFirestoreStatus] = useState<'loading' | 'ready' | 'missing' | 'error'>(
    'loading'
  );
  const [fallbackStats, setFallbackStats] = useState<LookupStats | null>(null);
  const [fallbackFailed, setFallbackFailed] = useState(false);
  const initAttemptedRef = useRef(false);

  const loadStats = useCallback(async () => {
    if (isMissingNativeApiBaseUrl()) {
      setFallbackFailed(true);
      return;
    }
    try {
      const resolved = await fetchLookupStats();
      if (resolved && typeof resolved.totalLookups === 'number') {
        setFallbackStats(resolved);
        setFallbackFailed(false);
      }
    } catch {
      setFallbackFailed(true);
    }
  }, []);

  useEffect(() => {
    installUsageQueueOnlineFlush();
    if (IS_STANDALONE) {
      setFirestoreStatus('error');
      return;
    }
    const unsubscribe = subscribeGlobalLookupStats(
      (stats) => {
        if (stats) {
          setFirestoreStats(stats);
          setFirestoreStatus('ready');
        } else {
          setFirestoreStats(null);
          setFirestoreStatus('missing');
        }
      },
      () => {
        setFirestoreStatus('error');
      }
    );
    return unsubscribe;
  }, []);

  useEffect(() => {
    void loadStats();
  }, [loadStats]);

  useEffect(() => {
    if (IS_STANDALONE || firestoreStatus !== 'missing' || !fallbackStats || initAttemptedRef.current) {
      return;
    }
    initAttemptedRef.current = true;
    void ensureGlobalLookupStatsInitialized(fallbackStats).then((initialized) => {
      if (initialized) {
        setFirestoreStats(initialized);
        setFirestoreStatus('ready');
      }
    });
  }, [firestoreStatus, fallbackStats]);

  const handleStatsChange = useCallback(
    (nextStats: LookupStats, source: 'global' | 'local' = 'local') => {
      if (source === 'global') {
        setFirestoreStats(nextStats);
        setFirestoreStatus('ready');
      } else {
        setFallbackStats(nextStats);
      }
    },
    []
  );

  const lookupStats = useMemo<LookupStats | null>(() => {
    if (IS_STANDALONE) return fallbackStats;
    if (!firestoreStats) return fallbackStats;
    if (
      firestoreStats.legacyLookups === 0 &&
      fallbackStats &&
      fallbackStats.legacyLookups > 0
    ) {
      const legacyDrugLookups = fallbackStats.legacyDrugLookups;
      const legacyProtocolLookups = fallbackStats.legacyProtocolLookups;
      const legacyOtherLookups = fallbackStats.legacyOtherLookups;
      const legacyLookups = fallbackStats.legacyLookups;
      return {
        ...firestoreStats,
        legacyDrugLookups,
        legacyProtocolLookups,
        legacyOtherLookups,
        legacyLookups,
        drugLookups: firestoreStats.currentDrugLookups + legacyDrugLookups,
        protocolLookups: firestoreStats.currentProtocolLookups + legacyProtocolLookups,
        totalLookups: firestoreStats.currentTotalLookups + legacyLookups,
      };
    }
    return firestoreStats;
  }, [firestoreStats, fallbackStats]);
  const statsError = !lookupStats && fallbackFailed && (IS_STANDALONE || firestoreStatus === 'error' || firestoreStatus === 'missing');

  useEffect(() => {
    const onPopState = () => {
      setActiveTab(resolveInitialTab());
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const switchTab = (next: AppTab) => {
    setActiveTab(next);
    if (typeof window !== 'undefined') {
      const base = import.meta.env.BASE_URL || '/';
      const root = base.endsWith('/') ? base : `${base}/`;
      const targetUrl =
        next === 'admin' ? `${root}admin` : next === 'settings' ? `${root}?tab=caidat` : next === 'drug' ? `${root}?tab=thuoc` : `${root}?tab=phacdo`;
      const currentUrl = window.location.pathname + window.location.search;
      if (currentUrl !== targetUrl) {
        window.history.pushState(null, '', targetUrl);
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  return (
    <ErrorBoundary>
      <div className="min-h-dvh bg-[#F3FAF8] text-slate-900 flex flex-col overflow-x-clip">
        {/* Compact Top Bar: Brand + Navigation + PWA Install */}
        <header className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-teal-900/10 pt-[env(safe-area-inset-top)]">
          <div className="max-w-6xl mx-auto px-3.5 sm:px-6 pl-[max(0.875rem,env(safe-area-inset-left))] pr-[max(0.875rem,env(safe-area-inset-right))] h-14 flex items-center justify-between gap-2 sm:gap-4">
            <button
              type="button"
              onClick={() => switchTab('drug')}
              className="flex items-center gap-2 sm:gap-2.5 text-left min-w-0 min-h-[44px] cursor-pointer"
            >
              <div className="w-8 h-8 rounded-lg bg-[#0F766E] text-white flex items-center justify-center shrink-0">
                <BookOpen className="w-4 h-4" aria-hidden="true" />
              </div>
              <span className="font-display text-[13.5px] sm:text-[15px] font-bold tracking-tight text-slate-900 truncate">
                Tra cứu quy trình điều trị &amp; thuốc theo sách
              </span>
            </button>

            <div className="flex items-center gap-2 shrink-0">
              <nav
                aria-label="Điều hướng chính"
                className="hidden md:flex items-center gap-1.5 p-1 bg-teal-50/80 border border-teal-900/10 rounded-xl shrink-0"
              >
                <button
                  type="button"
                  onClick={() => switchTab('drug')}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    activeTab === 'drug'
                      ? 'bg-white text-[#0f3d3e] shadow-xs font-semibold'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Pill className="w-4 h-4 text-[#0F766E]" aria-hidden="true" />
                  <span>Tra thuốc &amp; liều</span>
                </button>

                <button
                  type="button"
                  onClick={() => switchTab('protocol')}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    activeTab ==='protocol'
                      ? 'bg-white text-[#0f3d3e] shadow-xs font-semibold'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <ClipboardList className="w-4 h-4 text-[#0F766E]" aria-hidden="true" />
                  <span>Tra phác đồ</span>
                </button>

                <button
                  type="button"
                  onClick={() => switchTab(IS_STANDALONE ? 'settings' : 'admin')}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    activeTab === (IS_STANDALONE ? 'settings' : 'admin')
                      ? 'bg-white text-[#0f3d3e] shadow-xs font-semibold'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {IS_STANDALONE ? <KeyRound className="w-4 h-4 text-[#0F766E]" aria-hidden="true" /> : <ShieldCheck className="w-4 h-4 text-[#0F766E]" aria-hidden="true" />}
                  <span>{IS_STANDALONE ? 'Cài đặt & thống kê' : 'Quản trị tài liệu'}</span>
                </button>
              </nav>

              <PWAInstallButton />
            </div>
          </div>
          <OfflineNoticeBanner />
          {isMissingNativeApiBaseUrl() && (
            <div
              role="alert"
              className="bg-amber-50 border-b border-amber-200 text-amber-950 px-4 py-2 text-xs text-center"
            >
              Bản APK này chưa được cấu hình địa chỉ máy chủ HTTPS (VITE_API_BASE_URL) khi đóng gói.
            </div>
          )}
        </header>

        {/* Main Content */}
        <main className="flex-1 max-w-6xl w-full mx-auto px-3.5 sm:px-6 pl-[max(0.875rem,env(safe-area-inset-left))] pr-[max(0.875rem,env(safe-area-inset-right))] pt-4 sm:pt-7 min-w-0">
          {activeTab === 'protocol' && (
            <ProtocolLookupScreen
              lookupStats={lookupStats}
              statsError={statsError}
              onStatsChange={handleStatsChange}
            />
          )}
          {activeTab === 'drug' && (
            <DrugLookupScreen
              lookupStats={lookupStats}
              statsError={statsError}
              onStatsChange={handleStatsChange}
            />
          )}
          {IS_STANDALONE && activeTab === 'settings' && <StandaloneSettingsView />}
          {!IS_STANDALONE && activeTab === 'admin' && (
            <AdminView
              lookupStats={lookupStats}
              firestoreStats={firestoreStats}
              onStatsChange={handleStatsChange}
            />
          )}
        </main>

        {/* Mobile Easy-Touch Bottom Navigation with Android Gesture Safe Area */}
        <nav
          aria-label="Điều hướng di động"
          className="md:hidden fixed bottom-0 inset-x-0 z-30 bg-white/95 backdrop-blur border-t border-teal-900/10 px-2 pb-[env(safe-area-inset-bottom)]"
        >
          <div className="h-16 grid grid-cols-3 gap-1 items-center">
            <button
              type="button"
              onClick={() => switchTab('drug')}
              className={`min-h-[48px] h-14 flex flex-col items-center justify-center gap-0.5 text-[11.5px] font-medium rounded-xl transition-colors cursor-pointer ${
                activeTab === 'drug'
                  ? 'text-[#0F766E] bg-teal-50/70 font-semibold'
                  : 'text-slate-600'
              }`}
            >
              <Pill className="w-[18px] h-[18px]" aria-hidden="true" />
              <span className="whitespace-nowrap">Tra thuốc &amp; liều</span>
            </button>

            <button
              type="button"
              onClick={() => switchTab('protocol')}
              className={`min-h-[48px] h-14 flex flex-col items-center justify-center gap-0.5 text-[11.5px] font-medium rounded-xl transition-colors cursor-pointer ${
                activeTab === 'protocol'
                  ? 'text-[#0F766E] bg-teal-50/70 font-semibold'
                  : 'text-slate-600'
              }`}
            >
              <ClipboardList className="w-[18px] h-[18px]" aria-hidden="true" />
              <span className="whitespace-nowrap">Tra phác đồ</span>
            </button>

            <button
              type="button"
              onClick={() => switchTab(IS_STANDALONE ? 'settings' : 'admin')}
              className={`min-h-[48px] h-14 flex flex-col items-center justify-center gap-0.5 text-[11.5px] font-medium rounded-xl transition-colors cursor-pointer ${
                activeTab === 'admin'
                  ? 'text-[#0F766E] bg-teal-50/70 font-semibold'
                  : 'text-slate-600'
              }`}
            >
              {IS_STANDALONE ? <KeyRound className="w-[18px] h-[18px]" aria-hidden="true" /> : <ShieldCheck className="w-[18px] h-[18px]" aria-hidden="true" />}
              <span className="whitespace-nowrap">{IS_STANDALONE ? 'Cài đặt' : 'Quản trị tài liệu'}</span>
            </button>
          </div>
        </nav>
      </div>
    </ErrorBoundary>
  );
}
