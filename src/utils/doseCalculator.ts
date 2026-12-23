export interface ParsedWeightDose {
  calculable: boolean;
  reasonIfNotCalculable?: string;
  minPerKg: number;
  maxPerKg: number;
  unit: 'mg' | 'μg' | 'ml' | 'g' | 'IU';
  isContinuousRate: boolean;
  rateTimeUnit?: string;
  freqMinPerDay?: number;
  freqMaxPerDay?: number;
  frequencyLabel?: string;
}

export interface DoseEstimate {
  singleMin: number;
  singleMax: number;
  unit: string;
  dailyMin?: number;
  dailyMax?: number;
  convertedMin?: number;
  convertedMax?: number;
  convertedUnit?: 'mL' | 'viên';
}

function normalizeUnit(raw: string): ParsedWeightDose['unit'] | null {
  const lower = raw.trim().toLowerCase();
  if (lower === 'mg') return 'mg';
  if (lower === 'g' || lower === 'gram') return 'g';
  if (lower === 'ml') return 'ml';
  if (lower === 'iu' || lower === 'u') return 'IU';
  if (lower === 'ug' || lower === 'mcg' || lower === 'μg' || lower === 'µg') return 'μg';
  return null;
}

export function parseFrequencyPerDay(
  frequencyText: string
): { minPerDay: number; maxPerDay: number; label: string } | null {
  const text = (frequencyText || '').trim();
  if (!text) return null;

  // Match q8-12h, q6–8h, q24h, mỗi 8-12 giờ, mỗi 24 giờ
  const qRange = text.match(/\bq\s*(\d+(?:\.\d+)?)\s*[–-]\s*(\d+(?:\.\d+)?)\s*h\b/i)
    ?? text.match(/mỗi\s*(\d+(?:\.\d+)?)\s*[–-]\s*(\d+(?:\.\d+)?)\s*(?:giờ|h)\b/i);
  if (qRange) {
    const hLow = parseFloat(qRange[1]);
    const hHigh = parseFloat(qRange[2]);
    if (hLow > 0 && hHigh >= hLow) {
      return {
        minPerDay: Math.round((24 / hHigh) * 100) / 100,
        maxPerDay: Math.round((24 / hLow) * 100) / 100,
        label: `q${hLow}–${hHigh}h`,
      };
    }
  }

  const qSingle = text.match(/\bq\s*(\d+(?:\.\d+)?)\s*h\b/i)
    ?? text.match(/mỗi\s*(\d+(?:\.\d+)?)\s*(?:giờ|h)\b/i);
  if (qSingle) {
    const h = parseFloat(qSingle[1]);
    if (h > 0) {
      const times = Math.round((24 / h) * 100) / 100;
      return { minPerDay: times, maxPerDay: times, label: `q${h}h` };
    }
  }

  if (/\b(?:sid|once daily|1 lần\/ngày|một lần mỗi ngày)\b/i.test(text)) {
    return { minPerDay: 1, maxPerDay: 1, label: '1 lần/ngày' };
  }
  if (/\b(?:bid|twice daily|2 lần\/ngày)\b/i.test(text)) {
    return { minPerDay: 2, maxPerDay: 2, label: '2 lần/ngày' };
  }
  if (/\b(?:tid|3 lần\/ngày)\b/i.test(text)) {
    return { minPerDay: 3, maxPerDay: 3, label: '3 lần/ngày' };
  }

  return null;
}

