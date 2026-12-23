import React from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  BookOpen,
  ClipboardList,
  Info,
  Loader2,
  Pill,
  RotateCcw,
} from 'lucide-react';
import type { DrugResult, DrugSuggestion, LookupStatus, ProtocolResult } from '../types/lookup';
import { AnswerContent } from './AnswerContent';

export function ClinicalSafetyDisclaimer() {
  return (
    <div
      role="note"
      className="px-4 py-3 rounded-xl bg-amber-50/85 border border-amber-200/90 flex items-start gap-2.5 text-xs text-amber-950 leading-relaxed"
    >
      <Info className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
      <p>
        Thông tin chỉ dùng để tra cứu tham khảo theo sách đã nạp; cần đối chiếu với hướng dẫn chuyên môn hiện hành khi áp dụng thực tế. Ứng dụng không thực hiện chẩn đoán hay kê đơn cho bệnh nhân/thú cưng cụ thể.
      </p>
    </div>
  );
}

export function LookupLoadingCard() {
  return (
    <div className="bg-white rounded-xl border border-teal-900/10 shadow-xs p-6 sm:p-7">
      <div className="flex items-center gap-2.5 text-sm font-medium text-[#0F766E]">
        <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
        <span>Đang tra cứu từ sách/tài liệu đã nạp…</span>
      </div>
      <div className="mt-5 space-y-3" aria-hidden="true">
        <div className="h-4 bg-slate-100 rounded w-1/3 animate-pulse" />
        <div className="h-3.5 bg-slate-100 rounded w-11/12 animate-pulse" />
        <div className="h-3.5 bg-slate-100 rounded w-9/12 animate-pulse" />
        <div className="h-24 bg-slate-50 rounded-lg w-full animate-pulse" />
      </div>
    </div>
  );
}

export function LookupErrorCard({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) {
  return (
    <div role="alert" className="bg-white rounded-xl border border-red-200 shadow-xs p-5 sm:p-7">
      <div className="flex items-start gap-3">
        <AlertCircle className="w-5 h-5 text-red-700 shrink-0 mt-0.5" aria-hidden="true" />
        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold text-red-800">Không thể hoàn tất tra cứu</p>
          <p className="mt-1.5 text-[15px] text-slate-700 leading-relaxed break-words">{message}</p>
          <button
            type="button"
            onClick={onRetry}
            className="mt-4 inline-flex items-center gap-2 min-h-[48px] sm:min-h-[42px] px-4 py-2 rounded-xl sm:rounded-lg border border-slate-300 text-sm font-medium text-slate-800 hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap"
          >
            <RotateCcw className="w-4 h-4" aria-hidden="true" />
            <span>Thử lại</span>
          </button>
        </div>
      </div>
    </div>
  );
}

export function LookupRefusalOrEmptyCard({
  status,
  question,
  answer,
  suggestions,
  onSelectSuggestion,
  onReset,
}: {
  status: Exclude<LookupStatus, 'found'>;
  question: string;
  answer: string;
  suggestions?: DrugSuggestion[];
  onSelectSuggestion?: (drugName: string) => void;
  onReset: () => void;
}) {
  const isNotFound = status === 'not_found';
  const showSuggestions =
    isNotFound && Boolean(suggestions && suggestions.length > 0 && onSelectSuggestion);

  return (
    <article
      className="bg-white rounded-xl border border-teal-900/10 shadow-xs p-5 sm:p-7"
      data-testid={isNotFound ? 'lookup-not-found' : 'lookup-policy-blocked'}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
        <div className="flex items-center gap-2 text-xs font-semibold">
          <Info
            className={`w-4 h-4 ${isNotFound ? 'text-amber-700' : 'text-slate-600'}`}
            aria-hidden="true"
          />
          <span className={isNotFound ? 'text-amber-800' : 'text-slate-700'}>
            {isNotFound ? 'Không tìm thấy trong sách đã nạp' : 'Phạm vi tra cứu'}
          </span>
        </div>
        <button
          type="button"
          onClick={onReset}
          className="min-h-[44px] sm:min-h-[32px] px-2 -mr-2 text-xs font-semibold text-[#0F766E] hover:text-[#0f3d3e] transition-colors cursor-pointer whitespace-nowrap"
        >
          Đặt câu hỏi mới
        </button>
      </div>

      {question && (
        <p className="mt-3 text-sm text-slate-500 break-words">
          Câu hỏi: <span className="font-medium text-slate-800">{question}</span>
        </p>
      )}

      <p className="mt-3 text-[15.5px] font-medium text-slate-900 leading-relaxed break-words">{answer}</p>

      {showSuggestions && suggestions && onSelectSuggestion && (
        <div className="mt-5 pt-4 border-t border-slate-100" data-testid="did-you-mean-suggestions">
          <p className="text-xs font-semibold text-slate-700">
            Có phải bạn muốn tra hoạt chất gần giống sau?
          </p>
          <div className="mt-2.5 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {suggestions.map((item) => (
              <button
                key={item.name}
                type="button"
                onClick={() => onSelectSuggestion(item.name)}
                className="min-h-[46px] px-3.5 py-2.5 rounded-xl border border-teal-200 bg-teal-50/70 hover:bg-teal-100/80 text-left flex items-center justify-between gap-3 transition-colors cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="text-sm font-bold text-[#0f3d3e] truncate">{item.displayName}</div>
                  <div className="text-xs text-slate-600 truncate">
                    {item.matchedAlias
                      ? item.matchedAlias
                      : `Gần giống · ${Math.round(item.similarity * 100)}%`}
                  </div>
                </div>
                <ArrowRight className="w-4 h-4 text-[#0F766E] shrink-0" aria-hidden="true" />
              </button>
            ))}
          </div>
        </div>
      )}
    </article>
  );
}

