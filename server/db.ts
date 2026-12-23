import Database from 'better-sqlite3';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { LookupCategory, LookupStats } from '../src/types/lookup.ts';

export type LookupStatus = 'found' | 'not_found' | 'policy_blocked';

export interface StoredDocumentMeta {
  id: string;
  title: string;
  sourceType: 'pdf' | 'txt' | 'md' | 'text';
  isActive: boolean;
  chunkCount: number;
  charCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface StoredDocumentDetail extends StoredDocumentMeta {
  content: string;
}

export interface KnowledgeSummary {
  totalDocuments: number;
  activeDocuments: number;
  totalChunks: number;
  totalChars: number;
}

export interface CommitLookupResult {
  status: LookupStatus;
  answer: string;
  structuredJson?: string | null;
  totalLookups: number;
  stats: LookupStats;
  deduplicated: boolean;
}

const DEFAULT_DB_PATH = path.resolve(process.cwd(), 'server_data', 'app.db');
const resolvedDbPath = process.env.DATABASE_PATH
  ? path.resolve(process.cwd(), process.env.DATABASE_PATH)
  : DEFAULT_DB_PATH;
const statsBackupPath = path.join(path.dirname(resolvedDbPath), 'lookup_stats_backup.json');

fs.mkdirSync(path.dirname(resolvedDbPath), { recursive: true });

export const db = new Database(resolvedDbPath);
db.pragma('journal_mode = WAL');
db.pragma('busy_timeout = 5000');
db.pragma('foreign_keys = ON');

// Initialize schema
db.exec(`
  CREATE TABLE IF NOT EXISTS system_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS lookup_stats (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    total_lookups INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS lookup_requests (
    request_id TEXT PRIMARY KEY,
    status TEXT NOT NULL,
    answer TEXT NOT NULL,
    counted INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS documents (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    source_type TEXT NOT NULL,
    content TEXT NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 1,
    chunk_count INTEGER NOT NULL DEFAULT 0,
    char_count INTEGER NOT NULL DEFAULT 0,
    seed_key TEXT UNIQUE,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS document_chunks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    chunk_index INTEGER NOT NULL,
    content TEXT NOT NULL,
    normalized_content TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_document_chunks_doc_id
    ON document_chunks(document_id);

  CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(
    content,
    normalized_content,
    content='document_chunks',
    content_rowid='id',
    tokenize='unicode61'
  );

  CREATE TRIGGER IF NOT EXISTS chunks_ai AFTER INSERT ON document_chunks BEGIN
    INSERT INTO chunks_fts(rowid, content, normalized_content)
    VALUES (new.id, new.content, new.normalized_content);
  END;

  CREATE TRIGGER IF NOT EXISTS chunks_ad AFTER DELETE ON document_chunks BEGIN
    INSERT INTO chunks_fts(chunks_fts, rowid, content, normalized_content)
    VALUES ('delete', old.id, old.content, old.normalized_content);
  END;

  CREATE TRIGGER IF NOT EXISTS chunks_au AFTER UPDATE ON document_chunks BEGIN
    INSERT INTO chunks_fts(chunks_fts, rowid, content, normalized_content)
    VALUES ('delete', old.id, old.content, old.normalized_content);
    INSERT INTO chunks_fts(rowid, content, normalized_content)
    VALUES (new.id, new.content, new.normalized_content);
  END;
`);

// Safely migrate lookup_requests to store structured_json & lookup_category without affecting existing data
const lookupRequestCols = db
  .prepare(`PRAGMA table_info(lookup_requests)`)
  .all() as Array<{ name: string }>;
if (!lookupRequestCols.some((c) => c.name === 'structured_json')) {
  db.exec(`ALTER TABLE lookup_requests ADD COLUMN structured_json TEXT`);
}
if (!lookupRequestCols.some((c) => c.name === 'lookup_category')) {
  db.exec(`ALTER TABLE lookup_requests ADD COLUMN lookup_category TEXT`);
}

// Safely migrate lookup_stats to track per-type & legacy version lookup counts
const lookupStatsCols = db
  .prepare(`PRAGMA table_info(lookup_stats)`)
  .all() as Array<{ name: string }>;
const lookupStatsColNames = new Set(lookupStatsCols.map((c) => c.name));
const statsColumnMigrations: Array<[string, string]> = [
  ['drug_lookups', 'INTEGER NOT NULL DEFAULT 0'],
  ['protocol_lookups', 'INTEGER NOT NULL DEFAULT 0'],
  ['other_lookups', 'INTEGER NOT NULL DEFAULT 0'],
  ['legacy_drug_lookups', 'INTEGER NOT NULL DEFAULT 0'],
  ['legacy_protocol_lookups', 'INTEGER NOT NULL DEFAULT 0'],
  ['legacy_other_lookups', 'INTEGER NOT NULL DEFAULT 0'],
];
for (const [colName, colDef] of statsColumnMigrations) {
  if (!lookupStatsColNames.has(colName)) {
    db.exec(`ALTER TABLE lookup_stats ADD COLUMN ${colName} ${colDef}`);
  }
}

// Initialize shared counter row if not yet initialized
db.prepare(
  `INSERT OR IGNORE INTO lookup_stats (
    id, total_lookups, drug_lookups, protocol_lookups, other_lookups,
    legacy_drug_lookups, legacy_protocol_lookups, legacy_other_lookups, updated_at
  ) VALUES (1, 0, 0, 0, 0, 0, 0, 0, ?)`
).run(new Date().toISOString());

function parseNonNegativeEnvInt(name: string): number {
  const raw = process.env[name];
  if (!raw) return 0;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 ? n : 0;
}

interface LookupStatsRow {
  total_lookups: number;
  drug_lookups: number;
  protocol_lookups: number;
  other_lookups: number;
  legacy_drug_lookups: number;
  legacy_protocol_lookups: number;
  legacy_other_lookups: number;
  updated_at: string;
}

function mapStatsRow(row?: LookupStatsRow): LookupStats {
  const currentDrugLookups = Math.max(0, row?.drug_lookups ?? 0);
  const currentProtocolLookups = Math.max(0, row?.protocol_lookups ?? 0);
  const currentOtherLookups = Math.max(0, row?.other_lookups ?? 0);
  const legacyDrugLookups = Math.max(0, row?.legacy_drug_lookups ?? 0);
  const legacyProtocolLookups = Math.max(0, row?.legacy_protocol_lookups ?? 0);
  const legacyOtherLookups = Math.max(0, row?.legacy_other_lookups ?? 0);

  const currentTotalLookups = currentDrugLookups + currentProtocolLookups + currentOtherLookups;
  const legacyLookups = legacyDrugLookups + legacyProtocolLookups + legacyOtherLookups;

  return {
    totalLookups: currentTotalLookups + legacyLookups,
    currentTotalLookups,
    drugLookups: currentDrugLookups + legacyDrugLookups,
    protocolLookups: currentProtocolLookups + legacyProtocolLookups,
    currentDrugLookups,
    currentProtocolLookups,
    currentOtherLookups,
    legacyLookups,
    legacyDrugLookups,
    legacyProtocolLookups,
    legacyOtherLookups,
    updatedAt: row?.updated_at || new Date().toISOString(),
  };
}

function persistStatsBackup(stats: LookupStats): void {
  try {
    fs.writeFileSync(statsBackupPath, JSON.stringify(stats, null, 2), 'utf8');
  } catch {
    // Best-effort backup mirror
  }
}

function readStatsBackup(): Partial<LookupStats> | null {
  try {
    if (!fs.existsSync(statsBackupPath)) return null;
    const raw = fs.readFileSync(statsBackupPath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<LookupStats>;
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

// One-time idempotent v2 counter backfill: preserves old total_lookups & classifies existing lookup_requests
const migratedMeta = db
  .prepare('SELECT value FROM system_meta WHERE key = ?')
  .get('lookup_stats_v2_migrated') as { value: string } | undefined;

if (migratedMeta?.value !== 'true') {
  const migrateStatsTx = db.transaction(() => {
    const row = db
      .prepare(
        `SELECT total_lookups, drug_lookups, protocol_lookups, other_lookups,
                legacy_drug_lookups, legacy_protocol_lookups, legacy_other_lookups, updated_at
         FROM lookup_stats WHERE id = 1`
      )
      .get() as LookupStatsRow;

    const countedRows = db
      .prepare(
        `SELECT request_id, lookup_category, json_extract(structured_json, '$.kind') AS json_kind
         FROM lookup_requests
         WHERE counted = 1`
      )
      .all() as Array<{
      request_id: string;
      lookup_category: string | null;
      json_kind: string | null;
    }>;

    let drugCount = 0;
    let protocolCount = 0;
    let otherCount = 0;
    const updateReqCat = db.prepare(
      'UPDATE lookup_requests SET lookup_category = ? WHERE request_id = ?'
    );

    for (const r of countedRows) {
      const resolvedCat: LookupCategory =
        r.lookup_category === 'drug' || r.json_kind === 'drug'
          ? 'drug'
          : r.lookup_category === 'protocol' || r.json_kind === 'protocol'
            ? 'protocol'
            : 'other';
      if (resolvedCat === 'drug') drugCount += 1;
      else if (resolvedCat === 'protocol') protocolCount += 1;
      else otherCount += 1;
      if (r.lookup_category !== resolvedCat) {
        updateReqCat.run(resolvedCat, r.request_id);
      }
    }

    const requestCountedTotal = drugCount + protocolCount + otherCount;
    const existingTotal = Math.max(0, row?.total_lookups ?? 0);
    const untrackedPrevious = Math.max(0, existingTotal - requestCountedTotal);

    const backup = readStatsBackup();
    const envLegacyDrug = parseNonNegativeEnvInt('LEGACY_DRUG_LOOKUPS');
    const envLegacyProtocol = parseNonNegativeEnvInt('LEGACY_PROTOCOL_LOOKUPS');
    const envLegacyOther = parseNonNegativeEnvInt('LEGACY_OTHER_LOOKUPS');

    // If DB was freshly recreated while a backup JSON existed, carry all prior totals into legacy buckets
    const backupIsFromPreviousDb =
      existingTotal === 0 &&
      requestCountedTotal === 0 &&
      backup &&
      typeof backup.totalLookups === 'number' &&
      backup.totalLookups > 0;

    const legacyDrug = Math.max(
      row?.legacy_drug_lookups ?? 0,
      backupIsFromPreviousDb ? Math.max(0, Number(backup?.drugLookups ?? 0)) : Math.max(0, Number(backup?.legacyDrugLookups ?? 0)),
      envLegacyDrug
    );
    const legacyProtocol = Math.max(
      row?.legacy_protocol_lookups ?? 0,
      backupIsFromPreviousDb ? Math.max(0, Number(backup?.protocolLookups ?? 0)) : Math.max(0, Number(backup?.legacyProtocolLookups ?? 0)),
      envLegacyProtocol
    );
    const legacyOther = Math.max(
      row?.legacy_other_lookups ?? 0,
      untrackedPrevious,
      backupIsFromPreviousDb
        ? Math.max(0, Number(backup?.currentOtherLookups ?? 0) + Number(backup?.legacyOtherLookups ?? 0))
        : Math.max(0, Number(backup?.legacyOtherLookups ?? 0)),
      envLegacyOther
    );

    const grandTotal = drugCount + protocolCount + otherCount + legacyDrug + legacyProtocol + legacyOther;
    const now = new Date().toISOString();

    db.prepare(
      `UPDATE lookup_stats
       SET total_lookups = ?,
           drug_lookups = ?,
           protocol_lookups = ?,
           other_lookups = ?,
           legacy_drug_lookups = ?,
           legacy_protocol_lookups = ?,
           legacy_other_lookups = ?,
           updated_at = ?
       WHERE id = 1`
    ).run(grandTotal, drugCount, protocolCount, otherCount, legacyDrug, legacyProtocol, legacyOther, now);

    db.prepare(
      `INSERT INTO system_meta (key, value) VALUES ('lookup_stats_v2_migrated', 'true')
       ON CONFLICT(key) DO UPDATE SET value = 'true'`
    ).run();

    persistStatsBackup(
      mapStatsRow({
        total_lookups: grandTotal,
        drug_lookups: drugCount,
        protocol_lookups: protocolCount,
        other_lookups: otherCount,
        legacy_drug_lookups: legacyDrug,
        legacy_protocol_lookups: legacyProtocol,
        legacy_other_lookups: legacyOther,
        updated_at: now,
      })
    );
  });
  migrateStatsTx.immediate();
}

export function normalizeVietnamese(input: string): string {
  return input
    .toLowerCase()
    .replace(/đ/g, 'd')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function cleanExtractedText(raw: string): string {
  return raw
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\u0000/g, '')
    .replace(/To remove this message,?\s*purchase the\s*product at www\.SolidDocuments\.com/gi, '')
    .replace(/To remove this message,?\s*purchase the\b/gi, '')
    .replace(/product at www\.SolidDocuments\.com/gi, '')
    .replace(/This document was created using\s*(?:SOLID\s*)?(?:CONVERTER\s*PDF)?/gi, '')
    .replace(/^\s*(?:SOLID\s+CONVERTER\s+PDF|CONVERTER\s+PDF|SOLID)\s*$/gim, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function chunkText(text: string, maxChars = 1100, overlapChars = 160): string[] {
  const cleaned = cleanExtractedText(text);
  if (!cleaned) return [];
  if (cleaned.length <= maxChars) return [cleaned];

  const paragraphs = cleaned.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  const chunks: string[] = [];
  let buffer = '';

  const pushWithOverlap = (piece: string) => {
    const trimmed = piece.trim();
    if (!trimmed) return;
    chunks.push(trimmed);
  };

  for (const para of paragraphs) {
    if (para.length > maxChars) {
      if (buffer) {
        pushWithOverlap(buffer);
        buffer = '';
      }
      // Split oversized paragraph by lines or sentences with sliding overlap
      let start = 0;
      while (start < para.length) {
        let end = Math.min(start + maxChars, para.length);
        if (end < para.length) {
          const lastBreak = Math.max(
            para.lastIndexOf('\n', end),
            para.lastIndexOf('. ', end),
            para.lastIndexOf('; ', end),
            para.lastIndexOf(' ', end)
          );
          if (lastBreak > start + Math.floor(maxChars * 0.5)) {
            end = lastBreak + 1;
          }
        }
        pushWithOverlap(para.slice(start, end));
        if (end >= para.length) break;
        start = Math.max(start + 1, end - overlapChars);
      }
      continue;
    }

    const candidate = buffer ? `${buffer}\n\n${para}` : para;
    if (candidate.length <= maxChars) {
      buffer = candidate;
    } else {
      pushWithOverlap(buffer);
      const tail = buffer.slice(-overlapChars).trim();
      buffer = tail ? `${tail}\n\n${para}` : para;
      if (buffer.length > maxChars) {
        buffer = para;
      }
    }
  }

  if (buffer) {
    pushWithOverlap(buffer);
  }

  return chunks;
}

export function getMeta(key: string): string | null {
  const row = db
    .prepare('SELECT value FROM system_meta WHERE key = ?')
    .get(key) as { value: string } | undefined;
  return row ? row.value : null;
}

export function setMeta(key: string, value: string): void {
  db.prepare(
    `INSERT INTO system_meta (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`
  ).run(key, value);
}

export function getLookupStats(): LookupStats {
  const row = db
    .prepare(
      `SELECT total_lookups, drug_lookups, protocol_lookups, other_lookups,
              legacy_drug_lookups, legacy_protocol_lookups, legacy_other_lookups, updated_at
       FROM lookup_stats WHERE id = 1`
    )
    .get() as LookupStatsRow | undefined;
  return mapStatsRow(row);
}

export function getTotalLookups(): number {
  return getLookupStats().totalLookups;
}

const updateLegacyTx = db.transaction(
  (params: {
    legacyDrugLookups: number;
    legacyProtocolLookups: number;
    legacyOtherLookups: number;
  }): LookupStats => {
    const current = db
      .prepare(
        `SELECT drug_lookups, protocol_lookups, other_lookups FROM lookup_stats WHERE id = 1`
      )
      .get() as { drug_lookups: number; protocol_lookups: number; other_lookups: number } | undefined;

    const currentDrug = Math.max(0, current?.drug_lookups ?? 0);
    const currentProtocol = Math.max(0, current?.protocol_lookups ?? 0);
    const currentOther = Math.max(0, current?.other_lookups ?? 0);
    const legacyDrug = Math.max(0, Math.floor(params.legacyDrugLookups));
    const legacyProtocol = Math.max(0, Math.floor(params.legacyProtocolLookups));
    const legacyOther = Math.max(0, Math.floor(params.legacyOtherLookups));
    const grandTotal =
      currentDrug + currentProtocol + currentOther + legacyDrug + legacyProtocol + legacyOther;
    const now = new Date().toISOString();

    db.prepare(
      `UPDATE lookup_stats
       SET total_lookups = ?,
           legacy_drug_lookups = ?,
           legacy_protocol_lookups = ?,
           legacy_other_lookups = ?,
           updated_at = ?
       WHERE id = 1`
    ).run(grandTotal, legacyDrug, legacyProtocol, legacyOther, now);

    const updated = getLookupStats();
    persistStatsBackup(updated);
    return updated;
  }
);

export function updateLegacyLookupCounts(params: {
  legacyDrugLookups: number;
  legacyProtocolLookups: number;
  legacyOtherLookups: number;
}): LookupStats {
  return updateLegacyTx.immediate(params);
}

export function getExistingRequest(
  requestId: string
): {
  status: LookupStatus;
  answer: string;
  structuredJson: string | null;
  lookupCategory: LookupCategory | null;
  counted: number;
} | null {
  const row = db
    .prepare(
      'SELECT status, answer, structured_json AS structuredJson, lookup_category AS lookupCategory, counted FROM lookup_requests WHERE request_id = ?'
    )
    .get(requestId) as
    | {
        status: LookupStatus;
        answer: string;
        structuredJson: string | null;
        lookupCategory: LookupCategory | null;
        counted: number;
      }
    | undefined;
  return row ?? null;
}

const commitLookupTx = db.transaction(
  (
    requestId: string,
    status: LookupStatus,
    answer: string,
    shouldIncrement: boolean,
    structuredJson: string | null = null,
    lookupCategory: LookupCategory = 'other'
  ): CommitLookupResult => {
    const existing = db
      .prepare(
        'SELECT status, answer, structured_json AS structuredJson FROM lookup_requests WHERE request_id = ?'
      )
      .get(requestId) as
      | { status: LookupStatus; answer: string; structuredJson: string | null }
      | undefined;

    if (existing) {
      const stats = getLookupStats();
      return {
        status: existing.status,
        answer: existing.answer,
        structuredJson: existing.structuredJson ?? null,
        totalLookups: stats.totalLookups,
        stats,
        deduplicated: true,
      };
    }

    const now = new Date().toISOString();
    const countedValue = shouldIncrement ? 1 : 0;

    db.prepare(
      `INSERT INTO lookup_requests (request_id, status, answer, structured_json, lookup_category, counted, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(requestId, status, answer, structuredJson, lookupCategory, countedValue, now);

    if (shouldIncrement) {
      const drugInc = lookupCategory === 'drug' ? 1 : 0;
      const protocolInc = lookupCategory === 'protocol' ? 1 : 0;
      const otherInc = lookupCategory === 'other' ? 1 : 0;

      db.prepare(
        `UPDATE lookup_stats
         SET total_lookups = total_lookups + 1,
             drug_lookups = drug_lookups + ?,
             protocol_lookups = protocol_lookups + ?,
             other_lookups = other_lookups + ?,
             updated_at = ?
         WHERE id = 1`
      ).run(drugInc, protocolInc, otherInc, now);
    }

    const stats = getLookupStats();
    if (shouldIncrement) {
      persistStatsBackup(stats);
    }

    return {
      status,
      answer,
      structuredJson,
      totalLookups: stats.totalLookups,
      stats,
      deduplicated: false,
    };
  }
);

export function commitLookupResult(
  requestId: string,
  status: LookupStatus,
  answer: string,
  shouldIncrement: boolean,
  structuredJson: string | null = null,
  lookupCategory: LookupCategory = 'other'
): CommitLookupResult {
  return commitLookupTx.immediate(
    requestId,
    status,
    answer,
    shouldIncrement,
    structuredJson,
    lookupCategory
  );
}

const insertDocTx = db.transaction(
  (params: {
    id: string;
    title: string;
    sourceType: 'pdf' | 'txt' | 'md' | 'text';
    content: string;
    seedKey?: string;
    isActive?: boolean;
  }): StoredDocumentMeta => {
    const now = new Date().toISOString();
    const cleaned = cleanExtractedText(params.content);
    const chunks = chunkText(cleaned);
    const activeVal = params.isActive === false ? 0 : 1;

    db.prepare(
      `INSERT INTO documents (
        id, title, source_type, content, is_active, chunk_count, char_count, seed_key, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      params.id,
      params.title,
      params.sourceType,
      cleaned,
      activeVal,
      chunks.length,
      cleaned.length,
      params.seedKey ?? null,
      now,
      now
    );

    const insertChunk = db.prepare(
      `INSERT INTO document_chunks (document_id, chunk_index, content, normalized_content)
       VALUES (?, ?, ?, ?)`
    );

    chunks.forEach((chunk, idx) => {
      insertChunk.run(params.id, idx, chunk, normalizeVietnamese(chunk));
    });

    return {
      id: params.id,
      title: params.title,
      sourceType: params.sourceType,
      isActive: activeVal === 1,
      chunkCount: chunks.length,
      charCount: cleaned.length,
      createdAt: now,
      updatedAt: now,
    };
  }
);

export function createDocument(params: {
  title: string;
  sourceType: 'pdf' | 'txt' | 'md' | 'text';
  content: string;
  seedKey?: string;
  isActive?: boolean;
}): StoredDocumentMeta {
  const id = `doc_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  return insertDocTx.immediate({ ...params, id });
}

const updateDocTx = db.transaction(
  (params: {
    id: string;
    title?: string;
    sourceType?: 'pdf' | 'txt' | 'md' | 'text';
    content?: string;
    isActive?: boolean;
  }): StoredDocumentMeta | null => {
    const current = db
      .prepare(
        `SELECT id, title, source_type, content, is_active, chunk_count, char_count, created_at, updated_at
         FROM documents WHERE id = ?`
      )
      .get(params.id) as
      | {
          id: string;
          title: string;
          source_type: 'pdf' | 'txt' | 'md' | 'text';
          content: string;
          is_active: number;
          chunk_count: number;
          char_count: number;
          created_at: string;
          updated_at: string;
        }
      | undefined;

    if (!current) return null;

    const now = new Date().toISOString();
    const nextTitle = params.title !== undefined ? params.title : current.title;
    const nextSourceType = params.sourceType ?? current.source_type;
    const nextActive =
      params.isActive !== undefined ? (params.isActive ? 1 : 0) : current.is_active;

    let nextContent = current.content;
    let nextChunkCount = current.chunk_count;
    let nextCharCount = current.char_count;

    if (params.content !== undefined) {
      nextContent = cleanExtractedText(params.content);
      const chunks = chunkText(nextContent);
      nextChunkCount = chunks.length;
      nextCharCount = nextContent.length;

      db.prepare('DELETE FROM document_chunks WHERE document_id = ?').run(params.id);
      const insertChunk = db.prepare(
        `INSERT INTO document_chunks (document_id, chunk_index, content, normalized_content)
         VALUES (?, ?, ?, ?)`
      );
      chunks.forEach((chunk, idx) => {
        insertChunk.run(params.id, idx, chunk, normalizeVietnamese(chunk));
      });
    }

    db.prepare(
      `UPDATE documents
       SET title = ?, source_type = ?, content = ?, is_active = ?, chunk_count = ?, char_count = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      nextTitle,
      nextSourceType,
      nextContent,
      nextActive,
      nextChunkCount,
      nextCharCount,
      now,
      params.id
    );

    return {
      id: current.id,
      title: nextTitle,
      sourceType: nextSourceType,
      isActive: nextActive === 1,
      chunkCount: nextChunkCount,
      charCount: nextCharCount,
      createdAt: current.created_at,
      updatedAt: now,
    };
  }
);

export function updateDocument(params: {
  id: string;
  title?: string;
  sourceType?: 'pdf' | 'txt' | 'md' | 'text';
  content?: string;
  isActive?: boolean;
}): StoredDocumentMeta | null {
  return updateDocTx.immediate(params);
}

export function deleteDocument(id: string): boolean {
  const result = db.prepare('DELETE FROM documents WHERE id = ?').run(id);
  return result.changes > 0;
}

export function listAdminDocuments(): StoredDocumentMeta[] {
  const rows = db
    .prepare(
      `SELECT id, title, source_type, is_active, chunk_count, char_count, created_at, updated_at
       FROM documents
       ORDER BY updated_at DESC`
    )
    .all() as Array<{
    id: string;
    title: string;
    source_type: 'pdf' | 'txt' | 'md' | 'text';
    is_active: number;
    chunk_count: number;
    char_count: number;
    created_at: string;
    updated_at: string;
  }>;

  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    sourceType: row.source_type,
    isActive: row.is_active === 1,
    chunkCount: row.chunk_count,
    charCount: row.char_count,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }));
}

export function getAdminDocument(id: string): StoredDocumentDetail | null {
  const row = db
    .prepare(
      `SELECT id, title, source_type, content, is_active, chunk_count, char_count, created_at, updated_at
       FROM documents WHERE id = ?`
    )
    .get(id) as
    | {
        id: string;
        title: string;
        source_type: 'pdf' | 'txt' | 'md' | 'text';
        content: string;
        is_active: number;
        chunk_count: number;
        char_count: number;
        created_at: string;
        updated_at: string;
      }
    | undefined;

  if (!row) return null;
  return {
    id: row.id,
    title: row.title,
    sourceType: row.source_type,
    content: row.content,
    isActive: row.is_active === 1,
    chunkCount: row.chunk_count,
    charCount: row.char_count,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function getKnowledgeSummary(): KnowledgeSummary {
  const row = db
    .prepare(
      `SELECT
         COUNT(*) AS total_documents,
         SUM(CASE WHEN is_active = 1 THEN 1 ELSE 0 END) AS active_documents,
         COALESCE(SUM(CASE WHEN is_active = 1 THEN chunk_count ELSE 0 END), 0) AS total_chunks,
         COALESCE(SUM(CASE WHEN is_active = 1 THEN char_count ELSE 0 END), 0) AS total_chars
       FROM documents`
    )
    .get() as {
    total_documents: number;
    active_documents: number | null;
    total_chunks: number;
    total_chars: number;
  };

  return {
    totalDocuments: row.total_documents ?? 0,
    activeDocuments: row.active_documents ?? 0,
    totalChunks: row.total_chunks ?? 0,
    totalChars: row.total_chars ?? 0,
  };
}

const STOP_WORDS = new Set([
  'la',
  'gi',
  'cua',
  'cho',
  've',
  'nhu',
  'the',
  'nao',
  'bao',
  'nhieu',
  'co',
  'duoc',
  'khong',
  'cac',
  'nhung',
  'trong',
  'va',
  'hoac',
  'toi',
  'muon',
  'hoi',
  'biet',
  'voi',
  'khi',
  'can',
  'phai',
  'hay',
  'mot',
  'nay',
  'kia',
  'do',
  'de',
  'tu',
  'den',
  'tai',
  'o',
  'ra',
  'vao',
  'thi',
  'ma',
  'neu',
  'bi',
  'sao',
  'what',
  'is',
  'the',
  'for',
  'of',
  'in',
  'and',
  'to',
  'how',
  'much',
  'many',
  'can',
  'do',
  'does',
]);

const FRAMING_TERMS = new Set([
  'quy',
  'trinh',
  'dieu',
  'tri',
  'thuoc',
  'lieu',
  'luong',
  'theo',
  'sach',
  'tai',
  'huong',
  'dan',
  'benh',
  'cach',
  'dung',
  'su',
  'phac',
  'do',
  'cho',
  'meo',
  'tren',
  'o',
  'trang',
  'chuong',
  'muc',
  'phan',
  'bai',
  'buoc',
  'gom',
  'nhung',
  'xin',
  'hoi',
  've',
  'vi',
  'du',
  'tinh',
  'chung',
  'phuong',
  'phap',
  'van',
  'de',
  'chi',
  'tiet',
  'cu',
  'the',
  'thong',
  'tin',
  'chuyen',
  'khao',
  'hoat',
  'chat',
  'tham',
]);

function extractSearchTerms(question: string): {
  specificRaw: string[];
  specificNorm: string[];
  allRaw: string[];
  allNorm: string[];
  bigrams: string[];
} {
  const cleanedRaw = question
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s.-]/gu, ' ')
    .split(/\s+/)
    .map((t) => t.replace(/^[.-]+|[.-]+$/g, ''))
    .filter((t) => t.length >= 2);

  const allRaw: string[] = [];
  const allNorm: string[] = [];
  const specificRaw: string[] = [];
  const specificNorm: string[] = [];
  const seenAll = new Set<string>();
  const seenSpecific = new Set<string>();

  for (const term of cleanedRaw) {
    const norm = normalizeVietnamese(term);
    if (norm.length < 2 || STOP_WORDS.has(norm)) continue;
    if (!seenAll.has(norm)) {
      seenAll.add(norm);
      allRaw.push(term);
      allNorm.push(norm);
    }
    if (!FRAMING_TERMS.has(norm) && !seenSpecific.has(norm)) {
      seenSpecific.add(norm);
      specificRaw.push(term);
      specificNorm.push(norm);
    }
  }

  // Fallback if all words were filtered as stopwords
  if (allNorm.length === 0) {
    for (const term of cleanedRaw) {
      const norm = normalizeVietnamese(term);
      if (norm.length >= 2 && !seenAll.has(norm)) {
        seenAll.add(norm);
        allRaw.push(term);
        allNorm.push(norm);
      }
    }
  }

  const primaryList = specificNorm.length > 0 ? specificNorm : allNorm;
  const bigrams: string[] = [];
  for (let i = 0; i < primaryList.length - 1; i++) {
    const pair = `${primaryList[i]} ${primaryList[i + 1]}`;
    if (pair.length >= 5) bigrams.push(pair);
  }

  return {
    specificRaw: (specificRaw.length > 0 ? specificRaw : allRaw).slice(0, 10),
    specificNorm: primaryList.slice(0, 10),
    allRaw: allRaw.slice(0, 14),
    allNorm: allNorm.slice(0, 14),
    bigrams: bigrams.slice(0, 8),
  };
}

function escapeFtsToken(token: string): string {
  const safe = token.replace(/["*^():\\]/g, '').trim();
  return safe ? `"${safe}"` : '';
}

export interface RetrievedPassage {
  documentId: string;
  docTitle: string;
  coverHint?: string;
  chunkIndex: number;
  content: string;
  prevTail?: string;
  nextHead?: string;
}

function extractCoverTitleHint(docId: string, docTitle: string): string | undefined {
  if (!docTitle.toLowerCase().startsWith('tài liệu nội bộ')) {
    return undefined;
  }
  const firstChunk = db
    .prepare(
      `SELECT content FROM document_chunks WHERE document_id = ? AND chunk_index = 0 LIMIT 1`
    )
    .get(docId) as { content: string } | undefined;
  if (!firstChunk?.content) return undefined;

  const firstLines = firstChunk.content
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 8)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Only expose cover hint when opening lines contain an explicit book/document header (not raw TOC lines)
  if (
    /formulary|bsava|plumb|handbook|nội khoa|chẩn đoán|sách|eduviet|eduvêt|lưu hành/i.test(
      firstLines
    )
  ) {
    return firstLines.slice(0, 180);
  }
  return undefined;
}

export interface SearchPassagesOptions {
  speciesFilter?: 'all' | 'dog' | 'cat';
  lookupFocus?: 'auto' | 'protocol' | 'drug';
  extraTerms?: string[];
}

export function searchRelevantPassagesWithMeta(
  question: string,
  limit = 10,
  options?: SearchPassagesOptions
): RetrievedPassage[] {
  const summary = getKnowledgeSummary();
  if (summary.activeDocuments === 0 || summary.totalChunks === 0) {
    return [];
  }

  // If the entire active corpus is compact, include all chunks directly so paraphrased queries never miss
  if (summary.totalChars <= 30000 && summary.totalChunks <= 30) {
    const allRows = db
      .prepare(
        `SELECT c.document_id, d.title AS doc_title, c.chunk_index, c.content
         FROM document_chunks c
         JOIN documents d ON d.id = c.document_id
         WHERE d.is_active = 1
         ORDER BY d.updated_at DESC, c.chunk_index ASC
         LIMIT 30`
      )
      .all() as Array<{
      document_id: string;
      doc_title: string;
      chunk_index: number;
      content: string;
    }>;

    const coverCache = new Map<string, string | undefined>();
    return allRows.map((r) => {
      if (!coverCache.has(r.document_id)) {
        coverCache.set(r.document_id, extractCoverTitleHint(r.document_id, r.doc_title));
      }
      return {
        documentId: r.document_id,
        docTitle: r.doc_title,
        coverHint: coverCache.get(r.document_id),
        chunkIndex: r.chunk_index,
        content: r.content,
      };
    });
  }

  const { specificRaw, specificNorm: extractedSpecificNorm, allNorm, bigrams } =
    extractSearchTerms(question);
  const extraNorm = (options?.extraTerms ?? [])
    .map((t) => normalizeVietnamese(t))
    .filter((t) => t.length >= 3 && !extractedSpecificNorm.includes(t));
  const specificNorm = [...extractedSpecificNorm, ...extraNorm.slice(0, 4)];
  if (specificNorm.length === 0) {
    return [];
  }

  const normalizedQuestion = normalizeVietnamese(question);
  const explicitDog = /\bcho\b/.test(normalizedQuestion);
  const explicitCat = /\bmeo\b/.test(normalizedQuestion);
  const asksDog =
    (explicitDog && !explicitCat) ||
    (!explicitDog && !explicitCat && options?.speciesFilter === 'dog');
  const asksCat =
    (explicitCat && !explicitDog) ||
    (!explicitDog && !explicitCat && options?.speciesFilter === 'cat');
  const asksTreatment =
    /\b(dieu tri|phac do|quy trinh|xu tri|cham soc|quan ly)\b/.test(normalizedQuestion) ||
    (options?.lookupFocus === 'protocol' &&
      !/\b(lieu|luong|mg\/kg|ml\/kg|doses)\b/.test(normalizedQuestion));
  const asksDose =
    /\b(lieu|luong|mg|ml|mcg|doses)\b/.test(normalizedQuestion) ||
    options?.lookupFocus === 'drug';

  const ftsRawTerms = specificRaw.map(escapeFtsToken).filter(Boolean);
  const ftsAndTerms = extractedSpecificNorm.map(escapeFtsToken).filter(Boolean);
  const ftsOrClauses: string[] = [];
  for (const t of specificRaw) {
    const escaped = escapeFtsToken(t);
    if (escaped) ftsOrClauses.push(`content:${escaped}`);
  }
  for (const t of specificNorm) {
    const escaped = escapeFtsToken(t);
    if (escaped) ftsOrClauses.push(`normalized_content:${escaped}`);
  }

  if (ftsOrClauses.length === 0) {
    return [];
  }

  type CandidateRow = {
    id: number;
    document_id: string;
    doc_title: string;
    chunk_index: number;
    content: string;
    normalized_content: string;
    rank: number;
  };

  let candidateRows: CandidateRow[] = [];
  const candidateIds = new Set<number>();

  const runFts = (query: string, rowLimit: number, rankBias = 0) => {
    try {
      const rows = db
        .prepare(
          `SELECT c.id, c.document_id, d.title AS doc_title, c.chunk_index, c.content, c.normalized_content, bm25(chunks_fts) AS rank
           FROM chunks_fts
           JOIN document_chunks c ON c.id = chunks_fts.rowid
           JOIN documents d ON d.id = c.document_id
           WHERE chunks_fts MATCH ?
             AND d.is_active = 1
           ORDER BY rank ASC
           LIMIT ?`
        )
        .all(query, rowLimit) as CandidateRow[];
      for (const r of rows) {
        if (!candidateIds.has(r.id)) {
          candidateIds.add(r.id);
          candidateRows.push({ ...r, rank: r.rank + rankBias });
        }
      }
    } catch {
      // Ignore syntax edge cases and proceed to fallback tiers
    }
  };

  // Tier 0a: Exact accented terms + "dieu tri" when asking about a treatment protocol
  if (asksTreatment && ftsRawTerms.length >= 1) {
    const treatRawQuery =
      ftsRawTerms
        .slice(0, 3)
        .map((t) => `content:${t}`)
        .join(' AND ') + ' AND normalized_content:"dieu" AND normalized_content:"tri"';
    runFts(treatRawQuery, 45, -1.5);
  }

  // Tier 0b: Exact accented AND query on top 3 terms (separates e.g. "viêm tụy" from "viêm tủy")
  if (ftsRawTerms.length >= 2) {
    const rawAndQuery = ftsRawTerms
      .slice(0, 3)
      .map((t) => `content:${t}`)
      .join(' AND ');
    runFts(rawAndQuery, 60, -0.8);
  }

  // Tier 1: Normalized AND query on top 3 terms
  if (candidateRows.length < 35 && ftsAndTerms.length >= 2) {
    const andQuery = ftsAndTerms
      .slice(0, 3)
      .map((t) => `normalized_content:${t}`)
      .join(' AND ');
    runFts(andQuery, 90, 0);
  }

  // Tier 2: FTS5 OR query fallback
  if (candidateRows.length < 30) {
    runFts(ftsOrClauses.join(' OR '), 90, 0);
  }

  // Tier 3: Boost candidate pool with exact bigram/key-term LIKE matches when still sparse
  if (candidateRows.length < 40) {
    const keyTerms = [
      ...bigrams.slice(0, 3),
      ...specificNorm.filter((t) => t.length >= 4).sort((a, b) => b.length - a.length).slice(0, 4),
    ];

    if (keyTerms.length > 0) {
      const likeWhere = keyTerms.map(() => 'c.normalized_content LIKE ?').join(' OR ');
      const likeParams = keyTerms.map((t) => `%${t}%`);
      const extraRows = db
        .prepare(
          `SELECT c.id, c.document_id, d.title AS doc_title, c.chunk_index, c.content, c.normalized_content, -2.0 AS rank
           FROM document_chunks c
           JOIN documents d ON d.id = c.document_id
           WHERE d.is_active = 1 AND (${likeWhere})
           LIMIT 80`
        )
        .all(...likeParams) as CandidateRow[];

      for (const row of extraRows) {
        if (!candidateIds.has(row.id)) {
          candidateIds.add(row.id);
          candidateRows.push(row);
        }
      }
    }
  }

  if (candidateRows.length === 0) {
    return [];
  }

  const rawBigrams: string[] = [];
  for (let i = 0; i < specificRaw.length - 1; i++) {
    const pair = `${specificRaw[i]} ${specificRaw[i + 1]}`;
    if (pair.length >= 5) rawBigrams.push(pair);
  }

  // Re-rank candidates strongly favoring accented exact matches, treatment/dose intent & species match
  const scored = candidateRows.map((row) => {
    const lowerRaw = row.content.toLowerCase();

    let specificHits = 0;
    for (const term of specificNorm) {
      if (row.normalized_content.includes(term)) {
        specificHits += 1;
      }
    }
    let rawHits = 0;
    for (const term of specificRaw) {
      if (lowerRaw.includes(term)) {
        rawHits += 1;
      }
    }
    let secondaryHits = 0;
    for (const term of allNorm) {
      if (!specificNorm.includes(term) && row.normalized_content.includes(term)) {
        secondaryHits += 1;
      }
    }
    let bigramHits = 0;
    for (const bg of bigrams) {
      if (row.normalized_content.includes(bg)) {
        bigramHits += 1;
      }
    }
    let rawBigramHits = 0;
    for (const bg of rawBigrams) {
      if (lowerRaw.includes(bg)) {
        rawBigramHits += 1;
      }
    }

    const specificCoverage = specificHits / specificNorm.length;
    const rawCoverage = specificRaw.length > 0 ? rawHits / specificRaw.length : 0;
    const phraseBonus =
      normalizedQuestion.length >= 6 && row.normalized_content.includes(normalizedQuestion)
        ? 4
        : 0;
    // Slight preference for actual content sections over dense dotted Table-of-Contents lines
    const isTocHeavy = (row.content.match(/\.{6,}/g) || []).length >= 3;
    const tocPenalty = isTocHeavy ? -3.2 : 0;

    const hasTreatmentContent =
      /\b(dieu tri|phac do|lieu phap|giam dau|dich truyen|chong non|khang sinh|treatment|chi dinh|quan ly|xu tri|yeu to chinh|theo doi)\b/.test(
        row.normalized_content
      );
    const hasDoseContent = /\b(doses|dosages|mg\/kg|ml\/kg|mcg\/kg|i\.v\.|i\.m\.|p\.o\.|s\.c\.|iv|im|po|sc|q\d+h|lieu)\b/.test(
      row.normalized_content
    );

    const anchorTopic = bigrams[0] || specificNorm[0] || '';
    const hasTreatmentHeadingPhrase =
      asksTreatment &&
      anchorTopic.length >= 4 &&
      new RegExp(`\\b(dieu tri|phac do|xu tri|quan ly)\\s+${anchorTopic}\\b`).test(
        row.normalized_content
      );

    const hasFormularyMonograph =
      /\b(?:formulations|contraindications|adverse reactions|drug interactions|safety and handling):|\b(?:doses|prescriber highlights|uses\/indications|pharmacology\/actions|dosages|contraindications\/precautions)\b/i.test(
        row.content
      );
    const hasExactDrugHeader =
      asksDose &&
      specificNorm.some(
        (t) =>
          t.length >= 4 &&
          (new RegExp(
            `\\b${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\([^)]+\\)\\s*(?:pom|gsl|nfa|formulations)`,
            'i'
          ).test(row.normalized_content) ||
            new RegExp(
              `\\b${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[a-z\\s]{0,24}\\n\\([^)]+\\)[\\s\\S]{0,160}prescriber highlights`,
              'i'
            ).test(row.normalized_content))
      );

    const intentSignal =
      (asksTreatment && hasTreatmentContent ? 2.0 : 0) +
      (hasTreatmentHeadingPhrase ? 4.5 : 0) +
      (asksDose && hasDoseContent ? 2.2 : 0) +
      (asksDose && hasFormularyMonograph ? 3.5 : 0) +
      (hasExactDrugHeader ? 3.0 : 0) +
      (!asksTreatment && !asksDose && (hasDoseContent || hasTreatmentContent) ? 0.5 : 0);

    // Stronger species match signal when user specifies dog vs cat
    const hasDog = /\b(cho|dogs?|canine)\b/.test(row.normalized_content);
    const hasCat = /\b(meo|cats?|feline)\b/.test(row.normalized_content);
    let speciesSignal = 0;
    if (asksDog) {
      speciesSignal = hasDog && !hasCat ? 2.0 : hasDog ? 0.8 : hasCat ? -2.6 : 0;
    } else if (asksCat) {
      speciesSignal = hasCat && !hasDog ? 2.0 : hasCat ? 0.8 : hasDog ? -2.6 : 0;
    }

    // Boost drug/section monograph headers
    const firstNonEmpty = row.normalized_content.slice(0, 140);
    const headerBoost = specificNorm.some((t) => t.length >= 4 && firstNonEmpty.includes(t))
      ? 0.9
      : 0;

    const bm25Boost = Math.max(0, -row.rank * 0.25);
    const totalScore =
      specificCoverage * 7.5 +
      rawCoverage * 3.0 +
      specificHits * 1.4 +
      bigramHits * 2.0 +
      rawBigramHits * 2.5 +
      secondaryHits * 0.25 +
      phraseBonus +
      intentSignal +
      speciesSignal +
      headerBoost +
      bm25Boost +
      tocPenalty;

    return { row, score: totalScore, specificHits };
  });

  scored.sort((a, b) => b.score - a.score);

  const effectiveLimit = Math.max(1, Math.min(limit, asksTreatment ? 5 : 6));
  const topHits = scored.slice(0, effectiveLimit).map((item) => item.row);
  const selectedKeySet = new Set(topHits.map((h) => `${h.document_id}::${h.chunk_index}`));
  const coverCache = new Map<string, string | undefined>();

  const getNeighborStmt = db.prepare(
    `SELECT content FROM document_chunks WHERE document_id = ? AND chunk_index = ? LIMIT 1`
  );

  return topHits.map((hit, idx) => {
    if (!coverCache.has(hit.document_id)) {
      coverCache.set(hit.document_id, extractCoverTitleHint(hit.document_id, hit.doc_title));
    }

    const hasPrevSelected = selectedKeySet.has(`${hit.document_id}::${hit.chunk_index - 1}`);
    const prevRow =
      !hasPrevSelected && hit.chunk_index > 0
        ? (getNeighborStmt.get(hit.document_id, hit.chunk_index - 1) as
            | { content: string }
            | undefined)
        : undefined;

    // For top treatment or drug-monograph hits, read up to 3 sequential following chunks so protocols & 8-section monographs aren't truncated
    const isMonographHit =
      options?.lookupFocus === 'drug' ||
      asksDose ||
      /\b(?:Formulations|Action|Contraindications|DOSES|Prescriber Highlights|Dosages|Uses\/Indications):?/i.test(
        hit.content
      );
    const maxFollowingChunks =
      (asksTreatment || isMonographHit) && idx === 0
        ? 3
        : (asksTreatment || isMonographHit) && idx <= 2
          ? 2
          : 1;
    const nextCharBudget =
      (asksTreatment || isMonographHit) && idx === 0
        ? 2500
        : (asksTreatment || isMonographHit) && idx <= 2
          ? 1500
          : idx < 4
            ? 450
            : 200;

    let nextCombined = '';
    for (let offset = 1; offset <= maxFollowingChunks; offset++) {
      const targetIdx = hit.chunk_index + offset;
      if (selectedKeySet.has(`${hit.document_id}::${targetIdx}`)) {
        break;
      }
      const nextRow = getNeighborStmt.get(hit.document_id, targetIdx) as
        | { content: string }
        | undefined;
      if (!nextRow?.content) break;
      // Avoid duplicating chunk overlap: advance past ~140-char overlap on offset >= 2
      const addition = offset === 1 ? nextRow.content : nextRow.content.slice(140);
      nextCombined += (nextCombined ? ' ' : '') + addition;
      if (nextCombined.length >= nextCharBudget) break;
    }

    return {
      documentId: hit.document_id,
      docTitle: hit.doc_title,
      coverHint: coverCache.get(hit.document_id),
      chunkIndex: hit.chunk_index,
      content: hit.content,
      prevTail: prevRow?.content ? prevRow.content.slice(-220).trim() : undefined,
      nextHead: nextCombined ? nextCombined.slice(0, nextCharBudget).trim() : undefined,
    };
  });
}

/**
 * Compatibility helper returning passage strings.
 */
export function searchRelevantPassages(question: string, limit = 6): string[] {
  return searchRelevantPassagesWithMeta(question, limit).map((p) => p.content);
}
