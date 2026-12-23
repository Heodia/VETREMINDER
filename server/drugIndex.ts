import type { DrugSuggestion } from '../src/types/lookup.ts';
import { db, normalizeVietnamese } from './db.ts';

interface DrugIndexEntry {
  name: string;
  displayName: string;
  aliases: string[];
  redirectTo?: string;
  normName: string;
  skeletonName: string;
  normAliases: Array<{ raw: string; norm: string; skeleton: string }>;
}

const NON_DRUG_HEADINGS = new Set([
  'cho',
  'meo',
  'lieu',
  'luong',
  'thuoc',
  'duong',
  'tiem',
  'uong',
  'truyen',
  'dich',
  'ngay',
  'gio',
  'tuan',
  'thang',
  'hoac',
  'neu',
  'khi',
  'trong',
  'theo',
  'sach',
  'bang',
  'muc',
  'phan',
  'chuong',
  'bai',
  'buoc',
  'benh',
  'trieu',
  'chung',
  'nguyen',
  'nhan',
  'chan',
  'doan',
  'dieu',
  'tri',
  'phac',
  'quy',
  'trinh',
  'cham',
  'soc',
  'theo',
  'doi',
  'luu',
  'y',
  'chu',
  'ghi',
  'canh',
  'bao',
  'chong',
  'chi',
  'dinh',
  'tac',
  'dung',
  'phu',
  'tuong',
  'giam',
  'dau',
  'khang',
  'sinh',
  'viem',
  'non',
  'sot',
  'soc',
  'mat',
  'nuoc',
  'combo',
  'bo',
  'sung',
  'kiem',
  'tra',
  'xet',
  'nghiem',
  'ket',
  'qua',
  'bsava',
  'small',
  'animal',
  'formulary',
  'formulations',
  'action',
  'use',
  'doses',
  'dogs',
  'cats',
  'all',
  'note',
  'notes',
  'warning',
  'warnings',
  'appendix',
  'table',
  'index',
  'other',
  'general',
  'see',
  'none',
  'acetate',
  'chloride',
  'sodium',
  'potassium',
  'calcium',
  'sulfate',
  'sulphate',
  'hydrochloride',
  'phosphate',
  'succinate',
  'maleate',
  'tartrate',
  'citrate',
  'nitrate',
  'bromide',
  'gluconate',
  'solution',
  'suspension',
  'injection',
  'tablets',
  'capsules',
  'about',
  'above',
  'additional',
  'administer',
  'administered',
  'administration',
  'adult',
  'adults',
  'after',
  'against',
  'although',
  'always',
  'another',
  'approximately',
  'avoid',
  'before',
  'between',
  'birds',
  'both',
  'cattle',
  'children',
  'chronic',
  'clinical',
  'common',
  'consider',
  'continuous',
  'daily',
  'dosage',
  'dosages',
  'during',
  'each',
  'either',
  'equine',
  'every',
  'example',
  'ferrets',
  'foals',
  'following',
  'give',
  'given',
  'horses',
  'however',
  'humans',
  'initial',
  'initially',
  'intravenous',
  'large',
  'loading',
  'longer',
  'lower',
  'maintenance',
  'maximum',
  'minimum',
  'monitor',
  'monitoring',
  'months',
  'most',
  'often',
  'oral',
  'orally',
  'parenteral',
  'patients',
  'pediatric',
  'pigs',
  'ponies',
  'poultry',
  'rabbits',
  'recommended',
  'reduce',
  'repeat',
  'reptiles',
  'rodents',
  'ruminants',
  'severe',
  'sheep',
  'should',
  'single',
  'species',
  'standard',
  'start',
  'starting',
  'subcutaneous',
  'swine',
  'systemic',
  'therapy',
  'these',
  'those',
  'three',
  'total',
  'treat',
  'treating',
  'treatment',
  'twice',
  'typically',
  'under',
  'unless',
  'until',
  'usual',
  'usually',
  'various',
  'veterinary',
  'weeks',
  'weight',
  'when',
  'where',
  'while',
  'with',
  'within',
  'without',
  'young',
]);

