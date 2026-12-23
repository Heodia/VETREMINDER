import type {
  DrugSuggestion,
  LookupCategory,
  LookupFocus,
  LookupStats,
  PublicLookupResponse,
  SpeciesFilter,
} from '../../types/lookup';
import {
  expandDrugAliasesFromIndex,
  findDidYouMeanDrugsFromIndex,
  getAvailableDrugInitialsFromIndex,
  listDrugsByPrefixFromIndex,
  suggestDrugsFromIndex,
  type DrugIndexEntry,
} from './drugIndex';
import {
  DEFAULT_PERSONALIZED_REFUSAL_MESSAGE,
  formatPassagesContext,
  isDocumentAccessRequest,
  NOT_FOUND_MESSAGE,
  OUT_OF_SCOPE_MESSAGE,
  parseModelJson,
  POLICY_BLOCKED_MESSAGE,
  RESPONSE_SCHEMA,
  sanitizeOutputText,
  sanitizeStructured,
  SYSTEM_INSTRUCTION,
  type ModelLookupJson,
  type StandalonePassage,
} from './prompt';
import { normalizeVietnamese } from './textProcessing';

export const GEMINI_KEY_STORAGE_KEY = 'vetreminder.geminiApiKey.v1';
const LOCAL_STATS_KEY = 'vetreminder.standaloneStats.v1';

interface StandaloneManifest {
  formatVersion: number;
  documentCount: number;
  totalChunks: number;
  totalChars: number;
  drugCount: number;
  drugsFile: string;
  documents: Array<{
    id: string;
    title: string;
    coverHint?: string;
    chunkCount: number;
    charCount: number;
    dataFile: string;
  }>;
}

interface ChunkRecord {
  documentIndex: number;
  chunkIndex: number;
  content: string;
  normalized: string;
  tokens: string[];
  length: number;
}

interface LoadedData {
  manifest: StandaloneManifest;
  chunks: ChunkRecord[];
  chunksByDoc: ChunkRecord[][];
  drugs: DrugIndexEntry[];
  postings: Map<string, Array<{ chunk: number; tf: number }>>;
  documentFrequency: Map<string, number>;
  averageLength: number;
}

let loadedPromise: Promise<LoadedData> | null = null;

export class StandaloneLookupError extends Error {
  statusCode: number;
  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}

export function getStoredGeminiApiKey(): string {
  try { return localStorage.getItem(GEMINI_KEY_STORAGE_KEY)?.trim() || ''; } catch { return ''; }
}
export function saveGeminiApiKey(key: string): void {
  const trimmed = key.trim();
  if (trimmed.length < 20 || /\s/.test(trimmed)) throw new Error('Gemini API key chưa đúng định dạng.');
  localStorage.setItem(GEMINI_KEY_STORAGE_KEY, trimmed);
  window.dispatchEvent(new CustomEvent('vetreminder:gemini-key-changed'));
}
export function deleteGeminiApiKey(): void {
  try { localStorage.removeItem(GEMINI_KEY_STORAGE_KEY); } catch { /* ignore */ }
  window.dispatchEvent(new CustomEvent('vetreminder:gemini-key-changed'));
}

function assetUrl(file: string): string {
  const base = import.meta.env?.BASE_URL || '/';
  return `${base.endsWith('/') ? base : `${base}/`}standalone-data/${file}`;
}

async function fetchJson<T>(file: string): Promise<T> {
  const response = await fetch(assetUrl(file), { cache: 'force-cache' });
  if (!response.ok) throw new StandaloneLookupError(503, 'Không tải được kho tài liệu đóng gói. Vui lòng kiểm tra mạng và thử lại.');
  return response.json() as Promise<T>;
}

