import { describe, expect, it } from "vitest";
import {
  computeScaledDimensions,
  hasUnclearMarker,
  MAX_PHOTO_LONG_EDGE,
  MAX_TRANSCRIPT_NOTES,
  splitTranscript,
} from "./photo";

describe("computeScaledDimensions", () => {
  it("scales landscape images down to a 1024px long edge", () => {
    expect(computeScaledDimensions(2048, 1536)).toEqual({
      width: 1024,
      height: 768,
      scaled: true,
    });
    expect(computeScaledDimensions(4032, 3024)).toEqual({
      width: 1024,
      height: 768,
      scaled: true,
    });
  });

  it("scales portrait images down to a 1024px long edge", () => {
    expect(computeScaledDimensions(1500, 3000)).toEqual({
      width: 512,
      height: 1024,
      scaled: true,
    });
  });

  it("scales square images larger than the limit", () => {
    expect(computeScaledDimensions(2000, 2000)).toEqual({
      width: 1024,
      height: 1024,
      scaled: true,
    });
  });

  it("leaves already small images unscaled", () => {
    expect(computeScaledDimensions(800, 600)).toEqual({
      width: 800,
      height: 600,
      scaled: false,
    });
    expect(computeScaledDimensions(MAX_PHOTO_LONG_EDGE, 768)).toEqual({
      width: 1024,
      height: 768,
      scaled: false,
    });
  });

  it("clamps extremely narrow aspect ratios to at least 1px and rejects invalid inputs", () => {
    expect(computeScaledDimensions(10000, 1)).toEqual({
      width: 1024,
      height: 1,
      scaled: true,
    });
    expect(() => computeScaledDimensions(0, 500)).toThrow("Invalid image dimensions");
    expect(() => computeScaledDimensions(500, -10)).toThrow("Invalid image dimensions");
    expect(() => computeScaledDimensions(Number.NaN, 500)).toThrow("Invalid image dimensions");
  });
});

describe("splitTranscript", () => {
  it("parses a single note without separators", () => {
    expect(splitTranscript("  Need water at 100 Whitson Ave  ")).toEqual([
      { text: "Need water at 100 Whitson Ave", hasUnclear: false },
    ]);
  });

  it("splits multiple notes on standalone --- lines and drops empty blocks", () => {
    const raw = [
      "---",
      "125 South Ave - Need backup power for oxygen.",
      "---",
      "",
      "---",
      "309 Park St - Offering drinking water.\r\nBring containers.",
      "----",
      "216 Whitson Ave - Needs [unclear] before dark.",
      "---",
    ].join("\r\n");

    expect(splitTranscript(raw)).toEqual([
      { text: "125 South Ave - Need backup power for oxygen.", hasUnclear: false },
      { text: "309 Park St - Offering drinking water.\nBring containers.", hasUnclear: false },
      { text: "216 Whitson Ave - Needs [unclear] before dark.", hasUnclear: true },
    ]);
  });

  it("does not split on inline dashes inside a sentence", () => {
    const raw = "100 Whitson Ave --- Mrs. Lopez needs insulin kept cold";
    expect(splitTranscript(raw)).toEqual([
      { text: "100 Whitson Ave --- Mrs. Lopez needs insulin kept cold", hasUnclear: false },
    ]);
  });

  it("caps results at 6 notes", () => {
    const blocks = Array.from({ length: 8 }, (_, idx) => `Note ${idx + 1} on Park St`).join(
      "\n---\n",
    );
    const notes = splitTranscript(blocks);
    expect(notes).toHaveLength(MAX_TRANSCRIPT_NOTES);
    expect(notes[0]?.text).toBe("Note 1 on Park St");
    expect(notes[5]?.text).toBe("Note 6 on Park St");
  });

  it("treats NO NOTES (and blank input) as empty", () => {
    expect(splitTranscript("")).toEqual([]);
    expect(splitTranscript("   \n  ")).toEqual([]);
    expect(splitTranscript("NO NOTES")).toEqual([]);
    expect(splitTranscript("no notes.")).toEqual([]);
    expect(splitTranscript("---\nNO NOTES\n---")).toEqual([]);
  });

  it("detects [unclear] case-insensitively", () => {
    expect(hasUnclearMarker("Needs [unclear] blankets")).toBe(true);
    expect(hasUnclearMarker("Needs [UNCLEAR] blankets")).toBe(true);
    expect(hasUnclearMarker("Needs flashlights")).toBe(false);
  });
});
