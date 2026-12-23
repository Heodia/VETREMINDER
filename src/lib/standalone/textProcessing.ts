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


const VIETNAMESE_DIACRITIC_RE =
  /[àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđ]/gi;

const VIETNAMESE_OCR_TOKEN_MAP = new Map<string, string>([
  ['vicm', 'viêm'],
  ['Vicm', 'Viêm'],
  ['ticm', 'tiêm'],
  ['Ticm', 'Tiêm'],
  ['trcn', 'trên'],
  ['Trcn', 'Trên'],
  ['ncn', 'nên'],
  ['Ncn', 'Nên'],
  ['kcm', 'kém'],
  ['kco', 'kéo'],
  ['nicm', 'niêm'],
  ['Nicm', 'Niêm'],
  ['nguycn', 'nguyên'],
  ['Nguycn', 'Nguyên'],
  ['chuycn', 'chuyển'],
  ['huyct', 'huyết'],
  ['miỗn', 'miễn'],
  ['nhiỗm', 'nhiễm'],
  ['nhiẽm', 'nhiễm'],
  ['nhiôm', 'nhiễm'],
  ['thircmg', 'thường'],
  ['thirông', 'thường'],
  ['thucmg', 'thường'],
  ['thiromg', 'thường'],
  ['thưcmg', 'thường'],
  ['dirac', 'được'],
  ['duac', 'được'],
  ['xuycn', 'xuyên'],
  ['lcn', 'lên'],
  ['bcn', 'bên'],
  ['loct', 'loét'],
  ['tcn', 'tên'],
  ['mct', 'mệt'],
  ['chct', 'chết'],
  ['hct', 'hết'],
  ['mco', 'mèo'],
  ['bco', 'béo'],
  ['ticu', 'tiêu'],
  ['Ncu', 'Nếu'],
  ['Ncú', 'Nếu'],
  ['ncu', 'nếu'],
  ['Carc', 'Care'],
  ['KẸNH', 'BỆNH'],
  ['BẸNH', 'BỆNH'],
  ['CHỎ', 'CHÓ'],
  ['CHỒ', 'CHÓ'],
  ['PHẨN', 'PHẦN'],
  ['QƯẲN', 'QUẢN'],
  ['ghỏ', 'ghẻ'],
  ['ghc', 'ghẻ'],
  ['quc', 'què'],
  ['xct', 'xét'],
  ['kicm', 'kiểm'],
  ['kiổm', 'kiểm'],
  ['Bicu', 'Biểu'],
  ['bicu', 'biểu'],
  ['nirôc', 'nước'],
  ['nircïc', 'nước'],
  ['nirớc', 'nước'],
  ['nutfc', 'nước'],
  ['nircfc', 'nước'],
  ['timg', 'từng'],
  ['tiic', 'tức'],
  ['câc', 'các'],
  ['Câc', 'Các'],
  ['vât', 'vật'],
  ['Vât', 'Vật'],
  ['nhât', 'nhất'],
  ['màt', 'mắt'],
  ['rât', 'rất'],
  ['tât', 'tất'],
  ['chât', 'chất'],
  ['bênh', 'bệnh'],
  ['Bênh', 'Bệnh'],
  ['triêu', 'triệu'],
  ['Triêu', 'Triệu'],
  ['chiing', 'chứng'],
  ['hiên', 'hiện'],
  ['tirang', 'tượng'],
  ['tirong', 'tượng'],
  ['tirçmg', 'tượng'],
  ['trirâc', 'trước'],
  ['trirôc', 'trước'],
  ['trutfc', 'trước'],
  ['truâc', 'trước'],
  ['tnrâc', 'trước'],
  ['châin', 'chẩn'],
  ['dieu', 'điều'],
  ['phâi', 'phải'],
  ['thây', 'thấy'],
  ['thâp', 'thấp'],
  ['hâp', 'hấp'],
  ['câp', 'cấp'],
]);

export function repairVietnameseOcrText(text: string): string {
  const vnMatches = text.match(VIETNAMESE_DIACRITIC_RE);
  if (!vnMatches || vnMatches.length < 40) {
    return text;
  }

  return text
    .replace(/\bPHÂN\s+(I{1,3}|IV|V)\b/g, 'PHẦN $1')
    .replace(/(?<![\p{L}\p{N}])[\p{L}]{2,}(?![\p{L}\p{N}])/gu, (token) => {
      return VIETNAMESE_OCR_TOKEN_MAP.get(token) ?? token;
    });
}


export function extractCoverTitleHint(docTitle: string, firstChunk?: string): string | undefined {
  if (!docTitle.toLowerCase().startsWith('tài liệu nội bộ') || !firstChunk) return undefined;
  const firstLines = firstChunk.split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 8).join(' ').replace(/\s+/g, ' ').trim();
  if (/formulary|bsava|plumb|handbook|nội khoa|chẩn đoán|sách|eduviet|eduvêt|lưu hành/i.test(firstLines)) {
    return firstLines.slice(0, 180);
  }
  return undefined;
}