async function fetchGzipJson<T>(file: string): Promise<T> {
  const response = await fetch(assetUrl(file), { cache: 'force-cache' });
  if (!response.ok || !response.body) throw new StandaloneLookupError(503, 'Không tải được kho tài liệu đóng gói. Vui lòng kiểm tra mạng và thử lại.');
  if (typeof DecompressionStream === 'undefined') {
    throw new StandaloneLookupError(503, 'Trình duyệt này chưa hỗ trợ giải nén kho tài liệu. Vui lòng dùng Chrome/Edge hoặc Android WebView mới hơn.');
  }
  const stream = response.body.pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).json() as Promise<T>;
}

function tokenize(normalized: string): string[] {
  return normalized.replace(/[^\p{L}\p{N}\s.-]/gu, ' ').split(/\s+/)
    .map((t) => t.replace(/^[.-]+|[.-]+$/g, '')).filter((t) => t.length >= 2);
}

async function loadData(): Promise<LoadedData> {
  if (!loadedPromise) {
    loadedPromise = (async () => {
      const manifest = await fetchJson<StandaloneManifest>('manifest.json');
      const [docPayloads, drugPayload] = await Promise.all([
        Promise.all(manifest.documents.map((doc) => fetchGzipJson<{ chunks: string[] }>(doc.dataFile))),
        fetchGzipJson<{ drugs: DrugIndexEntry[] }>(manifest.drugsFile),
      ]);
      const chunks: ChunkRecord[] = [];
      const chunksByDoc: ChunkRecord[][] = [];
      docPayloads.forEach((payload, documentIndex) => {
        const records = payload.chunks.map((content, chunkIndex) => {
          const normalized = normalizeVietnamese(content);
          const tokens = tokenize(normalized);
          return { documentIndex, chunkIndex, content, normalized, tokens, length: Math.max(1, tokens.length) };
        });
        chunksByDoc.push(records);
        chunks.push(...records);
      });
      const postings = new Map<string, Array<{ chunk: number; tf: number }>>();
      const documentFrequency = new Map<string, number>();
      chunks.forEach((chunk, chunkId) => {
        const counts = new Map<string, number>();
        for (const token of chunk.tokens) counts.set(token, (counts.get(token) || 0) + 1);
        for (const [token, tf] of counts) {
          const list = postings.get(token) || [];
          list.push({ chunk: chunkId, tf });
          postings.set(token, list);
          documentFrequency.set(token, (documentFrequency.get(token) || 0) + 1);
        }
        chunk.tokens = [];
      });
      const averageLength = chunks.reduce((sum, c) => sum + c.length, 0) / Math.max(1, chunks.length);
      return { manifest, chunks, chunksByDoc, drugs: drugPayload.drugs, postings, documentFrequency, averageLength };
    })().catch((error) => { loadedPromise = null; throw error; });
  }
  return loadedPromise;
}

const STOP_WORDS = new Set('la cua va trong cho voi khi can phai hay mot nay kia do de tu den tai o ra vao thi ma neu bi sao what is the for of in and to how much many can do does nhu the nao bao nhieu co duoc khong cac nhung hoac toi muon hoi biet'.split(' '));
const FRAMING_TERMS = new Set('quy trinh dieu tri thuoc lieu luong theo sach tai huong dan benh cach dung su phac do cho meo tren trang chuong muc phan bai buoc gom nhung xin hoi ve vi du tinh chung phuong phap van de chi tiet cu the thong tin chuyen khao hoat chat tham'.split(' '));