export function parseWeightBasedDose(
  doseText: string,
  frequencyText = ''
): ParsedWeightDose {
  const combined = `${doseText || ''} ${frequencyText || ''}`.trim();
  if (!combined) {
    return {
      calculable: false,
      reasonIfNotCalculable: 'Sách không ghi liều định lượng theo kg cho mục này.',
      minPerKg: 0,
      maxPerKg: 0,
      unit: 'mg',
      isContinuousRate: false,
    };
  }

  if (/\bm\s*[²2]\b/i.test(doseText)) {
    return {
      calculable: false,
      reasonIfNotCalculable: 'Liều tính theo diện tích cơ thể (m²), không quy đổi trực tiếp theo kg.',
      minPerKg: 0,
      maxPerKg: 0,
      unit: 'mg',
      isContinuousRate: false,
    };
  }

  // Match e.g. "10–40 μg/kg/phút", "7 mg/kg", "0.1–0.5mg/kg", "90 mL/kg"
  const match = doseText.match(
    /(\d+(?:[.,]\d+)?)(?:\s*[–-]\s*(\d+(?:[.,]\d+)?))?\s*(mg|g|ml|iu|ug|mcg|μg|µg)\s*\/\s*kg(?:\s*\/\s*(phút|min|giờ|hr|h|ngày|day))?/i
  );

  if (!match) {
    return {
      calculable: false,
      reasonIfNotCalculable: 'Không có giá trị định lượng theo mg/kg hoặc mL/kg trong dòng này.',
      minPerKg: 0,
      maxPerKg: 0,
      unit: 'mg',
      isContinuousRate: false,
    };
  }

  const minVal = parseFloat(match[1].replace(',', '.'));
  const maxVal = match[2] ? parseFloat(match[2].replace(',', '.')) : minVal;
  const unit = normalizeUnit(match[3]);

  if (!unit || Number.isNaN(minVal) || Number.isNaN(maxVal) || minVal <= 0) {
    return {
      calculable: false,
      reasonIfNotCalculable: 'Đơn vị liều không đủ dữ liệu để quy đổi theo kg.',
      minPerKg: 0,
      maxPerKg: 0,
      unit: 'mg',
      isContinuousRate: false,
    };
  }

  const rateUnit = match[4]?.toLowerCase();
  const isContinuousRate = Boolean(rateUnit && rateUnit !== 'ngày' && rateUnit !== 'day');
  const freq = parseFrequencyPerDay(`${doseText} ${frequencyText}`);

  return {
    calculable: true,
    minPerKg: minVal,
    maxPerKg: Math.max(minVal, maxVal),
    unit,
    isContinuousRate,
    rateTimeUnit: rateUnit,
    freqMinPerDay: isContinuousRate ? undefined : freq?.minPerDay,
    freqMaxPerDay: isContinuousRate ? undefined : freq?.maxPerDay,
    frequencyLabel: freq?.label,
  };
}

export function calculateDoseEstimate(
  parsed: ParsedWeightDose,
  weightKg: number,
  options?: {
    strengthMode?: 'none' | 'liquid_mg_ml' | 'tablet_mg';
    strengthValue?: number;
  }
): DoseEstimate | null {
  if (!parsed.calculable || !Number.isFinite(weightKg) || weightKg <= 0) {
    return null;
  }

  const singleMin = parsed.minPerKg * weightKg;
  const singleMax = parsed.maxPerKg * weightKg;

  let dailyMin: number | undefined;
  let dailyMax: number | undefined;
  if (!parsed.isContinuousRate && parsed.freqMinPerDay && parsed.freqMaxPerDay) {
    dailyMin = singleMin * parsed.freqMinPerDay;
    dailyMax = singleMax * parsed.freqMaxPerDay;
  }

  let convertedMin: number | undefined;
  let convertedMax: number | undefined;
  let convertedUnit: 'mL' | 'viên' | undefined;

  const strengthVal = options?.strengthValue;
  const strengthMode = options?.strengthMode ?? 'none';

  // Only convert to mL or tablets for non-continuous doses when dose is mass (mg/μg/g) and user supplied valid strength
  if (
    !parsed.isContinuousRate &&
    strengthMode !== 'none' &&
    typeof strengthVal === 'number' &&
    Number.isFinite(strengthVal) &&
    strengthVal > 0 &&
    (parsed.unit === 'mg' || parsed.unit === 'μg' || parsed.unit === 'g')
  ) {
    const factorToMg = parsed.unit === 'mg' ? 1 : parsed.unit === 'g' ? 1000 : 0.001;
    const minMg = singleMin * factorToMg;
    const maxMg = singleMax * factorToMg;
    convertedMin = minMg / strengthVal;
    convertedMax = maxMg / strengthVal;
    convertedUnit = strengthMode === 'liquid_mg_ml' ? 'mL' : 'viên';
  }

  return {
    singleMin,
    singleMax,
    unit: parsed.isContinuousRate && parsed.rateTimeUnit ? `${parsed.unit}/${parsed.rateTimeUnit}` : parsed.unit,
    dailyMin,
    dailyMax,
    convertedMin,
    convertedMax,
    convertedUnit,
  };
}

export function formatNumericValue(value: number): string {
  if (!Number.isFinite(value)) return '—';
  if (value >= 100) return value.toFixed(0);
  if (value >= 10) return Number(value.toFixed(1)).toString();
  if (value >= 1) return Number(value.toFixed(2)).toString();
  return Number(value.toFixed(3)).toString();
}

export function formatDoseRange(min: number, max: number, unit: string): string {
  if (Math.abs(max - min) < 1e-6) {
    return `${formatNumericValue(min)} ${unit}`;
  }
  return `${formatNumericValue(min)}–${formatNumericValue(max)} ${unit}`;
}
