import { describe, expect, it, vi } from "vitest";

vi.mock("./firebase", () => ({ app: {}, db: {} }));

import { DEFAULT_RUNTIME_CONFIG, parseRuntimeConfig } from "./remoteConfig";

describe("remoteConfig parsing & defaults", () => {
  it("exposes safe offline defaults", () => {
    expect(DEFAULT_RUNTIME_CONFIG).toEqual({
      cloudModelName: "gemini-3.5-flash-lite",
      forceCloud: false,
      relayEnabled: true,
      relayComputeLendingEnabled: true,
      briefPromptOverride: "",
    });
  });

  it("parses overrides and falls back when cloud_model_name is blank", () => {
    const parsed = parseRuntimeConfig({
      getString: (k) =>
        k === "cloud_model_name"
          ? "  gemini-2.5-flash  "
          : k === "brief_prompt_override"
            ? "Focus on medical needs first."
            : "",
      getBoolean: (k) => k === "force_cloud" || k === "relay_enabled",
    });

    expect(parsed).toEqual({
      cloudModelName: "gemini-2.5-flash",
      forceCloud: true,
      relayEnabled: true,
      relayComputeLendingEnabled: false,
      briefPromptOverride: "Focus on medical needs first.",
    });

    const blankModel = parseRuntimeConfig({
      getString: () => "   ",
      getBoolean: () => false,
    });
    expect(blankModel.cloudModelName).toBe(DEFAULT_RUNTIME_CONFIG.cloudModelName);
  });
});
