import { foldLatinAccents } from "./textNormalize.ts";

const SUFFIX_EXPANSIONS: Record<string, string> = {
  rd: "road",
  st: "street",
  str: "street",
  ln: "lane",
  ct: "court",
  dr: "drive",
  ave: "avenue",
  av: "avenue",
  avda: "avenida",
  blvd: "boulevard",
  bd: "boulevard",
  hwy: "highway",
  pl: "place",
  cir: "circle",
  ter: "terrace",
  pkwy: "parkway",
  trl: "trail",
  tr: "trail",
};

const STREET_TYPE_TOKENS = new Set([
  // English
  "road",
  "street",
  "lane",
  "court",
  "drive",
  "avenue",
  "boulevard",
  "highway",
  "place",
  "circle",
  "terrace",
  "parkway",
  "trail",
  "way",
  // Vietnamese
  "duong",
  "pho",
  "hem",
  "ngo",
  "ql",
  // French
  "rue",
  "impasse",
  "allee",
  "chemin",
  "cours",
  "quai",
  "passage",
  "square",
  "route",
  // Spanish / Portuguese
  "calle",
  "avenida",
  "rua",
  "paseo",
  "plaza",
  "carrer",
  "camino",
  "travessa",
  "estrada",
  // Italian
  "via",
  "viale",
  "corso",
  "piazza",
  "vicolo",
  "largo",
  "strada",
  // German
  "strasse",
  "weg",
  "platz",
  "gasse",
  "ring",
]);

const STREET_CONNECTORS = new Set([
  "de",
  "du",
  "des",
  "la",
  "le",
  "les",
  "del",
  "della",
  "di",
  "da",
  "do",
  "dos",
  "das",
  "van",
  "von",
  "d",
  "l",
]);

const DIRECTION_EXPANSIONS: Record<string, string> = {
  n: "north",
  s: "south",
  e: "east",
  w: "west",
};

const DIRECTION_CANONICAL = new Set(Object.values(DIRECTION_EXPANSIONS));

const ORDINAL_RE = /^\d+(?:st|nd|rd|th)\b/i;
const TRAILING_NUM_ROUTE_PREFIX_RE = /\b(?:highway|hwy|route|rt|us|nc|sr|cr|interstate|ql|i)$/i;

export interface ParsedAddress {
  number: number | null;
  unit: string | null;
  streetText: string | null;
}

/**
 * Accent-folds Latin characters, lower-cases, strips punctuation (preserving Unicode letters/digits),
 * and expands standard street abbreviations and compass directions.
 */
export function normalizeStreetName(name: string): string {
  const cleaned = foldLatinAccents(name)
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
  if (!cleaned) return "";

  const tokens = cleaned.split(/\s+/);
  const expanded = tokens.map((token) => {
    if (token in SUFFIX_EXPANSIONS) return SUFFIX_EXPANSIONS[token];
    if (token in DIRECTION_EXPANSIONS) return DIRECTION_EXPANSIONS[token];
    return token;
  });

  return expanded.join(" ");
}

export function getStreetTypeToken(tokens: readonly string[]): string | null {
  if (tokens.length === 0) return null;
  const last = tokens[tokens.length - 1];
  if (STREET_TYPE_TOKENS.has(last)) return last;
  const first = tokens[0];
  if (STREET_TYPE_TOKENS.has(first)) return first;
  return null;
}

export function extractStreetCoreTokens(tokens: readonly string[]): string[] {
  let start = 0;
  let end = tokens.length;
  while (start < end && (STREET_TYPE_TOKENS.has(tokens[start]) || DIRECTION_CANONICAL.has(tokens[start]))) {
    start += 1;
  }
  while (end > start && (STREET_TYPE_TOKENS.has(tokens[end - 1]) || DIRECTION_CANONICAL.has(tokens[end - 1]))) {
    end -= 1;
  }
  const sliced = tokens.slice(start, end);
  if (sliced.length === 0) return [];
  const filtered = sliced.filter((t) => !STREET_CONNECTORS.has(t));
  return filtered.length > 0 ? filtered : sliced;
}

