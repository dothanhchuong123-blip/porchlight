import { describe, expect, it } from "vitest";
import { deriveConnectionState } from "./connectionState";

describe("deriveConnectionState", () => {
  it("reports connecting on cold online load before Firestore server snapshot arrives", () => {
    expect(
      deriveConnectionState({
        navigatorOnline: true,
        simulatedOffline: false,
        hasConnectedOnce: false,
        cardsFromCache: true,
        connectionTimedOut: false,
        hasBoardError: false,
      }),
    ).toBe("connecting");
  });

  it("reports online once a non-cached server snapshot arrives", () => {
    expect(
      deriveConnectionState({
        navigatorOnline: true,
        simulatedOffline: false,
        hasConnectedOnce: true,
        cardsFromCache: false,
        connectionTimedOut: false,
        hasBoardError: false,
      }),
    ).toBe("online");
  });

  it("reports offline when browser is offline, demo toggle is on, timed out, or errored", () => {
    expect(
      deriveConnectionState({
        navigatorOnline: false,
        simulatedOffline: false,
        hasConnectedOnce: false,
        cardsFromCache: true,
        connectionTimedOut: false,
        hasBoardError: false,
      }),
    ).toBe("offline");

    expect(
      deriveConnectionState({
        navigatorOnline: true,
        simulatedOffline: true,
        hasConnectedOnce: true,
        cardsFromCache: false,
        connectionTimedOut: false,
        hasBoardError: false,
      }),
    ).toBe("offline");

    expect(
      deriveConnectionState({
        navigatorOnline: true,
        simulatedOffline: false,
        hasConnectedOnce: false,
        cardsFromCache: true,
        connectionTimedOut: true,
        hasBoardError: false,
      }),
    ).toBe("offline");

    expect(
      deriveConnectionState({
        navigatorOnline: true,
        simulatedOffline: false,
        hasConnectedOnce: false,
        cardsFromCache: true,
        connectionTimedOut: false,
        hasBoardError: true,
      }),
    ).toBe("offline");
  });
});
