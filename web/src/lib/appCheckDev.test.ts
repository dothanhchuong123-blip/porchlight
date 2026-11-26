import { describe, expect, it, vi } from "vitest";
import { createDevAppCheckTokenFetcher } from "./appCheckDev";

describe("createDevAppCheckTokenFetcher", () => {
  it("coalesces concurrent calls and caches the exchanged token", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ token: "tok-123", ttl: "3600s" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    const fetcher = createDevAppCheckTokenFetcher({
      projectId: "proj",
      appId: "app",
      apiKey: "key",
      configuredToken: "debug-uuid-1",
      fetchFn: fetchMock as unknown as typeof fetch,
      now: () => 1_000_000,
    });

    const [a, b, c] = await Promise.all([fetcher.getToken(), fetcher.getToken(), fetcher.getToken()]);
    expect(a.token).toBe("tok-123");
    expect(b.token).toBe("tok-123");
    expect(c.token).toBe("tok-123");
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const cached = await fetcher.getToken();
    expect(cached.token).toBe("tok-123");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("backs off on 429 and logs a single warning without a retry storm", async () => {
    let clock = 1_000_000;
    const warnings: string[] = [];
    const fetchMock = vi.fn(async () => new Response("rate limited", { status: 429 }));

    const fetcher = createDevAppCheckTokenFetcher({
      projectId: "porchlight-hybrid",
      appId: "1:123:web:456",
      apiKey: "key",
      configuredToken: "debug-uuid-2",
      fetchFn: fetchMock as unknown as typeof fetch,
      now: () => clock,
      onWarn: (msg) => warnings.push(msg),
    });

    await expect(fetcher.getToken()).rejects.toThrow(/429/);
    await expect(fetcher.getToken()).rejects.toThrow(/429/);
    await expect(fetcher.getToken()).rejects.toThrow(/429/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("firebase appcheck:debugtokens:create debug-uuid-2");

    // Advance past 30s backoff window -> allows 1 retry, then backs off 60s
    clock += 31_000;
    await expect(fetcher.getToken()).rejects.toThrow(/429/);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(warnings).toHaveLength(1);
  });
});
