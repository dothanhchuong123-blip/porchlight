import type { OnDeviceStatus, RouteDecision } from "./types";

/** Conservative character budget so on-device Nano sessions stay well under token caps. */
export const ON_DEVICE_MAX_CHARS = 1200;

export interface RouteInput {
  text: string;
  onDeviceStatus: OnDeviceStatus;
  isOnline: boolean;
  simulatedOffline?: boolean;
  forceCloud?: boolean;
}

const LETTER_RE = /\p{L}/gu;
const LATIN_OR_JA_RE = /[\p{Script=Latin}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u;
const KANA_RE = /[\p{Script=Hiragana}\p{Script=Katakana}]/u;
const HAN_RE = /\p{Script=Han}/u;
const VIETNAMESE_SPECIFIC_RE = /[\u01A0\u01A1\u01AF\u01B0\u1EA0-\u1EF9]/g;

/**
 * Chrome's built-in Prompt API supports en, ja, es, de, and fr.
 * Uses a fast script heuristic to route unsupported scripts (or Han-without-kana
 * such as Chinese, and Vietnamese-specific diacritics) to the cloud when online.
 */
export function isLikelyUnsupportedLanguage(text: string): boolean {
  const letters = text.match(LETTER_RE);
  if (!letters || letters.length < 6) {
    return false;
  }

  let unsupportedScriptCount = 0;
  let hanCount = 0;
  let kanaCount = 0;

  for (const ch of letters) {
    if (!LATIN_OR_JA_RE.test(ch)) {
      unsupportedScriptCount += 1;
      continue;
    }
    if (KANA_RE.test(ch)) {
      kanaCount += 1;
    } else if (HAN_RE.test(ch)) {
      hanCount += 1;
    }
  }

  if (unsupportedScriptCount / letters.length >= 0.25) {
    return true;
  }

  // Japanese text of meaningful length includes kana; Han-dominant text without kana is usually Chinese.
  if (hanCount / letters.length >= 0.3 && kanaCount === 0) {
    return true;
  }

  const vietnameseMatches = text.match(VIETNAMESE_SPECIFIC_RE);
  if (vietnameseMatches && vietnameseMatches.length >= 2) {
    return true;
  }

  return false;
}

/**
 * Decides where a note should be structured and explains the routing choice for the UI and telemetry.
 */
export function routeNote(input: RouteInput): RouteDecision {
  const effectiveOnline = input.isOnline && !input.simulatedOffline;
  const trimmedLength = input.text.trim().length;
  const isLong = trimmedLength > ON_DEVICE_MAX_CHARS;
  const unsupportedLang = isLikelyUnsupportedLanguage(input.text);

  if (effectiveOnline) {
    if (isLong) {
      return { route: "cloud", code: "long_note", reason: "Long note" };
    }
    if (unsupportedLang) {
      return { route: "cloud", code: "language", reason: "Language" };
    }
    if (input.forceCloud) {
      return {
        route: "cloud",
        code: "remote_config_force_cloud",
        reason: "Routed to cloud by Remote Config",
      };
    }
    if (input.onDeviceStatus === "available") {
      return { route: "on_device", code: "on_device_ready", reason: "On-device model ready" };
    }

    switch (input.onDeviceStatus) {
      case "downloading":
        return { route: "cloud", code: "on_device_downloading", reason: "Offline AI downloading" };
      case "downloadable":
        return { route: "cloud", code: "on_device_unavailable", reason: "Offline AI not downloaded" };
      case "unsupported":
        return { route: "cloud", code: "on_device_unsupported", reason: "Browser lacks on-device AI" };
      case "unavailable":
      default:
        return { route: "cloud", code: "on_device_unavailable", reason: "On-device AI unavailable" };
    }
  }

  if (input.onDeviceStatus === "available") {
    if (input.simulatedOffline) {
      return {
        route: "on_device",
        code: "simulated_offline_device",
        reason: "Simulated offline — on-device AI",
      };
    }
    return {
      route: "on_device",
      code: "on_device_ready",
      reason: "Offline — running on device",
    };
  }

  if (input.simulatedOffline) {
    return {
      route: "queue",
      code: "simulated_offline_queued",
      reason: "Simulated offline — queued for cloud",
    };
  }

  return {
    route: "queue",
    code: "offline_queued",
    reason: "Offline — queued for cloud",
  };
}
