import { describe, expect, it } from "vitest";
import {
  clampCardDraft,
  verifyQuote,
  MAX_CARDS,
  MAX_LOCATION_LENGTH,
  MAX_PEOPLE_COUNT,
  MAX_SUMMARY_LENGTH,
  validateStructuredOutput,
} from "./validator";

describe("validateStructuredOutput", () => {
  it("parses multi-card Lopez/generator payload intact", () => {
    const json = JSON.stringify({
      items: [
        {
          kind: "need",
          category: "medical",
          urgency: "critical",
          summary: "Needs insulin kept cold after power outage",
          peopleCount: 1,
          locationHint: "Elm Rd",
        },
        {
          kind: "offer",
          category: "power",
          urgency: "normal",
          summary: "Generator available to share",
          peopleCount: null,
          locationHint: "14 Oak St",
        },
      ],
    });

    const result = validateStructuredOutput(json);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.items).toHaveLength(2);
    expect(result.items[0]).toEqual({
      kind: "need",
      category: "medical",
      urgency: "critical",
      summary: "Needs insulin kept cold after power outage",
      peopleCount: 1,
      locationHint: "Elm Rd",
      quote: null,
    });
    expect(result.items[1]).toEqual({
      kind: "offer",
      category: "power",
      urgency: "normal",
      summary: "Generator available to share",
      peopleCount: null,
      locationHint: "14 Oak St",
      quote: null,
    });
  });

  it("clamps items to 4, summaries to 80 chars, locations to 120 chars, and normalizes peopleCount", () => {
    const veryLongSummary = "S".repeat(120);
    const veryLongLocation = "L".repeat(160);
    const json = JSON.stringify({
      items: [
        {
          kind: "NEED",
          category: "water",
          urgency: "high",
          summary: veryLongSummary,
          peopleCount: 999999,
          locationHint: veryLongLocation,
        },
        { kind: "offer", category: "food", urgency: "normal", summary: "Hot soup", peopleCount: 0 },
        { kind: "info", category: "other", urgency: "normal", summary: "Road open", locationHint: "null" },
        { kind: "offer", category: "supplies", urgency: "normal", summary: "Blankets", peopleCount: 3.6 },
        { kind: "need", category: "rescue", urgency: "critical", summary: "Fifth item dropped" },
      ],
    });

    const result = validateStructuredOutput(json);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.items).toHaveLength(MAX_CARDS);
    expect(result.items[0]?.summary.length).toBeLessThanOrEqual(MAX_SUMMARY_LENGTH);
    expect(result.items[0]?.locationHint?.length).toBeLessThanOrEqual(MAX_LOCATION_LENGTH);
    expect(result.items[0]?.peopleCount).toBe(MAX_PEOPLE_COUNT);
    expect(result.items[1]?.peopleCount).toBeNull();
    expect(result.items[2]?.locationHint).toBeNull();
    expect(result.items[3]?.peopleCount).toBe(4);
    expect(result.warnings.length).toBeGreaterThan(0);
  });

  it("drops unknown category and urgency enums to safe defaults while dropping items with unknown kind", () => {
    const json = JSON.stringify({
      items: [
        {
          kind: "unknown_kind",
          category: "water",
          urgency: "high",
          summary: "Should be dropped",
        },
        {
          kind: "need",
          category: "electricity",
          urgency: "mega_urgent",
          summary: "Needs flashlight batteries",
          peopleCount: null,
          locationHint: "Maple Ave",
        },
      ],
    });

    const result = validateStructuredOutput(json);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({
      kind: "need",
      category: "other",
      urgency: "normal",
      summary: "Needs flashlight batteries",
      locationHint: "Maple Ave",
    });
  });

  it("rejects malformed JSON, missing items, or empty valid item lists", () => {
    expect(validateStructuredOutput("")).toMatchObject({ ok: false });
    expect(validateStructuredOutput("{not json")).toMatchObject({ ok: false });
    expect(validateStructuredOutput('{"items":[]}')).toMatchObject({ ok: false });
    expect(
      validateStructuredOutput('{"items":[{"kind":"bogus","summary":"Invalid"}]}'),
    ).toMatchObject({ ok: false });
  });

  it("clamps manual edits in clampCardDraft", () => {
    const clamped = clampCardDraft({
      kind: "offer",
      category: "power",
      urgency: "normal",
      summary: "   ",
      peopleCount: -5,
      locationHint: "   ",
    });
    expect(clamped.summary).toBe("Neighborhood update");
    expect(clamped.peopleCount).toBeNull();
    expect(clamped.locationHint).toBeNull();
  });
});

describe("verifyQuote", () => {
  const note = "Mrs. Lopez on Elm Rd needs her insulin kept cold.";
  it("keeps a verbatim quote", () => {
    expect(verifyQuote("needs her insulin kept cold", note)).toBe("needs her insulin kept cold");
  });
  it("drops a paraphrase", () => {
    expect(verifyQuote("insulin must be refrigerated", note)).toBeNull();
  });
  it("tolerates case, spacing and wrapping quotes", () => {
    expect(verifyQuote('"Needs  her insulin"', note)).toBe("Needs her insulin");
  });
  it("drops quotes when no note is given", () => {
    expect(verifyQuote("needs her insulin", undefined)).toBeNull();
  });
});
