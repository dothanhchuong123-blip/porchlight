import { describe, expect, it, vi } from "vitest";

vi.mock("./firebase", () => ({ app: {}, db: {} }));

import {
  DEFAULT_RUNTIME_CONFIG,
  parseConformalTargetAlpha,
  parseRuntimeConfig,
} from "./remoteConfig";

describe("remoteConfig parsing & defaults", () => {
  it("exposes safe offline defaults", () => {
    expect(DEFAULT_RUNTIME_CONFIG).toEqual({
      cloudModelName: "gemini-3.5-flash-lite",
      forceCloud: false,
      relayEnabled: true,
      relayComputeLendingEnabled: true,
      briefPromptOverride: "",
      conformalEnabled: true,
      conformalTargetAlpha: 0.05,
      conformalDistillationEnabled: true,
      zeroRadioSyncEnabled: true,
      hazardRoutingEnabled: true,
    });
  });

  it("parses overrides and falls back when cloud_model_name is blank", () => {
    const parsed = parseRuntimeConfig({
      getString: (k) =>
        k === "cloud_model_name"
          ? "  gemini-2.5-flash  "
          : k === "brief_prompt_override"
            ? "Focus on medical needs first."
            : k === "conformal_target_alpha"
              ? " 0.12 "
              : "",
      getBoolean: (k) =>
        k === "force_cloud" ||
        k === "relay_enabled" ||
        k === "conformal_enabled" ||
        k === "hazard_routing_enabled",
    });

    expect(parsed).toEqual({
      cloudModelName: "gemini-2.5-flash",
      forceCloud: true,
      relayEnabled: true,
      relayComputeLendingEnabled: false,
      briefPromptOverride: "Focus on medical needs first.",
      conformalEnabled: true,
      conformalTargetAlpha: 0.12,
      conformalDistillationEnabled: false,
      zeroRadioSyncEnabled: false,
      hazardRoutingEnabled: true,
    });

    const blankModel = parseRuntimeConfig({
      getString: () => "   ",
      getBoolean: () => false,
    });
    expect(blankModel.cloudModelName).toBe(DEFAULT_RUNTIME_CONFIG.cloudModelName);
    expect(blankModel.conformalTargetAlpha).toBe(0.05);
  });

  it("clamps conformal_target_alpha to [0.01, 0.30] and handles invalid input", () => {
    expect(parseConformalTargetAlpha("0.001")).toBe(0.01);
    expect(parseConformalTargetAlpha("-2")).toBe(0.01);
    expect(parseConformalTargetAlpha("0.85")).toBe(0.3);
    expect(parseConformalTargetAlpha("0.01")).toBe(0.01);
    expect(parseConformalTargetAlpha("0.30")).toBe(0.3);
    expect(parseConformalTargetAlpha("not-a-number")).toBe(0.05);
    expect(parseConformalTargetAlpha("Infinity")).toBe(0.05);
    expect(parseConformalTargetAlpha("")).toBe(0.05);

    const low = parseRuntimeConfig({
      getString: (k) => (k === "conformal_target_alpha" ? "0.0001" : ""),
      getBoolean: () => true,
    });
    expect(low.conformalTargetAlpha).toBe(0.01);

    const high = parseRuntimeConfig({
      getString: (k) => (k === "conformal_target_alpha" ? "0.99" : ""),
      getBoolean: () => true,
    });
    expect(high.conformalTargetAlpha).toBe(0.3);
  });
});
