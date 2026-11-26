export interface AppCheckTokenResult {
  token: string;
  expireTimeMillis: number;
}

export interface DevAppCheckOptions {
  projectId: string;
  appId: string;
  apiKey: string;
  configuredToken?: string;
  fetchFn?: typeof fetch;
  now?: () => number;
  storage?: Storage | null;
  onWarn?: (message: string) => void;
}

const DEBUG_TOKEN_STORAGE_KEY = "porchlight.appCheckDebugToken";
const BACKOFF_STEPS_MS = [30_000, 60_000, 120_000, 300_000] as const;
const REFRESH_MARGIN_MS = 5 * 60_000;

function defaultStorage(): Storage | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

function generateUuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  const hex = () => Math.floor(Math.random() * 0x10000).toString(16).padStart(4, "0");
  return `${hex()}${hex()}-${hex()}-4${hex().slice(1)}-${hex()}-${hex()}${hex()}${hex()}`;
}

export function getOrCreateDevDebugToken(
  configuredToken?: string,
  storage: Storage | null = defaultStorage(),
): string {
  const trimmed = configuredToken?.trim();
  if (trimmed) return trimmed;
  if (storage) {
    try {
      const existing = storage.getItem(DEBUG_TOKEN_STORAGE_KEY)?.trim();
      if (existing) return existing;
      const created = generateUuid();
      storage.setItem(DEBUG_TOKEN_STORAGE_KEY, created);
      return created;
    } catch {
      // Ignore storage failures in private browsing.
    }
  }
  return generateUuid();
}

function parseTtlMillis(ttl: string | undefined): number {
  if (!ttl) return 3600_000;
  const match = /^(\d+(?:\.\d+)?)s$/.exec(ttl.trim());
  if (!match) return 3600_000;
  return Math.max(60_000, Math.round(Number(match[1]) * 1000));
}

function parseRetryAfterMs(retryAfterHeader: string | null, nowMs: number): number | null {
  if (!retryAfterHeader) return null;
  const seconds = Number(retryAfterHeader.trim());
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.round(seconds * 1000);
  }
  const dateMs = Date.parse(retryAfterHeader);
  if (Number.isFinite(dateMs) && dateMs > nowMs) {
    return dateMs - nowMs;
  }
  return null;
}

/**
 * Creates a dev-only App Check token fetcher that coalesces concurrent calls,
 * caches valid tokens, and backs off on HTTP 429 / 403 / network errors to prevent
 * retry storms while logging a single actionable registration message.
 */
export function createDevAppCheckTokenFetcher(opts: DevAppCheckOptions): {
  debugToken: string;
  getToken: () => Promise<AppCheckTokenResult>;
} {
  const fetchFn = opts.fetchFn ?? fetch;
  const now = opts.now ?? (() => Date.now());
  const onWarn = opts.onWarn ?? ((msg: string) => console.warn(msg));
  const debugToken = getOrCreateDevDebugToken(opts.configuredToken, opts.storage);

  let cachedToken: AppCheckTokenResult | null = null;
  let inflight: Promise<AppCheckTokenResult> | null = null;
  let failureCount = 0;
  let backoffUntilMs = 0;
  let lastError: Error | null = null;
  let warnedOnce = false;

  const warnOnce = (statusLabel: string) => {
    if (warnedOnce) return;
    warnedOnce = true;
    onWarn(
      `[Porchlight] App Check debug token needs registration or hit rate limit (${statusLabel}). ` +
        `Register it once to enable local dev Firestore/AI calls:\n` +
        `  firebase appcheck:debugtokens:create ${debugToken} --project ${opts.projectId || "<project-id>"} --app ${opts.appId || "<app-id>"}\n` +
        `Then set VITE_APPCHECK_DEBUG_TOKEN=${debugToken} in web/.env.local.`,
    );
  };

  async function exchange(): Promise<AppCheckTokenResult> {
    const nowMs = now();
    if (!opts.projectId || !opts.appId || !opts.apiKey) {
      throw new Error("Missing Firebase config for App Check debug token exchange.");
    }
    const url =
      `https://firebaseappcheck.googleapis.com/v1/projects/${encodeURIComponent(opts.projectId)}` +
      `/apps/${encodeURIComponent(opts.appId)}:exchangeDebugToken?key=${encodeURIComponent(opts.apiKey)}`;

    let res: Response;
    try {
      res = await fetchFn(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ debugToken }),
      });
    } catch (err) {
      failureCount += 1;
      const delay = BACKOFF_STEPS_MS[Math.min(failureCount - 1, BACKOFF_STEPS_MS.length - 1)];
      backoffUntilMs = nowMs + delay;
      const msg = err instanceof Error ? err.message : "Network error";
      lastError = new Error(`App Check debug token exchange failed (${msg}). Backing off.`);
      warnOnce(msg);
      throw lastError;
    }

    if (!res.ok) {
      failureCount += 1;
      const stepDelay = BACKOFF_STEPS_MS[Math.min(failureCount - 1, BACKOFF_STEPS_MS.length - 1)];
      const retryAfterMs = parseRetryAfterMs(res.headers.get("Retry-After"), nowMs);
      backoffUntilMs = nowMs + Math.max(stepDelay, retryAfterMs ?? 0);
      lastError = new Error(`App Check debug token exchange failed (HTTP ${res.status}). Backing off.`);
      warnOnce(`HTTP ${res.status}`);
      throw lastError;
    }

    const parsed = (await res.json()) as { token?: string; ttl?: string };
    if (!parsed.token) {
      failureCount += 1;
      backoffUntilMs = nowMs + BACKOFF_STEPS_MS[0];
      lastError = new Error("App Check debug token exchange returned no token.");
      warnOnce("empty token");
      throw lastError;
    }

    failureCount = 0;
    backoffUntilMs = 0;
    lastError = null;
    const tokenResult: AppCheckTokenResult = {
      token: parsed.token,
      expireTimeMillis: nowMs + parseTtlMillis(parsed.ttl),
    };
    cachedToken = tokenResult;
    return tokenResult;
  }

  async function getToken(): Promise<AppCheckTokenResult> {
    const nowMs = now();
    if (cachedToken && cachedToken.expireTimeMillis - nowMs > REFRESH_MARGIN_MS) {
      return cachedToken;
    }
    if (nowMs < backoffUntilMs && lastError) {
      throw lastError;
    }
    if (inflight) {
      return inflight;
    }
    inflight = exchange().finally(() => {
      inflight = null;
    });
    return inflight;
  }

  return { debugToken, getToken };
}
