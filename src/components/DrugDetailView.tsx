import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  Calculator,
  CheckCircle2,
  Info,
} from 'lucide-react';
import type { DrugResult } from '../types/lookup';
import {
  calculateDoseEstimate,
  formatDoseRange,
  parseWeightBasedDose,
} from '../utils/doseCalculator';

interface DrugDetailViewProps {
  drug: DrugResult;
  onBack?: () => void;
}

export function DrugDetailView({ drug, onBack }: DrugDetailViewProps) {
  const parsedDoses = useMemo(
    () =>
      drug.doses.map((row, index) => ({
        index,
        row,
        parsed: parseWeightBasedDose(row.doseAndUnit, row.frequencyAndDuration),
      })),
    [drug.doses]
  );

  const firstCalculableIndex = useMemo(() => {
    const found = parsedDoses.find((d) => d.parsed.calculable);
    return found ? found.index : 0;
  }, [parsedDoses]);

  const [species, setSpecies] = useState<'dog' | 'cat'>(() => {
    const firstRow = drug.doses[firstCalculableIndex];
    if (firstRow && /mèo|cat/i.test(firstRow.species) && !/chó|dog/i.test(firstRow.species)) {
      return 'cat';
    }
    return 'dog';
  });

  const [weightInput, setWeightInput] = useState<string>('10');
  const [selectedDoseIdx, setSelectedDoseIdx] = useState<number>(firstCalculableIndex);
  const [strengthMode, setStrengthMode] = useState<'none' | 'liquid_mg_ml' | 'tablet_mg'>('none');
  const [strengthInput, setStrengthInput] = useState<string>('');

  const activeDoseItem = parsedDoses[selectedDoseIdx] ?? parsedDoses[0] ?? null;

  const weightNum = parseFloat(weightInput.replace(',', '.'));
  const validWeight = Number.isFinite(weightNum) && weightNum > 0 && weightNum <= 150 ? weightNum : 0;
  const strengthNum = parseFloat(strengthInput.replace(',', '.'));
  const validStrength = Number.isFinite(strengthNum) && strengthNum > 0 ? strengthNum : undefined;

  const estimate =
    activeDoseItem?.parsed.calculable && validWeight > 0
      ? calculateDoseEstimate(activeDoseItem.parsed, validWeight, {
          strengthMode,
          strengthValue: validStrength,
        })
      : null;

  const monographSections: Array<{ title: string; body?: string; isWarning?: boolean }> = [
    { title: 'Dạng bào chế', body: drug.formulations },
    { title: 'Cơ chế tác dụng', body: drug.action },
    { title: 'Chỉ định lâm sàng', body: drug.clinicalUse },
    { title: 'Chống chỉ định', body: drug.contraindications, isWarning: true },
    { title: 'Tác dụng không mong muốn', body: drug.adverseReactions },
    { title: 'Tương tác thuốc', body: drug.drugInteractions },
    { title: 'An toàn và bảo quản', body: drug.safetyAndHandling },
  ];

  return (
    <div className="space-y-5 min-w-0" data-testid="drug-detail-view">
      {onBack && (
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 min-h-[48px] px-3 -ml-3 rounded-xl text-sm font-medium text-[#0F766E] hover:text-[#0f3d3e] hover:bg-teal-50/70 transition-colors cursor-pointer whitespace-nowrap"
        >
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          <span>Quay lại danh sách thuốc</span>
        </button>
      )}

      {/* White Header Card */}
      <section className="bg-white rounded-xl border border-teal-900/10 shadow-xs p-4 sm:p-6">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs font-medium text-slate-600">
          {drug.pharmacologicalGroup && (
            <>
              <span className="text-[#0F766E] font-semibold">{drug.pharmacologicalGroup}</span>
              <span aria-hidden="true">·</span>
            </>
          )}
          <span className="break-words">{drug.primarySource}</span>
          {drug.pageRef && (
            <>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">{drug.pageRef}</span>
            </>
          )}
        </div>

        <h2 className="mt-2 text-xl sm:text-2xl font-bold text-slate-900 tracking-tight [text-wrap:balance] break-words">
          {drug.name}
        </h2>

        {(drug.dogDoseSummary || drug.catDoseSummary) && (
          <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
            {drug.dogDoseSummary && (
              <div className="rounded-lg bg-slate-50 border border-slate-200/80 px-3.5 py-2.5">
                <div className="text-xs font-semibold text-slate-600">Tóm tắt liều Chó</div>
                <div className="mt-1 text-sm font-mono tabular-nums text-slate-900 break-words">
                  {drug.dogDoseSummary}
                </div>
              </div>
            )}
            {drug.catDoseSummary && (
              <div className="rounded-lg bg-slate-50 border border-slate-200/80 px-3.5 py-2.5">
                <div className="text-xs font-semibold text-slate-600">Tóm tắt liều Mèo</div>
                <div className="mt-1 text-sm font-mono tabular-nums text-slate-900 break-words">
                  {drug.catDoseSummary}
                </div>
              </div>
            )}
          </div>
        )}

        {drug.safetyWarning && (
          <div
            role="note"
            className="mt-4 rounded-xl bg-amber-50 border border-amber-200 px-3.5 sm:px-4 py-3 flex items-start gap-2.5 text-sm text-amber-950"
          >
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
            <div className="min-w-0 break-words">
              <span className="font-semibold">Cảnh báo an toàn từ sách: </span>
              <span>{drug.safetyWarning}</span>
            </div>
          </div>
        )}
      </section>

      {/* Compact "Tính liều theo kg (Chó / Mèo)" Card */}
      <section
        aria-label="Tính liều theo kg (Chó / Mèo)"
        className="bg-teal-50/75 rounded-xl border border-teal-200 p-4 sm:p-5"
        data-testid="drug-dose-calculator"
      >
        <div className="flex items-center gap-2 text-sm font-semibold text-[#0f3d3e]">
          <Calculator className="w-4 h-4 text-[#0F766E] shrink-0" aria-hidden="true" />
          <span>Tính liều theo kg (Chó / Mèo)</span>
        </div>

        {parsedDoses.length === 0 ? (
          <p className="mt-2 text-xs text-slate-600">
            Đoạn sách trích xuất chưa có dòng liều lượng chi tiết để tính quy đổi theo kg.
          </p>
        ) : (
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
                <label htmlFor="drug-weight-kg" className="block text-xs font-medium text-slate-700 mb-1">
                  Cân nặng (kg)
                </label>
                <input
                  id="drug-weight-kg"
                  type="text"
                  inputMode="decimal"
                  pattern="[0-9]*[.,]?[0-9]*"
                  value={weightInput}
                  onChange={(e) => setWeightInput(e.target.value)}
                  placeholder="Ví dụ: 10"
                  className="w-full min-h-[48px] sm:min-h-[40px] px-3 rounded-xl sm:rounded-lg bg-white border border-teal-200 text-base sm:text-sm font-mono tabular-nums text-slate-900 focus:outline-none focus:border-[#0F766E]"
                />
              </div>

              <div className="sm:col-span-2">
                <label htmlFor="drug-dose-select" className="block text-xs font-medium text-slate-700 mb-1">
                  Mức liều chọn từ sách
                </label>
                <select
                  id="drug-dose-select"
                  value={selectedDoseIdx}
                  onChange={(e) => setSelectedDoseIdx(Number(e.target.value))}
                  className="w-full min-h-[48px] sm:min-h-[40px] px-3 rounded-xl sm:rounded-lg bg-white border border-teal-200 text-sm sm:text-xs text-slate-800 focus:outline-none focus:border-[#0F766E]"
                >
                  {parsedDoses.map(({ index, row }) => (
                    <option key={index} value={index}>
                      {row.species} · {row.route}: {row.doseAndUnit}{' '}
                      {row.frequencyAndDuration && row.frequencyAndDuration !== '—'
                        ? `(${row.frequencyAndDuration})`
                        : ''}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="drug-strength-mode" className="block text-xs font-medium text-slate-700 mb-1">
                  Dạng nồng độ/hàm lượng để quy đổi mL hoặc viên (nếu cần)
                </label>
                <select
                  id="drug-strength-mode"
                  value={strengthMode}
                  onChange={(e) =>
                    setStrengthMode(e.target.value as 'none' | 'liquid_mg_ml' | 'tablet_mg')
                  }
                  className="w-full min-h-[48px] sm:min-h-[40px] px-3 rounded-xl sm:rounded-lg bg-white border border-teal-200 text-sm sm:text-xs text-slate-800 focus:outline-none focus:border-[#0F766E]"
                >
                  <option value="none">Không quy đổi mL / viên</option>
                  <option value="liquid_mg_ml">Dung dịch / hỗn dịch (nhập mg/mL)</option>
                  <option value="tablet_mg">Viên nén (nhập mg/viên)</option>
                </select>
              </div>

              <div>
                <label htmlFor="drug-strength-val" className="block text-xs font-medium text-slate-700 mb-1">
                  {strengthMode === 'liquid_mg_ml'
                    ? 'Nồng độ thực tế (mg/mL)'
                    : strengthMode === 'tablet_mg'
                      ? 'Hàm lượng viên thực tế (mg/viên)'
                      : 'Giá trị nồng độ / hàm lượng'}
                </label>
                <input
                  id="drug-strength-val"
                  type="text"
                  inputMode="decimal"
                  pattern="[0-9]*[.,]?[0-9]*"
                  disabled={strengthMode === 'none'}
                  value={strengthInput}
                  onChange={(e) => setStrengthInput(e.target.value)}
                  placeholder={
                    strengthMode === 'none'
                      ? 'Chọn loại chế phẩm ở ô bên cạnh'
                      : 'Ví dụ: 50 hoặc 150 hoặc 250'
                  }
                  className="w-full min-h-[48px] sm:min-h-[40px] px-3 rounded-xl sm:rounded-lg bg-white border border-teal-200 text-base sm:text-sm font-mono tabular-nums text-slate-900 focus:outline-none focus:border-[#0F766E] disabled:bg-slate-100 disabled:text-slate-400"
                />
              </div>
            </div>

            {activeDoseItem && (
              <div className="bg-white/95 rounded-lg border border-teal-200/90 p-4">
                {activeDoseItem.parsed.calculable && estimate ? (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
                    <div>
                      <span className="text-xs text-slate-500 block">
                        {activeDoseItem.parsed.isContinuousRate
                          ? 'Tốc độ truyền theo cân nặng'
                          : 'Liều 1 lần ước tính'}
                      </span>
                      <span className="font-mono tabular-nums font-bold text-base text-[#0f3d3e]">
                        {formatDoseRange(estimate.singleMin, estimate.singleMax, estimate.unit)}
                      </span>
                    </div>

                    <div>
                      <span className="text-xs text-slate-500 block">Tổng liều 24 giờ (nếu sách ghi nhịp)</span>
                      <span className="font-mono tabular-nums font-semibold text-slate-900">
                        {estimate.dailyMin !== undefined && estimate.dailyMax !== undefined
                          ? `${formatDoseRange(estimate.dailyMin, estimate.dailyMax, estimate.unit)} (${activeDoseItem.parsed.frequencyLabel || ''})`
                          : 'Không đủ dữ liệu nhịp/24h'}
                      </span>
                    </div>

                    <div>
                      <span className="text-xs text-slate-500 block">Quy đổi mL / viên</span>
                      <span className="font-mono tabular-nums font-semibold text-slate-900">
                        {estimate.convertedMin !== undefined &&
                        estimate.convertedMax !== undefined &&
                        estimate.convertedUnit
                          ? `${formatDoseRange(estimate.convertedMin, estimate.convertedMax, estimate.convertedUnit)} / lần`
                          : strengthMode === 'none'
                            ? 'Nhập nồng độ/hàm lượng để quy đổi'
                            : 'Chưa đủ nồng độ/hàm lượng hợp lệ'}
                      </span>
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-amber-800">
                    {activeDoseItem.parsed.reasonIfNotCalculable ||
                      'Dòng liều này không có định lượng theo kg nên không thể quy đổi tự động.'}
                  </p>
                )}
              </div>
            )}

            <p className="text-xs text-slate-600 leading-relaxed">
              Đây chỉ là ước tính quy đổi từ liều tham khảo trong sách cho {species === 'dog' ? 'Chó' : 'Mèo'}, không phải y lệnh cho ca bệnh cụ thể.
            </p>
          </div>
        )}
      </section>

      {/* Doses by Species/Route Table */}
      {drug.doses.length > 0 && (
        <section className="bg-white rounded-xl border border-teal-900/10 shadow-xs overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-3">
            <h3 className="text-base font-bold text-slate-900">Liều lượng theo loài/đường dùng</h3>
            <span className="text-xs font-mono tabular-nums text-slate-500">
              {drug.doses.length} mục
            </span>
          </div>

          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left border-collapse text-[13px]">
              <thead>
                <tr className="bg-slate-50/90 border-b border-slate-200 text-slate-700 font-semibold">
                  <th className="py-3 px-4 w-[14%]">Loài</th>
                  <th className="py-3 px-4 w-[14%]">Đường dùng</th>
                  <th className="py-3 px-4 w-[20%]">Liều tham khảo &amp; ĐV</th>
                  <th className="py-3 px-4 w-[18%]">Tần suất / Thời lượng</th>
                  <th className="py-3 px-4 w-[22%]">Ghi chú</th>
                  <th className="py-3 px-4 w-[12%]">Nguồn</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 align-top">
                {parsedDoses.map(({ index, row, parsed }) => (
                  <tr
                    key={index}
                    className={`transition-colors ${
                      selectedDoseIdx === index ? 'bg-teal-50/45' : 'hover:bg-slate-50/60'
                    }`}
                  >
                    <td className="py-3 px-4 font-semibold text-slate-900">{row.species}</td>
                    <td className="py-3 px-4 text-slate-700">{row.route}</td>
                    <td className="py-3 px-4 font-mono tabular-nums font-medium text-slate-900">
                      {row.doseAndUnit}
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-slate-700">
                      {row.frequencyAndDuration}
                    </td>
                    <td className="py-3 px-4 text-slate-700 leading-relaxed">{row.notes}</td>
                    <td className="py-3 px-4 text-xs text-slate-600 space-y-1.5">
                      <div>{row.sourceRef}</div>
                      {parsed.calculable && (
                        <button
                          type="button"
                          onClick={() => setSelectedDoseIdx(index)}
                          className={`px-2 py-1 rounded text-[11px] font-medium border transition-colors cursor-pointer whitespace-nowrap ${
                            selectedDoseIdx === index
                              ? 'bg-[#0F766E] text-white border-[#0F766E]'
                              : 'bg-white text-[#0F766E] border-teal-200 hover:bg-teal-50'
                          }`}
                        >
                          {selectedDoseIdx === index ? 'Đang chọn tính' : 'Tính liều'}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="md:hidden divide-y divide-slate-200">
            {parsedDoses.map(({ index, row, parsed }) => {
              const isSelected = selectedDoseIdx === index;
              return (
                <div key={index} className={`p-4 space-y-2 ${isSelected ? 'bg-teal-50/40' : ''}`}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold text-slate-900">{row.species}</span>
                    <span className="text-xs font-medium text-[#0F766E] text-right">{row.route}</span>
                  </div>
                  <div className="text-sm font-mono tabular-nums font-semibold text-slate-900 break-words">
                    {row.doseAndUnit}{' '}
                    {row.frequencyAndDuration && row.frequencyAndDuration !== '—'
                      ? `· ${row.frequencyAndDuration}`
                      : ''}
                  </div>
                  {row.notes && row.notes !== '—' && (
                    <p className="text-xs text-slate-700 leading-relaxed break-words">{row.notes}</p>
                  )}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <span className="text-[11px] text-slate-500 break-words">{row.sourceRef}</span>
                    {parsed.calculable && (
                      <button
                        type="button"
                        onClick={() => setSelectedDoseIdx(index)}
                        className={`min-h-[44px] px-3.5 py-2 rounded-xl text-xs font-semibold border transition-colors cursor-pointer whitespace-nowrap ${
                          isSelected
                            ? 'bg-[#0F766E] text-white border-[#0F766E]'
                            : 'bg-teal-50 text-[#0F766E] border-teal-200'
                        }`}
                      >
                        {isSelected ? 'Đang chọn tính liều' : 'Chọn tính liều'}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Monograph Sections — strictly only sections with book content */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {monographSections
          .filter((sec) => Boolean(sec.body && sec.body.trim()))
          .map((sec) => (
            <section
              key={sec.title}
              className={`rounded-xl border p-4 sm:p-5 shadow-xs min-w-0 ${
                sec.isWarning
                  ? 'bg-amber-50/50 border-amber-200'
                  : 'bg-white border-teal-900/10'
              }`}
            >
              <h3 className="text-sm font-bold text-slate-900">{sec.title}</h3>
              <p className="mt-2 text-sm text-slate-700 leading-relaxed whitespace-pre-line break-words">
                {sec.body}
              </p>
            </section>
          ))}
      </div>

      {/* Source Citation Box */}
      <section className="bg-slate-50 rounded-xl border border-slate-200 p-4 sm:p-5">
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-800 mb-2">
          <BookOpen className="w-4 h-4 text-[#0F766E] shrink-0" aria-hidden="true" />
          <span>Nguồn sách &amp; trang tham chiếu</span>
        </div>
        <ul className="space-y-1 text-xs sm:text-[13px] text-slate-700">
          {drug.citations.map((cite, idx) => (
            <li key={idx} className="flex items-start gap-2 min-w-0">
              <CheckCircle2 className="w-3.5 h-3.5 text-[#0F766E] shrink-0 mt-0.5" aria-hidden="true" />
              <span className="break-words">{cite}</span>
            </li>
          ))}
        </ul>
        <div className="mt-3 pt-2.5 border-t border-slate-200/80 flex items-start gap-2 text-[11.5px] text-slate-500">
          <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
          <span>
            Chỉ hiển thị các mục chuyên khảo có trong đoạn sách đã nạp; không bổ sung thông tin ngoài sách và không hỗ trợ tải/mở tệp PDF gốc.
          </span>
        </div>
      </section>
    </div>
  );
}
