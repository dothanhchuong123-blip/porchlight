import {
  fetchAndActivate,
  getBoolean,
  getRemoteConfig,
  getString,
  isSupported,
  type RemoteConfig,
} from "firebase/remote-config";
import { app } from "./firebase";

export interface RuntimeConfig {
  cloudModelName: string;
  forceCloud: boolean;
  relayEnabled: boolean;
  relayComputeLendingEnabled: boolean;
  briefPromptOverride: string;
  conformalEnabled: boolean;
  conformalTargetAlpha: number;
  conformalDistillationEnabled: boolean;
  zeroRadioSyncEnabled: boolean;
  hazardRoutingEnabled: boolean;
}

export const MIN_CONFORMAL_TARGET_ALPHA = 0.01;
export const MAX_CONFORMAL_TARGET_ALPHA = 0.3;

export const DEFAULT_RUNTIME_CONFIG: RuntimeConfig = {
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
};

export interface RawConfigReader {
  getString(key: string): string;
  getBoolean(key: string): boolean;
}

export function parseConformalTargetAlpha(raw: string, fallback = 0.05): number {
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(MAX_CONFORMAL_TARGET_ALPHA, Math.max(MIN_CONFORMAL_TARGET_ALPHA, parsed));
}

export function parseRuntimeConfig(
  reader: RawConfigReader,
  fallback: RuntimeConfig = DEFAULT_RUNTIME_CONFIG,
): RuntimeConfig {
  const rawModel = reader.getString("cloud_model_name").trim();
  const cloudModelName = rawModel ? rawModel.slice(0, 80) : fallback.cloudModelName;
  const rawOverride = reader.getString("brief_prompt_override").trim();
  return {
    cloudModelName,
    forceCloud: Boolean(reader.getBoolean("force_cloud")),
    relayEnabled: Boolean(reader.getBoolean("relay_enabled")),
    relayComputeLendingEnabled: Boolean(reader.getBoolean("relay_compute_lending_enabled")),
    briefPromptOverride: rawOverride.slice(0, 600),
    conformalEnabled: Boolean(reader.getBoolean("conformal_enabled")),
    conformalTargetAlpha: parseConformalTargetAlpha(
      reader.getString("conformal_target_alpha"),
      fallback.conformalTargetAlpha,
    ),
    conformalDistillationEnabled: Boolean(reader.getBoolean("conformal_distillation_enabled")),
    zeroRadioSyncEnabled: Boolean(reader.getBoolean("zero_radio_sync_enabled")),
    hazardRoutingEnabled: Boolean(reader.getBoolean("hazard_routing_enabled")),
  };
}

let currentConfig: RuntimeConfig = { ...DEFAULT_RUNTIME_CONFIG };
const listeners = new Set<(config: RuntimeConfig) => void>();
let initPromise: Promise<RuntimeConfig> | null = null;

function notifyListeners(next: RuntimeConfig): void {
  currentConfig = next;
  for (const listener of listeners) {
    listener(next);
  }
}

export function getRuntimeConfig(): RuntimeConfig {
  return currentConfig;
}

export function subscribeRuntimeConfig(
  listener: (config: RuntimeConfig) => void,
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function readFromSdk(rc: RemoteConfig): RuntimeConfig {
  return parseRuntimeConfig({
    getString: (key) => getString(rc, key),
    getBoolean: (key) => getBoolean(rc, key),
  });
}

export async function initRemoteConfig(): Promise<RuntimeConfig> {
  if (initPromise) return initPromise;

  initPromise = (async () => {
    try {
      const supported = await isSupported().catch(() => false);
      if (!supported) {
        return currentConfig;
      }
      const rc = getRemoteConfig(app);
      rc.settings.minimumFetchIntervalMillis = import.meta.env.DEV ? 60_000 : 900_000;
      rc.defaultConfig = {
        cloud_model_name: DEFAULT_RUNTIME_CONFIG.cloudModelName,
        force_cloud: DEFAULT_RUNTIME_CONFIG.forceCloud,
        relay_enabled: DEFAULT_RUNTIME_CONFIG.relayEnabled,
        relay_compute_lending_enabled: DEFAULT_RUNTIME_CONFIG.relayComputeLendingEnabled,
        brief_prompt_override: DEFAULT_RUNTIME_CONFIG.briefPromptOverride,
        conformal_enabled: DEFAULT_RUNTIME_CONFIG.conformalEnabled,
        conformal_target_alpha: String(DEFAULT_RUNTIME_CONFIG.conformalTargetAlpha),
        conformal_distillation_enabled: DEFAULT_RUNTIME_CONFIG.conformalDistillationEnabled,
        zero_radio_sync_enabled: DEFAULT_RUNTIME_CONFIG.zeroRadioSyncEnabled,
        hazard_routing_enabled: DEFAULT_RUNTIME_CONFIG.hazardRoutingEnabled,
      };
      notifyListeners(readFromSdk(rc));
      await fetchAndActivate(rc);
      notifyListeners(readFromSdk(rc));
    } catch {
      // Offline or unsupported browser environments safely retain DEFAULT_RUNTIME_CONFIG.
    }
    return currentConfig;
  })();

  return initPromise;
}
