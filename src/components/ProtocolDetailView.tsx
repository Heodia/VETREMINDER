import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Calculator,
  CheckCircle2,
  ClipboardCheck,
  Info,
} from 'lucide-react';
import type { ProtocolResult } from '../types/lookup';
import {
  calculateDoseEstimate,
  formatDoseRange,
  parseWeightBasedDose,
} from '../utils/doseCalculator';

interface ProtocolDetailViewProps {
  protocol: ProtocolResult;
  onBack?: () => void;
}

const RELATION_STYLE_MAP: Record<string, string> = {
  'Dùng cùng nhau': 'bg-teal-50 text-teal-800 border-teal-200',
  'Hoặc/thay thế': 'bg-amber-50 text-amber-800 border-amber-200',
  'Chỉ dùng khi đủ điều kiện': 'bg-orange-50 text-orange-800 border-orange-200',
  'Cần bác sĩ xác định': 'bg-rose-50 text-rose-800 border-rose-200',
  'Theo trình tự': 'bg-sky-50 text-sky-800 border-sky-200',
  'Chăm sóc hỗ trợ': 'bg-emerald-50 text-emerald-800 border-emerald-200',
  'Thủ thuật': 'bg-indigo-50 text-indigo-800 border-indigo-200',
  'Tái khám': 'bg-slate-100 text-slate-700 border-slate-200',
};

