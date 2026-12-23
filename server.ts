import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { requireAdmin } from './server/auth.ts';
import {
  createDocument,
  deleteDocument,
  getAdminDocument,
  getKnowledgeSummary,
  getLookupStats,
  listAdminDocuments,
  updateDocument,
  updateLegacyLookupCounts,
} from './server/db.ts';
import { LookupServiceError, processPublicLookup } from './server/lookupService.ts';
import {
  getAvailableDrugInitials,
  listDrugsByPrefix,
  suggestDrugs,
} from './server/drugIndex.ts';
import {
  extractTextFromBuffer,
  isInitialIndexingInProgress,
  startInitialSeedInBackground,
  waitForInitialSeed,
} from './server/pdfExtractor.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const HOST = process.env.HOST || '0.0.0.0';
const STATIC_DIR = process.env.STATIC_DIR || path.resolve(__dirname, 'dist');
const IS_PROD = process.env.NODE_ENV === 'production';

function resolveServerPort(): number {
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--port' && args[i + 1]) {
      const parsed = Number(args[i + 1]);
      if (Number.isInteger(parsed) && parsed > 0 && parsed < 65536) return parsed;
    } else if (arg.startsWith('--port=')) {
      const parsed = Number(arg.slice('--port='.length));
      if (Number.isInteger(parsed) && parsed > 0 && parsed < 65536) return parsed;
    }
  }
  const envPort = Number(process.env.PORT);
  if (Number.isInteger(envPort) && envPort > 0 && envPort < 65536) {
    // In dev preview containers, Cloud Run sets PORT=8080 (occupied by nginx) while dev server expects 3000
    if (!IS_PROD && envPort === 8080) {
      return 3000;
    }
    return envPort;
  }
  return 3000;
}

const PORT = resolveServerPort();

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  if (req.path === '/manifest.webmanifest') {
    res.type('application/manifest+json; charset=utf-8');
  }
  next();
});

app.use(express.json({ limit: '2mb' }));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 35 * 1024 * 1024, // 35 MB max per uploaded internal document
    files: 1,
  },
});

function detectFileType(fileName: string, mimeType: string): 'pdf' | 'txt' | 'md' | null {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.pdf') || mimeType === 'application/pdf') return 'pdf';
  if (lower.endsWith('.md') || mimeType === 'text/markdown') return 'md';
  if (lower.endsWith('.txt') || mimeType === 'text/plain') return 'txt';
  return null;
}

const DEFAULT_CAPACITOR_ORIGINS = new Set<string>([
  'https://localhost',
  'capacitor://localhost',
]);

function getAllowedCorsOrigins(): Set<string> {
  const allowed = new Set<string>(DEFAULT_CAPACITOR_ORIGINS);
  const appUrl = (process.env.APP_URL || '').trim();
  if (appUrl) {
    try {
      allowed.add(new URL(appUrl).origin);
    } catch {
      // Ignore malformed APP_URL
    }
  }
  const extra = (process.env.CORS_ALLOWED_ORIGINS || '').trim();
  if (extra) {
    for (const raw of extra.split(',')) {
      const candidate = raw.trim().replace(/\/+$/, '');
      if (candidate) {
        try {
          allowed.add(new URL(candidate).origin);
        } catch {
          // Ignore invalid origin entry
        }
      }
    }
  }
  return allowed;
}

const ALLOWED_CORS_ORIGINS = getAllowedCorsOrigins();

app.use('/api', (req: Request, res: Response, next: NextFunction) => {
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
  const host = req.get('host');
  const isSameHostOrigin =
    Boolean(origin) &&
    Boolean(host) &&
    (origin === `https://${host}` || origin === `http://${host}`);

  if (origin && (ALLOWED_CORS_ORIGINS.has(origin) || isSameHostOrigin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('Access-Control-Max-Age', '86400');
  }

  if (req.method === 'OPTIONS') {
    if (!origin || ALLOWED_CORS_ORIGINS.has(origin) || isSameHostOrigin) {
      res.status(204).end();
      return;
    }
    res.status(403).json({ error: 'Origin không được phép truy cập API.' });
    return;
  }

  next();
});

// ============================================================================
// PUBLIC API ROUTES (Strict minimal surface — zero document leaks)
// ============================================================================

app.get('/api/stats', (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  const stats = getLookupStats();
  res.json({
    ...stats,
    stats,
  });
});

app.get('/api/drugs/suggest', async (req: Request, res: Response) => {
  try {
    await waitForInitialSeed();
    const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 120) : '';
    const prefix = typeof req.query.prefix === 'string' ? req.query.prefix.trim().slice(0, 12) : '';
    const includeInitials = req.query.initials === '1' || req.query.initials === 'true';
    const rawLimit = Number(req.query.limit);
    const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(48, Math.floor(rawLimit))) : 8;

    res.setHeader('Cache-Control', 'no-store');

    if (prefix) {
      const suggestions = listDrugsByPrefix(prefix, limit);
      res.json({
        suggestions,
        hasExactOrPrefix: suggestions.length > 0,
        ...(includeInitials ? { initials: getAvailableDrugInitials() } : {}),
      });
      return;
    }

    if (!q) {
      res.json({
        suggestions: [],
        hasExactOrPrefix: false,
        ...(includeInitials ? { initials: getAvailableDrugInitials() } : {}),
      });
      return;
    }

    const result = suggestDrugs(q, limit);
    res.json({
      ...result,
      ...(includeInitials ? { initials: getAvailableDrugInitials() } : {}),
    });
  } catch (err) {
    console.error('Drug suggest error:', err);
    res.status(500).json({ error: 'Không thể dò tên hoạt chất lúc này.' });
  }
});

