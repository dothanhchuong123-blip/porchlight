export type ConnectionState = "connecting" | "online" | "offline";

export const CONNECTION_TIMEOUT_MS = 12_000;

export interface DeriveConnectionStateInput {
  navigatorOnline: boolean;
  simulatedOffline: boolean;
  hasConnectedOnce: boolean;
  cardsFromCache: boolean;
  connectionTimedOut: boolean;
  hasBoardError: boolean;
}

/**
 * Distinguishes cold initial connection ("connecting") from genuine offline state ("offline")
 * so a fresh online page load never flashes "No signal" before Firestore syncs.
 */
export function deriveConnectionState(input: DeriveConnectionStateInput): ConnectionState {
  if (input.simulatedOffline || !input.navigatorOnline) {
    return "offline";
  }
  if (!input.cardsFromCache) {
    return "online";
  }
  if (input.connectionTimedOut || input.hasBoardError) {
    return "offline";
  }
  return "connecting";
}