// Known clinical shorthand & spelling variants found in imported veterinary books
const BUILTIN_DRUG_ALIASES: Record<string, string[]> = {
  metronidazole: ['Metronidzole', 'Flagyl', 'Metrolyl'],
  dexamethasone: ['Dexa', 'Dexamethason'],
  'vitamin k1': ['Vit K', 'Vitamin K', 'Phytomenadione'],
  paracetamol: ['Acetaminophen'],
  amoxicillin: ['Amoxycillin'],
  'co-amoxiclav': ['Amoxicillin/Clavulanate', 'Amoxicillin clavulanic acid', 'Augmentin', 'Synulox'],
  acepromazine: ['ACP'],
  adrenaline: ['Epinephrine'],
  aciclovir: ['Acyclovir', 'Zovirax'],
  cefalexin: ['Cephalexin', 'Cefalexine'],
  alfaxalone: ['Alphaxalone', 'Alfaxan'],
  tetracaine: ['Amethocaine'],
};

const CANONICAL_TYPO_REMAP: Record<string, string> = {
  metronidzole: 'Metronidazole',
};

function capitalizeLeading(s: string): string {
  if (!s) return s;
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function normalizeDrugString(input: string): string {
  return normalizeVietnamese(input)
    .replace(/[*]+/g, '')
    .replace(/[/,+_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function toDrugSkeleton(norm: string): string {
  return norm
    .replace(/ph/g, 'f')
    .replace(/th/g, 't')
    .replace(/ae/g, 'e')
    .replace(/oe/g, 'e')
    .replace(/y/g, 'i')
    .replace(/qu/g, 'k')
    .replace(/ck/g, 'k')
    .replace(/([a-z])\1+/g, '$1')
    .replace(/\s+/g, '');
}

function damerauLevenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;

  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;

  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let val = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        val = Math.min(val, dp[i - 2][j - 2] + cost);
      }
      dp[i][j] = val;
    }
  }
  return dp[m][n];
}

function diceBigrams(a: string, b: string): number {
  if (a.length < 2 || b.length < 2) {
    return a === b ? 1 : 0;
  }
  const mapA = new Map<string, number>();
  for (let i = 0; i < a.length - 1; i++) {
    const bg = a.slice(i, i + 2);
    mapA.set(bg, (mapA.get(bg) ?? 0) + 1);
  }
  let intersection = 0;
  for (let i = 0; i < b.length - 1; i++) {
    const bg = b.slice(i, i + 2);
    const count = mapA.get(bg) ?? 0;
    if (count > 0) {
      intersection += 1;
      mapA.set(bg, count - 1);
    }
  }
  return (2 * intersection) / (a.length - 1 + (b.length - 1));
}