function extractTerms(question: string) {
  const raw = question.toLowerCase().replace(/[^\p{L}\p{N}\s.-]/gu, ' ').split(/\s+/)
    .map((t) => t.replace(/^[.-]+|[.-]+$/g, '')).filter((t) => t.length >= 2);
  const allRaw: string[] = [], allNorm: string[] = [], specificRaw: string[] = [], specificNorm: string[] = [];
  for (const term of raw) {
    const norm = normalizeVietnamese(term);
    if (norm.length < 2 || STOP_WORDS.has(norm)) continue;
    if (!allNorm.includes(norm)) { allRaw.push(term); allNorm.push(norm); }
    if (!FRAMING_TERMS.has(norm) && !specificNorm.includes(norm)) { specificRaw.push(term); specificNorm.push(norm); }
  }
  const primary = (specificNorm.length ? specificNorm : allNorm).slice(0, 10);
  const bigrams: string[] = [];
  for (let i = 0; i < primary.length - 1; i++) if (`${primary[i]} ${primary[i + 1]}`.length >= 5) bigrams.push(`${primary[i]} ${primary[i + 1]}`);
  return { specificRaw: (specificRaw.length ? specificRaw : allRaw).slice(0, 10), specificNorm: primary, allNorm: allNorm.slice(0, 14), bigrams: bigrams.slice(0, 8) };
}

