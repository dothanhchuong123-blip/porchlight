import { describe, expect, it } from "vitest";
import appSource from "../App.tsx?raw";
import { parseDemoUrlHook } from "./demoUrlHook";

describe("parseDemoUrlHook", () => {
  it("parses carry-sound, card:<id>, ledger, and offline=1 in dev mode with demo=1", () => {
    expect(parseDemoUrlHook("?board=swannanoa-demo&demo=1&open=carry-sound", true)).toEqual({
      open: { kind: "carry-sound", role: "receive" },
      offline: false,
    });
    expect(
      parseDemoUrlHook("?board=swannanoa-demo&demo=1&open=carry-sound&role=send&offline=1", true),
    ).toEqual({
      open: { kind: "carry-sound", role: "send" },
      offline: true,
    });
    expect(
      parseDemoUrlHook("?board=swannanoa-demo&demo=1&open=card:seed-v2-oxygen-imminent_0", true),
    ).toEqual({
      open: { kind: "card", cardId: "seed-v2-oxygen-imminent_0" },
      offline: false,
    });
    expect(
      parseDemoUrlHook("?board=swannanoa-demo&demo=1&open=sound-card:seed-v2-oxygen-imminent_0", true),
    ).toEqual({
      open: { kind: "sound-card", cardId: "seed-v2-oxygen-imminent_0" },
      offline: false,
    });
    expect(parseDemoUrlHook("?board=swannanoa-demo&demo=1&open=ledger&offline=1", true)).toEqual({
      open: { kind: "ledger" },
      offline: true,
    });
  });

  it("returns null without demo=1 or without supported hook params", () => {
    expect(parseDemoUrlHook("?board=swannanoa-demo&open=ledger", true)).toBeNull();
    expect(parseDemoUrlHook("?board=swannanoa-demo&demo=1", true)).toBeNull();
    expect(parseDemoUrlHook("?board=swannanoa-demo&demo=1&open=card:", true)).toBeNull();
    expect(parseDemoUrlHook("?board=swannanoa-demo&demo=1&open=sound-card:", true)).toBeNull();
  });

  it("is completely disabled when isDev is false (release/production builds)", () => {
    expect(
      parseDemoUrlHook(
        "?board=swannanoa-demo&demo=1&open=card:seed-v2-oxygen-imminent_0&offline=1",
        false,
      ),
    ).toBeNull();
    expect(
      parseDemoUrlHook(
        "?board=swannanoa-demo&demo=1&open=sound-card:seed-v2-oxygen-imminent_0&offline=1",
        false,
      ),
    ).toBeNull();
  });

  it("guards App.tsx call sites with import.meta.env.DEV for dead-code elimination", () => {
    expect(appSource).toContain("import.meta.env.DEV");
    expect(appSource).toContain("parseDemoUrlHook");
  });
});