function cleanBrandToken(raw: string): string {
  return raw
    .replace(/\b(POM-V|POM-VPS|POM|GSL|NFA-VPS|AVM-GSL|CD\s*SCHEDULE\s*\d+|SCHEDULE\s*\d+)\b/gi, '')
    .replace(/[*()]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanDrugName(raw: string): string {
  return raw
    .replace(/\*+$/g, '')
    .replace(/\s+[A-Z]$/, '') // Strip stray BSAVA single-letter section marker
    .replace(/\s+/g, ' ')
    .trim();
}

function isLikelyDrugHeader(name: string): boolean {
  if (!name || name.length < 3 || name.length > 64) return false;
  if (/^\d/.test(name)) return false;
  if (/[.!?]$/.test(name)) return false;
  if (/\b(see|bsava|edition|formulary|small animal|last updated|other products|for modified|appendix|chapter|section|table|page)\b/i.test(name)) {
    return false;
  }
  const norm = normalizeDrugString(name);
  if (!norm || norm.length < 3) return false;
  const words = norm.split(' ').filter(Boolean);
  if (words.length === 0 || words.length > 6) return false;
  if (words.every((w) => NON_DRUG_HEADINGS.has(w))) return false;
  if (NON_DRUG_HEADINGS.has(words[0])) return false;
  // Require mostly ASCII/Latin pharmacological characters
  if (!/^[a-zA-Z0-9\s/(),+'-]+$/.test(name.replace(/[àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđ]/gi, 'a'))) {
    return false;
  }
  return true;
}

let cachedVersionKey = '';
let cachedEntries: DrugIndexEntry[] = [];

function buildDrugIndexFromDb(): DrugIndexEntry[] {
  const rows = db
    .prepare(
      `SELECT c.content
       FROM document_chunks c
       JOIN documents d ON d.id = c.document_id
       WHERE d.is_active = 1
       ORDER BY c.document_id ASC, c.chunk_index ASC`
    )
    .all() as Array<{ content: string }>;

  if (rows.length === 0) return [];

  const map = new Map<
    string,
    {
      name: string;
      displayName: string;
      aliases: Set<string>;
      redirectTo?: string;
    }
  >();

  const upsert = (
    rawName: string,
    aliases: string[] = [],
    redirectTo?: string,
    explicitDisplay?: string
  ) => {
    let clean = cleanDrugName(rawName);
    if (!isLikelyDrugHeader(clean)) return;
    const remapped = CANONICAL_TYPO_REMAP[normalizeDrugString(clean)];
    if (remapped) {
      aliases = [clean, ...aliases];
      clean = remapped;
    }
    clean = capitalizeLeading(clean);
    const key = normalizeDrugString(clean);
    if (!key) return;

    const existing = map.get(key) ?? {
      name: clean,
      displayName: explicitDisplay ? capitalizeLeading(cleanDrugName(explicitDisplay)) : clean,
      aliases: new Set<string>(),
      redirectTo: redirectTo ? capitalizeLeading(cleanDrugName(redirectTo)) : undefined,
    };

    // Prefer capitalized / richer display name
    if (/^[A-Z]/.test(clean) && !/^[A-Z]/.test(existing.name)) {
      existing.name = clean;
    }
    if (explicitDisplay) {
      const nextDisp = capitalizeLeading(cleanDrugName(explicitDisplay));
      if (existing.displayName.toLowerCase() === existing.name.toLowerCase() || nextDisp.length > existing.displayName.length) {
        existing.displayName = nextDisp;
      }
    }

    for (const alias of aliases) {
      const cleanedAlias = cleanBrandToken(alias);
      if (
        cleanedAlias &&
        cleanedAlias.length >= 2 &&
        cleanedAlias.length <= 45 &&
        normalizeDrugString(cleanedAlias) !== key &&
        !/^(and|or|generic|various|proprietary|injection|oral|tablets?|solution|p)$/i.test(cleanedAlias)
      ) {
        existing.aliases.add(cleanedAlias);
      }
    }

    if (redirectTo && !existing.redirectTo) {
      const cleanedRedirect = capitalizeLeading(cleanDrugName(redirectTo));
      if (isLikelyDrugHeader(cleanedRedirect)) {
        existing.redirectTo = cleanedRedirect;
      }
    }

    map.set(key, existing);
  };

  for (const row of rows) {
    const lines = row.content
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];

      // Pattern 1: BSAVA cross-reference "Acetaminophen see Paracetamol"
      const seeMatch = line.match(
        /^([A-Z][A-Za-z0-9\s/(),+'-]{2,45}?)\s+see\s+([A-Za-z0-9\s/(),+'-]{2,45})$/
      );
      if (
        seeMatch &&
        !/appendix|table|section|part|page|chapter|sedation|analgesia|protocol/i.test(seeMatch[2])
      ) {
        const fromName = cleanDrugName(seeMatch[1]);
        const toName = cleanDrugName(seeMatch[2].replace(/\([^)]*$/, ''));
        if (
          isLikelyDrugHeader(fromName) &&
          isLikelyDrugHeader(toName) &&
          !/\bof$/i.test(toName)
        ) {
          upsert(toName, [fromName]);
          upsert(fromName, [], toName);
        }
        continue;
      }

      // Pattern 2: BSAVA monograph "Formulations:" header
      if (/^Formulations:/i.test(line)) {
        let k = i - 1;
        const brandTokens: string[] = [];
        let inParenBlock = false;

        while (k >= Math.max(0, i - 6)) {
          const prev = lines[k];
          if (/\bsee\b/i.test(prev)) {
            k--;
            continue;
          }
          if (
            /\b(POM-V|POM-VPS|POM|GSL|NFA-VPS|AVM-GSL)\b/.test(prev) ||
            prev.endsWith(')') ||
            inParenBlock
          ) {
            const stripped = prev
              .replace(/\b(POM-V|POM-VPS|POM|GSL|NFA-VPS|AVM-GSL|P)\b/g, '')
              .replace(/[()]/g, ' ');
            for (const part of stripped.split(/[,;]/)) {
              const cleaned = cleanBrandToken(part);
              if (cleaned.length >= 3 && cleaned.length <= 35) {
                brandTokens.push(cleaned);
              }
            }
            if (prev.includes('(') && !prev.includes(')')) {
              inParenBlock = false;
            } else if (prev.includes(')') && !prev.includes('(')) {
              inParenBlock = true;
            } else if (prev.startsWith('(') && prev.includes(')')) {
              inParenBlock = false;
            }
            k--;
            continue;
          }

          if (isLikelyDrugHeader(prev)) {
            const altMatch = prev.match(/^([^(]+)\(([^)]+)\)\*?$/);
            if (altMatch) {
              const main = cleanDrugName(altMatch[1]);
              const alt = cleanDrugName(altMatch[2]);
              upsert(main, [alt, ...brandTokens], undefined, `${main} (${alt})`);
            } else {
              upsert(prev, brandTokens);
            }
          }
          break;
        }
        continue;
      }

      // Pattern 2b: Plumb's cross-reference "Activated Charcoal—See Charcoal, Activated"
      const plumbSeeMatch = line.match(
        /^([A-Z][A-Za-z0-9\s/(),+'-]{2,45}?)\s*[—–-]+\s*See\s+([A-Za-z0-9\s,/()+'-]{2,45})$/i
      );
      if (
        plumbSeeMatch &&
        !/appendix|table|section|part|page|chapter|index/i.test(plumbSeeMatch[2])
      ) {
        const fromName = cleanDrugName(plumbSeeMatch[1]);
        const toName = cleanDrugName(plumbSeeMatch[2].replace(/,\s*(?:Activated|Sodium|Hydrochloride)$/i, ''));
        if (isLikelyDrugHeader(fromName) && isLikelyDrugHeader(toName)) {
          upsert(toName, [fromName]);
          upsert(fromName, [], toName);
        }
        continue;
      }

      // Pattern 2c: Plumb's monograph header before "Prescriber Highlights"
      if (/^Prescriber Highlights$/i.test(line)) {
        // Walk backward up to 8 lines to find pronunciation "(...) [TradeNames]" and ALL-CAPS drug name(s) above it
        let k = i - 1;
        const brandTokens: string[] = [];
        let foundPronunciation = false;
        const rawDrugHeaders: string[] = [];

        while (k >= Math.max(0, i - 8)) {
          const prev = lines[k];
          if (/^\d{1,4}$/.test(prev)) break; // Page number above drug name
          if (!foundPronunciation) {
            // Line between pronunciation and Prescriber Highlights is usually therapeutic class or trade names
            if (/^\([a-z\s-]+\)/i.test(prev)) {
              foundPronunciation = true;
              const afterParen = prev.replace(/^\([^)]*\)\s*/, '').trim();
              if (afterParen) {
                for (const part of afterParen.split(/[,;]/)) {
                  const cleaned = cleanBrandToken(part.replace(/®/g, ''));
                  if (cleaned.length >= 3 && cleaned.length <= 38) {
                    brandTokens.push(cleaned);
                  }
                }
              }
            } else if (/®/.test(prev)) {
              for (const part of prev.split(/[,;]/)) {
                const cleaned = cleanBrandToken(part.replace(/®/g, ''));
                if (cleaned.length >= 3 && cleaned.length <= 38) {
                  brandTokens.push(cleaned);
                }
              }
            }
            k--;
            continue;
          }

          // Above pronunciation line: ALL-CAPS drug heading(s), e.g., "ACETAZOLAMIDE", "ACEPROMAZINE MALEATE"
          if (/^[A-Z][A-Z0-9\s/,-]{2,55}$/.test(prev) && !/PRODUCTS|NONE|INDEX|SECTION/i.test(prev)) {
            rawDrugHeaders.push(prev);
            k--;
            continue;
          }
          break;
        }

        for (const rawHeader of rawDrugHeaders) {
          const titleCased = rawHeader
            .toLowerCase()
            .replace(/\b[a-z]/g, (ch) => ch.toUpperCase());
          upsert(titleCased, brandTokens);
        }
        continue;
      }

      // Pattern 3: Vietnamese emergency/clinical concise drug lines "DrugName: 0.1-0.5 mg/kg ..."
      if (/\b(?:mg|mcg|ug|ml|iu)\/kg\b/i.test(line)) {
        const doseLineMatch = line.match(
          /^([A-Z][A-Za-z0-9-]{3,28})(?:\s*\([^)]{2,25}\))?\s*(?::|-|\s+(?:chó|mèo|dog|cat|\d))\s*.*\b(?:mg|mcg|ug|ml|iu)\/kg\b/i
        );
        if (doseLineMatch) {
          const candidate = cleanDrugName(doseLineMatch[1]);
          if (isLikelyDrugHeader(candidate) && candidate.length >= 4) {
            upsert(candidate);
          }
        }
      }
    }
  }

  // Enrich entries present in corpus with known spelling/shorthand aliases
  for (const [canonicalNorm, extraAliases] of Object.entries(BUILTIN_DRUG_ALIASES)) {
    const existing = map.get(canonicalNorm);
    if (existing) {
      for (const a of extraAliases) {
        existing.aliases.add(a);
      }
    }
  }

  // Resolve redirect targets into canonical entries where possible
  const entries: DrugIndexEntry[] = [];
  for (const item of map.values()) {
    const aliasesArr = Array.from(item.aliases);
    entries.push({
      name: item.name,
      displayName: item.displayName,
      aliases: aliasesArr,
      redirectTo: item.redirectTo,
      normName: normalizeDrugString(item.name),
      skeletonName: toDrugSkeleton(normalizeDrugString(item.name)),
      normAliases: aliasesArr.map((a) => {
        const n = normalizeDrugString(a);
        return { raw: a, norm: n, skeleton: toDrugSkeleton(n) };
      }),
    });
  }

  entries.sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));
  return entries;
}