app.post('/api/lookup', async (req: Request, res: Response) => {
  try {
    const body = req.body as {
      question?: unknown;
      requestId?: unknown;
      speciesFilter?: unknown;
      lookupFocus?: unknown;
    };
    const question = typeof body.question === 'string' ? body.question.trim() : '';
    const requestId = typeof body.requestId === 'string' ? body.requestId.trim() : '';
    const speciesFilter =
      body.speciesFilter === 'dog' || body.speciesFilter === 'cat' ? body.speciesFilter : 'all';
    const lookupFocus =
      body.lookupFocus === 'protocol' || body.lookupFocus === 'drug' ? body.lookupFocus : 'auto';

    if (!question) {
      const stats = getLookupStats();
      res.status(400).json({
        error: 'Vui lòng nhập câu hỏi trước khi tra cứu.',
        totalLookups: stats.totalLookups,
        stats,
      });
      return;
    }

    if (question.length > 1000) {
      const stats = getLookupStats();
      res.status(400).json({
        error: 'Câu hỏi quá dài (tối đa 1.000 ký tự). Vui lòng rút gọn và thử lại.',
        totalLookups: stats.totalLookups,
        stats,
      });
      return;
    }

    if (!requestId || requestId.length < 8 || requestId.length > 128 || !/^[a-zA-Z0-9_-]+$/.test(requestId)) {
      const stats = getLookupStats();
      res.status(400).json({
        error: 'Mã yêu cầu không hợp lệ.',
        totalLookups: stats.totalLookups,
        stats,
      });
      return;
    }

    const result = await processPublicLookup(question, requestId, { speciesFilter, lookupFocus });

    // Strictly return ONLY answer, status, lookup stats, structured display fields, and active-ingredient suggestions
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      status: result.status,
      answer: result.answer,
      totalLookups: result.totalLookups,
      ...(result.lookupCategory ? { lookupCategory: result.lookupCategory } : {}),
      ...(typeof result.counted === 'boolean' ? { counted: result.counted } : {}),
      ...(result.stats ? { stats: result.stats } : {}),
      ...(result.structured ? { structured: result.structured } : {}),
      ...(result.suggestions ? { suggestions: result.suggestions } : {}),
      ...(result.relatedSuggestions ? { relatedSuggestions: result.relatedSuggestions } : {}),
    });
  } catch (err) {
    console.error('Lookup error:', err);
    const stats = getLookupStats();
    if (err instanceof LookupServiceError) {
      res.status(err.statusCode).json({
        error: err.message,
        totalLookups: stats.totalLookups,
        stats,
      });
      return;
    }
    res.status(500).json({
      error: 'Không thể xử lý yêu cầu tra cứu vào lúc này. Vui lòng thử lại sau.',
      totalLookups: stats.totalLookups,
      stats,
    });
  }
});

// ============================================================================
// ADMIN API ROUTES (Server-side Firebase ID Token + Admin Email verification)
// ============================================================================

app.get('/api/admin/me', requireAdmin, (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  const stats = getLookupStats();
  res.json({
    admin: req.adminUser,
    totalLookups: stats.totalLookups,
    stats,
    summary: {
      ...getKnowledgeSummary(),
      indexing: isInitialIndexingInProgress(),
    },
  });
});

