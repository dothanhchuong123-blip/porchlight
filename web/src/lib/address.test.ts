import { describe, expect, it } from "vitest";
import { matchStreet, normalizeStreetName, parseAddress } from "./address.ts";

describe("normalizeStreetName", () => {
  it("lowercases, strips punctuation, and expands suffixes and directions", () => {
    expect(normalizeStreetName("N. Elm Rd.")).toBe("north elm road");
    expect(normalizeStreetName("Old US-70 Hwy")).toBe("old us 70 highway");
    expect(normalizeStreetName("Bee Tree Rd")).toBe("bee tree road");
    expect(normalizeStreetName("W. Pine Blvd,")).toBe("west pine boulevard");
    expect(normalizeStreetName("Oak Ave")).toBe("oak avenue");
    expect(normalizeStreetName("Maple Av")).toBe("maple avenue");
    expect(normalizeStreetName("Birch Pkwy")).toBe("birch parkway");
    expect(normalizeStreetName("Cedar Ter")).toBe("cedar terrace");
    expect(normalizeStreetName("Dogwood Cir")).toBe("dogwood circle");
    expect(normalizeStreetName("Valley Pl")).toBe("valley place");
    expect(normalizeStreetName("S Ridge Ct")).toBe("south ridge court");
    expect(normalizeStreetName("E Creek Dr")).toBe("east creek drive");
    expect(normalizeStreetName("Spruce Ln")).toBe("spruce lane");
    expect(normalizeStreetName("Main St")).toBe("main street");
  });
});

describe("parseAddress", () => {
  it("parses standard house numbers and street names", () => {
    expect(parseAddress("22 Elm Rd")).toEqual({
      number: 22,
      unit: null,
      streetText: "Elm Rd",
    });
  });

  it("parses no. and # prefixes", () => {
    expect(parseAddress("no. 30 Elm Road")).toEqual({
      number: 30,
      unit: null,
      streetText: "Elm Road",
    });
    expect(parseAddress("#14 Oak")).toEqual({
      number: 14,
      unit: null,
      streetText: "Oak",
    });
  });

  it("parses street hints with landmark clauses and intersections", () => {
    expect(parseAddress("Elm Rd near the creek")).toEqual({
      number: null,
      unit: null,
      streetText: "Elm Rd",
    });
    expect(parseAddress("corner of Oak and Elm")).toEqual({
      number: null,
      unit: null,
      streetText: "Oak",
    });
  });

  it("parses unit letters without confusing compass directions for units", () => {
    expect(parseAddress("14B Oak St")).toEqual({
      number: 14,
      unit: "B",
      streetText: "Oak St",
    });
    expect(parseAddress("14 N Oak St")).toEqual({
      number: 14,
      unit: null,
      streetText: "N Oak St",
    });
  });

  it("does not misparse ordinal numbered streets as house numbers", () => {
    expect(parseAddress("2nd St near the bridge")).toEqual({
      number: null,
      unit: null,
      streetText: "2nd St",
    });
  });

  it("returns nulls for blank hints and preserves standalone house numbers without inventing a street", () => {
    expect(parseAddress(null)).toEqual({ number: null, unit: null, streetText: null });
    expect(parseAddress("   ")).toEqual({ number: null, unit: null, streetText: null });
    expect(parseAddress("42")).toEqual({ number: 42, unit: null, streetText: null });
    expect(parseAddress("at 42 near the creek")).toEqual({
      number: 42,
      unit: null,
      streetText: null,
    });
  });
});

describe("matchStreet", () => {
  const streets = [
    { id: "s1", name: "Elm Rd", normalizedKey: normalizeStreetName("Elm Rd") },
    { id: "s2", name: "Oak St", normalizedKey: normalizeStreetName("Oak St") },
    { id: "s3", name: "Bee Tree Rd", normalizedKey: normalizeStreetName("Bee Tree Rd") },
    { id: "s4", name: "Bee Tree Ln", normalizedKey: normalizeStreetName("Bee Tree Ln") },
    { id: "s5", name: "Old US 70", normalizedKey: normalizeStreetName("Old US 70") },
  ];

  it("matches abbreviations and missing suffixes at >= 0.6 overlap", () => {
    expect(matchStreet("Elm Road", streets)?.id).toBe("s1");
    expect(matchStreet("Oak", streets)?.id).toBe("s2");
    expect(matchStreet("Bee Tree", streets)?.id).toBe("s3");
    expect(matchStreet("Old US 70", streets)?.id).toBe("s5");
  });

  it("breaks ties by exact suffix match", () => {
    expect(matchStreet("Bee Tree Lane", streets)?.id).toBe("s4");
    expect(matchStreet("Bee Tree Rd", streets)?.id).toBe("s3");
    expect(matchStreet("North Bee Tree Ln", streets)?.id).toBe("s4");
  });

  it("returns null for unknown streets or bare suffix words", () => {
    expect(matchStreet("Pinecone Blvd", streets)).toBeNull();
    expect(matchStreet("Road", streets)).toBeNull();
    expect(matchStreet(null, streets)).toBeNull();
  });

  it("matches multilingual and accent-folded street names with prefix types", () => {
    const intlStreets = [
      { id: "v1", name: "Đường Anh Đức", normalizedKey: normalizeStreetName("Đường Anh Đức") },
      { id: "f1", name: "Rue de Rivoli", normalizedKey: normalizeStreetName("Rue de Rivoli") },
      { id: "s1", name: "Calle de Alcalá", normalizedKey: normalizeStreetName("Calle de Alcalá") },
      { id: "i1", name: "Via Nazionale", normalizedKey: normalizeStreetName("Via Nazionale") },
      { id: "g1", name: "Friedrichstraße", normalizedKey: normalizeStreetName("Friedrichstraße") },
      { id: "j1", name: "明治通り", normalizedKey: normalizeStreetName("明治通り") },
    ];

    expect(matchStreet("Anh Duc", intlStreets)?.id).toBe("v1");
    expect(matchStreet("Duong Anh Duc", intlStreets)?.id).toBe("v1");
    expect(matchStreet("rue de Rivoli", intlStreets)?.id).toBe("f1");
    expect(matchStreet("Rivoli", intlStreets)?.id).toBe("f1");
    expect(matchStreet("Calle Alcala", intlStreets)?.id).toBe("s1");
    expect(matchStreet("Nazionale", intlStreets)?.id).toBe("i1");
    expect(matchStreet("Friedrichstrasse", intlStreets)?.id).toBe("g1");
    expect(matchStreet("明治通り", intlStreets)?.id).toBe("j1");
    expect(matchStreet("Đường", intlStreets)).toBeNull();
  });

  it("parses trailing house numbers in European/Vietnamese addresses", () => {
    expect(parseAddress("Rue de Rivoli 22")).toEqual({
      number: 22,
      unit: null,
      streetText: "Rue de Rivoli",
    });
    expect(parseAddress("Old US 70")).toEqual({
      number: null,
      unit: null,
      streetText: "Old US 70",
    });
  });
});