function getDrugIndex(): DrugIndexEntry[] {
  const sig = db
    .prepare(
      `SELECT COUNT(*) AS cnt, COALESCE(MAX(updated_at), '') AS max_updated
       FROM documents WHERE is_active = 1`
    )
    .get() as { cnt: number; max_updated: string };
  const versionKey = `${sig.cnt}::${sig.max_updated}`;
  if (versionKey !== cachedVersionKey) {
    cachedEntries = buildDrugIndexFromDb();
    cachedVersionKey = versionKey;
  }
  return cachedEntries;
}

function scoreEntryAgainstQuery(
  entry: DrugIndexEntry,
  qNorm: string,
  qSkeleton: string
): { score: number; matchType: DrugSuggestion['matchType']; matchedAlias?: string } | null {
  if (!qNorm) return null;

  // 1. Exact canonical match
  if (entry.normName === qNorm) {
    return {
      score: 1.0,
      matchType: 'exact',
      matchedAlias: entry.redirectTo ? `Xem: ${entry.redirectTo}` : undefined,
    };
  }

  // 2. Prefix match on canonical name
  if (entry.normName.startsWith(qNorm)) {
    const lenPenalty = Math.min(0.08, (entry.normName.length - qNorm.length) * 0.003);
    return {
      score: 0.96 - lenPenalty,
      matchType: 'prefix',
      matchedAlias: entry.redirectTo ? `Xem: ${entry.redirectTo}` : undefined,
    };
  }

  // 3. Word-prefix match inside multi-word name (e.g. "clavulanate" in "Amoxicillin/Clavulanate")
  const nameWords = entry.normName.split(' ');
  if (qNorm.length >= 2 && nameWords.some((w) => w.startsWith(qNorm))) {
    return {
      score: 0.91,
      matchType: 'prefix',
      matchedAlias: entry.redirectTo ? `Xem: ${entry.redirectTo}` : undefined,
    };
  }

  // 4. Substring match on canonical name
  if (qNorm.length >= 2 && entry.normName.includes(qNorm)) {
    return {
      score: 0.87,
      matchType: 'contains',
      matchedAlias: entry.redirectTo ? `Xem: ${entry.redirectTo}` : undefined,
    };
  }

  // 5. Alias / brand / alternate spelling match
  for (const alias of entry.normAliases) {
    if (alias.norm === qNorm) {
      return {
        score: 0.93,
        matchType: 'alias',
        matchedAlias: `Tên khác / biệt dược: ${alias.raw}`,
      };
    }
    if (qNorm.length >= 2 && alias.norm.startsWith(qNorm)) {
      return {
        score: 0.85,
        matchType: 'alias',
        matchedAlias: `Tên khác / biệt dược: ${alias.raw}`,
      };
    }
    if (qNorm.length >= 3 && alias.norm.includes(qNorm)) {
      return {
        score: 0.81,
        matchType: 'alias',
        matchedAlias: `Tên khác / biệt dược: ${alias.raw}`,
      };
    }
  }

  // 6. Fuzzy matching for typos / similar names (requires at least 3 chars)
  if (qNorm.length < 3) return null;

  const targetName = entry.normName.replace(/\s+/g, '');
  const queryCompact = qNorm.replace(/\s+/g, '');

  // Phonetic skeleton match (e.g., amoxicilin -> amoxicillin, cefalexin <-> cephalexin)
  if (entry.skeletonName === qSkeleton) {
    return {
      score: 0.89,
      matchType: 'fuzzy',
      matchedAlias: entry.redirectTo ? `Xem: ${entry.redirectTo}` : 'Khớp phát âm gần giống',
    };
  }
  if (qSkeleton.length >= 3 && entry.skeletonName.startsWith(qSkeleton)) {
    return {
      score: 0.83,
      matchType: 'fuzzy',
      matchedAlias: 'Gần giống phần đầu tên hoạt chất',
    };
  }

  // Compare full string and prefix-slice (handles typing mid-word with typo like "amoxci")
  const sliceLen = Math.min(targetName.length, queryCompact.length + 1);
  const targetPrefix = targetName.slice(0, sliceLen);

  const distFull = damerauLevenshtein(queryCompact, targetName);
  const distSkel = damerauLevenshtein(qSkeleton, entry.skeletonName);
  const distPrefix = damerauLevenshtein(queryCompact, targetPrefix);

  const maxLenFull = Math.max(queryCompact.length, targetName.length);
  const simFull = 1 - distFull / maxLenFull;
  const simSkel = 1 - distSkel / Math.max(qSkeleton.length, entry.skeletonName.length);
  const simPrefix =
    queryCompact.length >= 4 ? 1 - distPrefix / Math.max(queryCompact.length, targetPrefix.length) : 0;
  const dice = diceBigrams(queryCompact, targetName);

  const firstCharBonus = queryCompact[0] === targetName[0] ? 0.04 : 0;
  const bestSim = Math.max(simFull, simSkel * 0.98, simPrefix * 0.9, dice * 0.92) + firstCharBonus;

  const maxAllowedDist =
    queryCompact.length <= 4 ? 1 : queryCompact.length <= 7 ? 2 : queryCompact.length <= 12 ? 3 : 4;

  const passesEditThreshold =
    distFull <= maxAllowedDist ||
    distSkel <= maxAllowedDist ||
    (queryCompact.length >= 4 && distPrefix <= 1);

  if ((passesEditThreshold && bestSim >= 0.56) || bestSim >= 0.68) {
    return {
      score: Math.min(0.86, Number(bestSim.toFixed(3))),
      matchType: 'fuzzy',
      matchedAlias: entry.redirectTo ? `Xem: ${entry.redirectTo}` : undefined,
    };
  }

  // Also check fuzzy match against aliases
  for (const alias of entry.normAliases) {
    const aCompact = alias.norm.replace(/\s+/g, '');
    if (aCompact.length < 4) continue;
    const aDist = damerauLevenshtein(queryCompact, aCompact);
    const aSkelDist = damerauLevenshtein(qSkeleton, alias.skeleton);
    const aSim = 1 - Math.min(aDist, aSkelDist) / Math.max(queryCompact.length, aCompact.length);
    if (Math.min(aDist, aSkelDist) <= 2 && aSim >= 0.62) {
      return {
        score: Math.min(0.8, Number(aSim.toFixed(3))),
        matchType: 'fuzzy',
        matchedAlias: `Gần giống với tên khác: ${alias.raw}`,
      };
    }
  }

  return null;
}

