import { describe, expect, it } from "vitest";
import { buildServiceWorkerSource } from "./pwaSw";

describe("buildServiceWorkerSource", () => {
  it("includes core app shell, assets, and fonts in PRECACHE_URLS", () => {
    const src = buildServiceWorkerSource(
      [
        "/assets/index-abc.js",
        "/assets/index-abc.css",
        "/fonts/AtkinsonHyperlegibleNext-Regular.ttf",
        "/manifest.webmanifest",
      ],
      "deadbeef",
    );

    expect(src).toContain('const CACHE_NAME = "porchlight-shell-deadbeef";');
    expect(src).toContain('"/index.html"');
    expect(src).toContain('"/"');
    expect(src).toContain('"/assets/index-abc.js"');
    expect(src).toContain('"/fonts/AtkinsonHyperlegibleNext-Regular.ttf"');
    expect(src).toContain('"/manifest.webmanifest"');
  });

  it("ignores non-GET and cross-origin requests and falls back to /index.html on navigate", () => {
    const src = buildServiceWorkerSource(["/assets/app.js"], "v123");
    expect(src).toContain('if (request.method !== "GET") return;');
    expect(src).toContain("if (url.origin !== self.location.origin) return;");
    expect(src).toContain('if (request.mode === "navigate")');
    expect(src).toContain('await caches.match("/index.html")');
  });

  it("sanitizes cacheVersion into a safe cache suffix", () => {
    const src = buildServiceWorkerSource([], "a1b2/..c3");
    expect(src).toContain('const CACHE_NAME = "porchlight-shell-a1b2c3";');
  });
});
