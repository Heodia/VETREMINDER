import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { extractText } from 'unpdf';
import { buildDrugIndexFromContents } from '../src/lib/standalone/drugIndex.ts';
import {
  chunkText,
  cleanExtractedText,
  extractCoverTitleHint,
  repairVietnameseOcrText,
} from '../src/lib/standalone/textProcessing.ts';

interface Args {
  seedDir: string;
  outDir: string;
  expectedCount?: number;
}

function parseArgs(): Args {
  const args = process.argv.slice(2);
  let seedDir = process.env.SEED_DOCS_DIR || 'server_data/seed_docs';
  let outDir = 'public/standalone-data';
  let expectedCount: number | undefined;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--seed-dir') seedDir = args[++i];
    else if (args[i] === '--out') outDir = args[++i];
    else if (args[i] === '--expected-count') expectedCount = Number(args[++i]);
    else throw new Error(`Unknown argument: ${args[i]}`);
  }
  return { seedDir: path.resolve(seedDir), outDir: path.resolve(outDir), expectedCount };
}

function writeGzipJson(filePath: string, value: unknown): number {
  const json = Buffer.from(JSON.stringify(value), 'utf8');
  const gz = zlib.gzipSync(json, { level: 9 });
  fs.writeFileSync(filePath, gz);
  return gz.length;
}

async function main(): Promise<void> {
  const { seedDir, outDir, expectedCount } = parseArgs();
  if (!fs.existsSync(seedDir)) throw new Error(`Seed directory not found: ${seedDir}`);
  const files = fs.readdirSync(seedDir).filter((name) => name.toLowerCase().endsWith('.pdf')).sort();
  if (files.length === 0) throw new Error(`No PDF files found in ${seedDir}`);
  if (expectedCount !== undefined && files.length !== expectedCount) {
    throw new Error(`Expected ${expectedCount} seed PDFs, found ${files.length}`);
  }

  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });

  const documents: Array<Record<string, unknown>> = [];
  const allContents: string[] = [];
  let totalChunks = 0;
  let totalChars = 0;
  let totalCompressedBytes = 0;

  for (let index = 0; index < files.length; index++) {
    const fileName = files[index];
    const buffer = fs.readFileSync(path.join(seedDir, fileName));
    const uint8 = new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
    const result = await extractText(uint8, { mergePages: true });
    const rawText = Array.isArray(result.text) ? result.text.join('\n\n') : String(result.text ?? '');
    const text = repairVietnameseOcrText(cleanExtractedText(rawText));
    if (text.length < 20) throw new Error(`Seed document ${index + 1} produced no usable text`);
    const chunks = chunkText(text);
    allContents.push(...chunks);
    const title = `Tài liệu nội bộ ${String(index + 1).padStart(2, '0')}`;
    const dataFile = `doc-${String(index + 1).padStart(2, '0')}.json.gz`;
    const compressedBytes = writeGzipJson(path.join(outDir, dataFile), {
      documentIndex: index,
      chunks,
    });
    totalCompressedBytes += compressedBytes;
    totalChunks += chunks.length;
    totalChars += text.length;
    documents.push({
      id: `seed-${index + 1}`,
      title,
      coverHint: extractCoverTitleHint(title, chunks[0]),
      chunkCount: chunks.length,
      charCount: text.length,
      dataFile,
      compressedBytes,
    });
    console.log(`Exported seed ${index + 1}/${files.length}: ${chunks.length} chunks, ${compressedBytes} gzip bytes`);
  }

  const drugs = buildDrugIndexFromContents(allContents);
  const drugsCompressedBytes = writeGzipJson(path.join(outDir, 'drugs.json.gz'), { drugs });
  totalCompressedBytes += drugsCompressedBytes;

  const manifest = {
    formatVersion: 1,
    generatedAt: new Date().toISOString(),
    documentCount: documents.length,
    totalChunks,
    totalChars,
    drugCount: drugs.length,
    drugsFile: 'drugs.json.gz',
    documents,
  };
  fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  console.log(JSON.stringify({
    documents: documents.length,
    totalChunks,
    totalChars,
    drugCount: drugs.length,
    compressedBytes: totalCompressedBytes,
    outDir,
  }, null, 2));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