export function suggestDrugs(
  rawQuery: string,
  limit = 8
): { suggestions: DrugSuggestion[]; hasExactOrPrefix: boolean } {
  const qNorm = normalizeDrugString(rawQuery);
  if (!qNorm) {
    return { suggestions: [], hasExactOrPrefix: false };
  }

  const qSkeleton = toDrugSkeleton(qNorm);
  const index = getDrugIndex();
  const scored: Array<DrugSuggestion & { canonicalKey: string }> = [];

  for (const entry of index) {
    const match = scoreEntryAgainstQuery(entry, qNorm, qSkeleton);
    if (!match) continue;

    // If entry is a `see` redirect (e.g. Acetaminophen -> Paracetamol), resolve display smoothly
    const targetName = entry.redirectTo || entry.name;
    const canonicalKey = normalizeDrugString(targetName);

    scored.push({
      name: targetName,
      displayName: entry.redirectTo ? `${entry.name} → ${entry.redirectTo}` : entry.displayName,
      matchedAlias: match.matchedAlias,
      matchType: match.matchType,
      similarity: match.score,
      canonicalKey,
    });
  }

  scored.sort((a, b) => {
    if (b.similarity !== a.similarity) return b.similarity - a.similarity;
    return a.name.localeCompare(b.name, 'en', { sensitivity: 'base' });
  });

  const deduped: DrugSuggestion[] = [];
  const seenKeys = new Set<string>();
  let hasExactOrPrefix = false;

  for (const item of scored) {
    if (seenKeys.has(item.canonicalKey)) continue;
    seenKeys.add(item.canonicalKey);
    if (item.matchType === 'exact' || item.matchType === 'prefix' || item.matchType === 'contains') {
      hasExactOrPrefix = true;
    }
    deduped.push({
      name: item.name,
      displayName: item.displayName,
      ...(item.matchedAlias ? { matchedAlias: item.matchedAlias } : {}),
      matchType: item.matchType,
      similarity: item.similarity,
    });
    if (deduped.length >= limit) break;
  }

  return { suggestions: deduped, hasExactOrPrefix };
}

