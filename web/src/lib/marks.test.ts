import { describe, expect, it } from "vitest";
import { countMarkSteps, findMarks } from "./marks";

const NOTE =
  "Mrs. Lopez on Elm Rd needs her insulin kept cold, power out since Tuesday. I have a generator at 14 Oak St.";

function marked(note: string, items: Parameters<typeof findMarks>[1]) {
  return findMarks(note, items)
    .filter((s) => s.phraseOf !== null || s.placeOf !== null)
    .map((s) => [s.text, s.phraseOf, s.placeOf]);
}

describe("findMarks", () => {
  it("marks each card's quote and place in the original words", () => {
    expect(
      marked(NOTE, [
        { quote: "needs her insulin kept cold", locationHint: "Elm Rd" },
        { quote: "I have a generator", locationHint: "14 Oak St" },
      ]),
    ).toEqual([
      ["Elm Rd", null, 0],
      ["needs her insulin kept cold", 0, null],
      ["I have a generator", 1, null],
      ["14 Oak St", null, 1],
    ]);
  });

  it("rejoins to the exact original text", () => {
    const segs = findMarks(NOTE, [{ quote: "I have a generator", locationHint: "Oak St" }]);
    expect(segs.map((s) => s.text).join("")).toBe(NOTE);
  });

  it("nests a place inside a quoted phrase", () => {
    const note = "Bridge on Pine Creek Rd is washed out.";
    const segs = findMarks(note, [
      { quote: "Bridge on Pine Creek Rd is washed out", locationHint: "Pine Creek Rd" },
    ]);
    const inner = segs.find((s) => s.text === "Pine Creek Rd");
    expect(inner).toMatchObject({ phraseOf: 0, placeOf: 0 });
    expect(segs.find((s) => s.text === "Bridge on ")).toMatchObject({ phraseOf: 0, placeOf: null });
  });

  it("ignores case and whitespace differences", () => {
    const segs = marked("need   WATER on birch ct", [{ quote: "need water", locationHint: "Birch Ct" }]);
    expect(segs).toEqual([
      ["need   WATER", 0, null],
      ["birch ct", null, 0],
    ]);
  });

  it("skips quotes the model paraphrased", () => {
    expect(marked(NOTE, [{ quote: "requires refrigeration", locationHint: null }])).toEqual([]);
  });

  it("gives two cards on the same street separate occurrences when available", () => {
    const note = "Water needed on Elm Rd. Also a ride needed on Elm Rd.";
    const segs = findMarks(note, [
      { quote: null, locationHint: "Elm Rd" },
      { quote: null, locationHint: "Elm Rd" },
    ]);
    expect(segs.filter((s) => s.placeOf !== null).map((s) => s.placeOf)).toEqual([0, 1]);
  });

  it("counts reveal steps", () => {
    const segs = findMarks(NOTE, [
      { quote: "needs her insulin kept cold", locationHint: "Elm Rd" },
      { quote: "I have a generator", locationHint: null },
    ]);
    expect(countMarkSteps(segs)).toBe(3);
  });
});
