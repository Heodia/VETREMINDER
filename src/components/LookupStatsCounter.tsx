import React from 'react';
import type { LookupStats } from '../types/lookup';

interface LookupStatsCounterProps {
  lookupStats: LookupStats | null;
  statsError: boolean;
}

function formatNumber(val: number | undefined | null): string {
  if (typeof val !== 'number' || !Number.isFinite(val)) return '0';
  return new Intl.NumberFormat('vi-VN').format(val);
}

export function LookupStatsCounter({ lookupStats, statsError }: LookupStatsCounterProps) {
  const totalLabel =
    lookupStats !== null
      ? formatNumber(lookupStats.totalLookups)
      : statsError
        ? '0'
        : '—';

  const drugLabel = lookupStats !== null ? formatNumber(lookupStats.drugLookups) : '—';
  const protocolLabel = lookupStats !== null ? formatNumber(lookupStats.protocolLookups) : '—';
  const currentLabel =
    lookupStats !== null ? formatNumber(lookupStats.currentTotalLookups) : '—';
  const legacyLabel = lookupStats !== null ? formatNumber(lookupStats.legacyLookups) : '—';
  const unclassifiedTotal =
    lookupStats !== null ? lookupStats.currentOtherLookups + lookupStats.legacyOtherLookups : 0;

  return (
    <div className="flex flex-col sm:items-end gap-1.5 pt-2.5 sm:pt-0 border-t sm:border-t-0 border-white/15 shrink-0">
      <div className="flex sm:flex-col items-baseline sm:items-end justify-between gap-2">
        <span className="text-xs font-medium text-teal-100/85 whitespace-nowrap">
          Tổng hợp lượt tra cứu
        </span>
        <span
          data-testid="lookup-counter"
          className="font-mono tabular-nums text-2xl sm:text-3xl font-bold text-white leading-none"
        >
          {totalLabel}
        </span>
      </div>

      <div
        data-testid="lookup-counter-breakdown"
        className="flex flex-wrap sm:flex-col sm:items-end gap-x-2 gap-y-0.5 text-[11.5px] text-teal-100/85 font-mono tabular-nums"
      >
        <span data-testid="lookup-counter-types">
          Thuốc: {drugLabel} · Phác đồ: {protocolLabel}
          {unclassifiedTotal > 0 ? ` · Chung (cũ): ${formatNumber(unclassifiedTotal)}` : ''}
        </span>
        <span data-testid="lookup-counter-versions" className="text-teal-100/75">
          Hiện tại: {currentLabel} · Bản cũ: {legacyLabel}
        </span>
      </div>
    </div>
  );
}