export async function searchStandalonePassages(
  question: string,
  options?: { speciesFilter?: SpeciesFilter; lookupFocus?: LookupFocus }
): Promise<StandalonePassage[]> {
  const data = await loadData();
  const terms = extractTerms(question);
  const rawTokens = normalizeVietnamese(question).replace(/[^\p{L}\p{N}\s.-]/gu, ' ').split(/\s+/).filter((t) => t.length >= 3);
  const extra = options?.lookupFocus === 'protocol' ? [] : expandDrugAliasesFromIndex(data.drugs, rawTokens);
  const specificNorm = [...terms.specificNorm, ...extra.filter((t) => !terms.specificNorm.includes(t)).slice(0, 4)];
  if (!specificNorm.length) return [];

  const scores = new Map<number, number>();
  const N = data.chunks.length;
  for (const term of [...specificNorm, ...terms.allNorm.filter((t) => !specificNorm.includes(t))]) {
    const posting = data.postings.get(term);
    if (!posting) continue;
    const df = data.documentFrequency.get(term) || posting.length;
    const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
    const weight = specificNorm.includes(term) ? 1 : 0.3;
    for (const { chunk, tf } of posting) {
      const record = data.chunks[chunk];
      const bm25 = idf * ((tf * 2.2) / (tf + 1.2 * (0.25 + 0.75 * (record.length / data.averageLength))));
      scores.set(chunk, (scores.get(chunk) || 0) + bm25 * weight);
    }
  }
  // Phrase candidates can matter even when a token is very common.
  for (const bigram of terms.bigrams.slice(0, 3)) {
    const first = bigram.split(' ')[0];
    for (const { chunk } of data.postings.get(first) || []) {
      if (data.chunks[chunk].normalized.includes(bigram)) scores.set(chunk, (scores.get(chunk) || 0) + 2);
    }
  }

  const normalizedQuestion = normalizeVietnamese(question);
  const explicitDog = /\bcho\b/.test(normalizedQuestion), explicitCat = /\bmeo\b/.test(normalizedQuestion);
  const asksDog = (explicitDog && !explicitCat) || (!explicitDog && !explicitCat && options?.speciesFilter === 'dog');
  const asksCat = (explicitCat && !explicitDog) || (!explicitDog && !explicitCat && options?.speciesFilter === 'cat');
  const asksTreatment = /\b(dieu tri|phac do|quy trinh|xu tri|cham soc|quan ly)\b/.test(normalizedQuestion) || (options?.lookupFocus === 'protocol' && !/\b(lieu|luong|mg\/kg|ml\/kg|doses)\b/.test(normalizedQuestion));
  const asksDose = /\b(lieu|luong|mg|ml|mcg|doses)\b/.test(normalizedQuestion) || options?.lookupFocus === 'drug';
  const rawBigrams: string[] = [];
  for (let i = 0; i < terms.specificRaw.length - 1; i++) rawBigrams.push(`${terms.specificRaw[i]} ${terms.specificRaw[i + 1]}`);

  const ranked = [...scores.entries()].map(([chunkId, bm25]) => {
    const row = data.chunks[chunkId];
    const lowerRaw = row.content.toLowerCase();
    const specificHits = specificNorm.filter((t) => row.normalized.includes(t)).length;
    const rawHits = terms.specificRaw.filter((t) => lowerRaw.includes(t)).length;
    const bigramHits = terms.bigrams.filter((t) => row.normalized.includes(t)).length;
    const rawBigramHits = rawBigrams.filter((t) => lowerRaw.includes(t)).length;
    const secondaryHits = terms.allNorm.filter((t) => !specificNorm.includes(t) && row.normalized.includes(t)).length;
    const tocPenalty = (row.content.match(/\.{6,}/g) || []).length >= 3 ? -3.2 : 0;
    const hasTreatment = /\b(dieu tri|phac do|lieu phap|giam dau|dich truyen|chong non|khang sinh|treatment|chi dinh|quan ly|xu tri|yeu to chinh|theo doi)\b/.test(row.normalized);
    const hasDose = /\b(doses|dosages|mg\/kg|ml\/kg|mcg\/kg|i\.v\.|i\.m\.|p\.o\.|s\.c\.|iv|im|po|sc|q\d+h|lieu)\b/.test(row.normalized);
    const anchor = terms.bigrams[0] || specificNorm[0] || '';
    const heading = asksTreatment && anchor.length >= 4 && new RegExp(`\\b(dieu tri|phac do|xu tri|quan ly)\\s+${anchor}\\b`).test(row.normalized);
    const monograph = /\b(?:formulations|contraindications|adverse reactions|drug interactions|safety and handling):|\b(?:doses|prescriber highlights|uses\/indications|pharmacology\/actions|dosages|contraindications\/precautions)\b/i.test(row.content);
    const exactHeader = asksDose && specificNorm.some((t) => t.length >= 4 && (new RegExp(`\\b${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\([^)]+\\)\\s*(?:pom|gsl|nfa|formulations)`, 'i').test(row.normalized) || new RegExp(`\\b${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[a-z\\s]{0,24}\\n\\([^)]+\\)[\\s\\S]{0,160}prescriber highlights`, 'i').test(row.normalized)));
    const hasDog = /\b(cho|dogs?|canine)\b/.test(row.normalized), hasCat = /\b(meo|cats?|feline)\b/.test(row.normalized);
    const speciesSignal = asksDog ? (hasDog && !hasCat ? 2 : hasDog ? 0.8 : hasCat ? -2.6 : 0) : asksCat ? (hasCat && !hasDog ? 2 : hasCat ? 0.8 : hasDog ? -2.6 : 0) : 0;
    const headerBoost = specificNorm.some((t) => t.length >= 4 && row.normalized.slice(0, 140).includes(t)) ? 0.9 : 0;
    const score = bm25 + (specificHits / specificNorm.length) * 7.5 + (terms.specificRaw.length ? rawHits / terms.specificRaw.length : 0) * 3 + specificHits * 1.4 + bigramHits * 2 + rawBigramHits * 2.5 + secondaryHits * 0.25 + (normalizedQuestion.length >= 6 && row.normalized.includes(normalizedQuestion) ? 4 : 0) + (asksTreatment && hasTreatment ? 2 : 0) + (heading ? 4.5 : 0) + (asksDose && hasDose ? 2.2 : 0) + (asksDose && monograph ? 3.5 : 0) + (exactHeader ? 3 : 0) + speciesSignal + headerBoost + tocPenalty;
    return { row, score };
  }).sort((a, b) => b.score - a.score);

  const limit = asksTreatment ? 5 : 6;
  const top = ranked.slice(0, limit).map((x) => x.row);
  const selected = new Set(top.map((r) => `${r.documentIndex}::${r.chunkIndex}`));
  return top.map((hit, idx) => {
    const doc = data.manifest.documents[hit.documentIndex];
    const siblings = data.chunksByDoc[hit.documentIndex];
    const prev = hit.chunkIndex > 0 && !selected.has(`${hit.documentIndex}::${hit.chunkIndex - 1}`) ? siblings[hit.chunkIndex - 1] : undefined;
    const isMonograph = options?.lookupFocus === 'drug' || asksDose || /\b(?:Formulations|Action|Contraindications|DOSES|Prescriber Highlights|Dosages|Uses\/Indications):?/i.test(hit.content);
    const maxFollowing = (asksTreatment || isMonograph) && idx === 0 ? 3 : (asksTreatment || isMonograph) && idx <= 2 ? 2 : 1;
    const budget = (asksTreatment || isMonograph) && idx === 0 ? 2500 : (asksTreatment || isMonograph) && idx <= 2 ? 1500 : idx < 4 ? 450 : 200;
    let next = '';
    for (let offset = 1; offset <= maxFollowing; offset++) {
      const target = hit.chunkIndex + offset;
      if (selected.has(`${hit.documentIndex}::${target}`) || !siblings[target]) break;
      next += (next ? ' ' : '') + (offset === 1 ? siblings[target].content : siblings[target].content.slice(140));
      if (next.length >= budget) break;
    }
    return {
      documentId: doc.id, docTitle: doc.title, coverHint: doc.coverHint, chunkIndex: hit.chunkIndex,
      content: hit.content, prevTail: prev?.content.slice(-220).trim() || undefined,
      nextHead: next ? next.slice(0, budget).trim() : undefined,
    };
  });
}

