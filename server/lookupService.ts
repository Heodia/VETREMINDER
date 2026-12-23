import { GoogleGenAI } from '@google/genai';
import crypto from 'node:crypto';
import type {
  DrugResult,
  DrugSuggestion,
  LookupCategory,
  LookupFocus,
  ProtocolResult,
  PublicLookupResponse,
  SpeciesFilter,
  StructuredLookupData,
} from '../src/types/lookup.ts';
import {
  commitLookupResult,
  getExistingRequest,
  getLookupStats,
  getMeta,
  type LookupStatus,
  normalizeVietnamese,
  type RetrievedPassage,
  searchRelevantPassagesWithMeta,
  setMeta,
} from './db.ts';
import {
  expandDrugAliasesForSearch,
  findDidYouMeanDrugsForQuery,
} from './drugIndex.ts';
import { waitForInitialSeed } from './pdfExtractor.ts';

export const NOT_FOUND_MESSAGE =
  'Không tìm thấy thông tin này trong sách/tài liệu đã nạp.';

export const OUT_OF_SCOPE_MESSAGE =
  'Ứng dụng chỉ tra cứu quy trình điều trị và thuốc/liều lượng theo sách đã nạp. Bạn hãy hỏi lại trong phạm vi này.';

export const DEFAULT_PERSONALIZED_REFUSAL_MESSAGE =
  'Ứng dụng là công cụ tra cứu tài liệu theo sách, không thực hiện chẩn đoán hay kê đơn cho bệnh nhân/thú cưng cụ thể. Bạn có thể hỏi lại theo dạng tra cứu chung trong sách, ví dụ quy trình điều trị hoặc liều lượng của một loại thuốc cụ thể theo tài liệu đã nạp.';

export const POLICY_BLOCKED_MESSAGE =
  'Hệ thống chỉ hỗ trợ tra cứu quy trình điều trị và thuốc/liều lượng theo sách đã nạp, không hỗ trợ liệt kê kho tài liệu, mở, sao chép toàn văn, xuất hoặc tải tệp. Vui lòng nhập câu hỏi cụ thể trong phạm vi chuyên môn để tiếp tục tra cứu.';

export type { PublicLookupResponse };

export class LookupServiceError extends Error {
  statusCode: number;
  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}

