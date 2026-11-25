import { describe, expect, it, vi } from "vitest";

vi.mock("./firebase", () => ({ db: {} }));

import { parseCalibrationProfileDoc, parseCardDoc, parsePostDoc } from "./boardRepo";

describe("parsePostDoc", () => {
  const basePost = {
    rawText: "100 Whitson Ave needs drinking water",
    authorUid: "u-ray",
    authorName: "Ray",
    aiSource: "on_device",
    routeCode: "on_device_ready",
    routeReason: "On-device model ready",
    fallbackReason: null,
    latencyMs: 3200,
    modelVersion: "gemini-nano",
    cardCount: 1,
    claimedBy: null,
    claimedAt: null,
    clientCreatedAt: 1700000000000,
  };

  it("parses legacy posts without inputKind or readBy as typed", () => {
    const parsed = parsePostDoc("p-old", basePost, false);
    expect(parsed.inputKind).toBe("typed");
    expect(parsed.readBy).toBeNull();
  });

  it("parses photo posts with on_device or cloud readBy", () => {
    const onDevicePhoto = parsePostDoc(
      "p-photo-local",
      { ...basePost, inputKind: "photo", readBy: "on_device" },
      true,
    );
    expect(onDevicePhoto.inputKind).toBe("photo");
    expect(onDevicePhoto.readBy).toBe("on_device");
    expect(onDevicePhoto.hasPendingWrites).toBe(true);

    const cloudPhoto = parsePostDoc(
      "p-photo-cloud",
      { ...basePost, inputKind: "photo", readBy: "cloud" },
      false,
    );
    expect(cloudPhoto.inputKind).toBe("photo");
    expect(cloudPhoto.readBy).toBe("cloud");
  });

  it("falls back safely when inputKind or readBy has unexpected values", () => {
    const parsed = parsePostDoc(
      "p-weird",
      { ...basePost, inputKind: "voice", readBy: "unknown" },
      false,
    );
    expect(parsed.inputKind).toBe("typed");
    expect(parsed.readBy).toBeNull();
  });
});

describe("parseCardDoc", () => {
  const baseCard = {
    postId: "p-1",
    rawText: "Ray on Elm Rd, insulin needs a fridge, power out 3 days",
    kind: "need",
    category: "medical",
    urgency: "critical",
    summary: "Insulin needs refrigeration, power out 3 days",
    peopleCount: 1,
    locationHint: "Elm Rd",
    street: "Elm Rd",
    status: "open",
    aiSource: "on_device",
    routeCode: "on_device_ready",
    routeReason: "On-device model ready",
    fallbackReason: null,
    latencyMs: 1200,
    modelVersion: "apple-foundation-models-system-language-model",
    authorUid: "u-ray",
    authorName: "Ray",
    clientCreatedAt: 1700000000000,
  };

  it("parses relay metadata fields when present", () => {
    const parsed = parseCardDoc(
      "p-1_0",
      {
        ...baseCard,
        authorKey: "pubKey123",
        sig: "sig123",
        relayedBy: "u-ana",
        relayedByName: "Ana",
        relayHops: 1,
        statusUpdatedAt: 1700000005000,
      },
      false,
    );
    expect(parsed.authorKey).toBe("pubKey123");
    expect(parsed.sig).toBe("sig123");
    expect(parsed.relayedBy).toBe("u-ana");
    expect(parsed.relayedByName).toBe("Ana");
    expect(parsed.relayHops).toBe(1);
    expect(parsed.statusUpdatedAt).toBe(1700000005000);
  });

  it("handles legacy cards without relay or frontier optional fields cleanly", () => {
    const parsed = parseCardDoc("p-1_0", { ...baseCard, relayHops: -1 }, false);
    expect(parsed.authorKey).toBeNull();
    expect(parsed.sig).toBeNull();
    expect(parsed.relayedBy).toBeNull();
    expect(parsed.relayedByName).toBeNull();
    expect(parsed.relayHops).toBeNull();
    expect(parsed.statusUpdatedAt).toBeNull();
    expect(parsed.conformalScore).toBeNull();
    expect(parsed.conformalThreshold).toBeNull();
    expect(parsed.needsSecondCheck).toBe(false);
    expect(parsed.deferredFromOnDevice).toBe(false);
    expect(parsed.calibrationProfileVersion).toBeNull();
    expect(parsed.hazard).toBeNull();
    expect(parsed.deadline).toBeNull();
    expect(parsed.supplyCapability).toBeNull();
  });

  it("parses conformal and physical predicate optional fields when valid", () => {
    const parsed = parseCardDoc(
      "p-2_0",
      {
        ...baseCard,
        routeCode: "conformal_deferral",
        conformalScore: 0.68,
        conformalThreshold: 0.42,
        needsSecondCheck: true,
        deferredFromOnDevice: true,
        calibrationProfileVersion: 3,
        hazard: { blockage: "live_wire_avoid", quote: "live wire sparking on Elm" },
        deadline: {
          hoursRemaining: 2.5,
          deadlineAtMs: 1700009000000,
          resourceLabel: "oxygen tank",
          quote: "2.5 hours left on oxygen",
        },
        supplyCapability: {
          item: "generator power",
          capacityCount: 3,
          quote: "can power 3 fridges",
        },
      },
      false,
    );
    expect(parsed.routeCode).toBe("conformal_deferral");
    expect(parsed.conformalScore).toBe(0.68);
    expect(parsed.conformalThreshold).toBe(0.42);
    expect(parsed.needsSecondCheck).toBe(true);
    expect(parsed.deferredFromOnDevice).toBe(true);
    expect(parsed.calibrationProfileVersion).toBe(3);
    expect(parsed.hazard).toEqual({
      blockage: "live_wire_avoid",
      quote: "live wire sparking on Elm",
    });
    expect(parsed.deadline).toEqual({
      hoursRemaining: 2.5,
      deadlineAtMs: 1700009000000,
      resourceLabel: "oxygen tank",
      quote: "2.5 hours left on oxygen",
    });
    expect(parsed.supplyCapability).toEqual({
      item: "generator power",
      capacityCount: 3,
      quote: "can power 3 fridges",
    });
  });
});

