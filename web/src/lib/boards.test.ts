import { describe, expect, it } from "vitest";
import {
  BUILTIN_BOARDS,
  buildBoardUrl,
  getBoardDirectory,
  loadRecentBoards,
  recordRecentBoard,
} from "./boards";

function createMemoryStorage(initial: Record<string, string> = {}): Storage {
  const store = new Map<string, string>(Object.entries(initial));
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
  };
}

describe("boards storage and directory", () => {
  it("deduplicates entries and caps recent boards at 6", () => {
    const storage = createMemoryStorage();
    for (let i = 1; i <= 8; i += 1) {
      recordRecentBoard(`board-${i}`, `Board ${i}`, i * 1000, storage);
    }
    recordRecentBoard("board-5", "Board 5 Renamed", 9000, storage);

    const recent = loadRecentBoards(storage);
    expect(recent).toHaveLength(6);
    expect(recent.map((b) => b.id)).toEqual([
      "board-5",
      "board-8",
      "board-7",
      "board-6",
      "board-4",
      "board-3",
    ]);
    expect(recent[0]?.name).toBe("Board 5 Renamed");
  });

  it("handles malformed storage safely", () => {
    const badJson = createMemoryStorage({ "porchlight.recentBoards": "{not-json" });
    expect(loadRecentBoards(badJson)).toEqual([]);

    const badItems = createMemoryStorage({
      "porchlight.recentBoards": JSON.stringify([
        null,
        { id: "", name: "Empty", visitedAt: 10 },
        { id: "valid-1", name: "Valid One", visitedAt: 50 },
        { id: "valid-1", name: "Dup", visitedAt: 40 },
        { id: "missing-ts", name: "No Time" },
      ]),
    });
    expect(loadRecentBoards(badItems)).toEqual([
      { id: "valid-1", name: "Valid One", visitedAt: 50 },
    ]);
  });

  it("merges current board first, recent boards, and built-in boards without duplicates", () => {
    const storage = createMemoryStorage();
    recordRecentBoard("black-mountain-abc1", "Black Mountain", 2000, storage);
    recordRecentBoard("swannanoa-demo", "Swannanoa", 1000, storage);

    const directory = getBoardDirectory("black-mountain-abc1", "Black Mountain", storage);
    expect(directory.map((b) => b.id)).toEqual([
      "black-mountain-abc1",
      "swannanoa-demo",
      ...BUILTIN_BOARDS.filter((b) => b.id !== "swannanoa-demo").map((b) => b.id),
    ]);
  });

  it("builds a clean shareable board URL", () => {
    expect(buildBoardUrl("swannanoa-demo", "https://porchlight.example/app?create=1")).toBe(
      "https://porchlight.example/app?board=swannanoa-demo",
    );
    expect(buildBoardUrl("elm valley", "http://localhost:5173/")).toBe(
      "http://localhost:5173/?board=elm%20valley",
    );
  });
});