app.put('/api/admin/stats/legacy', requireAdmin, (req: Request, res: Response) => {
  const body = req.body as {
    legacyDrugLookups?: unknown;
    legacyProtocolLookups?: unknown;
    legacyOtherLookups?: unknown;
  };

  const parseCount = (val: unknown): number | null => {
    if (val === undefined || val === null || val === '') return 0;
    const num = typeof val === 'number' ? val : Number(val);
    if (!Number.isInteger(num) || num < 0 || num > 100_000_000) return null;
    return num;
  };

  const legacyDrugLookups = parseCount(body.legacyDrugLookups);
  const legacyProtocolLookups = parseCount(body.legacyProtocolLookups);
  const legacyOtherLookups = parseCount(body.legacyOtherLookups);

  if (
    legacyDrugLookups === null ||
    legacyProtocolLookups === null ||
    legacyOtherLookups === null
  ) {
    res.status(400).json({
      error: 'Số lượt tra cứu phiên bản cũ phải là số nguyên không âm hợp lệ.',
    });
    return;
  }

  const stats = updateLegacyLookupCounts({
    legacyDrugLookups,
    legacyProtocolLookups,
    legacyOtherLookups,
  });

  res.setHeader('Cache-Control', 'no-store');
  res.json({
    totalLookups: stats.totalLookups,
    stats,
  });
});

app.get('/api/admin/documents', requireAdmin, (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  const stats = getLookupStats();
  res.json({
    documents: listAdminDocuments(),
    totalLookups: stats.totalLookups,
    stats,
    summary: {
      ...getKnowledgeSummary(),
      indexing: isInitialIndexingInProgress(),
    },
  });
});

app.get('/api/admin/documents/:id', requireAdmin, (req: Request, res: Response) => {
  const docId = String(req.params.id || '');
  if (!/^[a-zA-Z0-9_-]{4,64}$/.test(docId)) {
    res.status(400).json({ error: 'Mã tài liệu không hợp lệ.' });
    return;
  }

  const doc = getAdminDocument(docId);
  if (!doc) {
    res.status(404).json({ error: 'Không tìm thấy tài liệu.' });
    return;
  }

  res.setHeader('Cache-Control', 'no-store');
  res.json({ document: doc });
});

app.post(
  '/api/admin/documents',
  requireAdmin,
  upload.single('file'),
  async (req: Request, res: Response) => {
    try {
      let title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
      let content = typeof req.body?.content === 'string' ? req.body.content.trim() : '';
      let sourceType: 'pdf' | 'txt' | 'md' | 'text' = 'text';

      if (req.file) {
        const detected = detectFileType(req.file.originalname, req.file.mimetype);
        if (!detected) {
          res.status(400).json({
            error: 'Chỉ hỗ trợ tải lên tệp định dạng PDF, TXT hoặc Markdown (.md).',
          });
          return;
        }
        sourceType = detected;
        const extracted = await extractTextFromBuffer(req.file.buffer, detected);
        content = extracted.text;

        if (!content || content.length < 10) {
          res.status(400).json({
            error:
              'Không trích xuất được nội dung văn bản từ tệp này (tệp có thể là ảnh scan hoặc rỗng). Vui lòng kiểm tra lại hoặc dán nội dung văn bản trực tiếp.',
          });
          return;
        }

        if (!title) {
          title = `Tài liệu nội bộ (${new Date().toLocaleDateString('vi-VN')})`;
        }
      } else {
        if (!title || title.length > 160) {
          res.status(400).json({
            error: 'Vui lòng nhập tiêu đề tài liệu (tối đa 160 ký tự).',
          });
          return;
        }
        if (!content || content.length < 10) {
          res.status(400).json({
            error: 'Nội dung tài liệu cần có ít nhất 10 ký tự.',
          });
          return;
        }
      }

      const created = createDocument({
        title: title.slice(0, 160),
        sourceType,
        content,
        isActive: true,
      });

      res.status(201).json({
        document: created,
        summary: {
          ...getKnowledgeSummary(),
          indexing: isInitialIndexingInProgress(),
        },
      });
    } catch (err) {
      console.error('Admin document create error:', err);
      res.status(500).json({ error: 'Không thể xử lý và lưu tài liệu. Vui lòng thử lại.' });
    }
  }
);

