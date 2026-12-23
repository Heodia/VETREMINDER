import fs from 'node:fs';
import path from 'node:path';
import { extractText } from 'unpdf';
import { createDocument, db, setMeta } from './db.ts';
import { cleanExtractedText, repairVietnameseOcrText } from '../src/lib/standalone/textProcessing.ts';

const SEED_DIR = process.env.SEED_DOCS_DIR
  ? path.resolve(process.env.SEED_DOCS_DIR)
  : path.resolve(process.cwd(), 'server_data', 'seed_docs');

let indexingInProgress = false;
let seedPromise: Promise<void> | null = null;

export function isInitialIndexingInProgress(): boolean {
  return indexingInProgress;
}

export async function waitForInitialSeed(): Promise<void> {
  if (!seedPromise) {
    await startInitialSeedInBackground();
    return;
  }
  await seedPromise;
}

export async function extractTextFromBuffer(
  buffer: Buffer,
  fileType: 'pdf' | 'txt' | 'md'
): Promise<{ text: string; totalPages?: number }> {
  if (fileType === 'txt' || fileType === 'md') {
    return { text: cleanExtractedText(buffer.toString('utf8')) };
  }

  const uint8 = new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  const result = await extractText(uint8, { mergePages: true });
  const rawText = Array.isArray(result.text) ? result.text.join('\n\n') : String(result.text ?? '');
  const cleaned = cleanExtractedText(rawText);
  return {
    text: repairVietnameseOcrText(cleaned),
    totalPages: typeof result.totalPages === 'number' ? result.totalPages : undefined,
  };
}

export function startInitialSeedInBackground(): Promise<void> {
  if (seedPromise) return seedPromise;

  seedPromise = (async () => {
    await Promise.resolve();

    if (!fs.existsSync(SEED_DIR)) {
      setMeta('initial_seed_v1_completed', 'true');
      return;
    }

    const entries = fs
      .readdirSync(SEED_DIR)
      .filter((name) => name.toLowerCase().endsWith('.pdf'))
      .sort();

    if (entries.length === 0) {
      setMeta('initial_seed_v1_completed', 'true');
      return;
    }

    const existingDocs = db
      .prepare('SELECT title, seed_key FROM documents')
      .all() as Array<{ title: string; seed_key: string | null }>;
    const existingSeedKeys = new Set(
      existingDocs.map((r) => r.seed_key).filter((k): k is string => Boolean(k))
    );
    const existingTitles = new Set(existingDocs.map((r) => r.title));

    const pendingFiles: Array<{ fileName: string; index: number; fileSeedKey: string }> = [];
    let index = 1;
    for (const fileName of entries) {
      const fullPath = path.resolve(SEED_DIR, fileName);
      if (!fullPath.startsWith(SEED_DIR + path.sep)) continue;

      const stat = fs.statSync(fullPath);
      const legacySizeKey = `seed_${index}_${stat.size}`;
      const legacyZeroKey = `seed_${index}_0`;
      const fileSeedKey = `seed_file_${fileName}_${stat.size}`;

      const alreadyPresent =
        existingSeedKeys.has(fileSeedKey) ||
        existingSeedKeys.has(legacySizeKey) ||
        existingSeedKeys.has(legacyZeroKey);

      if (!alreadyPresent) {
        pendingFiles.push({ fileName, index, fileSeedKey });
      }
      index += 1;
    }

    if (pendingFiles.length === 0) {
      setMeta('initial_seed_v1_completed', 'true');
      return;
    }

    let nextDocNumber = existingDocs.length + 1;
    const allocNeutralTitle = () => {
      let candidate = `Tài liệu nội bộ ${String(nextDocNumber).padStart(2, '0')}`;
      while (existingTitles.has(candidate)) {
        nextDocNumber += 1;
        candidate = `Tài liệu nội bộ ${String(nextDocNumber).padStart(2, '0')}`;
      }
      existingTitles.add(candidate);
      nextDocNumber += 1;
      return candidate;
    };

    indexingInProgress = true;
    try {
      for (const item of pendingFiles) {
        const fullPath = path.resolve(SEED_DIR, item.fileName);
        try {
          const buffer = fs.readFileSync(fullPath);
          const { text } = await extractTextFromBuffer(buffer, 'pdf');
          if (text.length >= 20) {
            const neutralTitle = allocNeutralTitle();
            createDocument({
              title: neutralTitle,
              sourceType: 'pdf',
              content: text,
              seedKey: item.fileSeedKey,
              isActive: true,
            });
          }
        } catch (err) {
          console.error(`Failed to index seed document #${item.index}:`, err);
        }
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      setMeta('initial_seed_v1_completed', 'true');
    } finally {
      indexingInProgress = false;
    }
  })();

  return seedPromise;
}
