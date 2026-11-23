export interface RecentBoard {
  id: string;
  name: string;
  visitedAt: number;
}

const RECENT_BOARDS_KEY = "porchlight.recentBoards";
const MAX_RECENT_BOARDS = 6;

export const BUILTIN_BOARDS: readonly RecentBoard[] = [
  { id: "swannanoa-demo", name: "Swannanoa", visitedAt: 0 },
  { id: "elm-valley", name: "Elm Valley", visitedAt: 0 },
];

function getDefaultStorage(): Storage | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

function isValidRecentBoard(value: unknown): value is RecentBoard {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.id === "string" &&
    candidate.id.trim().length > 0 &&
    typeof candidate.name === "string" &&
    candidate.name.trim().length > 0 &&
    typeof candidate.visitedAt === "number" &&
    Number.isFinite(candidate.visitedAt)
  );
}

/**
 * Loads recently visited boards from localStorage, filtering malformed entries
 * and capping to at most 6 deduplicated items sorted newest-first.
 */
export function loadRecentBoards(storage: Storage | null = getDefaultStorage()): RecentBoard[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(RECENT_BOARDS_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const valid: RecentBoard[] = [];
    for (const item of parsed) {
      if (!isValidRecentBoard(item)) continue;
      const id = item.id.trim();
      if (seen.has(id)) continue;
      seen.add(id);
      valid.push({ id, name: item.name.trim(), visitedAt: item.visitedAt });
    }
    valid.sort((a, b) => b.visitedAt - a.visitedAt);
    return valid.slice(0, MAX_RECENT_BOARDS);
  } catch {
    return [];
  }
}

/**
 * Records a board visit in localStorage under `porchlight.recentBoards`.
 */
export function recordRecentBoard(
  id: string,
  name: string,
  nowMs: number = Date.now(),
  storage: Storage | null = getDefaultStorage(),
): RecentBoard[] {
  const cleanId = id.trim();
  const cleanName = name.trim() || cleanId;
  if (!cleanId) return loadRecentBoards(storage);

  const existing = loadRecentBoards(storage).filter((b) => b.id !== cleanId);
  const next: RecentBoard[] = [
    { id: cleanId, name: cleanName, visitedAt: nowMs },
    ...existing,
  ].slice(0, MAX_RECENT_BOARDS);

  if (storage) {
    try {
      storage.setItem(RECENT_BOARDS_KEY, JSON.stringify(next));
    } catch {
      // Ignore quota / private mode failures.
    }
  }
  return next;
}

/**
 * Returns a deduplicated list of boards for the switcher: current board first,
 * followed by recently visited boards, followed by built-in fallback boards.
 */
export function getBoardDirectory(
  currentId: string,
  currentName: string,
  storage: Storage | null = getDefaultStorage(),
): RecentBoard[] {
  const cleanCurrentId = currentId.trim();
  const cleanCurrentName = currentName.trim() || cleanCurrentId;
  const recent = loadRecentBoards(storage);
  const seen = new Set<string>();
  const result: RecentBoard[] = [];

  if (cleanCurrentId) {
    const matchingRecent = recent.find((b) => b.id === cleanCurrentId);
    seen.add(cleanCurrentId);
    result.push({
      id: cleanCurrentId,
      name: cleanCurrentName,
      visitedAt: matchingRecent?.visitedAt ?? 0,
    });
  }

  for (const board of recent) {
    if (seen.has(board.id)) continue;
    seen.add(board.id);
    result.push(board);
  }

  for (const builtin of BUILTIN_BOARDS) {
    if (seen.has(builtin.id)) continue;
    seen.add(builtin.id);
    result.push(builtin);
  }

  return result;
}

/**
 * Formats a clean shareable URL for a board (`<originAndPath>?board=<id>`).
 */
export function buildBoardUrl(boardId: string, originAndPath?: string): string {
  const base =
    originAndPath ??
    (typeof window !== "undefined"
      ? `${window.location.origin}${window.location.pathname}`
      : "/");
  const cleanBase = base.split("?")[0]?.split("#")[0] ?? "/";
  return `${cleanBase}?board=${encodeURIComponent(boardId)}`;
}