app.put(
  '/api/admin/documents/:id',
  requireAdmin,
  upload.single('file'),
  async (req: Request, res: Response) => {
    try {
      const docId = String(req.params.id || '');
      if (!/^[a-zA-Z0-9_-]{4,64}$/.test(docId)) {
        res.status(400).json({ error: 'Mã tài liệu không hợp lệ.' });
        return;
      }

      const title =
        typeof req.body?.title === 'string' && req.body.title.trim()
          ? req.body.title.trim().slice(0, 160)
          : undefined;

      let content: string | undefined =
        typeof req.body?.content === 'string' ? req.body.content.trim() : undefined;
      let sourceType: 'pdf' | 'txt' | 'md' | 'text' | undefined;

      if (req.file) {
        const detected = detectFileType(req.file.originalname, req.file.mimetype);
        if (!detected) {
          res.status(400).json({
            error: 'Chỉ hỗ trợ tệp định dạng PDF, TXT hoặc Markdown (.md).',
          });
          return;
        }
        sourceType = detected;
        const extracted = await extractTextFromBuffer(req.file.buffer, detected);
        content = extracted.text;
        if (!content || content.length < 10) {
          res.status(400).json({
            error: 'Không trích xuất được nội dung văn bản từ tệp thay thế.',
          });
          return;
        }
      } else if (content !== undefined && content.length < 10) {
        res.status(400).json({ error: 'Nội dung tài liệu cần có ít nhất 10 ký tự.' });
        return;
      }

      const isActive =
        typeof req.body?.isActive === 'boolean'
          ? req.body.isActive
          : req.body?.isActive === 'true'
            ? true
            : req.body?.isActive === 'false'
              ? false
              : undefined;

      const updated = updateDocument({
        id: docId,
        title,
        sourceType,
        content,
        isActive,
      });

      if (!updated) {
        res.status(404).json({ error: 'Không tìm thấy tài liệu để cập nhật.' });
        return;
      }

      res.json({
        document: updated,
        summary: {
          ...getKnowledgeSummary(),
          indexing: isInitialIndexingInProgress(),
        },
      });
    } catch (err) {
      console.error('Admin document update error:', err);
      res.status(500).json({ error: 'Không thể cập nhật tài liệu.' });
    }
  }
);

app.patch('/api/admin/documents/:id/toggle', requireAdmin, (req: Request, res: Response) => {
  const docId = String(req.params.id || '');
  if (!/^[a-zA-Z0-9_-]{4,64}$/.test(docId)) {
    res.status(400).json({ error: 'Mã tài liệu không hợp lệ.' });
    return;
  }

  const existing = getAdminDocument(docId);
  if (!existing) {
    res.status(404).json({ error: 'Không tìm thấy tài liệu.' });
    return;
  }

  const updated = updateDocument({ id: docId, isActive: !existing.isActive });
  res.json({
    document: updated,
    summary: {
      ...getKnowledgeSummary(),
      indexing: isInitialIndexingInProgress(),
    },
  });
});

app.delete('/api/admin/documents/:id', requireAdmin, (req: Request, res: Response) => {
  const docId = String(req.params.id || '');
  if (!/^[a-zA-Z0-9_-]{4,64}$/.test(docId)) {
    res.status(400).json({ error: 'Mã tài liệu không hợp lệ.' });
    return;
  }

  const deleted = deleteDocument(docId);
  if (!deleted) {
    res.status(404).json({ error: 'Không tìm thấy tài liệu để xóa.' });
    return;
  }

  res.json({
    deleted: true,
    summary: {
      ...getKnowledgeSummary(),
      indexing: isInitialIndexingInProgress(),
    },
  });
});

// Catch unknown /api/* routes with clean 404 JSON
app.use('/api', (_req: Request, res: Response) => {
  res.status(404).json({ error: 'Không tìm thấy điểm cuối API.' });
});

// Multer & Express JSON error handler
app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      res.status(413).json({ error: 'Tệp tải lên vượt quá giới hạn 35 MB.' });
      return;
    }
    res.status(400).json({ error: 'Lỗi tải tệp lên máy chủ.' });
    return;
  }
  console.error('Server error:', err);
  res.status(500).json({ error: 'Đã xảy ra lỗi hệ thống.' });
});

async function startServer() {
  if (!IS_PROD) {
    const viteReady = import('vite').then(({ createServer: createViteServer }) =>
      createViteServer({
        server: {
          middlewareMode: true,
          ...(process.env.DISABLE_HMR === 'true' ? { hmr: false, watch: null } : {}),
        },
        appType: 'spa',
      })
    );
    app.use((req, res, next) => {
      viteReady
        .then((vite) => vite.middlewares(req, res, next))
        .catch(next);
    });
  } else {
    const distDir = STATIC_DIR;
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, HOST, () => {
    console.log(`Tra cứu quy trình điều trị & thuốc theo sách server listening on http://${HOST}:${PORT}`);
    // Defer initial background PDF indexing slightly so server readiness checks finish cleanly first
    const seedTimer = setTimeout(() => {
      startInitialSeedInBackground().catch((err) => {
        console.error('Background seed error:', err);
      });
    }, 1500);
    seedTimer.unref();
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