export function listDrugsByPrefix(prefix: string, limit = 40): DrugSuggestion[] {
  const cleanPrefix = normalizeDrugString(prefix).replace(/\s+/g, '');
  if (!cleanPrefix) return [];

  const index = getDrugIndex();
  const out: DrugSuggestion[] = [];
  const seen = new Set<string>();

  for (const entry of index) {
    if (entry.redirectTo) continue; // Only show primary monographs in A–Z index
    if (!entry.normName.startsWith(cleanPrefix)) continue;
    if (seen.has(entry.normName)) continue;
    seen.add(entry.normName);

    const aliasHint = entry.aliases.slice(0, 2).join(', ');
    out.push({
      name: entry.name,
      displayName: entry.displayName,
      ...(aliasHint ? { matchedAlias: `Biệt dược / tên khác: ${aliasHint}` } : {}),
      matchType: 'prefix',
      similarity: 1,
    });
    if (out.length >= limit) break;
  }

  return out;
}

export function getAvailableDrugInitials(): string[] {
  const index = getDrugIndex();
  const letters = new Set<string>();
  for (const entry of index) {
    if (entry.redirectTo) continue;
    const ch = entry.name.charAt(0).toUpperCase();
    if (/^[A-Z]$/.test(ch)) {
      letters.add(ch);
    }
  }
  return Array.from(letters).sort();
}

