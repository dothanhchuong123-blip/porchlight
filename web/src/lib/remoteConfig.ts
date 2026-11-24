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
}

export const DEFAULT_RUNTIME_CONFIG: RuntimeConfig = {
  cloudModelName: "gemini-3.5-flash-lite",
  forceCloud: false,
  relayEnabled: true,
  relayComputeLendingEnabled: true,
  briefPromptOverride: "",
};

export interface RawConfigReader {
  getString(key: string): string;
  getBoolean(key: string): boolean;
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