export async function standaloneDrugSuggestions(query: string, limit = 8) {
  const data = await loadData();
  return suggestDrugsFromIndex(data.drugs, query, limit);
}
export async function standaloneDrugInitials(): Promise<string[]> {
  const data = await loadData();
  return getAvailableDrugInitialsFromIndex(data.drugs);
}
export async function standaloneDrugsByPrefix(prefix: string, limit = 48): Promise<DrugSuggestion[]> {
  const data = await loadData();
  return listDrugsByPrefixFromIndex(data.drugs, prefix, limit);
}

function emptyStats(): LookupStats {
  return { totalLookups: 0, currentTotalLookups: 0, drugLookups: 0, protocolLookups: 0, currentDrugLookups: 0, currentProtocolLookups: 0, currentOtherLookups: 0, legacyLookups: 0, legacyDrugLookups: 0, legacyProtocolLookups: 0, legacyOtherLookups: 0, updatedAt: new Date().toISOString() };
}
export function getStandaloneStats(): LookupStats {
  try {
    const parsed = JSON.parse(localStorage.getItem(LOCAL_STATS_KEY) || 'null') as Partial<LookupStats> | null;
    return parsed ? { ...emptyStats(), ...parsed } : emptyStats();
  } catch { return emptyStats(); }
}
function incrementStandaloneStats(category: LookupCategory): LookupStats {
  const stats = getStandaloneStats();
  stats.totalLookups++; stats.currentTotalLookups++;
  if (category === 'drug') { stats.drugLookups++; stats.currentDrugLookups++; }
  else if (category === 'protocol') { stats.protocolLookups++; stats.currentProtocolLookups++; }
  else stats.currentOtherLookups++;
  stats.updatedAt = new Date().toISOString();
  try { localStorage.setItem(LOCAL_STATS_KEY, JSON.stringify(stats)); } catch { /* ignore */ }
  return stats;
}

function extractInteractionText(payload: unknown): string {
  const obj = payload as { output_text?: string; steps?: unknown[]; outputs?: unknown[] };
  if (typeof obj.output_text === 'string' && obj.output_text.trim()) return obj.output_text.trim();
  for (const collection of [obj.steps, obj.outputs]) {
    if (!Array.isArray(collection)) continue;
    for (let i = collection.length - 1; i >= 0; i--) {
      const step = collection[i] as { type?: string; content?: Array<{ type?: string; text?: string }>; text?: string };
      if (typeof step.text === 'string' && step.text.trim()) return step.text.trim();
      if (Array.isArray(step.content)) {
        const joined = step.content.filter((c) => c.type === 'text' && typeof c.text === 'string').map((c) => c.text).join('').trim();
        if (joined) return joined;
      }
    }
  }
  return '';
}