const QUERY_SKIP_TOKENS = new Set([
  'lieu',
  'luong',
  'thuoc',
  'hoat',
  'chat',
  'cho',
  'meo',
  'va',
  'theo',
  'sach',
  'tai',
  'thong',
  'tin',
  'chuyen',
  'khao',
  'cach',
  'dung',
  'duong',
  'tiem',
  'uong',
  'bao',
  'nhieu',
  'la',
  'gi',
  'cua',
  've',
  'nhu',
  'the',
  'nao',
  'benh',
  'dieu',
  'tri',
  'tren',
  'o',
  'cho',
  'hoi',
  'xin',
  'bi',
  'co',
  'duoc',
  'khong',
  'mg',
  'kg',
  'ml',
  'mcg',
]);

export function findDidYouMeanDrugsForQuery(
  rawQuestion: string,
  limit = 6,
  excludeExactNames: string[] = []
): DrugSuggestion[] {
  const normQ = normalizeDrugString(rawQuestion);
  if (!normQ) return [];

  const excluded = new Set(excludeExactNames.map((n) => normalizeDrugString(n)));

  // Try full query first if it's short (1-3 words), plus individual non-framing tokens
  const candidateQueries: string[] = [];
  const tokens = normQ
    .split(' ')
    .filter((t) => t.length >= 3 && !QUERY_SKIP_TOKENS.has(t));

  if (tokens.length > 0 && tokens.length <= 3) {
    candidateQueries.push(tokens.join(' '));
  }
  for (const t of tokens) {
    if (!candidateQueries.includes(t)) candidateQueries.push(t);
  }
  if (candidateQueries.length === 0) {
    candidateQueries.push(normQ);
  }

  const merged = new Map<string, DrugSuggestion>();
  for (const q of candidateQueries) {
    const { suggestions } = suggestDrugs(q, limit * 2);
    for (const s of suggestions) {
      const k = normalizeDrugString(s.name);
      if (excluded.has(k)) continue;
      const existing = merged.get(k);
      if (!existing || s.similarity > existing.similarity) {
        merged.set(k, s);
      }
    }
  }

  return Array.from(merged.values())
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, limit);
}

