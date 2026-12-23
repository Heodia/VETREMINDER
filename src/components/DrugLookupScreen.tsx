import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, BookOpen, Loader2, Search, X } from 'lucide-react';
import type {
  DrugResult,
  DrugSuggestion,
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

interface DrugLookupScreenProps {
  lookupStats: LookupStats | null;
  statsError: boolean;
  onStatsChange: (nextStats: LookupStats, source?: 'global' | 'local') => void;
}

interface StarterDrugTopic {
  title: string;
  meta: string;
  description: string;
  query: string;
}

const STARTER_DRUG_TOPICS: StarterDrugTopic[] = [
  {
    title: 'Amoxicillin',
    meta: 'BSAVA Small Animal Formulary (8th ed.)',
    description: 'Kháng sinh beta-lactam; tra dạng bào chế, đường tiêm (Parenteral), đường uống (PO), chống chỉ định.',
    query: 'Liều lượng và thông tin thuốc Amoxicillin cho chó và mèo theo sách?',
  },
  {
    title: 'Ondansetron',
    meta: 'BSAVA Small Animal Formulary (8th ed.)',
    description: 'Chống nôn đối kháng thụ thể 5-HT3; xem dạng tiêm, viên nén, tương tác và liều chó mèo.',
    query: 'Liều lượng và chuyên khảo thuốc Ondansetron cho chó và mèo theo sách?',
  },
  {
    title: 'Furosemide',
    meta: 'BSAVA Small Animal Formulary (8th ed.)',
    description: 'Lợi tiểu quai dùng trong phù phổi, suy tim sung huyết; xem chỉ định, liều và thận trọng.',
    query: 'Liều lượng và thông tin thuốc Furosemide cho chó và mèo theo sách?',
  },
  {
    title: 'Lidocaine',
    meta: 'BSAVA Formulary & Tài liệu Thuốc cấp cứu',
    description: 'Gây tê vùng và chống loạn nhịp; xem liều tham khảo, tác dụng phụ và giới hạn ở mèo.',
    query: 'Liều lượng và thông tin thuốc Lidocaine cho chó và mèo theo sách?',
  },
  {
    title: 'Gabapentin',
    meta: 'BSAVA Small Animal Formulary (8th ed.)',
    description: 'Giảm đau thần kinh và hỗ trợ chống co giật; xem dạng bào chế và liều cho chó mèo.',
    query: 'Liều lượng và thông tin thuốc Gabapentin cho chó và mèo theo sách?',
  },
];

const QUICK_DRUGS = ['Amoxicillin', 'Ondansetron', 'Furosemide', 'Lidocaine', 'Gabapentin'];

function generateRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `req_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
}

function renderHighlightedName(text: string, query: string): React.ReactNode {
  const q = query.trim();
  if (!q || q.length > 30) return text;
  const lowerText = text.toLowerCase();
  const lowerQ = q.toLowerCase();
  const idx = lowerText.indexOf(lowerQ);
  if (idx === -1) return text;
  const before = text.slice(0, idx);
  const match = text.slice(idx, idx + q.length);
  const after = text.slice(idx + q.length);
  return (
    <>
      {before}
      <mark className="bg-teal-100/80 text-[#0f3d3e] font-bold rounded-xs px-0.5">{match}</mark>
      {after}
    </>
  );
}

export function DrugLookupScreen({
  lookupStats,
  statsError,
  onStatsChange,
}: DrugLookupScreenProps) {
  const [question, setQuestion] = useState('');
  const [speciesFilter, setSpeciesFilter] = useState<SpeciesFilter>('all');
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [validationMessage, setValidationMessage] = useState<string | null>(null);

  const [lastQuery, setLastQuery] = useState('');
  const [status, setStatus] = useState<LookupStatus | null>(null);
  const [fallbackAnswer, setFallbackAnswer] = useState('');
  const [structured, setStructured] = useState<StructuredLookupData | null>(null);
  const [notFoundSuggestions, setNotFoundSuggestions] = useState<DrugSuggestion[]>([]);
  const [relatedSuggestions, setRelatedSuggestions] = useState<DrugSuggestion[]>([]);
  const [selectedDrugId, setSelectedDrugId] = useState<string | null>(null);
  const [selectedProtocolId, setSelectedProtocolId] = useState<string | null>(null);

  // Live active-ingredient probing dropdown state
  const [liveSuggestions, setLiveSuggestions] = useState<DrugSuggestion[]>([]);
  const [hasExactOrPrefix, setHasExactOrPrefix] = useState(false);
  const [isProbing, setIsProbing] = useState(false);
  const [showDropdown, setShowDropdown] = useState(false);
  const [highlightedIdx, setHighlightedIdx] = useState(-1);

  // A–Z active-ingredient index explorer state
  const [availableInitials, setAvailableInitials] = useState<string[]>([]);
  const [selectedInitial, setSelectedInitial] = useState<string | null>(null);
  const [prefixDrugs, setPrefixDrugs] = useState<DrugSuggestion[]>([]);
  const [isLoadingPrefix, setIsLoadingPrefix] = useState(false);

  const inputRef = useRef<HTMLInputElement>(null);
  const probeContainerRef = useRef<HTMLDivElement>(null);
  const suppressNextProbeRef = useRef(false);

  // Load A–Z active-ingredient initials once on mount
  useEffect(() => {
    if (isMissingNativeApiBaseUrl()) return;
    const controller = new AbortController();
    fetch(apiUrl('/api/drugs/suggest?initials=1'), {
      cache: 'no-store',
      signal: controller.signal,
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { initials?: string[] } | null) => {
        if (data && Array.isArray(data.initials)) {
          setAvailableInitials(data.initials);
        }
      })
      .catch(() => {
        // Non-blocking enhancement
      });
    return () => controller.abort();
  }, []);

  // Close live probing dropdown on outside click
  useEffect(() => {
    const handlePointerDown = (e: MouseEvent) => {
      if (
        probeContainerRef.current &&
        !probeContainerRef.current.contains(e.target as Node)
      ) {
        setShowDropdown(false);
        setHighlightedIdx(-1);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, []);

  // Debounced live active-ingredient probing while user types
  useEffect(() => {
    if (suppressNextProbeRef.current) {
      suppressNextProbeRef.current = false;
      return;
    }

    const trimmed = question.trim();
    if (!trimmed || trimmed.length > 48 || isLoading || isMissingNativeApiBaseUrl()) {
      setLiveSuggestions([]);
      setHasExactOrPrefix(false);
      setIsProbing(false);
      if (!trimmed) {
        setShowDropdown(false);
      }
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setIsProbing(true);
      try {
        const res = await fetch(
          apiUrl(`/api/drugs/suggest?q=${encodeURIComponent(trimmed)}&limit=8`),
          {
            cache: 'no-store',
            signal: controller.signal,
          }
        );
        if (!res.ok) return;
        const data = (await res.json()) as {
          suggestions?: DrugSuggestion[];
          hasExactOrPrefix?: boolean;
        };
        setLiveSuggestions(Array.isArray(data.suggestions) ? data.suggestions : []);
        setHasExactOrPrefix(Boolean(data.hasExactOrPrefix));
        setHighlightedIdx(-1);
        setShowDropdown(true);
      } catch {
        // Ignore aborted/transient probing errors
      } finally {
        setIsProbing(false);
      }
    }, 110);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [question, isLoading]);

  const handleSelectInitial = async (letter: string) => {
    if (selectedInitial === letter) {
      setSelectedInitial(null);
      setPrefixDrugs([]);
      return;
    }
    if (isMissingNativeApiBaseUrl()) return;

    setSelectedInitial(letter);
    setIsLoadingPrefix(true);
    try {
      const res = await fetch(
        apiUrl(`/api/drugs/suggest?prefix=${encodeURIComponent(letter)}&limit=48`),
        { cache: 'no-store' }
      );
      if (res.ok) {
        const data = (await res.json()) as { suggestions?: DrugSuggestion[] };
        setPrefixDrugs(Array.isArray(data.suggestions) ? data.suggestions : []);
      }
    } catch {
      setPrefixDrugs([]);
    } finally {
      setIsLoadingPrefix(false);
    }
  };

  const executeLookup = async (rawInput: string) => {
    const trimmed = rawInput.trim();
    if (!trimmed) {
      setValidationMessage('Vui lòng nhập tên thuốc, hoạt chất hoặc câu hỏi liều dùng.');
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

    suppressNextProbeRef.current = true;
    setShowDropdown(false);
    setHighlightedIdx(-1);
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
          lookupFocus: 'drug',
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
        setNotFoundSuggestions(Array.isArray(data.suggestions) ? data.suggestions : []);
        setRelatedSuggestions(
          Array.isArray(data.relatedSuggestions) ? data.relatedSuggestions : []
        );
        setSelectedDrugId(data.structured?.drugs?.[0]?.id ?? null);
        setSelectedProtocolId(data.structured?.protocols?.[0]?.id ?? null);

        if (data.status === 'found' && data.counted !== false) {
          const category: LookupCategory =
            data.lookupCategory ??
            (data.structured?.kind === 'drug' || data.structured?.kind === 'protocol'
              ? data.structured.kind
              : 'drug');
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

  const lookupActiveIngredient = (drugName: string) => {
    const query = `Liều lượng và thông tin thuốc ${drugName} cho chó và mèo theo sách?`;
    void executeLookup(query);
  };

  const handleReset = () => {
    suppressNextProbeRef.current = true;
    setQuestion('');
    setLiveSuggestions([]);
    setShowDropdown(false);
    setHighlightedIdx(-1);
    setStatus(null);
    setFallbackAnswer('');
    setStructured(null);
    setNotFoundSuggestions([]);
    setRelatedSuggestions([]);
    setSelectedDrugId(null);
    setSelectedProtocolId(null);
    setErrorMessage(null);
    setValidationMessage(null);
    inputRef.current?.focus();
  };

  const drugCards: DrugResult[] = structured?.drugs ?? [];
  const protocolCards: ProtocolResult[] = structured?.protocols ?? [];

  const activeDrug = drugCards.find((d) => d.id === selectedDrugId) ?? null;
  const activeProtocol = protocolCards.find((p) => p.id === selectedProtocolId) ?? null;

  return (
    <div className="space-y-4 sm:space-y-6 pb-[calc(6.5rem+env(safe-area-inset-bottom))] md:pb-16 min-w-0">
      {/* Dark Teal Gradient Hero */}
      <section className="rounded-2xl bg-gradient-to-br from-[#0f3d3e] via-[#0f5c59] to-[#0e7463] text-white p-4 sm:p-7 shadow-sm">
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 sm:gap-4">
          <div className="max-w-3xl min-w-0">
            <div className="inline-flex items-start gap-2 text-[11.5px] sm:text-xs font-medium text-teal-100/90 leading-snug">
              <BookOpen className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                Nguồn sách đã nạp: Plumb's Veterinary Drug Handbook 7e · BSAVA Small Animal Formulary (8th edition) · Tài liệu Thuốc cấp cứu · Sách Nội khoa lâm sàng Chó &amp; Mèo
              </span>
            </div>
            <h1 className="mt-2 text-xl sm:text-3xl font-bold tracking-tight text-white [text-wrap:balance]">
              Tra cứu thuốc &amp; liều lượng theo sách
            </h1>
            <p className="mt-1.5 text-[13.5px] sm:text-[15px] text-teal-50/90 leading-snug sm:leading-relaxed">
              Tra cứu hoạt chất, dạng bào chế, cơ chế, chỉ định, liều theo loài/đường dùng, chống chỉ định, tương tác thuốc và tính quy đổi theo kg trực tiếp từ nguồn sách đã nạp.
            </p>
            <p className="mt-1.5 text-xs sm:text-[13px] font-semibold text-teal-100">
              Tác giả: QLCN-CCCNTY
            </p>
          </div>

          <LookupStatsCounter lookupStats={lookupStats} statsError={statsError} />
        </div>

        {/* Search Bar + Species Filter */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void executeLookup(question);
          }}
          className="mt-4 sm:mt-5 space-y-3"
        >
          <div className="flex flex-col sm:flex-row gap-2.5">
            <div ref={probeContainerRef} className="relative flex-1 min-w-0">
              <Search
                className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                ref={inputRef}
                type="search"
                role="combobox"
                aria-autocomplete="list"
                aria-expanded={showDropdown && question.trim().length > 0}
                aria-controls="drug-probe-listbox"
                enterKeyHint="search"
                value={question}
                onFocus={() => {
                  const trimmed = question.trim();
                  if (trimmed && trimmed.length <= 48 && liveSuggestions.length > 0) {
                    setShowDropdown(true);
                  }
                }}
                onChange={(e) => {
                  const next = e.target.value;
                  setQuestion(next);
                  if (validationMessage) setValidationMessage(null);
                  if (!next.trim()) {
                    setShowDropdown(false);
                  }
                }}
                onKeyDown={(e) => {
                  if (!showDropdown || liveSuggestions.length === 0) return;
                  if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    setHighlightedIdx((prev) =>
                      prev < liveSuggestions.length - 1 ? prev + 1 : 0
                    );
                  } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    setHighlightedIdx((prev) =>
                      prev > 0 ? prev - 1 : liveSuggestions.length - 1
                    );
                  } else if (e.key === 'Enter' && highlightedIdx >= 0) {
                    e.preventDefault();
                    const picked = liveSuggestions[highlightedIdx];
                    if (picked) {
                      lookupActiveIngredient(picked.name);
                    }
                  } else if (e.key === 'Escape') {
                    setShowDropdown(false);
                    setHighlightedIdx(-1);
                  }
                }}
                disabled={isLoading}
                maxLength={1000}
                aria-label="Tìm kiếm thuốc và dò tên hoạt chất theo sách"
                placeholder="Gõ để dò tên hoạt chất hoặc nhập câu hỏi (vd: amox, amoxicilin, ondanseron...)"
                className="w-full min-h-[48px] h-12 pl-10 pr-12 rounded-xl bg-white text-slate-900 placeholder:text-slate-400 text-base sm:text-[15px] shadow-xs focus:outline-none focus:ring-2 focus:ring-teal-200 disabled:opacity-70"
              />
              {question && !isLoading && (
                <button
                  type="button"
                  onClick={() => {
                    setQuestion('');
                    setLiveSuggestions([]);
                    setShowDropdown(false);
                    setHighlightedIdx(-1);
                    inputRef.current?.focus();
                  }}
                  aria-label="Xóa từ khóa"
                  className="absolute right-1 top-1/2 -translate-y-1/2 w-10 h-10 flex items-center justify-center text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}

              {/* Live Active-Ingredient Probing Dropdown */}
              {showDropdown && question.trim().length > 0 && question.trim().length <= 48 && !isLoading && (
                <div
                  id="drug-probe-listbox"
                  role="listbox"
                  aria-label="Gợi ý hoạt chất từ sách"
                  data-testid="drug-probe-dropdown"
                  className="absolute left-0 right-0 top-[calc(100%+6px)] z-40 bg-white text-slate-900 rounded-xl border border-teal-900/15 shadow-lg overflow-hidden"
                >
                  <div className="px-3.5 py-2 bg-slate-50 border-b border-slate-100 flex items-center justify-between gap-2 text-xs text-slate-600">
                    <span className="font-medium flex items-center gap-1.5">
                      {isProbing ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-[#0F766E]" aria-hidden="true" />
                          <span>Đang dò tên hoạt chất…</span>
                        </>
                      ) : hasExactOrPrefix ? (
                        <span>Dò thấy hoạt chất khớp trong sách</span>
                      ) : liveSuggestions.length > 0 ? (
                        <span className="text-amber-800">
                          Không khớp chính xác · Gợi ý tên gần giống
                        </span>
                      ) : (
                        <span>Không thấy hoạt chất gần giống trong mục lục sách</span>
                      )}
                    </span>
                    {!isProbing && liveSuggestions.length > 0 && (
                      <span className="font-mono tabular-nums text-[11px] text-slate-500 whitespace-nowrap">
                        {liveSuggestions.length} gợi ý
                      </span>
                    )}
                  </div>

                  {liveSuggestions.length > 0 ? (
                    <div className="max-h-72 overflow-y-auto divide-y divide-slate-100">
                      {liveSuggestions.map((item, idx) => {
                        const isActive = idx === highlightedIdx;
                        return (
                          <button
                            key={`${item.name}-${idx}`}
                            type="button"
                            role="option"
                            aria-selected={isActive}
                            onMouseEnter={() => setHighlightedIdx(idx)}
                            onClick={() => lookupActiveIngredient(item.name)}
                            className={`w-full min-h-[46px] px-3.5 py-2.5 text-left flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                              isActive ? 'bg-teal-50/90' : 'hover:bg-teal-50/60'
                            }`}
                          >
                            <div className="min-w-0">
                              <div className="text-sm font-semibold text-slate-900 truncate">
                                {renderHighlightedName(item.displayName, question)}
                              </div>
                              <div className="text-xs text-slate-500 truncate mt-0.5">
                                {item.matchedAlias ? (
                                  <span>{item.matchedAlias}</span>
                                ) : item.matchType === 'fuzzy' ? (
                                  <span>
                                    Tên gần giống · Độ khớp {Math.round(item.similarity * 100)}%
                                  </span>
                                ) : (
                                  <span>Hoạt chất trong sách</span>
                                )}
                              </div>
                            </div>
                            <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#0F766E] whitespace-nowrap shrink-0">
                              <span>Tra liều</span>
                              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    !isProbing && (
                      <div className="px-3.5 py-3 text-xs text-slate-500">
                        Nhấn <span className="font-semibold text-slate-700">Tra thuốc &amp; liều</span> để tìm sâu trong toàn văn tài liệu.
                      </div>
                    )
                  )}
                </div>
              )}
            </div>

            <button
              type="submit"
              disabled={isLoading}
              className="min-h-[48px] h-12 px-6 rounded-xl bg-white text-[#0f3d3e] font-semibold text-sm hover:bg-teal-50 transition-colors cursor-pointer disabled:opacity-70 whitespace-nowrap shrink-0 flex items-center justify-center gap-2"
            >
              <Search className="w-4 h-4" aria-hidden="true" />
              <span>{isLoading ? 'Đang tra cứu…' : 'Tra thuốc & liều'}</span>
            </button>
          </div>

          {validationMessage && (
            <p role="alert" className="text-xs text-amber-200 font-medium">
              {validationMessage}
            </p>
          )}

          {/* Species Filter + Quick Drug Chips */}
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
              <span className="text-xs text-teal-100/85 mr-1">Hoạt chất gợi ý:</span>
              {QUICK_DRUGS.map((drugName) => (
                <button
                  key={drugName}
                  type="button"
                  disabled={isLoading}
                  onClick={() =>
                    void executeLookup(`Liều lượng và thông tin thuốc ${drugName} cho chó và mèo theo sách?`)
                  }
                  className="min-h-[40px] sm:min-h-[34px] px-3 py-1.5 rounded-xl sm:rounded-lg bg-white/14 hover:bg-white/24 text-xs text-white font-medium transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60"
                >
                  {drugName}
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
          suggestions={notFoundSuggestions}
          onSelectSuggestion={(drugName) => lookupActiveIngredient(drugName)}
          onReset={handleReset}
        />
      )}

      {!isLoading && !errorMessage && status === 'found' && (
        <div className="space-y-5">
          {structured?.kind === 'drug' && drugCards.length > 0 && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-bold text-slate-900">
                  Kết quả thuốc theo sách ({drugCards.length})
                </h2>
                <button
                  type="button"
                  onClick={handleReset}
                  className="min-h-[44px] sm:min-h-[32px] px-2 -mr-2 text-xs font-semibold text-[#0F766E] hover:text-[#0f3d3e] cursor-pointer whitespace-nowrap"
                >
                  Xóa kết quả / Tra thuốc khác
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

          {structured?.kind === 'protocol' && protocolCards.length > 0 && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-bold text-slate-900">
                  Kết quả phác đồ theo sách ({protocolCards.length})
                </h2>
                <button
                  type="button"
                  onClick={handleReset}
                  className="text-xs font-medium text-[#0F766E] hover:text-[#0f3d3e] cursor-pointer whitespace-nowrap"
                >
                  Xóa kết quả / Tra thuốc khác
                </button>
              </div>

              <div className="grid grid-cols-1 gap-3">
                {protocolCards.map((p) => (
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

          {(!structured ||
            (structured.kind === 'drug' && drugCards.length === 0) ||
            (structured.kind === 'protocol' && protocolCards.length === 0)) && (
            <FallbackStructuredAnswerCard
              question={lastQuery}
              answer={fallbackAnswer}
              onReset={handleReset}
            />
          )}

          {relatedSuggestions.length > 0 && (
            <section
              aria-label="Hoạt chất tên gần giống hoặc liên quan"
              className="bg-white rounded-xl border border-teal-900/10 shadow-xs p-4 sm:p-5 space-y-2.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-slate-900">
                  Hoạt chất tên gần giống hoặc liên quan trong sách
                </h3>
                <span className="text-xs text-slate-500">Chọn nhanh để đối chiếu</span>
              </div>
              <div className="flex flex-wrap gap-2">
                {relatedSuggestions.map((item) => (
                  <button
                    key={item.name}
                    type="button"
                    disabled={isLoading}
                    onClick={() => lookupActiveIngredient(item.name)}
                    className="min-h-[40px] sm:min-h-[36px] px-3.5 py-1.5 rounded-xl sm:rounded-lg border border-teal-200 bg-teal-50/60 hover:bg-teal-100/80 text-xs font-semibold text-[#0f3d3e] transition-colors cursor-pointer whitespace-nowrap"
                  >
                    {item.displayName}
                  </button>
                ))}
              </div>
            </section>
          )}
        </div>
      )}

      {/* Starter Drug Cards + A-Z Active Ingredient Probe when no active search */}
      {!isLoading && !errorMessage && !status && (
        <div className="space-y-6">
          {availableInitials.length > 0 && (
            <section
              aria-label="Dò nhanh hoạt chất theo chữ cái đầu"
              className="bg-white rounded-xl border border-teal-900/10 shadow-xs p-4 sm:p-5 space-y-3"
              data-testid="drug-az-probe"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm sm:text-base font-bold text-slate-900">
                  Dò hoạt chất theo chữ cái đầu (A–Z)
                </h2>
                <span className="text-xs text-slate-500">
                  Chọn chữ cái đầu để dò tên hoạt chất có trong sách
                </span>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {availableInitials.map((letter) => {
                  const isActive = selectedInitial === letter;
                  return (
                    <button
                      key={letter}
                      type="button"
                      onClick={() => void handleSelectInitial(letter)}
                      className={`min-w-[40px] min-h-[40px] sm:min-w-[36px] sm:min-h-[36px] px-2.5 rounded-lg text-xs font-mono font-bold transition-colors cursor-pointer ${
                        isActive
                          ? 'bg-[#0F766E] text-white'
                          : 'bg-slate-100 hover:bg-teal-50 text-slate-800 hover:text-[#0f3d3e]'
                      }`}
                    >
                      {letter}
                    </button>
                  );
                })}
              </div>

              {selectedInitial && (
                <div className="pt-2 border-t border-slate-100">
                  {isLoadingPrefix ? (
                    <div className="flex items-center gap-2 text-xs text-slate-500 py-2">
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-[#0F766E]" aria-hidden="true" />
                      <span>Đang tải hoạt chất bắt đầu bằng {selectedInitial}…</span>
                    </div>
                  ) : prefixDrugs.length === 0 ? (
                    <p className="text-xs text-slate-500 py-1">
                      Không có hoạt chất nào bắt đầu bằng chữ {selectedInitial}.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-xs text-slate-500">
                        <span>
                          Hoạt chất bắt đầu bằng{' '}
                          <strong className="text-slate-800">{selectedInitial}</strong>
                        </span>
                        <span className="font-mono tabular-nums">{prefixDrugs.length} mục</span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-72 overflow-y-auto pr-0.5">
                        {prefixDrugs.map((item) => (
                          <button
                            key={item.name}
                            type="button"
                            onClick={() => lookupActiveIngredient(item.name)}
                            className="min-h-[44px] px-3 py-2 rounded-lg border border-slate-200/90 hover:border-[#0F766E]/60 hover:bg-teal-50/50 text-left flex items-center justify-between gap-2 transition-colors cursor-pointer"
                          >
                            <div className="min-w-0">
                              <div className="text-xs sm:text-[13px] font-semibold text-slate-900 truncate">
                                {item.displayName}
                              </div>
                              {item.matchedAlias && (
                                <div className="text-[11px] text-slate-500 truncate">
                                  {item.matchedAlias}
                                </div>
                              )}
                            </div>
                            <ArrowRight className="w-3.5 h-3.5 text-[#0F766E] shrink-0" aria-hidden="true" />
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </section>
          )}

          <section aria-label="Thuốc gợi ý từ sách đã nạp" className="space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-bold text-slate-900">
                Hoạt chất gợi ý từ sách đã nạp
              </h2>
              <span className="text-xs text-slate-500">
                Chọn một thẻ để tra chuyên khảo đầy đủ, bảng liều và tính liều theo kg
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
              {STARTER_DRUG_TOPICS.map((drugTopic) => (
                <StarterTopicCard
                  key={drugTopic.title}
                  kind="drug"
                  title={drugTopic.title}
                  meta={drugTopic.meta}
                  description={drugTopic.description}
                  disabled={isLoading}
                  onClick={() => void executeLookup(drugTopic.query)}
                />
              ))}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
