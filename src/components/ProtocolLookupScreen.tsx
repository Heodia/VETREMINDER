import React, { useRef, useState } from 'react';
import { BookOpen, Search, X } from 'lucide-react';
import type {
  DrugResult,
  LookupCategory,
  LookupStats,
  LookupStatus,
  ProtocolResult,
  PublicLookupResponse,
  SpeciesFilter,
  StructuredLookupData,
} from '../types/lookup';
import { DrugDetailView } from './DrugDetailView';
import {
  ClinicalSafetyDisclaimer,
  DrugResultCard,
  FallbackStructuredAnswerCard,
  LookupErrorCard,
  LookupLoadingCard,
  LookupRefusalOrEmptyCard,
  ProtocolResultCard,
  StarterTopicCard,
} from './LookupFeedbackStates';
import { LookupStatsCounter } from './LookupStatsCounter';
import { ProtocolDetailView } from './ProtocolDetailView';
import { apiUrl, isMissingNativeApiBaseUrl } from '../lib/api';
import { recordGlobalLookupIncrement } from '../lib/firebase';

interface ProtocolLookupScreenProps {
  lookupStats: LookupStats | null;
  statsError: boolean;
  onStatsChange: (nextStats: LookupStats, source?: 'global' | 'local') => void;
}

interface StarterProtocolTopic {
  title: string;
  meta: string;
  description: string;
  query: string;
}

const STARTER_PROTOCOL_TOPICS: StarterProtocolTopic[] = [
  {
    title: 'Viêm tụy cấp ở chó',
    meta: 'Chó · Sách Nội khoa lâm sàng (Phần I + II)',
    description: 'Ba yếu tố chính theo sách: dịch truyền tĩnh mạch, giảm đau đa mô thức và hỗ trợ dinh dưỡng.',
    query: 'Quy trình điều trị viêm tụy ở chó theo sách gồm các bước nào?',
  },
  {
    title: 'Tình trạng mất nước và sốc ở chó mèo',
    meta: 'Chó & Mèo · Tài liệu Cấp cứu & Nội khoa',
    description: 'Phác đồ truyền dịch tinh thể, liều sốc 90 mL/kg (chó) và 60 mL/kg (mèo), theo dõi tưới máu.',
    query: 'Quy trình điều trị tình trạng mất nước và sốc ở chó mèo theo sách là gì?',
  },
  {
    title: 'Co giật và động kinh ở chó mèo',
    meta: 'Chó & Mèo · Sách Nội khoa lâm sàng',
    description: 'Xử trí cơn co giật cấp và quản lý duy trì chống co giật theo tài liệu đã nạp.',
    query: 'Quy trình điều trị động kinh và co giật ở chó mèo theo sách gồm những bước nào?',
  },
  {
    title: 'Suy thượng thận cấp (Bệnh Addison)',
    meta: 'Chó · Sách Nội khoa lâm sàng',
    description: 'Xử trí cấp cứu giảm thể tích máu, rối loạn điện giải và liệu pháp hormone thay thế.',
    query: 'Quy trình điều trị bệnh Addison ở chó theo sách là gì?',
  },
];

const QUICK_KEYWORDS = [
  'Viêm tụy cấp ở chó',
  'Mất nước và sốc',
  'Động kinh ở chó mèo',
  'Bệnh Addison ở chó',
];

function generateRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `req_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
}

export function ProtocolLookupScreen({
  lookupStats,
  statsError,
  onStatsChange,
}: ProtocolLookupScreenProps) {
  const [question, setQuestion] = useState('');
  const [speciesFilter, setSpeciesFilter] = useState<SpeciesFilter>('all');
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [validationMessage, setValidationMessage] = useState<string | null>(null);

  const [lastQuery, setLastQuery] = useState('');
  const [status, setStatus] = useState<LookupStatus | null>(null);
  const [fallbackAnswer, setFallbackAnswer] = useState('');
  const [structured, setStructured] = useState<StructuredLookupData | null>(null);
  const [selectedProtocolId, setSelectedProtocolId] = useState<string | null>(null);
  const [selectedDrugId, setSelectedDrugId] = useState<string | null>(null);

  const inputRef = useRef<HTMLInputElement>(null);

  const executeLookup = async (rawInput: string) => {
    const trimmed = rawInput.trim();
    if (!trimmed) {
      setValidationMessage('Vui lòng nhập tên bệnh, hội chứng hoặc câu hỏi quy trình điều trị.');
      inputRef.current?.focus();
      return;
    }
    if (trimmed.length > 1000) {
      setValidationMessage('Câu hỏi không vượt quá 1.000 ký tự.');
      return;
    }
    if (isLoading) return;

    if (isMissingNativeApiBaseUrl()) {
      setErrorMessage(
        'Ứng dụng APK chưa được cấu hình địa chỉ máy chủ HTTPS (VITE_API_BASE_URL) khi biên dịch.'
      );
      return;
    }

    setQuestion(trimmed);
    setValidationMessage(null);
    setErrorMessage(null);
    setIsLoading(true);

    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 50000);
    const requestId = generateRequestId();

    try {
      const response = await fetch(apiUrl('/api/lookup'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          question: trimmed,
          requestId,
          speciesFilter,
          lookupFocus: 'protocol',
        }),
      });

      const data = (await response.json()) as Partial<PublicLookupResponse> & { error?: string };

      if (data.stats) {
        onStatsChange(data.stats, 'local');
      }

      if (!response.ok) {
        setErrorMessage(
          data.error || 'Không thể xử lý yêu cầu tra cứu lúc này. Vui lòng thử lại sau.'
        );
        return;
      }

      if (data.status && typeof data.answer === 'string') {
        setLastQuery(trimmed);
        setStatus(data.status);
        setFallbackAnswer(data.answer);
        setStructured(data.structured ?? null);
        setSelectedProtocolId(data.structured?.protocols?.[0]?.id ?? null);
        setSelectedDrugId(data.structured?.drugs?.[0]?.id ?? null);

        if (data.status === 'found' && data.counted !== false) {
          const category: LookupCategory =
            data.lookupCategory ??
            (data.structured?.kind === 'drug' || data.structured?.kind === 'protocol'
              ? data.structured.kind
              : 'protocol');
          void recordGlobalLookupIncrement(requestId, category, lookupStats ?? data.stats).then(
            (synced) => {
              if (synced) {
                onStatsChange(synced, 'global');
              }
            }
          );
        }
      } else {
        setErrorMessage('Phản hồi từ hệ thống không đầy đủ. Vui lòng thử lại.');
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setErrorMessage('Yêu cầu tra cứu mất quá nhiều thời gian phản hồi. Vui lòng thử lại.');
      } else {
        setErrorMessage('Không thể kết nối tới máy chủ. Vui lòng kiểm tra mạng và thử lại.');
      }
    } finally {
      window.clearTimeout(timeoutId);
      setIsLoading(false);
    }
  };

  const handleReset = () => {
    setQuestion('');
    setStatus(null);
    setFallbackAnswer('');
    setStructured(null);
    setSelectedProtocolId(null);
    setSelectedDrugId(null);
    setErrorMessage(null);
    setValidationMessage(null);
    inputRef.current?.focus();
  };

  const protocolCards: ProtocolResult[] = structured?.protocols ?? [];
  const drugCards: DrugResult[] = structured?.drugs ?? [];

  const filteredProtocols = protocolCards.filter((p) => {
    if (speciesFilter === 'all' || !p.species) return true;
    const s = p.species.toLowerCase();
    if (speciesFilter === 'dog') return s.includes('chó') || s.includes('dog');
    return s.includes('mèo') || s.includes('cat');
  });
  const displayedProtocols = filteredProtocols.length > 0 ? filteredProtocols : protocolCards;

  const activeProtocol =
    displayedProtocols.find((p) => p.id === selectedProtocolId) ?? null;
  const activeDrug = drugCards.find((d) => d.id === selectedDrugId) ?? null;

  return (
    <div className="space-y-4 sm:space-y-6 pb-[calc(6.5rem+env(safe-area-inset-bottom))] md:pb-16 min-w-0">
      {/* Dark Teal Gradient Hero */}
      <section className="rounded-2xl bg-gradient-to-br from-[#0f3d3e] via-[#0f5c59] to-[#0e7463] text-white p-4 sm:p-7 shadow-sm">
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 sm:gap-4">
          <div className="max-w-3xl min-w-0">
            <div className="inline-flex items-start gap-2 text-[11.5px] sm:text-xs font-medium text-teal-100/90 leading-snug">
              <BookOpen className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                Nguồn sách đã nạp: Nội khoa lâm sàng Chó &amp; Mèo (Phần I + II) · Tài liệu Hồi sức cấp cứu · Kinh điển Nội khoa · Phác đồ điều trị kinh nghiệm (Chó)
              </span>
            </div>
            <h1 className="mt-2 text-xl sm:text-3xl font-bold tracking-tight text-white [text-wrap:balance]">
              Tra cứu quy trình &amp; phác đồ điều trị theo sách
            </h1>
            <p className="mt-1.5 text-[13.5px] sm:text-[15px] text-teal-50/90 leading-snug sm:leading-relaxed">
              Tìm các bước xử trí, thuốc/phương án, liều tham khảo, theo dõi lâm sàng và nguồn trang trực tiếp từ sách/tài liệu đã nạp. Hỗ trợ tìm kiếm có dấu và không dấu.
            </p>
            <p className="mt-1.5 text-xs sm:text-[13px] font-semibold text-teal-100">
              Tác giả: QLCN-CCCNTY
            </p>
          </div>

          <LookupStatsCounter lookupStats={lookupStats} statsError={statsError} />
        </div>

        {/* Search Bar + Species Filter inside Hero */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void executeLookup(question);
          }}
          className="mt-4 sm:mt-5 space-y-3"
        >
          <div className="flex flex-col sm:flex-row gap-2.5">
            <div className="relative flex-1 min-w-0">
              <Search
                className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                ref={inputRef}
                type="search"
                enterKeyHint="search"
                value={question}
                onChange={(e) => {
                  setQuestion(e.target.value);
                  if (validationMessage) setValidationMessage(null);
                }}
                disabled={isLoading}
                maxLength={1000}
                aria-label="Tìm kiếm quy trình điều trị theo sách"
                placeholder="Nhập tên bệnh hoặc câu hỏi phác đồ (vd: viêm tụy, mất nước và sốc...)"
                className="w-full min-h-[48px] h-12 pl-10 pr-12 rounded-xl bg-white text-slate-900 placeholder:text-slate-400 text-base sm:text-[15px] shadow-xs focus:outline-none focus:ring-2 focus:ring-teal-200 disabled:opacity-70"
              />
              {question && !isLoading && (
                <button
                  type="button"
                  onClick={() => {
                    setQuestion('');
                    inputRef.current?.focus();
                  }}
                  aria-label="Xóa từ khóa"
                  className="absolute right-1 top-1/2 -translate-y-1/2 w-10 h-10 flex items-center justify-center text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            <button
              type="submit"
              disabled={isLoading}
              className="min-h-[48px] h-12 px-6 rounded-xl bg-white text-[#0f3d3e] font-semibold text-sm hover:bg-teal-50 transition-colors cursor-pointer disabled:opacity-70 whitespace-nowrap shrink-0 flex items-center justify-center gap-2"
            >
              <Search className="w-4 h-4" aria-hidden="true" />
              <span>{isLoading ? 'Đang tra cứu…' : 'Tra phác đồ'}</span>
            </button>
          </div>

          {validationMessage && (
            <p role="alert" className="text-xs text-amber-200 font-medium">
              {validationMessage}
            </p>
          )}

          {/* Species Filter + Sample Keyword Suggestions */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5 pt-0.5">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs text-teal-100/85 font-medium">Loài:</span>
              <div className="inline-flex items-center p-1 bg-black/20 rounded-xl">
                {(
                  [
                    { id: 'all', label: 'Tất cả' },
                    { id: 'dog', label: 'Chó' },
                    { id: 'cat', label: 'Mèo' },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSpeciesFilter(item.id)}
                    className={`min-h-[40px] sm:min-h-[34px] px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                      speciesFilter === item.id
                        ? 'bg-white text-[#0f3d3e]'
                        : 'text-teal-50/90 hover:text-white'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-xs text-teal-100/85 mr-1">Gợi ý:</span>
              {QUICK_KEYWORDS.map((kw) => (
                <button
                  key={kw}
                  type="button"
                  disabled={isLoading}
                  onClick={() => void executeLookup(`Quy trình điều trị ${kw} theo sách là gì?`)}
                  className="min-h-[40px] sm:min-h-[34px] px-3 py-1.5 rounded-xl sm:rounded-lg bg-white/14 hover:bg-white/24 text-xs text-white font-medium transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60"
                >
                  {kw}
                </button>
              ))}
            </div>
          </div>
        </form>
      </section>

      <ClinicalSafetyDisclaimer />

      {/* Main Results / Starter Cards Area */}
      {isLoading && <LookupLoadingCard />}

      {!isLoading && errorMessage && (
        <LookupErrorCard message={errorMessage} onRetry={() => void executeLookup(question)} />
      )}

      {!isLoading && !errorMessage && status && status !== 'found' && (
        <LookupRefusalOrEmptyCard
          status={status}
          question={lastQuery}
          answer={fallbackAnswer}
          onReset={handleReset}
        />
      )}

      {!isLoading && !errorMessage && status === 'found' && (
        <div className="space-y-5">
          {structured?.kind === 'protocol' && displayedProtocols.length > 0 && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-bold text-slate-900">
                  Kết quả phác đồ theo sách ({displayedProtocols.length})
                </h2>
                <button
                  type="button"
                  onClick={handleReset}
                  className="min-h-[44px] sm:min-h-[32px] px-2 -mr-2 text-xs font-semibold text-[#0F766E] hover:text-[#0f3d3e] cursor-pointer whitespace-nowrap"
                >
                  Xóa kết quả / Tra chủ đề khác
                </button>
              </div>

              <div className="grid grid-cols-1 gap-3">
                {displayedProtocols.map((p) => (
                  <ProtocolResultCard
                    key={p.id}
                    protocol={p}
                    isSelected={selectedProtocolId === p.id}
                    onSelect={() => setSelectedProtocolId(p.id)}
                  />
                ))}
              </div>

              {activeProtocol && (
                <ProtocolDetailView
                  key={activeProtocol.id}
                  protocol={activeProtocol}
                  onBack={() => setSelectedProtocolId(null)}
                />
              )}
            </>
          )}

          {structured?.kind === 'drug' && drugCards.length > 0 && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-bold text-slate-900">
                  Kết quả tra cứu thuốc theo sách ({drugCards.length})
                </h2>
                <button
                  type="button"
                  onClick={handleReset}
                  className="text-xs font-medium text-[#0F766E] hover:text-[#0f3d3e] cursor-pointer whitespace-nowrap"
                >
                  Xóa kết quả / Tra chủ đề khác
                </button>
              </div>

              <div className="grid grid-cols-1 gap-3">
                {drugCards.map((d) => (
                  <DrugResultCard
                    key={d.id}
                    drug={d}
                    isSelected={selectedDrugId === d.id}
                    onSelect={() => setSelectedDrugId(d.id)}
                  />
                ))}
              </div>

              {activeDrug && (
                <DrugDetailView
                  key={activeDrug.id}
                  drug={activeDrug}
                  onBack={() => setSelectedDrugId(null)}
                />
              )}
            </>
          )}

          {(!structured ||
            (structured.kind === 'protocol' && displayedProtocols.length === 0) ||
            (structured.kind === 'drug' && drugCards.length === 0)) && (
            <FallbackStructuredAnswerCard
              question={lastQuery}
              answer={fallbackAnswer}
              onReset={handleReset}
            />
          )}
        </div>
      )}

      {/* Starter Protocol Cards when no active search */}
      {!isLoading && !errorMessage && !status && (
        <section aria-label="Phác đồ gợi ý từ sách đã nạp" className="space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-bold text-slate-900">
              Chủ đề phác đồ gợi ý từ sách đã nạp
            </h2>
            <span className="text-xs text-slate-500">
              Chọn một thẻ để hệ thống tra cứu và mở bảng phác đồ chi tiết
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {STARTER_PROTOCOL_TOPICS.map((topic) => (
              <StarterTopicCard
                key={topic.title}
                kind="protocol"
                title={topic.title}
                meta={topic.meta}
                description={topic.description}
                disabled={isLoading}
                onClick={() => void executeLookup(topic.query)}
              />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
