export type DemoOpenTarget =
  | { kind: "carry-sound"; role: "send" | "receive" }
  | { kind: "sound-card"; cardId: string }
  | { kind: "card"; cardId: string }
  | { kind: "ledger" };

export interface DemoUrlHook {
  open: DemoOpenTarget | null;
  offline: boolean;
}

/**
 * DEV-only URL hook for jumping directly to a check/demo state without manual setup taps.
 * Always returns `null` when `isDev` is false so production bundles never honor or ship these hooks.
 */
export function parseDemoUrlHook(
  search: string,
  isDev: boolean = import.meta.env.DEV,
): DemoUrlHook | null {
  if (!isDev) return null;
  const params = new URLSearchParams(search);
  if (params.get("demo") !== "1") return null;

  const offline = params.get("offline") === "1";
  const rawOpen = params.get("open")?.trim() ?? "";

  let open: DemoOpenTarget | null = null;
  if (rawOpen === "carry-sound") {
    const role = params.get("role") === "send" ? "send" : "receive";
    open = { kind: "carry-sound", role };
  } else if (rawOpen === "ledger") {
    open = { kind: "ledger" };
  } else if (rawOpen.startsWith("sound-card:")) {
    const cardId = rawOpen.slice(11).trim();
    if (cardId) {
      open = { kind: "sound-card", cardId };
    }
  } else if (rawOpen.startsWith("card:")) {
    const cardId = rawOpen.slice(5).trim();
    if (cardId) {
      open = { kind: "card", cardId };
    }
  }

  if (!open && !offline) {
    return null;
  }
  return { open, offline };
}