/**
 * Expands exact or alias drug tokens into their canonical/synonym tokens
 * so passage retrieval finds monographs even when user queries an alternate name
 * (e.g. "Acetaminophen" -> "Paracetamol", "ACP" -> "Acepromazine", "Amoxycillin" -> "Amoxicillin").
 */
export function expandDrugAliasesForSearch(termsNorm: string[]): string[] {
  const index = getDrugIndex();
  const extra: string[] = [];
  const seen = new Set(termsNorm.map((t) => normalizeDrugString(t)));

  for (const rawTerm of termsNorm) {
    const t = normalizeDrugString(rawTerm);
    if (t.length < 3) continue;

    for (const entry of index) {
      const matchesCanonical = entry.normName === t;
      const matchesAlias = entry.normAliases.some((a) => a.norm === t);
      if (!matchesCanonical && !matchesAlias) continue;

      const targets = [
        entry.normName,
        ...(entry.redirectTo ? [normalizeDrugString(entry.redirectTo)] : []),
        ...entry.normAliases.map((a) => a.norm),
      ];
      for (const target of targets) {
        for (const word of target.split(' ')) {
          if (word.length >= 3 && !seen.has(word)) {
            seen.add(word);
            extra.push(word);
          }
        }
      }
    }
  }

  return extra.slice(0, 6);
}