function cleanStreetPhrase(raw: string): string | null {
  let text = raw.trim();
  if (!text) return null;

  // Keep only the primary location phrase before comma-separated details.
  text = text.split(",")[0]?.trim() ?? "";
  if (!text) return null;

  // Strip leading street prepositions ("on Oak St", "along Elm Rd").
  // Landmark prepositions at the start ("near the creek") denote landmarks, not street names.
  if (/^(?:near|by|across|behind|past|beside)\b/i.test(text)) {
    return null;
  }
  text = text.replace(/^(?:at|on|along)\s+(?:the\s+)?/i, "").trim();

  const cornerMatch = text.match(/^(?:the\s+)?(?:corner|intersection)\s+of\s+(.+)$/i);
  if (cornerMatch) {
    const inside = cornerMatch[1] ?? "";
    const firstStreet = inside.split(/\s+(?:and|&|@)\s+/i)[0]?.trim() ?? "";
    text = firstStreet;
  }

  // Strip trailing landmark clauses ("Elm Rd near the creek", "Oak St across from ...").
  text = text.replace(/\s+(?:near|by|at|across|behind|past|beside)\b.*$/i, "").trim();
  text = text.replace(/^[,.\-–—:;]+|[,.\-–—:;]+$/g, "").trim();

  if (!text) return null;
  // Reject bare numbers or lone punctuation after stripping.
  if (/^\d+\p{L}?$/iu.test(text)) return null;
  return text;
}

/**
 * Extracts house number, optional unit letter, and street phrase from free text.
 */
