const SUFFIX_EXPANSIONS: Record<string, string> = {
  rd: "road",
  st: "street",
  ln: "lane",
  ct: "court",
  dr: "drive",
  ave: "avenue",
  av: "avenue",
  blvd: "boulevard",
  hwy: "highway",
  pl: "place",
  cir: "circle",
  ter: "terrace",
  pkwy: "parkway",
};

const SUFFIX_CANONICAL = new Set(Object.values(SUFFIX_EXPANSIONS));

const DIRECTION_EXPANSIONS: Record<string, string> = {
  n: "north",
  s: "south",
  e: "east",
  w: "west",
};

const DIRECTION_CANONICAL = new Set(Object.values(DIRECTION_EXPANSIONS));

const ORDINAL_RE = /^\d+(?:st|nd|rd|th)\b/i;

export interface ParsedAddress {
  number: number | null;
  unit: string | null;
  streetText: string | null;
}

/**
 * Lower-cases a street name, strips punctuation, and expands standard
 * street suffixes and compass directions into canonical token form.
 */
export function normalizeStreetName(name: string): string {
  const cleaned = name
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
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
  if (/^\d+[a-z]?$/i.test(text)) return null;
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

  return {
    number: null,
    unit: null,
    streetText: cleanStreetPhrase(trimmed),
  };
}

function getSuffixToken(tokens: readonly string[]): string | null {
  for (let i = tokens.length - 1; i >= 0; i -= 1) {
    if (SUFFIX_CANONICAL.has(tokens[i])) {
      return tokens[i];
    }
  }
  return null;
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
      if (!SUFFIX_CANONICAL.has(tok) && !DIRECTION_CANONICAL.has(tok)) {
        sharedCore += 1;
      }
    }
  }
  if (sharedCore === 0) return 0;
  return (2 * shared) / (aSet.size + bSet.size);
}

/**
 * Matches a parsed street string against map streets using normalized token overlap >= 0.6,
 * breaking ties by exact suffix match.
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
  const querySuffix = getSuffixToken(queryTokens);

  let best: T | null = null;
  let bestScore = 0;
  let bestExactSuffix = false;
  let bestExactKey = false;
  let bestLenDiff = Number.POSITIVE_INFINITY;

  for (const street of streets) {
    if (!street.normalizedKey) continue;
    const candidateTokens = street.normalizedKey.split(" ").filter(Boolean);
    const score = tokenOverlap(queryTokens, candidateTokens);
    if (score < 0.6) continue;

    const candidateSuffix = getSuffixToken(candidateTokens);
    const exactSuffix = querySuffix !== null && candidateSuffix === querySuffix;
    const exactKey = street.normalizedKey === queryNorm;
    const lenDiff = Math.abs(candidateTokens.length - queryTokens.length);

    const isBetter =
      score > bestScore + 1e-9 ||
      (Math.abs(score - bestScore) <= 1e-9 &&
        ((exactKey && !bestExactKey) ||
          (exactKey === bestExactKey && exactSuffix && !bestExactSuffix) ||
          (exactKey === bestExactKey && exactSuffix === bestExactSuffix && lenDiff < bestLenDiff)));

    if (isBetter) {
      best = street;
      bestScore = score;
      bestExactSuffix = exactSuffix;
      bestExactKey = exactKey;
      bestLenDiff = lenDiff;
    }
  }

  return best;
}