async function callGemini(model: string, prompt: string, apiKey: string, signal?: AbortSignal): Promise<ModelLookupJson> {
  const timeout = new AbortController();
  const timer = window.setTimeout(() => timeout.abort(), 45000);
  const onAbort = () => timeout.abort();
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    const response = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      signal: timeout.signal,
      body: JSON.stringify({
        model, input: prompt, system_instruction: SYSTEM_INSTRUCTION, store: false,
        generation_config: { thinking_level: model === 'gemini-3.5-flash-lite' ? 'minimal' : 'low' },
        response_format: { type: 'text', mime_type: 'application/json', schema: RESPONSE_SCHEMA },
      }),
    });
    const payload = await response.json().catch(() => null) as { error?: { message?: string; status?: string } } | null;
    if (!response.ok) {
      const message = payload?.error?.message || '';
      if (response.status === 400 || response.status === 401 || response.status === 403) {
        throw new StandaloneLookupError(response.status, 'Gemini API key không hợp lệ, chưa được bật quyền hoặc không dùng được model này. Vui lòng kiểm tra lại key trong Cài đặt.');
      }
      if (response.status === 429) throw new StandaloneLookupError(429, 'Gemini API key của bạn đang vượt giới hạn lượt gọi tạm thời. Vui lòng thử lại sau ít phút.');
      throw new StandaloneLookupError(response.status, message ? 'Gemini chưa xử lý được yêu cầu lúc này. Vui lòng thử lại sau.' : 'Không gọi được Gemini. Vui lòng kiểm tra mạng và thử lại.');
    }
    const text = extractInteractionText(payload);
    if (!text) throw new StandaloneLookupError(503, 'Gemini trả về phản hồi trống. Vui lòng thử lại.');
    return parseModelJson(text);
  } catch (error) {
    if (error instanceof StandaloneLookupError) throw error;
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new StandaloneLookupError(504, signal?.aborted ? 'Yêu cầu đã bị hủy.' : 'Gemini phản hồi quá lâu. Vui lòng thử lại với câu hỏi ngắn gọn hơn.');
    }
    throw new StandaloneLookupError(503, 'Không thể kết nối tới Gemini. Vui lòng kiểm tra mạng và thử lại.');
  } finally {
    window.clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

function resolveCategory(structuredKind: string | undefined, focus?: LookupFocus): LookupCategory {
  if (structuredKind === 'drug' || structuredKind === 'protocol') return structuredKind;
  return focus === 'drug' || focus === 'protocol' ? focus : 'other';
}

export async function standaloneLookup(
  rawQuestion: string,
  options?: { speciesFilter?: SpeciesFilter; lookupFocus?: LookupFocus; signal?: AbortSignal }
): Promise<PublicLookupResponse> {
  const question = rawQuestion.trim();
  const statsBefore = getStandaloneStats();
  if (isDocumentAccessRequest(question)) {
    return { status: 'policy_blocked', answer: POLICY_BLOCKED_MESSAGE, totalLookups: statsBefore.totalLookups, lookupCategory: 'other', counted: false, stats: statsBefore };
  }
  const apiKey = getStoredGeminiApiKey();
  if (!apiKey) throw new StandaloneLookupError(401, 'Bạn chưa nhập Gemini API key. Hãy mở Cài đặt, nhập key cá nhân rồi tra cứu lại.');
  const passages = await searchStandalonePassages(question, options);
  const scope: string[] = [];
  if (options?.speciesFilter === 'dog') scope.push('Bộ lọc loài đang chọn: Chó (ưu tiên trích xuất thông tin cho chó).');
  if (options?.speciesFilter === 'cat') scope.push('Bộ lọc loài đang chọn: Mèo (ưu tiên trích xuất thông tin cho mèo).');
  if (options?.lookupFocus === 'protocol') scope.push('Màn hình hiện tại: Tra phác đồ điều trị (ưu tiên kind="protocol" nếu câu hỏi là về quy trình/bệnh).');
  if (options?.lookupFocus === 'drug') scope.push('Màn hình hiện tại: Tra thuốc & liều lượng (ưu tiên kind="drug" nếu câu hỏi là về thuốc/liều).');
  const prompt = `${scope.length ? `${scope.join('\n')}\n\n` : ''}CÂU HỎI CỦA NGƯỜI DÙNG:\n${question}\n\nDỮ LIỆU TỪ SÁCH/TÀI LIỆU ĐƯỢC CUNG CẤP:\n${formatPassagesContext(passages)}`;

  let parsed: ModelLookupJson;
  try {
    parsed = await callGemini('gemini-3.5-flash-lite', prompt, apiKey, options?.signal);
  } catch (firstError) {
    if (firstError instanceof StandaloneLookupError && [400, 401, 403, 429].includes(firstError.statusCode)) throw firstError;
    parsed = await callGemini('gemini-4-hydrogen', prompt, apiKey, options?.signal);
  }

  if (parsed.decision === 'document_access_blocked') return { status: 'policy_blocked', answer: POLICY_BLOCKED_MESSAGE, totalLookups: statsBefore.totalLookups, lookupCategory: 'other', counted: false, stats: statsBefore };
  if (parsed.decision === 'out_of_scope') return { status: 'policy_blocked', answer: sanitizeOutputText(String(parsed.answer || '')) || OUT_OF_SCOPE_MESSAGE, totalLookups: statsBefore.totalLookups, lookupCategory: 'other', counted: false, stats: statsBefore };
  if (parsed.decision === 'personalized_clinical') return { status: 'policy_blocked', answer: sanitizeOutputText(String(parsed.answer || '')) || DEFAULT_PERSONALIZED_REFUSAL_MESSAGE, totalLookups: statsBefore.totalLookups, lookupCategory: 'other', counted: false, stats: statsBefore };
  if (parsed.decision !== 'found' || passages.length === 0) {
    const data = await loadData();
    const suggestions = options?.lookupFocus === 'protocol' ? [] : findDidYouMeanDrugsFromIndex(data.drugs, question, 6);
    return { status: 'not_found', answer: NOT_FOUND_MESSAGE, totalLookups: statsBefore.totalLookups, lookupCategory: resolveCategory(undefined, options?.lookupFocus), counted: false, stats: statsBefore, ...(suggestions.length ? { suggestions } : {}) };
  }
  const answer = sanitizeOutputText(String(parsed.answer || ''));
  if (!answer || answer === NOT_FOUND_MESSAGE) return { status: 'not_found', answer: NOT_FOUND_MESSAGE, totalLookups: statsBefore.totalLookups, lookupCategory: resolveCategory(undefined, options?.lookupFocus), counted: false, stats: statsBefore };
  const structured = sanitizeStructured(parsed.structured, passages);
  const category = resolveCategory(structured?.kind, options?.lookupFocus);
  const stats = incrementStandaloneStats(category);
  let relatedSuggestions: DrugSuggestion[] = [];
  if (options?.lookupFocus !== 'protocol' && structured?.kind === 'drug' && structured.drugs?.length) {
    const data = await loadData();
    const found = structured.drugs.flatMap((d) => [d.name, d.name.replace(/\([^)]*\)/g, '').trim()]);
    relatedSuggestions = findDidYouMeanDrugsFromIndex(data.drugs, question, 5, found).filter((s) => s.similarity >= 0.62);
  }
  return { status: 'found', answer, totalLookups: stats.totalLookups, lookupCategory: category, counted: true, stats, ...(structured ? { structured } : {}), ...(relatedSuggestions.length ? { relatedSuggestions } : {}) };
}