export function parseAddress(locationHint: string | null | undefined): ParsedAddress {
  if (!locationHint) {
    return { number: null, unit: null, streetText: null };
  }

  const trimmed = locationHint.replace(/\s+/g, " ").trim();
  if (!trimmed) {
    return { number: null, unit: null, streetText: null };
  }

  // Handle "corner of Oak and Elm" or "intersection of ..." before looking for house numbers.
  if (/^(?:at\s+)?(?:the\s+)?(?:corner|intersection)\s+of\b/i.test(trimmed)) {
    return {
      number: null,
      unit: null,
      streetText: cleanStreetPhrase(trimmed),
    };
  }

  // Strip leading prepositions / "no." / "#" before checking for a leading house number.
  const withoutPrep = trimmed.replace(/^(?:at|on|near|by)\s+/i, "").trim();
  const withoutNo = withoutPrep.replace(/^(?:no\.?\s*|#\s*)/i, "");

  if (!ORDINAL_RE.test(withoutNo)) {
    const numMatch = withoutNo.match(
      /^(\d{1,6})(?:-?([A-Za-z])(?=\s|$))?(?:\s+([A-Za-z])(?=\s))?(?:\s+(?:apt|unit|#)\s*([A-Za-z0-9-]+))?(?:\s+(.*))?$/i,
    );
    if (numMatch) {
      const parsedNum = Number.parseInt(numMatch[1], 10);
      if (Number.isFinite(parsedNum) && parsedNum > 0) {
        let unit: string | null = null;
        let rest = "";

        if (numMatch[2]) {
          unit = numMatch[2].toUpperCase();
          rest = numMatch[5] ?? "";
        } else if (numMatch[3] && !/^[nsew]$/i.test(numMatch[3])) {
          unit = numMatch[3].toUpperCase();
          rest = numMatch[5] ?? "";
        } else if (numMatch[4]) {
          unit = numMatch[4].toUpperCase();
          rest = numMatch[5] ?? "";
        } else {
          // Preserve directional single-letter prefixes (N, S, E, W) as part of the street text.
          const prefixDir = numMatch[3] ? `${numMatch[3]} ` : "";
          rest = `${prefixDir}${numMatch[5] ?? ""}`.trim();
        }

        const streetText = cleanStreetPhrase(rest);
        return {
          number: parsedNum,
          unit,
          streetText,
        };
      }
    }
  }

  const cleanedPhrase = cleanStreetPhrase(trimmed);
  if (cleanedPhrase) {
    const trailingMatch = cleanedPhrase.match(/^(.+?)\s+(\d{1,6})(?:-?([A-Za-z]))?$/);
    if (trailingMatch) {
      const prefix = trailingMatch[1]?.trim() ?? "";
      const num = Number.parseInt(trailingMatch[2] ?? "", 10);
      if (
        prefix &&
        Number.isFinite(num) &&
        num > 0 &&
        !TRAILING_NUM_ROUTE_PREFIX_RE.test(prefix)
      ) {
        return {
          number: num,
          unit: trailingMatch[3] ? trailingMatch[3].toUpperCase() : null,
          streetText: prefix,
        };
      }
    }
  }

  return {
    number: null,
    unit: null,
    streetText: cleanedPhrase,
  };
}

function tokenOverlap(aTokens: readonly string[], bTokens: readonly string[]): number {
  if (aTokens.length === 0 || bTokens.length === 0) return 0;
  const aSet = new Set(aTokens);
  const bSet = new Set(bTokens);
  let shared = 0;
  let sharedCore = 0;
  for (const tok of aSet) {
    if (bSet.has(tok)) {
      shared += 1;
      if (
        !STREET_TYPE_TOKENS.has(tok) &&
        !DIRECTION_CANONICAL.has(tok) &&
        !STREET_CONNECTORS.has(tok)
      ) {
        sharedCore += 1;
      }
    }
  }
  if (sharedCore === 0) return 0;
  return (2 * shared) / (aSet.size + bSet.size);
}

/**
 * Matches a parsed street string against map streets using accent-insensitive normalized token
 * or core-token overlap (tolerant of prefix or suffix street types such as "Đường" or "Rue"),
 * breaking ties by exact street-type match.
 */
export function matchStreet<T extends { normalizedKey: string }>(
  streetText: string | null | undefined,
  streets: readonly T[],
): T | null {
  if (!streetText || streets.length === 0) return null;
  const queryNorm = normalizeStreetName(streetText);
  if (!queryNorm) return null;

  const queryTokens = queryNorm.split(" ").filter(Boolean);
  if (queryTokens.length === 0) return null;
  const queryType = getStreetTypeToken(queryTokens);
  const queryCore = extractStreetCoreTokens(queryTokens);

  let best: T | null = null;
  let bestScore = 0;
  let bestExactType = false;
  let bestExactKey = false;
  let bestLenDiff = Number.POSITIVE_INFINITY;

  for (const street of streets) {
    if (!street.normalizedKey) continue;
    const candTokens = normalizeStreetName(street.normalizedKey).split(" ").filter(Boolean);
    const fullScore = tokenOverlap(queryTokens, candTokens);
    const candCore = extractStreetCoreTokens(candTokens);
    const coreScore =
      queryCore.length > 0 && candCore.length > 0 ? tokenOverlap(queryCore, candCore) : 0;

    const passesFull = fullScore >= 0.6;
    const passesCore = coreScore >= 0.8;
    if (!passesFull && !passesCore) continue;

    const score = Math.max(fullScore, coreScore * 0.99);
    const candType = getStreetTypeToken(candTokens);
    const exactType = queryType !== null && candType === queryType;
    const exactKey = normalizeStreetName(street.normalizedKey) === queryNorm;
    const lenDiff = Math.abs(candTokens.length - queryTokens.length);

    const isBetter =
      score > bestScore + 1e-9 ||
      (Math.abs(score - bestScore) <= 1e-9 &&
        ((exactKey && !bestExactKey) ||
          (exactKey === bestExactKey && exactType && !bestExactType) ||
          (exactKey === bestExactKey && exactType === bestExactType && lenDiff < bestLenDiff)));

    if (isBetter) {
      best = street;
      bestScore = score;
      bestExactType = exactType;
      bestExactKey = exactKey;
      bestLenDiff = lenDiff;
    }
  }

  return best;
}