export function FallbackStructuredAnswerCard({
  question,
  answer,
  onReset,
}: {
  question: string;
  answer: string;
  onReset: () => void;
}) {
  return (
    <article className="bg-white rounded-xl border border-teal-900/10 shadow-xs p-5 sm:p-7 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
        <div className="flex items-center gap-2 text-xs font-semibold text-[#0F766E]">
          <BookOpen className="w-4 h-4" aria-hidden="true" />
          <span>Kết quả tra cứu theo sách</span>
        </div>
        <button
          type="button"
          onClick={onReset}
          className="min-h-[44px] sm:min-h-[32px] px-2 -mr-2 text-xs font-medium text-slate-500 hover:text-slate-900 transition-colors cursor-pointer whitespace-nowrap"
        >
          Đặt câu hỏi mới
        </button>
      </div>
      <div className="text-sm text-slate-600 break-words">
        Câu hỏi: <span className="font-semibold text-slate-900">{question}</span>
      </div>
      <AnswerContent text={answer} />
    </article>
  );
}

export function ProtocolResultCard({
  protocol,
  isSelected,
  onSelect,
}: {
  protocol: ProtocolResult;
  isSelected: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      className={`w-full text-left bg-white rounded-xl border p-4 sm:p-5 transition-all cursor-pointer ${
        isSelected
          ? 'border-[#0F766E] ring-2 ring-[#0F766E]/15 shadow-sm'
          : 'border-teal-900/10 hover:border-[#0F766E]/50 shadow-xs'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600">
          {protocol.species && (
            <span className="font-semibold text-[#0F766E]">{protocol.species}</span>
          )}
          {protocol.species && protocol.stageOrContext && <span aria-hidden="true">·</span>}
          {protocol.stageOrContext && <span>{protocol.stageOrContext}</span>}
          {(protocol.species || protocol.stageOrContext) && <span aria-hidden="true">·</span>}
          <span>{protocol.primarySource}</span>
          {protocol.pageRef && (
            <>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">{protocol.pageRef}</span>
            </>
          )}
        </div>
        <span className="font-mono tabular-nums text-xs text-slate-500 whitespace-nowrap">
          {protocol.steps.length} bước
        </span>
      </div>

      <div className="mt-2 flex items-start justify-between gap-3">
        <h3 className="text-base sm:text-lg font-bold text-slate-900 leading-snug">
          {protocol.title}
        </h3>
        <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#0F766E] shrink-0 whitespace-nowrap pt-0.5">
          <span>{isSelected ? 'Đang mở' : 'Xem chi tiết'}</span>
          <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
        </span>
      </div>

      {protocol.summary && (
        <p className="mt-1.5 text-sm text-slate-600 line-clamp-2 leading-relaxed">
          {protocol.summary}
        </p>
      )}
    </button>
  );
}

export function DrugResultCard({
  drug,
  isSelected,
  onSelect,
}: {
  drug: DrugResult;
  isSelected: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      className={`w-full text-left bg-white rounded-xl border p-4 sm:p-5 transition-all cursor-pointer ${
        isSelected
          ? 'border-[#0F766E] ring-2 ring-[#0F766E]/15 shadow-sm'
          : 'border-teal-900/10 hover:border-[#0F766E]/50 shadow-xs'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600">
          {drug.pharmacologicalGroup && (
            <>
              <span className="font-semibold text-[#0F766E]">{drug.pharmacologicalGroup}</span>
              <span aria-hidden="true">·</span>
            </>
          )}
          <span>{drug.primarySource}</span>
          {drug.pageRef && (
            <>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">{drug.pageRef}</span>
            </>
          )}
        </div>
        <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#0F766E] whitespace-nowrap">
          <span>{isSelected ? 'Đang mở' : 'Xem chi tiết'}</span>
          <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
        </span>
      </div>

      <h3 className="mt-1.5 text-base sm:text-lg font-bold text-slate-900">{drug.name}</h3>

      {(drug.dogDoseSummary || drug.catDoseSummary) && (
        <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
          {drug.dogDoseSummary && (
            <div className="rounded-lg bg-slate-50 border border-slate-200/80 px-3 py-2">
              <span className="font-semibold text-slate-600 block">Chó</span>
              <span className="font-mono tabular-nums text-slate-900 mt-0.5 block">
                {drug.dogDoseSummary}
              </span>
            </div>
          )}
          {drug.catDoseSummary && (
            <div className="rounded-lg bg-slate-50 border border-slate-200/80 px-3 py-2">
              <span className="font-semibold text-slate-600 block">Mèo</span>
              <span className="font-mono tabular-nums text-slate-900 mt-0.5 block">
                {drug.catDoseSummary}
              </span>
            </div>
          )}
        </div>
      )}

      {drug.safetyWarning && (
        <div className="mt-3 rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 flex items-start gap-2 text-xs text-amber-950">
          <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
          <span className="line-clamp-2">{drug.safetyWarning}</span>
        </div>
      )}
    </button>
  );
}

export function StarterTopicCard({
  kind,
  title,
  meta,
  description,
  disabled,
  onClick,
}: {
  kind: 'protocol' | 'drug';
  title: string;
  meta: string;
  description: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  const Icon = kind === 'protocol' ? ClipboardList : Pill;
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="w-full text-left bg-white rounded-xl border border-teal-900/10 hover:border-[#0F766E]/60 shadow-xs p-4 sm:p-5 transition-all cursor-pointer disabled:opacity-60 flex flex-col justify-between"
    >
      <div>
        <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
          <span className="font-medium text-[#0F766E] truncate">{meta}</span>
          <Icon className="w-4 h-4 text-[#0F766E] shrink-0" aria-hidden="true" />
        </div>
        <h3 className="mt-2 text-base font-bold text-slate-900 leading-snug">{title}</h3>
        <p className="mt-1.5 text-xs sm:text-[13px] text-slate-600 leading-relaxed">{description}</p>
      </div>
      <div className="mt-3.5 pt-3 border-t border-slate-100 flex items-center justify-between text-xs font-semibold text-[#0F766E]">
        <span>{kind === 'protocol' ? 'Tra phác đồ theo sách' : 'Tra chuyên khảo & liều'}</span>
        <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
      </div>
    </button>
  );
}
