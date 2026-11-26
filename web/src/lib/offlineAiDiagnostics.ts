import { useEffect, useState } from "react";
import type { OnDeviceStatus } from "./types";

export interface OfflineAiEnvInput {
  userAgent: string;
  hardwareConcurrency?: number | null;
  deviceMemoryGb?: number | null;
  freeStorageGb?: number | null;
  hasLanguageModelApi: boolean;
}

export interface OfflineAiDiagnostics {
  supported: boolean;
  missingRequirements: string[];
  requirementsNote: string;
  fallbackNote: string;
}

const MIN_CHROME_VERSION = 148;
const MIN_CPU_CORES = 4;
const MIN_FREE_DISK_GB = 22;

export function parseChromeMajorVersion(userAgent: string): number | null {
  const match = userAgent.match(/\b(?:Chrome|Chromium|Edg)\/(\d+)/i);
  if (!match) return null;
  const parsed = Number(match[1]);
  return Number.isFinite(parsed) ? parsed : null;
}

export function isMobileUserAgent(userAgent: string): boolean {
  return /\b(?:Android|iPhone|iPad|iPod|Mobile)\b/i.test(userAgent);
}

/**
 * Checks why Chrome on-device sorting is unavailable on this browser/machine using only
 * browser-exposed signals so neighbors get a concrete plain-language answer.
 */
export function diagnoseOfflineAiSupport(
  env: OfflineAiEnvInput,
  status: OnDeviceStatus | null,
): OfflineAiDiagnostics {
  const missing: string[] = [];
  const mobile = isMobileUserAgent(env.userAgent);
  const chromeMajor = parseChromeMajorVersion(env.userAgent);
  const isEdge = /\bEdg\//i.test(env.userAgent);

  if (mobile) {
    missing.push("Requires a desktop computer (phones and tablets aren't supported in the browser yet)");
  }

  if (isEdge || chromeMajor === null) {
    missing.push(`Requires desktop Google Chrome ${MIN_CHROME_VERSION} or newer`);
  } else if (chromeMajor < MIN_CHROME_VERSION) {
    missing.push(`Requires Chrome ${MIN_CHROME_VERSION}+ (this browser reports Chrome ${chromeMajor})`);
  } else if (!env.hasLanguageModelApi && !mobile) {
    missing.push("This browser doesn't expose Chrome's built-in on-device model yet");
  }

  if (
    typeof env.hardwareConcurrency === "number" &&
    Number.isFinite(env.hardwareConcurrency) &&
    env.hardwareConcurrency > 0 &&
    env.hardwareConcurrency < MIN_CPU_CORES
  ) {
    missing.push(`Needs at least ${MIN_CPU_CORES} CPU cores (this machine reports ${env.hardwareConcurrency})`);
  }

  // Browsers cap navigator.deviceMemory at 8 GB for privacy, so only < 8 GB proves insufficient RAM.
  if (
    typeof env.deviceMemoryGb === "number" &&
    Number.isFinite(env.deviceMemoryGb) &&
    env.deviceMemoryGb < 8
  ) {
    missing.push(`Needs 16 GB RAM (or >4 GB graphics memory); this device reports ${env.deviceMemoryGb} GB RAM`);
  }

  if (
    typeof env.freeStorageGb === "number" &&
    Number.isFinite(env.freeStorageGb) &&
    env.freeStorageGb < MIN_FREE_DISK_GB
  ) {
    missing.push(
      `Needs ~${MIN_FREE_DISK_GB} GB of free disk space (~${Math.max(0, Math.floor(env.freeStorageGb))} GB available)`,
    );
  }

  if ((status === "unavailable" || status === "unsupported") && missing.length === 0) {
    missing.push(
      "Requires desktop Chrome 148+, ~22 GB free disk space, and either >4 GB graphics memory or 16 GB+ RAM with 4+ CPU cores",
    );
  }

  return {
    supported: status === "available" || status === "downloadable" || status === "downloading",
    missingRequirements: missing,
    requirementsNote:
      "Needs desktop Chrome 148+, ~22 GB free disk space, and >4 GB graphics memory or 16 GB RAM (4+ cores).",
    fallbackNote: "Cloud sorting still works whenever you have signal.",
  };
}

export async function readOfflineAiEnvInput(): Promise<OfflineAiEnvInput> {
  const nav = typeof navigator !== "undefined" ? navigator : undefined;
  const userAgent = nav?.userAgent ?? "";
  const hardwareConcurrency = nav?.hardwareConcurrency ?? null;
  const deviceMemoryGb =
    nav && "deviceMemory" in nav && typeof (nav as Navigator & { deviceMemory?: number }).deviceMemory === "number"
      ? (nav as Navigator & { deviceMemory: number }).deviceMemory
      : null;

  let freeStorageGb: number | null = null;
  try {
    const estimate = await nav?.storage?.estimate?.();
    if (
      estimate &&
      typeof estimate.quota === "number" &&
      typeof estimate.usage === "number"
    ) {
      freeStorageGb = Math.max(0, (estimate.quota - estimate.usage) / (1024 ** 3));
    }
  } catch {
    freeStorageGb = null;
  }

  const lm = (globalThis as { LanguageModel?: { availability?: unknown } }).LanguageModel;
  return {
    userAgent,
    hardwareConcurrency,
    deviceMemoryGb,
    freeStorageGb,
    hasLanguageModelApi: typeof lm?.availability === "function",
  };
}

export function useOfflineAiDiagnostics(status: OnDeviceStatus | null): OfflineAiDiagnostics {
  const [env, setEnv] = useState<OfflineAiEnvInput>(() => ({
    userAgent: typeof navigator !== "undefined" ? navigator.userAgent : "",
    hardwareConcurrency:
      typeof navigator !== "undefined" ? navigator.hardwareConcurrency ?? null : null,
    deviceMemoryGb: null,
    freeStorageGb: null,
    hasLanguageModelApi:
      typeof (globalThis as { LanguageModel?: { availability?: unknown } }).LanguageModel?.availability === "function",
  }));

  useEffect(() => {
    let active = true;
    void readOfflineAiEnvInput().then((measured) => {
      if (active) setEnv(measured);
    });
    return () => {
      active = false;
    };
  }, [status]);

  return diagnoseOfflineAiSupport(env, status);
}
