import { describe, expect, it } from "vitest";
import vectors from "../../../shared-vectors/street-matching-vectors.json";
import { buildBoardId, formatSuggestedBoardName } from "./geocoder";

describe("geocoder helpers", () => {
  it("formats suggested board names from locality and road", () => {
    expect(
      formatSuggestedBoardName({
        address: { village: "Swannanoa", road: "Bee Tree Rd" },
      }),
    ).toBe("Swannanoa, Bee Tree Rd area");

    expect(
      formatSuggestedBoardName({
        address: { town: "Black Mountain", state: "North Carolina" },
      }),
    ).toBe("Black Mountain");
  });

  it("builds a clean URL-safe board ID with random suffix", () => {
    expect(buildBoardId("Swannanoa, Bee Tree Rd area", "a9k2")).toBe(
      "swannanoa-bee-tree-rd-area-a9k2",
    );
    expect(buildBoardId("!!!", "x1y2")).toBe("board-x1y2");
  });

  it("transliterates non-English Latin scripts and falls back cleanly for non-Latin scripts", () => {
    for (const c of vectors.boardIdCases) {
      expect(buildBoardId(c.name, c.suffix)).toBe(c.expectedBoardId);
    }
  });
});