export function ProtocolDetailView({ protocol, onBack }: ProtocolDetailViewProps) {
  const parsedSteps = useMemo(
    () =>
      protocol.steps.map((step, index) => ({
        index,
        step,
        parsed: parseWeightBasedDose(step.referenceDoseAndUnit, step.frequencyAndDuration),
      })),
    [protocol.steps]
  );

  const firstCalculableIndex = useMemo(() => {
    const found = parsedSteps.find((s) => s.parsed.calculable);
    return found ? found.index : null;
  }, [parsedSteps]);

  const initialSpecies = useMemo<'dog' | 'cat'>(() => {
    const lower = protocol.species.toLowerCase();
    if (lower.includes('mèo') && !lower.includes('chó')) return 'cat';
    return 'dog';
  }, [protocol.species]);

  const [calcEnabled, setCalcEnabled] = useState(true);
  const [species, setSpecies] = useState<'dog' | 'cat'>(initialSpecies);
  const [weightInput, setWeightInput] = useState<string>('10');
  const [selectedStepIdx, setSelectedStepIdx] = useState<number | null>(firstCalculableIndex);
  const [strengthMode, setStrengthMode] = useState<'none' | 'liquid_mg_ml' | 'tablet_mg'>('none');
  const [strengthInput, setStrengthInput] = useState<string>('');

  const weightNum = parseFloat(weightInput.replace(',', '.'));
  const validWeight = Number.isFinite(weightNum) && weightNum > 0 && weightNum <= 150 ? weightNum : 0;
  const strengthNum = parseFloat(strengthInput.replace(',', '.'));
  const validStrength = Number.isFinite(strengthNum) && strengthNum > 0 ? strengthNum : undefined;

  const selectedParsed =
    selectedStepIdx !== null && parsedSteps[selectedStepIdx]
      ? parsedSteps[selectedStepIdx]
      : null;

  const selectedEstimate =
    calcEnabled && validWeight > 0 && selectedParsed?.parsed.calculable
      ? calculateDoseEstimate(selectedParsed.parsed, validWeight, {
          strengthMode,
          strengthValue: validStrength,
        })
      : null;

  return (
    <div className="space-y-5 min-w-0" data-testid="protocol-detail-view">
      {onBack && (
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 min-h-[48px] px-3 -ml-3 rounded-xl text-sm font-medium text-[#0F766E] hover:text-[#0f3d3e] hover:bg-teal-50/70 transition-colors cursor-pointer whitespace-nowrap"
        >
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          <span>Quay lại danh sách kết quả</span>
        </button>
      )}

      {/* White Header Card — only supported metadata */}
      <section className="bg-white rounded-xl border border-teal-900/10 shadow-xs p-4 sm:p-6">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs font-medium text-slate-600">
          {protocol.species && (
            <span className="text-[#0F766E] font-semibold">Loài: {protocol.species}</span>
          )}
          {protocol.species && protocol.stageOrContext && <span aria-hidden="true">·</span>}
          {protocol.stageOrContext && <span>{protocol.stageOrContext}</span>}
          {(protocol.species || protocol.stageOrContext) && <span aria-hidden="true">·</span>}
          <span className="break-words">{protocol.primarySource}</span>
          {protocol.pageRef && (
            <>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">{protocol.pageRef}</span>
            </>
          )}
        </div>

        <h2 className="mt-2 text-xl sm:text-2xl font-bold text-slate-900 tracking-tight [text-wrap:balance] break-words">
          {protocol.title}
        </h2>

        {protocol.summary && (
          <p className="mt-2.5 text-[15px] text-slate-700 leading-relaxed max-w-4xl break-words">
            {protocol.summary}
          </p>
        )}
      </section>

      {/* Separate Light-Teal Weight-Based Dose Calculator Card */}
      <section
        aria-label="Tính liều tham khảo theo cân nặng"
        className="bg-teal-50/75 rounded-xl border border-teal-200 p-4 sm:p-5"
        data-testid="protocol-dose-calculator"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#0f3d3e]">
            <Calculator className="w-4 h-4 text-[#0F766E] shrink-0" aria-hidden="true" />
            <span>Tính liều tham khảo theo cân nặng (hiển thị ngay trên bảng)</span>
          </div>
          <button
            type="button"
            onClick={() => setCalcEnabled((v) => !v)}
            className="min-h-[44px] sm:min-h-[36px] px-3.5 py-1.5 rounded-xl sm:rounded-lg text-xs font-medium bg-white border border-teal-200 text-[#0f3d3e] hover:bg-teal-100/60 transition-colors cursor-pointer whitespace-nowrap"
          >
            {calcEnabled ? 'Ẩn ước tính trên bảng' : 'Bật ước tính trên bảng'}
          </button>
        </div>

        {calcEnabled && (
          <div className="mt-4 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Loài</label>
                <div className="grid grid-cols-2 gap-1 p-1 bg-white rounded-xl border border-teal-200">
                  <button
                    type="button"
                    onClick={() => setSpecies('dog')}
                    className={`min-h-[40px] sm:min-h-[34px] py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                      species === 'dog'
                        ? 'bg-[#0F766E] text-white'
                        : 'text-slate-700 hover:bg-teal-50'
                    }`}
                  >
                    Chó
                  </button>
                  <button
                    type="button"
                    onClick={() => setSpecies('cat')}
                    className={`min-h-[40px] sm:min-h-[34px] py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                      species === 'cat'
                        ? 'bg-[#0F766E] text-white'
                        : 'text-slate-700 hover:bg-teal-50'
                    }`}
                  >
                    Mèo
                  </button>
                </div>
              </div>

              <div>
                <label htmlFor="proto-weight-kg" className="block text-xs font-medium text-slate-700 mb-1">
                  Cân nặng (kg)
                </label>
                <input
                  id="proto-weight-kg"
                  type="text"
                  inputMode="decimal"
                  pattern="[0-9]*[.,]?[0-9]*"
                  value={weightInput}
                  onChange={(e) => setWeightInput(e.target.value)}
                  placeholder="Ví dụ: 10"
                  className="w-full min-h-[48px] sm:min-h-[40px] px-3 rounded-xl sm:rounded-lg bg-white border border-teal-200 text-base sm:text-sm font-mono tabular-nums text-slate-900 focus:outline-none focus:border-[#0F766E]"
                />
              </div>

              <div>
                <label htmlFor="proto-strength-mode" className="block text-xs font-medium text-slate-700 mb-1">
                  Quy đổi mL / viên (tùy chọn)
                </label>
                <select
                  id="proto-strength-mode"
                  value={strengthMode}
                  onChange={(e) =>
                    setStrengthMode(e.target.value as 'none' | 'liquid_mg_ml' | 'tablet_mg')
                  }
                  className="w-full min-h-[48px] sm:min-h-[40px] px-3 rounded-xl sm:rounded-lg bg-white border border-teal-200 text-sm sm:text-xs text-slate-800 focus:outline-none focus:border-[#0F766E]"
                >
                  <option value="none">Chỉ tính theo mg / μg / mL gốc</option>
                  <option value="liquid_mg_ml">Nhập nồng độ dung dịch (mg/mL)</option>
                  <option value="tablet_mg">Nhập hàm lượng viên (mg/viên)</option>
                </select>
              </div>

              <div>
                <label htmlFor="proto-strength-val" className="block text-xs font-medium text-slate-700 mb-1">
                  {strengthMode === 'liquid_mg_ml'
                    ? 'Nồng độ (mg/mL)'
                    : strengthMode === 'tablet_mg'
                      ? 'Hàm lượng (mg/viên)'
                      : 'Nồng độ / Hàm lượng'}
                </label>
                <input
                  id="proto-strength-val"
                  type="text"
                  inputMode="decimal"
                  pattern="[0-9]*[.,]?[0-9]*"
                  disabled={strengthMode === 'none'}
                  value={strengthInput}
                  onChange={(e) => setStrengthInput(e.target.value)}
                  placeholder={strengthMode === 'none' ? 'Chọn loại quy đổi trước' : 'Nhập số...'}
                  className="w-full min-h-[48px] sm:min-h-[40px] px-3 rounded-xl sm:rounded-lg bg-white border border-teal-200 text-base sm:text-sm font-mono tabular-nums text-slate-900 focus:outline-none focus:border-[#0F766E] disabled:bg-slate-100 disabled:text-slate-400"
                />
              </div>
            </div>

            {selectedParsed && (
              <div className="bg-white/90 rounded-lg border border-teal-200/80 px-4 py-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium text-slate-800">
                    Mục đang chọn tính:{' '}
                    <strong className="text-[#0f3d3e]">{selectedParsed.step.drugOrMethod}</strong>
                  </span>
                  <span className="font-mono tabular-nums text-xs text-slate-600">
                    Liều sách: {selectedParsed.step.referenceDoseAndUnit}
                  </span>
                </div>
                {selectedParsed.parsed.calculable && selectedEstimate ? (
                  <div className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-1 text-xs sm:text-sm text-[#0f3d3e]">
                    <span>
                      Ước tính cho{' '}
                      <strong className="font-mono tabular-nums">{validWeight} kg</strong> ({species === 'dog' ? 'Chó' : 'Mèo'}):{' '}
                      <strong className="font-mono tabular-nums text-base">
                        {formatDoseRange(
                          selectedEstimate.singleMin,
                          selectedEstimate.singleMax,
                          selectedEstimate.unit
                        )}
                      </strong>
                      {selectedParsed.parsed.isContinuousRate ? ' (tốc độ truyền liên tục)' : ' / lần'}
                    </span>
                    {selectedEstimate.convertedMin !== undefined &&
                      selectedEstimate.convertedMax !== undefined &&
                      selectedEstimate.convertedUnit && (
                        <span>
                          Quy đổi:{' '}
                          <strong className="font-mono tabular-nums">
                            {formatDoseRange(
                              selectedEstimate.convertedMin,
                              selectedEstimate.convertedMax,
                              selectedEstimate.convertedUnit
                            )}
                          </strong>
                        </span>
                      )}
                  </div>
                ) : (
                  <p className="mt-1.5 text-xs text-amber-800">
                    {selectedParsed.parsed.reasonIfNotCalculable ||
                      'Sách không cung cấp liều định lượng theo kg cho mục này.'}
                  </p>
                )}
              </div>
            )}

            <p className="text-xs text-slate-600 leading-relaxed">
              Lưu ý: Đây chỉ là ước tính quy đổi từ liều tham khảo trong sách, không phải y lệnh hay chỉ định cho ca bệnh cụ thể.
            </p>
          </div>
        )}
      </section>

      {/* Protocol Steps: 8-column Table on Desktop */}
      <section className="bg-white rounded-xl border border-teal-900/10 shadow-xs overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-3">
          <h3 className="text-base font-bold text-slate-900">
            Bảng các bước / phương án điều trị theo sách
          </h3>
          <span className="text-xs font-mono tabular-nums text-slate-500">
            {protocol.steps.length} mục
          </span>
        </div>

        {/* Desktop Table */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left border-collapse text-[13px]">
            <thead>
              <tr className="bg-slate-50/90 border-b border-slate-200 text-slate-700 font-semibold">
                <th className="py-3 px-3.5 w-[13%]">Thứ tự / Giai đoạn</th>
                <th className="py-3 px-3.5 w-[14%]">Mục đích &amp; Điều kiện</th>
                <th className="py-3 px-3.5 w-[14%]">Thuốc / Phương án</th>
                <th className="py-3 px-3.5 w-[13%]">Liều tham khảo &amp; ĐV</th>
                <th className="py-3 px-3.5 w-[9%]">Đường dùng</th>
                <th className="py-3 px-3.5 w-[12%]">Khoảng cách &amp; Thời lượng</th>
                <th className="py-3 px-3.5 w-[14%]">Theo dõi, lưu ý</th>
                <th className="py-3 px-3.5 w-[11%]">Nguồn &amp; Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 align-top">
              {parsedSteps.map(({ index, step, parsed }) => {
                const rowEst =
                  calcEnabled && validWeight > 0 && parsed.calculable
                    ? calculateDoseEstimate(parsed, validWeight, {
                        strengthMode: selectedStepIdx === index ? strengthMode : 'none',
                        strengthValue: selectedStepIdx === index ? validStrength : undefined,
                      })
                    : null;
                const isSelected = selectedStepIdx === index;

                return (
                  <tr
                    key={index}
                    className={`transition-colors ${
                      isSelected ? 'bg-teal-50/45' : 'hover:bg-slate-50/60'
                    }`}
                  >
                    <td className="py-3 px-3.5 text-slate-900 font-medium">
                      <div>{step.orderOrStage}</div>
                      {step.relationTag && (
                        <span
                          className={`inline-block mt-1.5 px-2 py-0.5 rounded-md border text-[11px] font-medium ${
                            RELATION_STYLE_MAP[step.relationTag] ||
                            'bg-slate-100 text-slate-700 border-slate-200'
                          }`}
                        >
                          {step.relationTag}
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-3.5 text-slate-700 leading-relaxed">
                      {step.purposeAndCondition}
                    </td>
                    <td className="py-3 px-3.5 text-slate-900 font-semibold leading-relaxed">
                      {step.drugOrMethod}
                    </td>
                    <td className="py-3 px-3.5 font-mono tabular-nums text-slate-900">
                      <div>{step.referenceDoseAndUnit}</div>
                      {rowEst && (
                        <div className="mt-1.5 px-2 py-1 rounded bg-teal-50 border border-teal-200 text-[11.5px] text-[#0f3d3e] font-medium">
                          ≈ {formatDoseRange(rowEst.singleMin, rowEst.singleMax, rowEst.unit)}
                          {rowEst.convertedMin !== undefined &&
                            rowEst.convertedMax !== undefined &&
                            rowEst.convertedUnit && (
                              <div className="mt-0.5">
                                ({formatDoseRange(rowEst.convertedMin, rowEst.convertedMax, rowEst.convertedUnit)})
                              </div>
                            )}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-3.5 text-slate-700">{step.route}</td>
                    <td className="py-3 px-3.5 font-mono tabular-nums text-slate-700">
                      {step.frequencyAndDuration}
                    </td>
                    <td className="py-3 px-3.5 text-slate-700 leading-relaxed">
                      {step.monitoringAndNotes}
                    </td>
                    <td className="py-3 px-3.5 text-xs text-slate-600 space-y-2">
                      <div>{step.sourceRef}</div>
                      {parsed.calculable && (
                        <button
                          type="button"
                          onClick={() => {
                            setCalcEnabled(true);
                            setSelectedStepIdx(index);
                          }}
                          className={`px-2.5 py-1 rounded-md text-[11px] font-medium border transition-colors cursor-pointer whitespace-nowrap ${
                            isSelected
                              ? 'bg-[#0F766E] text-white border-[#0F766E]'
                              : 'bg-white text-[#0F766E] border-teal-200 hover:bg-teal-50'
                          }`}
                        >
                          {isSelected ? 'Đang tính liều' : 'Tính liều'}
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Mobile Stacked Cards */}
        <div className="md:hidden divide-y divide-slate-200">
          {parsedSteps.map(({ index, step, parsed }) => {
            const rowEst =
              calcEnabled && validWeight > 0 && parsed.calculable
                ? calculateDoseEstimate(parsed, validWeight, {
                    strengthMode: selectedStepIdx === index ? strengthMode : 'none',
                    strengthValue: selectedStepIdx === index ? validStrength : undefined,
                  })
                : null;
            const isSelected = selectedStepIdx === index;

            return (
              <div key={index} className={`p-4 space-y-2.5 ${isSelected ? 'bg-teal-50/40' : ''}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#0F766E]">{step.orderOrStage}</span>
                  {step.relationTag && (
                    <span
                      className={`px-2 py-0.5 rounded-md border text-[11px] font-medium ${
                        RELATION_STYLE_MAP[step.relationTag] ||
                        'bg-slate-100 text-slate-700 border-slate-200'
                      }`}
                    >
                      {step.relationTag}
                    </span>
                  )}
                </div>

                <div className="text-sm font-bold text-slate-900">{step.drugOrMethod}</div>
                <p className="text-xs text-slate-600 leading-relaxed">{step.purposeAndCondition}</p>

                <div className="grid grid-cols-2 gap-2 pt-1 text-xs">
                  <div>
                    <span className="text-slate-500 block">Liều tham khảo</span>
                    <span className="font-mono tabular-nums font-medium text-slate-900">
                      {step.referenceDoseAndUnit}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Đường dùng</span>
                    <span className="text-slate-800">{step.route}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Khoảng cách / Thời lượng</span>
                    <span className="font-mono tabular-nums text-slate-800">
                      {step.frequencyAndDuration}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Nguồn</span>
                    <span className="text-slate-700">{step.sourceRef}</span>
                  </div>
                </div>

                {rowEst && (
                  <div className="px-3 py-2 rounded-lg bg-teal-50 border border-teal-200 text-xs text-[#0f3d3e] font-medium">
                    Ước tính ({validWeight} kg):{' '}
                    <span className="font-mono tabular-nums font-semibold">
                      {formatDoseRange(rowEst.singleMin, rowEst.singleMax, rowEst.unit)}
                    </span>
                    {rowEst.convertedMin !== undefined &&
                      rowEst.convertedMax !== undefined &&
                      rowEst.convertedUnit && (
                        <span>
                          {' '}
                          (
                          {formatDoseRange(
                            rowEst.convertedMin,
                            rowEst.convertedMax,
                            rowEst.convertedUnit
                          )}
                          )
                        </span>
                      )}
                  </div>
                )}

                {step.monitoringAndNotes && step.monitoringAndNotes !== '—' && (
                  <div className="text-xs text-slate-700 bg-slate-50 rounded-lg p-2.5">
                    <span className="font-medium text-slate-800">Theo dõi, lưu ý: </span>
                    {step.monitoringAndNotes}
                  </div>
                )}

                {parsed.calculable && (
                  <button
                    type="button"
                    onClick={() => {
                      setCalcEnabled(true);
                      setSelectedStepIdx(index);
                    }}
                    className={`min-h-[44px] px-3.5 py-2 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-[#0F766E] text-white border-[#0F766E]'
                        : 'bg-white text-[#0F766E] border-teal-200'
                    }`}
                  >
                    {isSelected ? 'Đang chọn tính liều' : 'Chọn tính liều mục này'}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Monitoring & Notes Card */}
      {protocol.monitoringNotes.length > 0 && (
        <section className="bg-white rounded-xl border border-teal-900/10 shadow-xs p-5">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900 mb-3">
            <ClipboardCheck className="w-4 h-4 text-[#0F766E]" aria-hidden="true" />
            <span>Theo dõi &amp; Lưu ý quan trọng từ sách</span>
          </div>
          <ul className="space-y-2 text-sm text-slate-700 leading-relaxed list-disc pl-5 marker:text-[#0F766E]">
            {protocol.monitoringNotes.map((note, idx) => (
              <li key={idx}>{note}</li>
            ))}
          </ul>
        </section>
      )}

      {/* Source Citation Box */}
      <section className="bg-slate-50 rounded-xl border border-slate-200 p-4 sm:p-5">
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-800 mb-2">
          <BookOpen className="w-4 h-4 text-[#0F766E]" aria-hidden="true" />
          <span>Nguồn trích dẫn từ sách/tài liệu đã nạp</span>
        </div>
        <ul className="space-y-1 text-xs sm:text-[13px] text-slate-700">
          {protocol.citations.map((cite, idx) => (
            <li key={idx} className="flex items-start gap-2">
              <CheckCircle2 className="w-3.5 h-3.5 text-[#0F766E] shrink-0 mt-0.5" aria-hidden="true" />
              <span>{cite}</span>
            </li>
          ))}
        </ul>
        <div className="mt-3 pt-2.5 border-t border-slate-200/80 flex items-start gap-2 text-[11.5px] text-slate-500">
          <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
          <span>
            Chỉ hiển thị các trường có dữ liệu trong sách đã nạp; các trường phân loại/mã quy trình không có trong sách được ẩn để tránh suy đoán.
          </span>
        </div>
      </section>
    </div>
  );
}
