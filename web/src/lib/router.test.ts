import { describe, expect, it } from "vitest";
import { isLikelyUnsupportedLanguage, ON_DEVICE_MAX_CHARS, routeNote } from "./router";

describe("isLikelyUnsupportedLanguage", () => {
  it("treats supported Latin languages (en, es, de, fr) and Japanese with kana as supported", () => {
    expect(isLikelyUnsupportedLanguage("Mrs. Lopez needs insulin kept cold on Elm Rd.")).toBe(
      false,
    );
    expect(isLikelyUnsupportedLanguage("Necesitamos agua potable en la calle Oak.")).toBe(false);
    expect(isLikelyUnsupportedLanguage("Wir haben einen Generator für Nachbarn.")).toBe(false);
    expect(isLikelyUnsupportedLanguage("Nous avons besoin de couvertures chaudes.")).toBe(false);
    expect(isLikelyUnsupportedLanguage("エルム通りで水と電池が必要です。")).toBe(false);
  });

  it("flags unsupported non-Latin scripts and Han-without-kana or Vietnamese as unsupported", () => {
    expect(isLikelyUnsupportedLanguage("نحتاج إلى مياه للشرب في شارع إلم")).toBe(true);
    expect(isLikelyUnsupportedLanguage("Нам нужна питьевая вода и генератор")).toBe(true);
    expect(isLikelyUnsupportedLanguage("엘름가에 식수와 발전기가 필요합니다")).toBe(true);
    expect(isLikelyUnsupportedLanguage("榆树路需要饮用水和发电机供电")).toBe(true);
    expect(isLikelyUnsupportedLanguage("Nhà bà Lopez ở đường Elm cần giữ lạnh thuốc")).toBe(true);
  });

  it("does not trigger on very short strings or numeric/address fragments", () => {
    expect(isLikelyUnsupportedLanguage("14 Oak")).toBe(false);
    expect(isLikelyUnsupportedLanguage("")).toBe(false);
  });
});

describe("routeNote", () => {
  it("routes short supported-language notes on-device when the local model is available", () => {
    const decision = routeNote({
      text: "Mrs. Lopez on Elm Rd needs insulin kept cold.",
      onDeviceStatus: "available",
      isOnline: true,
    });
    expect(decision).toEqual({
      route: "on_device",
      code: "on_device_ready",
      reason: "On-device model ready",
    });
  });

  it("routes long notes to the cloud when online with reason 'Long note'", () => {
    const longNote = "a".repeat(ON_DEVICE_MAX_CHARS + 1);
    const decision = routeNote({
      text: longNote,
      onDeviceStatus: "available",
      isOnline: true,
    });
    expect(decision).toEqual({
      route: "cloud",
      code: "long_note",
      reason: "Long note",
    });
  });

  it("routes unsupported languages to the cloud when online with reason 'Language'", () => {
    const decision = routeNote({
      text: "Нам срочно нужна питьевая вода на улице Вязов",
      onDeviceStatus: "available",
      isOnline: true,
    });
    expect(decision).toEqual({
      route: "cloud",
      code: "language",
      reason: "Language",
    });
  });

  it("routes to cloud with accurate reason when on-device model is unavailable, downloadable, downloading, or unsupported", () => {
    expect(
      routeNote({ text: "Need water", onDeviceStatus: "unavailable", isOnline: true }),
    ).toMatchObject({ route: "cloud", code: "on_device_unavailable" });

    expect(
      routeNote({ text: "Need water", onDeviceStatus: "downloadable", isOnline: true }),
    ).toMatchObject({ route: "cloud", code: "on_device_unavailable" });

    expect(
      routeNote({ text: "Need water", onDeviceStatus: "downloading", isOnline: true }),
    ).toMatchObject({ route: "cloud", code: "on_device_downloading" });

    expect(
      routeNote({ text: "Need water", onDeviceStatus: "unsupported", isOnline: true }),
    ).toMatchObject({ route: "cloud", code: "on_device_unsupported" });
  });

  it("queues when offline and on-device is unavailable, or runs on-device if available", () => {
    expect(
      routeNote({ text: "Need baby formula", onDeviceStatus: "unavailable", isOnline: false }),
    ).toEqual({
      route: "queue",
      code: "offline_queued",
      reason: "Offline — queued for cloud",
    });

    expect(
      routeNote({ text: "Need baby formula", onDeviceStatus: "available", isOnline: false }),
    ).toEqual({
      route: "on_device",
      code: "on_device_ready",
      reason: "Offline — running on device",
    });
  });

  it("honors simulatedOffline even while browser navigator reports online", () => {
    expect(
      routeNote({
        text: "Need baby formula",
        onDeviceStatus: "unavailable",
        isOnline: true,
        simulatedOffline: true,
      }),
    ).toEqual({
      route: "queue",
      code: "simulated_offline_queued",
      reason: "Simulated offline — queued for cloud",
    });

    expect(
      routeNote({
        text: "Need baby formula",
        onDeviceStatus: "available",
        isOnline: true,
        simulatedOffline: true,
      }),
    ).toEqual({
      route: "on_device",
      code: "simulated_offline_device",
      reason: "Simulated offline — on-device AI",
    });
  });

  it("honors Remote Config forceCloud when online without disabling offline on-device sorting", () => {
    expect(
      routeNote({
        text: "Need water on Elm Rd",
        onDeviceStatus: "available",
        isOnline: true,
        forceCloud: true,
      }),
    ).toEqual({
      route: "cloud",
      code: "remote_config_force_cloud",
      reason: "Routed to cloud by Remote Config",
    });

    expect(
      routeNote({
        text: "Need water on Elm Rd",
        onDeviceStatus: "available",
        isOnline: false,
        forceCloud: true,
      }),
    ).toEqual({
      route: "on_device",
      code: "on_device_ready",
      reason: "Offline — running on device",
    });
  });
});
