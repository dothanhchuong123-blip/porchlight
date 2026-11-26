import { describe, expect, it } from "vitest";
import { diagnoseOfflineAiSupport, parseChromeMajorVersion } from "./offlineAiDiagnostics";

describe("parseChromeMajorVersion", () => {
  it("parses Chrome major version", () => {
    expect(
      parseChromeMajorVersion(
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36",
      ),
    ).toBe(148);
  });

  it("returns null for Safari without Chrome token", () => {
    expect(
      parseChromeMajorVersion(
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15",
      ),
    ).toBeNull();
  });
});

describe("diagnoseOfflineAiSupport", () => {
  it("names browser and mobile requirements when running on mobile Safari", () => {
    const res = diagnoseOfflineAiSupport(
      {
        userAgent:
          "Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1",
        hardwareConcurrency: 6,
        deviceMemoryGb: null,
        freeStorageGb: 40,
        hasLanguageModelApi: false,
      },
      "unsupported",
    );
    expect(res.supported).toBe(false);
    expect(res.missingRequirements.some((r) => r.includes("desktop computer"))).toBe(true);
    expect(res.missingRequirements.some((r) => r.includes("Google Chrome 148"))).toBe(true);
    expect(res.fallbackNote).toContain("Cloud sorting");
  });

  it("names low disk space and old Chrome version specifically", () => {
    const res = diagnoseOfflineAiSupport(
      {
        userAgent: "Mozilla/5.0 Chrome/140.0.0.0 Safari/537.36",
        hardwareConcurrency: 8,
        deviceMemoryGb: 8,
        freeStorageGb: 11.4,
        hasLanguageModelApi: false,
      },
      "unavailable",
    );
    expect(res.missingRequirements.some((r) => r.includes("Chrome 148+"))).toBe(true);
    expect(res.missingRequirements.some((r) => r.includes("22 GB"))).toBe(true);
  });

  it("falls back to hardware/GPU summary when desktop Chrome 148 reports unavailable", () => {
    const res = diagnoseOfflineAiSupport(
      {
        userAgent: "Mozilla/5.0 Chrome/148.0.0.0 Safari/537.36",
        hardwareConcurrency: 8,
        deviceMemoryGb: 8,
        freeStorageGb: 60,
        hasLanguageModelApi: true,
      },
      "unavailable",
    );
    expect(res.missingRequirements.length).toBe(1);
    expect(res.missingRequirements[0]).toContain("graphics memory");
  });
});