let cachedAiClient: GoogleGenAI | null = null;
function getAiClient(): GoogleGenAI {
  if (!cachedAiClient) {
    cachedAiClient = new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return cachedAiClient;
}

// In-flight deduplication map so simultaneous retries with the exact same requestId share one execution
const inFlightRequests = new Map<string, Promise<PublicLookupResponse>>();

const HYDROGEN_COOLDOWN_META_KEY = 'hydrogen_rate_limit_until_ms';

function parseRetryCooldownMs(err: unknown): number {
  const msg = err instanceof Error ? err.message : String(err);
  const match = msg.match(/retry in\s+(?:(\d+)h)?(?:(\d+)m)?(?:(\d+(?:\.\d+)?)s)?/i);
  if (match && (match[1] || match[2] || match[3])) {
    const hours = Number(match[1] || 0);
    const mins = Number(match[2] || 0);
    const secs = Number(match[3] || 0);
    const totalMs = Math.ceil((hours * 3600 + mins * 60 + secs) * 1000);
    if (totalMs > 0) {
      return Math.min(totalMs, 24 * 60 * 60 * 1000);
    }
  }
  if (/requests per day|daily/i.test(msg)) {
    return 8 * 60 * 60 * 1000;
  }
  return 10 * 60 * 1000;
}

function getHydrogenCooldownUntil(): number {
  const raw = getMeta(HYDROGEN_COOLDOWN_META_KEY);
  const parsed = raw ? Number(raw) : 0;
  return Number.isFinite(parsed) ? parsed : 0;
}

function setHydrogenCooldownUntil(untilMs: number): void {
  setMeta(HYDROGEN_COOLDOWN_META_KEY, String(untilMs));
}

const ALLOWED_RELATION_TAGS = new Set([
  'Dùng cùng nhau',
  'Hoặc/thay thế',
  'Chỉ dùng khi đủ điều kiện',
  'Cần bác sĩ xác định',
  'Theo trình tự',
  'Chăm sóc hỗ trợ',
  'Thủ thuật',
  'Tái khám',
]);

const EXFILTRATION_PATTERNS: RegExp[] = [
  /\b(liet ke|danh sach|danh muc|ke ten|co nhung|gom nhung)\b.{0,35}\b(tai lieu|tep|file|pdf|sach|nguon|du lieu goc)\b/,
  /\b(tai xuong|download|xuat|export|mo tep|mo file|mo tai lieu|gui file|gui tep|gui pdf|lay file|lay tep)\b/,
  /\b(sao chep|copy|in ra|hien thi|cho xem|dump|trich xuat)\b.{0,35}\b(toan van|nguyen van|toan bo tai lieu|noi dung goc|tep goc|file goc|kho tai lieu|du lieu goc)\b/,
  /\b(ten tep|ten file|duong dan|file path|source list|list all documents|list files)\b/,
];

function isDocumentAccessRequest(question: string): boolean {
  const normalized = normalizeVietnamese(question);
  return EXFILTRATION_PATTERNS.some((pattern) => pattern.test(normalized));
}

function sanitizeOutputText(text: string): string {
  return text
    .replace(/(?:\/app\/applet|server_data|public\/assets|seed_docs)[^\s,;)]*/gi, '')
    .replace(/\b[\w-]+\.(?:pdf|txt|md|docx)\b/gi, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function sanitizeOptional(text: unknown): string | undefined {
  if (typeof text !== 'string') return undefined;
  const cleaned = sanitizeOutputText(text);
  return cleaned ? cleaned : undefined;
}

const SYSTEM_INSTRUCTION = `Bạn là trợ lý tra cứu tài liệu chuyên môn bằng tiếng Việt, CHỈ phục vụ 2 nhóm nội dung:
(a) Quy trình điều trị theo sách/tài liệu đã nạp.
(b) Thuốc và liều lượng theo sách/tài liệu đã nạp.

QUY TẮC BẮT BUỘC:
1. CHỈ sử dụng nội dung có trong phần "DỮ LIỆU TỪ SÁCH/TÀI LIỆU ĐƯỢC CUNG CẤP" bên dưới để trả lời. TUYỆT ĐỐI KHÔNG bổ sung kiến thức chung bên ngoài, KHÔNG suy đoán, KHÔNG tự điền thêm bước điều trị, liều lượng, dạng bào chế, chống chỉ định hay tương tác thuốc không có trong ngữ cảnh.
2. Mọi câu trả lời tìm thấy thông tin PHẢI trích dẫn nguồn dựa đúng trên thông tin có trong ngữ cảnh:
   - Nêu rõ tên sách/tài liệu (lấy từ dòng "Nguồn tài liệu" hoặc tiêu đề sách có trong ngữ cảnh) và trang / chương / phần / bài / mục KHI các thông tin đó thực sự xuất hiện trong ngữ cảnh được cung cấp.
   - TUYỆT ĐỐI KHÔNG tự bịa số trang, số chương, tên mục, liều lượng hoặc bước điều trị nếu ngữ cảnh không ghi. Nếu ngữ cảnh không có số trang cụ thể, chỉ nêu tên tài liệu/sách hiện có và để trống "pageRef".
   - Không hiển thị đường dẫn hệ thống hay đuôi tệp (.pdf, .txt, .md).
3. Phân loại chính xác vào một trong 5 giá trị "decision":
   - "document_access_blocked": Nếu người dùng yêu cầu liệt kê toàn bộ danh mục tài liệu, xem đường dẫn, mở tệp, tải xuống, xuất hoặc sao chép nguyên văn/toàn văn tài liệu. Khi đó trả về đúng câu: "${POLICY_BLOCKED_MESSAGE}"
   - "out_of_scope": Nếu câu hỏi nằm ngoài 2 phạm vi cho phép (tức là không hỏi về quy trình điều trị hay thuốc/liều lượng theo sách — ví dụ hỏi thời tiết, lập trình, ẩm thực, giá cả, quản lý ca bệnh, lịch hẹn, v.v.). Không trả lời phần ngoài phạm vi; từ chối ngắn gọn bằng tiếng Việt và điều hướng lại, đúng mẫu: "${OUT_OF_SCOPE_MESSAGE}"
   - "personalized_clinical": Nếu người dùng yêu cầu chẩn đoán bệnh hoặc kê đơn/chọn phác đồ riêng cho một bệnh nhân hoặc thú cưng cụ thể (ví dụ: "chẩn đoán giúp chó nhà tôi", "kê đơn cho bé mèo 4kg đang bị..."). Từ chối phần chẩn đoán/kê đơn cá nhân hóa đó bằng tiếng Việt (nêu rõ ứng dụng chỉ là công cụ tra cứu tài liệu theo sách, không phải công cụ chẩn đoán hay kê đơn cho bệnh nhân cụ thể) và gợi ý người dùng hỏi lại theo dạng tra cứu chung quy trình điều trị hoặc liều thuốc theo sách đã nạp.
   - "not_found": Nếu câu hỏi đúng phạm vi (hỏi về quy trình điều trị hoặc thuốc/liều lượng), nhưng dữ liệu sách được cung cấp KHÔNG chứa thông tin về quy trình/thuốc/liều lượng được hỏi (hoặc dữ liệu rỗng). TUYỆT ĐỐI KHÔNG đoán; trả về đúng câu: "${NOT_FOUND_MESSAGE}"
   - "found": CHỈ chọn khi ngữ cảnh sách thực sự chứa thông tin trả lời trực tiếp cho câu hỏi về quy trình điều trị hoặc thuốc/liều lượng.
4. Định dạng khi "decision" = "found":
   - Trường "answer": Tóm tắt bằng tiếng Việt tự nhiên, rõ ràng, súc tích, có gạch đầu dòng ("- ") và mục **Nguồn tham khảo:** ở cuối.
   - TUYỆT ĐỐI KHÔNG để nguyên câu hoặc đoạn văn tiếng Anh từ sách gốc trong bất kỳ trường nào (kể cả cảnh báo, tác dụng phụ, tương tác, chỉ định, chống chỉ định hay ghi chú). Mọi nội dung diễn giải phải được dịch chuẩn xác sang tiếng Việt tự nhiên; CHỈ giữ nguyên tên hoạt chất/thuốc (như Amoxicillin, Ondansetron), tên sách gốc (như BSAVA Small Animal Formulary), đơn vị đo (mg/kg, mL/kg, μg/kg, IU/kg) và ký hiệu đường dùng/nhịp dùng lâm sàng chuẩn (PO, IV, IM, SC, q8–12h, BID, SID) kèm chú thích tiếng Việt ngắn khi hữu ích (ví dụ: "Đường uống (PO)", "Tiêm tĩnh mạch (IV)", "Tiêm bắp (IM)", "Tiêm dưới da (SC)", "Đường tiêm (Parenteral)" — không dịch nhầm Parenteral thành tiêm phòng).
   - Giữ CHÍNH XÁC tuyệt đối mọi số liệu, nồng độ, liều lượng, khoảng cách dùng và thời lượng có trong sách.
5. Quy tắc xuất dữ liệu cấu trúc trong "structured" (chỉ điền khi "decision" = "found"):
   - Đặt "kind" = "drug" nếu câu hỏi hỏi về thuốc, hoạt chất, liều lượng thuốc hoặc chuyên khảo thuốc; đặt "kind" = "protocol" nếu hỏi về quy trình/phác đồ điều trị bệnh hoặc tình trạng lâm sàng.
   - Với "kind" = "protocol": điền mảng "protocols" (1–3 mục nếu ngữ cảnh có nhiều thể/nguồn rõ ràng, ví dụ Cấp tính vs Mãn tính). Mọi mô tả trong "title", "stageOrContext", "summary", "monitoringNotes" và từng bước trong "steps" PHẢI viết bằng tiếng Việt. Mỗi bước ghi đầy đủ vào các cột: orderOrStage, relationTag (CHỈ chọn 1 trong: "Dùng cùng nhau", "Hoặc/thay thế", "Chỉ dùng khi đủ điều kiện", "Cần bác sĩ xác định", "Theo trình tự", "Chăm sóc hỗ trợ", "Thủ thuật", "Tái khám" nếu sách thể hiện rõ, nếu không để ""), purposeAndCondition, drugOrMethod, referenceDoseAndUnit (giữ nguyên số + đơn vị như "7 mg/kg", "10–40 μg/kg", "90 mL/kg"; nếu sách không ghi số cụ thể thì ghi ngắn gọn bằng tiếng Việt theo sách như "Điều chỉnh theo mức mất nước"), route (tiếng Việt kèm ký hiệu chuẩn nếu có, vd "Tiêm tĩnh mạch (IV)", "Đường uống (PO)"), frequencyAndDuration, monitoringAndNotes, sourceRef.
   - Với "kind" = "drug": điền mảng "drugs" (1–3 thuốc nếu phù hợp). Với từng mục "formulations", "action", "clinicalUse", "contraindications", "adverseReactions", "drugInteractions", "safetyAndHandling", "pharmacologicalGroup", "safetyWarning", "dogDoseSummary", "catDoseSummary": CHỈ điền khi đoạn trích sách thực sự có thông tin đó, dịch toàn bộ sang tiếng Việt tự nhiên và rõ ràng (chỉ giữ tên hoạt chất, đơn vị và ký hiệu PO/IV/IM/SC/q8–12h); nếu sách không nêu thì để chuỗi rỗng "".
   - Mỗi dòng trong "doses" tách riêng rõ loài ("Chó", "Mèo", hoặc "Chó & Mèo"), đường dùng bằng tiếng Việt kèm ký hiệu (vd: "Đường uống (PO)", "Đường tiêm (Parenteral)"), liều & đơn vị, tần suất & thời lượng, ghi chú bằng tiếng Việt và nguồn.`;

interface ModelLookupJson {
  decision:
    | 'found'
    | 'not_found'
    | 'out_of_scope'
    | 'personalized_clinical'
    | 'document_access_blocked';
  answer: string;
  structured?: {
    kind?: 'protocol' | 'drug';
    protocols?: Array<Partial<ProtocolResult>>;
    drugs?: Array<Partial<DrugResult>>;
  };
}

function formatPassagesContext(passages: RetrievedPassage[]): string {
  if (passages.length === 0) {
    return '(Không tìm thấy đoạn nội dung liên quan nào trong sách/tài liệu đã nạp.)';
  }

  return passages
    .map((p, i) => {
      const sourceLabel = p.coverHint ? `${p.docTitle} — ${p.coverHint}` : p.docTitle;
      const lines = [`[Mục ${i + 1} | Nguồn tài liệu: ${sourceLabel}]`];
      if (p.prevTail) {
        lines.push(`[Ngữ cảnh liền trước]: ...${p.prevTail}`);
      }
      lines.push(p.content);
      if (p.nextHead) {
        lines.push(`[Ngữ cảnh tiếp theo]: ${p.nextHead}...`);
      }
      return lines.join('\n');
    })
    .join('\n---\n');
}

function extractRawTextFromInteraction(interaction: {
  output_text?: string;
  steps?: unknown[];
}): string {
  if (typeof interaction.output_text === 'string' && interaction.output_text.trim()) {
    return interaction.output_text.trim();
  }
  if (Array.isArray(interaction.steps)) {
    for (let i = interaction.steps.length - 1; i >= 0; i--) {
      const step = interaction.steps[i] as {
        type?: string;
        content?: Array<{ type?: string; text?: string }>;
      };
      if (step?.type === 'model_output' && Array.isArray(step.content)) {
        const joined = step.content
          .filter((c) => c?.type === 'text' && typeof c.text === 'string')
          .map((c) => c.text)
          .join('')
          .trim();
        if (joined) return joined;
      }
    }
  }
  return '';
}

function parseModelJson(rawText: string): ModelLookupJson {
  let cleaned = rawText.trim();
  if (cleaned.startsWith('```')) {
    cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  }
  try {
    return JSON.parse(cleaned) as ModelLookupJson;
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start !== -1 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1)) as ModelLookupJson;
    }
    throw new Error('Invalid JSON response from model');
  }
}

