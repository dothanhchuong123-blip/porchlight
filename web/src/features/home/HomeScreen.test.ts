import { describe, expect, it } from "vitest";
import { parseBoardInput } from "./HomeScreen";

describe("parseBoardInput", () => {
  it("reads a bare code", () => {
    expect(parseBoardInput("  Oak-Street-4F2A ")).toBe("oak-street-4f2a");
  });
  it("reads a full board link", () => {
    expect(parseBoardInput("https://porchlight-hybrid.web.app/?board=elm-row-9x2k&demo=1")).toBe("elm-row-9x2k");
  });
  it("reads a porchlight:// link", () => {
    expect(parseBoardInput("porchlight://board/maple-ct-1a2b")).toBe("maple-ct-1a2b");
  });
  it("rejects empty input and links with no board", () => {
    expect(parseBoardInput("   ")).toBeNull();
    expect(parseBoardInput("https://porchlight-hybrid.web.app/")).toBeNull();
  });
});
