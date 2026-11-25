import { useCallback, useEffect, useState } from "react";

export type ColorScheme = "light" | "dark";

export const THEME_STORAGE_KEY = "porchlight.colorScheme";

function parseStoredTheme(value: string | null): ColorScheme | null {
  return value === "light" || value === "dark" ? value : null;
}

export function readStoredThemeOverride(storage?: Storage | null): ColorScheme | null {
  try {
    const target =
      storage !== undefined
        ? storage
        : typeof window !== "undefined"
          ? window.localStorage
          : null;
    if (!target) return null;
    return parseStoredTheme(target.getItem(THEME_STORAGE_KEY));
  } catch {
    return null;
  }
}

export function writeStoredThemeOverride(
  override: ColorScheme | null,
  storage?: Storage | null,
): void {
  try {
    const target =
      storage !== undefined
        ? storage
        : typeof window !== "undefined"
          ? window.localStorage
          : null;
    if (!target) return;
    if (override === null) {
      target.removeItem(THEME_STORAGE_KEY);
    } else {
      target.setItem(THEME_STORAGE_KEY, override);
    }
  } catch {
    // Ignore storage quota or private-mode failures.
  }
}

/**
 * Two-state theme toggle rule:
 * Computes the opposite of the currently rendered scheme. If that target matches
 * the current system preference, returns null so the stored override is removed
 * and the site returns to following the OS. Otherwise returns the target to store.
 */
export function computeNextThemeOverride(
  currentOverride: ColorScheme | null,
  systemPrefersDark: boolean,
): ColorScheme | null {
  const systemScheme: ColorScheme = systemPrefersDark ? "dark" : "light";
  const renderedScheme: ColorScheme = currentOverride ?? systemScheme;
  const target: ColorScheme = renderedScheme === "light" ? "dark" : "light";
  return target === systemScheme ? null : target;
}

export function applyThemeToDocument(override: ColorScheme | null): void {
  if (typeof document === "undefined") return;
  const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
  if (meta) {
    meta.content = override ?? "light dark";
  }
  if (override) {
    document.documentElement.dataset.theme = override;
  } else {
    delete document.documentElement.dataset.theme;
  }
}

function getSystemPrefersDark(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

export interface ThemePreferenceState {
  resolvedScheme: ColorScheme;
  themeOverride: ColorScheme | null;
  isOverridden: boolean;
  lockedByUrl: boolean;
  setThemeOverride: (next: ColorScheme | null) => void;
  toggleTheme: () => void;
}

export function useThemePreference(urlThemeOverride: ColorScheme | null): ThemePreferenceState {
  const [storedOverride, setStoredOverride] = useState<ColorScheme | null>(() =>
    readStoredThemeOverride(),
  );
  const [systemPrefersDark, setSystemPrefersDark] = useState<boolean>(() =>
    getSystemPrefersDark(),
  );

  const effectiveOverride = urlThemeOverride ?? storedOverride;
  const lockedByUrl = urlThemeOverride !== null;

  useEffect(() => {
    applyThemeToDocument(effectiveOverride);
  }, [effectiveOverride]);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onMediaChange = (event: MediaQueryListEvent) => {
      // Never delete the stored override when OS switches; only reflect the new OS state.
      setSystemPrefersDark(event.matches);
    };
    media.addEventListener("change", onMediaChange);
    return () => media.removeEventListener("change", onMediaChange);
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onStorage = (event: StorageEvent) => {
      if (event.key === THEME_STORAGE_KEY || event.key === null) {
        setStoredOverride(readStoredThemeOverride());
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const setThemeOverride = useCallback(
    (nextOverride: ColorScheme | null) => {
      if (urlThemeOverride !== null) return;
      writeStoredThemeOverride(nextOverride);
      setStoredOverride(nextOverride);
      applyThemeToDocument(nextOverride);
    },
    [urlThemeOverride],
  );

  const toggleTheme = useCallback(() => {
    if (urlThemeOverride !== null) return;
    const nextOverride = computeNextThemeOverride(storedOverride, systemPrefersDark);
    writeStoredThemeOverride(nextOverride);
    setStoredOverride(nextOverride);
    applyThemeToDocument(nextOverride);
  }, [urlThemeOverride, storedOverride, systemPrefersDark]);

  const resolvedScheme: ColorScheme =
    effectiveOverride ?? (systemPrefersDark ? "dark" : "light");

  return {
    resolvedScheme,
    themeOverride: effectiveOverride,
    isOverridden: effectiveOverride !== null,
    lockedByUrl,
    setThemeOverride,
    toggleTheme,
  };
}