describe("parseCalibrationProfileDoc", () => {
  it("accepts a valid calibration document with patches and criticalRecall", () => {
    const parsed = parseCalibrationProfileDoc("gemini-nano", {
      modelFamily: "gemini-nano",
      version: 2,
      targetAlpha: 0.05,
      threshold: 0.44,
      sampleCount: 15,
      isWarmStart: false,
      empiricalRisk: 0.04,
      onDeviceCoverage: 0.87,
      criticalRecall: 0.96,
      patches: [
        {
          patternLabel: "Medical power outage is critical",
          syntheticExampleInput: "Medical fridge lost battery power on Pine Ave",
          expectedKind: "need",
          expectedCategory: "medical",
          expectedUrgency: "critical",
          rationale: "Medicine refrigeration failure requires immediate priority.",
        },
      ],
      updatedAtMs: 1_732_500_000_000,
      signerUid: "u-coord",
      signerKey: "abcKey==",
      sig: "xyzSig==",
    });

    expect(parsed).not.toBeNull();
    expect(parsed?.modelFamily).toBe("gemini-nano");
    expect(parsed?.version).toBe(2);
    expect(parsed?.criticalRecall).toBe(0.96);
    expect(parsed?.patches).toHaveLength(1);
  });

  it("rejects malformed calibration docs with invalid version, modelFamily, or missing signature", () => {
    expect(parseCalibrationProfileDoc("unknown-model", { version: 1 })).toBeNull();
    expect(
      parseCalibrationProfileDoc("gemini-nano", {
        modelFamily: "gemini-nano",
        version: 0,
        targetAlpha: 0.05,
        threshold: 0.5,
        sampleCount: 5,
        isWarmStart: true,
        empiricalRisk: 0,
        onDeviceCoverage: 1,
        updatedAtMs: 1000,
        signerUid: "u-1",
        signerKey: "k",
        sig: "s",
      }),
    ).toBeNull();
    expect(
      parseCalibrationProfileDoc("gemini-nano", {
        modelFamily: "gemini-nano",
        version: 1,
        targetAlpha: 0.05,
        threshold: 0.5,
        sampleCount: 5,
        isWarmStart: true,
        empiricalRisk: 0,
        onDeviceCoverage: 1,
        updatedAtMs: 1000,
        signerUid: "u-1",
        signerKey: "k",
      }),
    ).toBeNull();
  });
});
