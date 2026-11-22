import { onAuthStateChanged, signInAnonymously, type Unsubscribe, type User } from "firebase/auth";
import { doc, serverTimestamp, setDoc } from "firebase/firestore";
import { auth, db } from "./firebase";

const DISPLAY_NAME_KEY = "porchlight.displayName";
const ONBOARDED_KEY = "porchlight.onboarded";
const TAB_CLIENT_ID_KEY = "porchlight.tabClientId";

export const MAX_DISPLAY_NAME_LENGTH = 60;

export function sanitizeDisplayName(raw: string): string {
  return raw.replace(/\s+/g, " ").trim().slice(0, MAX_DISPLAY_NAME_LENGTH);
}

export function getStoredDisplayName(): string {
  try {
    return sanitizeDisplayName(window.localStorage.getItem(DISPLAY_NAME_KEY) ?? "");
  } catch {
    return "";
  }
}

export function isStoredOnboarded(): boolean {
  try {
    return window.localStorage.getItem(ONBOARDED_KEY) === "1" && getStoredDisplayName().length > 0;
  } catch {
    return false;
  }
}

export function saveLocalIdentity(name: string): string {
  const clean = sanitizeDisplayName(name) || "Neighbor";
  try {
    window.localStorage.setItem(DISPLAY_NAME_KEY, clean);
    window.localStorage.setItem(ONBOARDED_KEY, "1");
  } catch {
    // Ignore storage quota or private-mode restrictions; state remains in memory.
  }
  return clean;
}

/**
 * Generates a per-tab client identifier so two tabs signed in as the same user
 * compete cleanly on pending-queue transactions without colliding.
 */
export function getTabClientId(): string {
  try {
    const existing = window.sessionStorage.getItem(TAB_CLIENT_ID_KEY);
    if (existing) return existing;
    const generated =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `tab-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    window.sessionStorage.setItem(TAB_CLIENT_ID_KEY, generated);
    return generated;
  } catch {
    return `tab-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  }
}

export function ensureSignedIn(
  onUser: (user: User | null) => void,
  onError: (message: string) => void,
): Unsubscribe {
  let signInAttempted = false;

  return onAuthStateChanged(
    auth,
    (user) => {
      if (user) {
        onUser(user);
        return;
      }
      onUser(null);
      if (signInAttempted) return;
      signInAttempted = true;
      void signInAnonymously(auth).catch(() => {
        signInAttempted = false;
        onError(
          "Could not start an anonymous session yet. Check your connection and reload if this persists.",
        );
      });
    },
    () => {
      onError("Authentication state unavailable. Reload the page to reconnect.");
    },
  );
}

export async function saveUserDisplayName(
  uid: string,
  rawName: string,
  isOffline: boolean,
): Promise<string> {
  const clean = saveLocalIdentity(rawName);
  const writePromise = setDoc(
    doc(db, "users", uid),
    {
      displayName: clean,
      updatedAt: serverTimestamp(),
    },
    { merge: true },
  );

  if (isOffline) {
    void writePromise.catch(() => {
      // Deferred sync error is harmless for profile mirror; localStorage holds the name.
    });
    return clean;
  }

  try {
    await Promise.race([
      writePromise,
      new Promise<void>((resolve) => {
        setTimeout(resolve, 3500);
      }),
    ]);
  } catch {
    // Keep local display name even if profile write fails temporarily.
  }

  return clean;
}