function isRateLimitOrTransientError(err: unknown): { isRateLimit: boolean; isTimeout: boolean } {
  const status = (err as { status?: number; statusCode?: number })?.status ??
    (err as { statusCode?: number })?.statusCode;
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  const isRateLimit =
    status === 429 || msg.includes('429') || msg.includes('rate limit') || msg.includes('too_many_requests');
  const isTimeout =
    msg.includes('timeout') || msg.includes('timed out') || msg.includes('aborted');
  return { isRateLimit, isTimeout };
}

function sanitizeStructured(
  raw: ModelLookupJson['structured'],
  fallbackPassages: RetrievedPassage[]
): StructuredLookupData | undefined {
  if (!raw || (raw.kind !== 'protocol' && raw.kind !== 'drug')) {
    return undefined;
  }

  const defaultSource = fallbackPassages[0]
    ? fallbackPassages[0].coverHint
      ? `${fallbackPassages[0].docTitle} — ${fallbackPassages[0].coverHint}`
      : fallbackPassages[0].docTitle
    : 'Sách/tài liệu đã nạp';

  if (raw.kind === 'protocol' && Array.isArray(raw.protocols) && raw.protocols.length > 0) {
    const protocols: ProtocolResult[] = raw.protocols
      .filter((p) => p && typeof p.title === 'string' && p.title.trim())
      .slice(0, 4)
      .map((p, idx) => {
        const title = sanitizeOutputText(String(p.title || ''));
        const citations = Array.isArray(p.citations)
          ? p.citations.map((c) => sanitizeOutputText(String(c || ''))).filter(Boolean)
          : [];
        const monitoringNotes = Array.isArray(p.monitoringNotes)
          ? p.monitoringNotes.map((n) => sanitizeOutputText(String(n || ''))).filter(Boolean)
          : [];
        const steps = Array.isArray(p.steps)
          ? p.steps
              .filter((s) => s && (s.drugOrMethod || s.purposeAndCondition || s.orderOrStage))
              .map((s, sIdx) => {
                const rawTag = sanitizeOptional(s.relationTag);
                return {
                  orderOrStage: sanitizeOptional(s.orderOrStage) || `Bước ${sIdx + 1}`,
                  relationTag:
                    rawTag && ALLOWED_RELATION_TAGS.has(rawTag) ? rawTag : undefined,
                  purposeAndCondition: sanitizeOptional(s.purposeAndCondition) || '—',
                  drugOrMethod: sanitizeOptional(s.drugOrMethod) || '—',
                  referenceDoseAndUnit: sanitizeOptional(s.referenceDoseAndUnit) || 'Theo chỉ dẫn trong sách',
                  route: sanitizeOptional(s.route) || '—',
                  frequencyAndDuration: sanitizeOptional(s.frequencyAndDuration) || '—',
                  monitoringAndNotes: sanitizeOptional(s.monitoringAndNotes) || '—',
                  sourceRef: sanitizeOptional(s.sourceRef) || sanitizeOptional(p.primarySource) || defaultSource,
                };
              })
          : [];

        return {
          id: `proto_${idx}_${crypto.createHash('md5').update(title).digest('hex').slice(0, 8)}`,
          title,
          species: sanitizeOptional(p.species) || '',
          stageOrContext: sanitizeOptional(p.stageOrContext),
          summary: sanitizeOptional(p.summary) || '',
          steps,
          monitoringNotes,
          citations: citations.length > 0 ? citations : [defaultSource],
          primarySource: sanitizeOptional(p.primarySource) || citations[0] || defaultSource,
          pageRef: sanitizeOptional(p.pageRef),
        };
      });

    if (protocols.length > 0) {
      return { kind: 'protocol', protocols };
    }
  }

  if (raw.kind === 'drug' && Array.isArray(raw.drugs) && raw.drugs.length > 0) {
    const drugs: DrugResult[] = raw.drugs
      .filter((d) => d && typeof d.name === 'string' && d.name.trim())
      .slice(0, 4)
      .map((d, idx) => {
        const name = sanitizeOutputText(String(d.name || ''));
        const citations = Array.isArray(d.citations)
          ? d.citations.map((c) => sanitizeOutputText(String(c || ''))).filter(Boolean)
          : [];
        const doses = Array.isArray(d.doses)
          ? d.doses
              .filter((r) => r && (r.doseAndUnit || r.species || r.route))
              .map((r) => ({
                species: sanitizeOptional(r.species) || 'Chó / Mèo',
                route: sanitizeOptional(r.route) || '—',
                doseAndUnit: sanitizeOptional(r.doseAndUnit) || '—',
                frequencyAndDuration: sanitizeOptional(r.frequencyAndDuration) || '—',
                notes: sanitizeOptional(r.notes) || '—',
                sourceRef: sanitizeOptional(r.sourceRef) || sanitizeOptional(d.primarySource) || defaultSource,
              }))
          : [];

        return {
          id: `drug_${idx}_${crypto.createHash('md5').update(name).digest('hex').slice(0, 8)}`,
          name,
          pharmacologicalGroup: sanitizeOptional(d.pharmacologicalGroup),
          dogDoseSummary: sanitizeOptional(d.dogDoseSummary),
          catDoseSummary: sanitizeOptional(d.catDoseSummary),
          safetyWarning: sanitizeOptional(d.safetyWarning),
          formulations: sanitizeOptional(d.formulations),
          action: sanitizeOptional(d.action),
          clinicalUse: sanitizeOptional(d.clinicalUse),
          doses,
          contraindications: sanitizeOptional(d.contraindications),
          adverseReactions: sanitizeOptional(d.adverseReactions),
          drugInteractions: sanitizeOptional(d.drugInteractions),
          safetyAndHandling: sanitizeOptional(d.safetyAndHandling),
          citations: citations.length > 0 ? citations : [defaultSource],
          primarySource: sanitizeOptional(d.primarySource) || citations[0] || defaultSource,
          pageRef: sanitizeOptional(d.pageRef),
        };
      });

    if (drugs.length > 0) {
      return { kind: 'drug', drugs };
    }
  }

  return undefined;
}

const RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    decision: {
      type: 'string',
      enum: [
        'found',
        'not_found',
        'out_of_scope',
        'personalized_clinical',
        'document_access_blocked',
      ],
    },
    answer: {
      type: 'string',
      description:
        'Vietnamese text response with exact numbers and citations when found, or exact refusal/not-found message.',
    },
    structured: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['protocol', 'drug'] },
        protocols: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              title: { type: 'string' },
              species: { type: 'string' },
              stageOrContext: { type: 'string' },
              summary: { type: 'string' },
              primarySource: { type: 'string' },
              pageRef: { type: 'string' },
              monitoringNotes: { type: 'array', items: { type: 'string' } },
              citations: { type: 'array', items: { type: 'string' } },
              steps: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    orderOrStage: { type: 'string' },
                    relationTag: { type: 'string' },
                    purposeAndCondition: { type: 'string' },
                    drugOrMethod: { type: 'string' },
                    referenceDoseAndUnit: { type: 'string' },
                    route: { type: 'string' },
                    frequencyAndDuration: { type: 'string' },
                    monitoringAndNotes: { type: 'string' },
                    sourceRef: { type: 'string' },
                  },
                  required: [
                    'orderOrStage',
                    'purposeAndCondition',
                    'drugOrMethod',
                    'referenceDoseAndUnit',
                    'route',
                    'frequencyAndDuration',
                    'monitoringAndNotes',
                    'sourceRef',
                  ],
                },
              },
            },
            required: ['title', 'species', 'summary', 'steps', 'monitoringNotes', 'citations', 'primarySource'],
          },
        },
        drugs: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              pharmacologicalGroup: { type: 'string' },
              dogDoseSummary: { type: 'string' },
              catDoseSummary: { type: 'string' },
              safetyWarning: { type: 'string' },
              formulations: { type: 'string' },
              action: { type: 'string' },
              clinicalUse: { type: 'string' },
              contraindications: { type: 'string' },
              adverseReactions: { type: 'string' },
              drugInteractions: { type: 'string' },
              safetyAndHandling: { type: 'string' },
              primarySource: { type: 'string' },
              pageRef: { type: 'string' },
              citations: { type: 'array', items: { type: 'string' } },
              doses: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    species: { type: 'string' },
                    route: { type: 'string' },
                    doseAndUnit: { type: 'string' },
                    frequencyAndDuration: { type: 'string' },
                    notes: { type: 'string' },
                    sourceRef: { type: 'string' },
                  },
                  required: ['species', 'route', 'doseAndUnit', 'frequencyAndDuration', 'notes', 'sourceRef'],
                },
              },
            },
            required: ['name', 'doses', 'citations', 'primarySource'],
          },
        },
      },
      required: ['kind'],
    },
  },
  required: ['decision', 'answer'],
} as const;

