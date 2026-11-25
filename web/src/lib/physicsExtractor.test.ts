import { describe, expect, it } from "vitest";
import {
  extractValidatedPhysics,
  hasExplicitDuration,
  validateDeadline,
  validateHazard,
  validateSupplyCapability,
} from "./physicsExtractor.ts";

describe("physicsExtractor anti-hallucination gates", () => {
  const createdMs = 1_764_000_000_000;

  it("accepts verified oxygen tank deadline and computes exact deadlineAtMs", () => {
    const rawText = "Mrs. Lopez on Elm Rd says husband's oxygen tank has 3 hours left.";
    const deadline = validateDeadline(
      {
        hoursRemaining: 3,
        resourceLabel: "oxygen tank",
        quote: "oxygen tank has 3 hours left",
      },
      rawText,
      createdMs,
    );

    expect(deadline).toEqual({
      hoursRemaining: 3,
      deadlineAtMs: createdMs + 3 * 3_600_000,
      resourceLabel: "oxygen tank",
      quote: "oxygen tank has 3 hours left",
    });
  });

  it("accepts fractional minute durations and named daylight windows", () => {
    const minText = "Generator fuel runs out in 90 mins at 18 Oak St.";
    const minDeadline = validateDeadline(
      {
        hoursRemaining: 1.5,
        resourceLabel: "generator fuel",
        quote: "generator fuel runs out in 90 mins",
      },
      minText,
      createdMs,
    );
    expect(minDeadline?.hoursRemaining).toBe(1.5);
    expect(minDeadline?.deadlineAtMs).toBe(createdMs + Math.round(1.5 * 3_600_000));

    const windowText = "Elderly neighbor needs asthma nebulizer battery before dark.";
    const windowDeadline = validateDeadline(
      {
        hoursRemaining: 4,
        resourceLabel: "nebulizer battery",
        quote: "nebulizer battery before dark",
      },
      windowText,
      createdMs,
    );
    expect(windowDeadline?.hoursRemaining).toBe(4);
  });

  it("rejects fabricated deadline when rawText has no duration phrase", () => {
    const rawText = "Mrs. Lopez on Elm Rd needs insulin kept cold.";
    const deadline = validateDeadline(
      {
        hoursRemaining: 2,
        resourceLabel: "insulin",
        quote: "needs insulin kept cold",
      },
      rawText,
      createdMs,
    );
    expect(deadline).toBeNull();
  });

  it("does not allow a duration in a separate sentence to validate an ungrounded quote", () => {
    const rawText = "Needs insulin kept cold. Road crew arrives in 2 hours.";
    expect(hasExplicitDuration("Needs insulin kept cold", rawText)).toBe(false);
    const deadline = validateDeadline(
      {
        hoursRemaining: 2,
        resourceLabel: "insulin",
        quote: "Needs insulin kept cold",
      },
      rawText,
      createdMs,
    );
    expect(deadline).toBeNull();
  });

  it("rejects out-of-bounds hoursRemaining and empty/placeholder resource labels", () => {
    const rawText = "Battery has 5 hours left.";
    expect(
      validateDeadline(
        { hoursRemaining: 0.05, resourceLabel: "battery", quote: "Battery has 5 hours left" },
        rawText,
        createdMs,
      ),
    ).toBeNull();
    expect(
      validateDeadline(
        { hoursRemaining: 800, resourceLabel: "battery", quote: "Battery has 5 hours left" },
        rawText,
        createdMs,
      ),
    ).toBeNull();
    expect(
      validateDeadline(
        { hoursRemaining: Number.NaN, resourceLabel: "battery", quote: "Battery has 5 hours left" },
        rawText,
        createdMs,
      ),
    ).toBeNull();
    expect(
      validateDeadline(
        { hoursRemaining: 5, resourceLabel: "none", quote: "Battery has 5 hours left" },
        rawText,
        createdMs,
      ),
    ).toBeNull();
  });

  it("accepts all 3 hazard blockages with verified quotes and drops paraphrased hazards", () => {
    const note =
      "Bridge washed out, passable only on foot. Landslide buried Old Toll Rd. Live power line sparking across Oak St.";

    expect(
      validateHazard(
        { blockage: "vehicle_only", quote: "Bridge washed out, passable only on foot" },
        note,
      ),
    ).toEqual({
      blockage: "vehicle_only",
      quote: "Bridge washed out, passable only on foot",
    });

    expect(
      validateHazard(
        { blockage: "IMPASSABLE_ALL", quote: "Landslide buried Old Toll Rd" },
        note,
      ),
    ).toEqual({
      blockage: "impassable_all",
      quote: "Landslide buried Old Toll Rd",
    });

    expect(
      validateHazard(
        { blockage: "live_wire_avoid", quote: "Live power line sparking across Oak St" },
        note,
      ),
    ).toEqual({
      blockage: "live_wire_avoid",
      quote: "Live power line sparking across Oak St",
    });

    expect(
      validateHazard(
        { blockage: "live_wire_avoid", quote: "Electrical wire down near Oak" },
        note,
      ),
    ).toBeNull();

    expect(
      validateHazard(
        { blockage: "flooded", quote: "Bridge washed out" },
        note,
      ),
    ).toBeNull();
  });

  it("validates supplyCapability with quote gating and clamps capacityCount and item", () => {
    const rawText = "I have a Honda generator at 14 Oak St, can power 3 fridges easily.";
    const supply = validateSupplyCapability(
      { item: "generator power", capacityCount: 3, quote: "can power 3 fridges" },
      rawText,
    );
    expect(supply).toEqual({
      item: "generator power",
      capacityCount: 3,
      quote: "can power 3 fridges",
    });

    const clamped = validateSupplyCapability(
      {
        item: "X".repeat(55),
        capacityCount: 999,
        quote: "can power 3 fridges",
      },
      rawText,
    );
    expect(clamped?.capacityCount).toBe(500);
    expect(clamped?.item.length).toBe(40);

    expect(
      validateSupplyCapability(
        { item: "generator power", capacityCount: 0, quote: "can power 3 fridges" },
        rawText,
      ),
    ).toBeNull();

    expect(
      validateSupplyCapability(
        { item: "generator power", capacityCount: 2, quote: "fabricated quote" },
        rawText,
      ),
    ).toBeNull();
  });

  it("extractValidatedPhysics emits warnings when dropping fabricated predicates", () => {
    const res = extractValidatedPhysics(
      {
        hazard: { blockage: "impassable_all", quote: "invented blockage" },
        deadline: { hoursRemaining: 2, resourceLabel: "insulin", quote: "needs insulin" },
        supplyCapability: { item: "generator", capacityCount: 3, quote: "not in text" },
      },
      "Neighbor on Elm Rd needs insulin.",
      createdMs,
    );

    expect(res.hazard).toBeNull();
    expect(res.deadline).toBeNull();
    expect(res.supplyCapability).toBeNull();
    expect(res.warnings).toHaveLength(3);
  });
});
