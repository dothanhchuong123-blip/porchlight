import { describe, expect, it } from "vitest";
import { computeNextThemeOverride } from "./theme";

describe("computeNextThemeOverride", () => {
  it("handles the full 4-step OS light -> toggle dark -> OS dark -> OS light -> toggle back cycle", () => {
    // 1. OS is light, no override -> toggle picks dark and stores "dark"
    const step1 = computeNextThemeOverride(null, false);
    expect(step1).toBe("dark");

    // 2. OS flips to dark, stored "dark" stays; 3. OS flips back to light, stored "dark" stays.
    // 4. User toggles while OS is light and stored is "dark" -> target is "light", matches OS -> returns null (clear storage)
    const step4 = computeNextThemeOverride(step1, false);
    expect(step4).toBeNull();
  });

  it("handles OS dark -> toggle light -> toggle back to system", () => {
    const first = computeNextThemeOverride(null, true);
    expect(first).toBe("light");

    const second = computeNextThemeOverride(first, true);
    expect(second).toBeNull();
  });

  it("removes override if OS changed to match the rendered target", () => {
    // Suppose user pinned "dark" while OS was light, then OS switched to dark.
    // Now user sees dark and toggles -> target is "light", differs from OS dark -> stores "light".
    expect(computeNextThemeOverride("dark", true)).toBe("light");
    // Now if user pinned "light" while OS was dark, and OS switches to light -> user toggles -> target is "dark", differs from OS light -> stores "dark".
    expect(computeNextThemeOverride("light", false)).toBe("dark");
  });
});