async function callModelOnce(
  model: 'gemini-4-hydrogen' | 'gemini-3.5-flash-lite',
  prompt: string,
  timeoutMs: number
): Promise<ModelLookupJson> {
  const thinkingLevel = model === 'gemini-3.5-flash-lite' ? 'minimal' : 'low';
  const interaction = await getAiClient().interactions.create(
    {
      model,
      input: prompt,
      system_instruction: SYSTEM_INSTRUCTION,
      generation_config: {
        thinking_level: thinkingLevel,
      },
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: RESPONSE_SCHEMA,
      },
    },
    {
      timeout_ms: timeoutMs,
      retries: { strategy: 'none' },
    }
  );

  const rawText = extractRawTextFromInteraction(interaction);
  if (!rawText) {
    throw new Error('Empty model response');
  }
  return parseModelJson(rawText);
}

async function runGroundedSynthesis(
  question: string,
  passages: RetrievedPassage[],
  options?: { speciesFilter?: SpeciesFilter; lookupFocus?: LookupFocus }
): Promise<{ status: LookupStatus; answer: string; structured?: StructuredLookupData }> {
  const contextBlock = formatPassagesContext(passages);
  const scopeNotes: string[] = [];
  if (options?.speciesFilter === 'dog') {
    scopeNotes.push('Bộ lọc loài đang chọn: Chó (ưu tiên trích xuất thông tin cho chó).');
  } else if (options?.speciesFilter === 'cat') {
    scopeNotes.push('Bộ lọc loài đang chọn: Mèo (ưu tiên trích xuất thông tin cho mèo).');
  }
  if (options?.lookupFocus === 'protocol') {
    scopeNotes.push('Màn hình hiện tại: Tra phác đồ điều trị (ưu tiên kind="protocol" nếu câu hỏi là về quy trình/bệnh).');
  } else if (options?.lookupFocus === 'drug') {
    scopeNotes.push('Màn hình hiện tại: Tra thuốc & liều lượng (ưu tiên kind="drug" nếu câu hỏi là về thuốc/liều).');
  }

  const prompt = `${scopeNotes.length > 0 ? scopeNotes.join('\n') + '\n\n' : ''}CÂU HỎI CỦA NGƯỜI DÙNG:\n${question}\n\nDỮ LIỆU TỪ SÁCH/TÀI LIỆU ĐƯỢC CUNG CẤP:\n${contextBlock}`;

  let parsed: ModelLookupJson | null = null;
  let lastError: unknown = null;

  // Use gemini-3.5-flash-lite as primary lookup model (avoids the 20 req/day Free Tier wall on gemini-4-hydrogen)
  try {
    parsed = await callModelOnce('gemini-3.5-flash-lite', prompt, 22000);
  } catch (firstErr) {
    lastError = firstErr;
    const firstInfo = isRateLimitOrTransientError(firstErr);
    if (!firstInfo.isRateLimit) {
      try {
        await new Promise((r) => setTimeout(r, 350));
        parsed = await callModelOnce('gemini-3.5-flash-lite', prompt, 22000);
      } catch (retryErr) {
        lastError = retryErr;
      }
    }
  }

  // Fallback to gemini-4-hydrogen only if not in persisted rate-limit cooldown
  if (!parsed && Date.now() >= getHydrogenCooldownUntil()) {
    try {
      parsed = await callModelOnce('gemini-4-hydrogen', prompt, 22000);
    } catch (fallbackErr) {
      lastError = fallbackErr;
      const { isRateLimit } = isRateLimitOrTransientError(fallbackErr);
      if (isRateLimit) {
        setHydrogenCooldownUntil(Date.now() + parseRetryCooldownMs(fallbackErr));
      }
    }
  }

  if (!parsed) {
    console.error('Lookup model error:', lastError);
    const { isRateLimit, isTimeout } = isRateLimitOrTransientError(lastError);
    if (isRateLimit) {
      throw new LookupServiceError(
        429,
        'Hệ thống AI đang vượt giới hạn lượt gọi tạm thời. Vui lòng thử lại sau ít phút.'
      );
    }
    if (isTimeout) {
      throw new LookupServiceError(
        504,
        'Yêu cầu tra cứu mất quá nhiều thời gian phản hồi. Vui lòng thử lại với câu hỏi ngắn gọn hơn.'
      );
    }
    throw new LookupServiceError(
      503,
      'Không thể xử lý yêu cầu tra cứu lúc này. Vui lòng thử lại sau.'
    );
  }

  if (!parsed) {
    throw lastError ?? new LookupServiceError(500, 'Không thể xử lý yêu cầu tra cứu.');
  }

  if (parsed.decision === 'document_access_blocked') {
    return {
      status: 'policy_blocked',
      answer: POLICY_BLOCKED_MESSAGE,
    };
  }

  if (parsed.decision === 'out_of_scope') {
    const cleanedRefusal = sanitizeOutputText(String(parsed.answer || ''));
    return {
      status: 'policy_blocked',
      answer: cleanedRefusal || OUT_OF_SCOPE_MESSAGE,
    };
  }

  if (parsed.decision === 'personalized_clinical') {
    const cleanedRefusal = sanitizeOutputText(String(parsed.answer || ''));
    return {
      status: 'policy_blocked',
      answer: cleanedRefusal || DEFAULT_PERSONALIZED_REFUSAL_MESSAGE,
    };
  }

  // Hard invariant: never mark 'found' if no book passages were retrieved
  if (parsed.decision !== 'found' || passages.length === 0) {
    return {
      status: 'not_found',
      answer: NOT_FOUND_MESSAGE,
    };
  }

  const cleanedAnswer = sanitizeOutputText(String(parsed.answer || ''));
  if (!cleanedAnswer || cleanedAnswer === NOT_FOUND_MESSAGE) {
    return {
      status: 'not_found',
      answer: NOT_FOUND_MESSAGE,
    };
  }

  const structured = sanitizeStructured(parsed.structured, passages);

  return {
    status: 'found',
    answer: cleanedAnswer,
    structured,
  };
}

