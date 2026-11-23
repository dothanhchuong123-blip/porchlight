import { describe, expect, it, vi } from "vitest";

vi.mock("./firebase", () => ({ db: {} }));

import { parsePostDoc } from "./boardRepo";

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