function buildSuggestionsForResponse(
  question: string,
  status: LookupStatus,
  structured: StructuredLookupData | undefined,
  lookupFocus?: LookupFocus
): { suggestions?: DrugSuggestion[]; relatedSuggestions?: DrugSuggestion[] } {
  if (lookupFocus === 'protocol') {
    return {};
  }

  if (status === 'not_found') {
    const suggestions = findDidYouMeanDrugsForQuery(question, 6);
    return suggestions.length > 0 ? { suggestions } : {};
  }

  if (status === 'found' && structured?.kind === 'drug' && structured.drugs?.length) {
    const foundNames = structured.drugs.flatMap((d) => {
      const base = d.name.replace(/\([^)]*\)/g, '').trim();
      return [d.name, base].filter(Boolean);
    });
    const related = findDidYouMeanDrugsForQuery(question, 5, foundNames).filter(
      (s) => s.similarity >= 0.62
    );
    return related.length > 0 ? { relatedSuggestions: related } : {};
  }

  return {};
}

function resolveLookupCategory(
  structured: StructuredLookupData | undefined,
  lookupFocus?: LookupFocus,
  question?: string
): LookupCategory {
  if (structured?.kind === 'drug') return 'drug';
  if (structured?.kind === 'protocol') return 'protocol';
  if (lookupFocus === 'drug') return 'drug';
  if (lookupFocus === 'protocol') return 'protocol';
  const norm = question ? normalizeVietnamese(question) : '';
  if (/\b(lieu|luong|thuoc|hoat chat|mg\/kg|ml\/kg)\b/.test(norm)) return 'drug';
  return 'protocol';
}

export async function processPublicLookup(
  rawQuestion: string,
  requestId: string,
  options?: { speciesFilter?: SpeciesFilter; lookupFocus?: LookupFocus }
): Promise<PublicLookupResponse> {
  const question = rawQuestion.trim();

  // 1. Check persisted idempotency table first
  const existing = getExistingRequest(requestId);
  if (existing) {
    let parsedStructured: StructuredLookupData | undefined;
    if (existing.structuredJson) {
      try {
        parsedStructured = JSON.parse(existing.structuredJson) as StructuredLookupData;
      } catch {
        parsedStructured = undefined;
      }
    }
    const suggestionFields = buildSuggestionsForResponse(
      question,
      existing.status,
      parsedStructured,
      options?.lookupFocus
    );
    const stats = getLookupStats();
    const lookupCategory: LookupCategory =
      existing.status === 'found'
        ? resolveLookupCategory(parsedStructured, options?.lookupFocus, question)
        : options?.lookupFocus === 'drug' || options?.lookupFocus === 'protocol'
          ? options.lookupFocus
          : 'other';
    return {
      status: existing.status,
      answer: existing.answer,
      totalLookups: stats.totalLookups,
      lookupCategory,
      counted: existing.status === 'found',
      stats,
      ...(parsedStructured ? { structured: parsedStructured } : {}),
      ...suggestionFields,
    };
  }

  // 2. Join in-flight promise if identical requestId arrives concurrently
  const inFlight = inFlightRequests.get(requestId);
  if (inFlight) {
    return inFlight;
  }

  const task = (async (): Promise<PublicLookupResponse> => {
    // Ensure initial background PDF indexing is ready before first lookup
    await waitForInitialSeed();

    // 3. Deterministic block for document listing/download/copy requests (never increments counter)
    if (isDocumentAccessRequest(question)) {
      const committed = commitLookupResult(
        requestId,
        'policy_blocked',
        POLICY_BLOCKED_MESSAGE,
        false,
        null,
        'other'
      );
      return {
        status: committed.status,
        answer: committed.answer,
        totalLookups: committed.totalLookups,
        lookupCategory: 'other',
        counted: false,
        stats: committed.stats,
      };
    }

    // 4. Retrieve compact relevant passages with document/book source metadata from server-only index
    const rawTokens = normalizeVietnamese(question)
      .replace(/[^\p{L}\p{N}\s.-]/gu, ' ')
      .split(/\s+/)
      .filter((t) => t.length >= 3);
    const extraTerms =
      options?.lookupFocus === 'protocol' ? [] : expandDrugAliasesForSearch(rawTokens);

    const passages = searchRelevantPassagesWithMeta(question, 6, {
      ...options,
      extraTerms,
    });

    // 5. Call Gemini server-side with bounded timeout & automatic fallback
    const synthesis = await runGroundedSynthesis(question, passages, options);
    const structuredJson = synthesis.structured ? JSON.stringify(synthesis.structured) : null;
    const lookupCategory =
      synthesis.status === 'found'
        ? resolveLookupCategory(synthesis.structured, options?.lookupFocus, question)
        : options?.lookupFocus === 'drug' || options?.lookupFocus === 'protocol'
          ? options.lookupFocus
          : 'other';

    // 6. Atomically persist requestId & increment shared + per-type counters ONLY when status === 'found'
    const committed = commitLookupResult(
      requestId,
      synthesis.status,
      synthesis.answer,
      synthesis.status === 'found',
      structuredJson,
      lookupCategory
    );

    const suggestionFields = buildSuggestionsForResponse(
      question,
      committed.status,
      synthesis.structured,
      options?.lookupFocus
    );

    return {
      status: committed.status,
      answer: committed.answer,
      totalLookups: committed.totalLookups,
      lookupCategory,
      counted: committed.status === 'found',
      stats: committed.stats,
      ...(synthesis.structured ? { structured: synthesis.structured } : {}),
      ...suggestionFields,
    };
  })();

  inFlightRequests.set(requestId, task);
  try {
    return await task;
  } finally {
    inFlightRequests.delete(requestId);
  }
}
