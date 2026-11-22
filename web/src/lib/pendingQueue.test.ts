import { describe, expect, it, vi } from "vitest";
import { CLAIM_LEASE_MS, processPendingPosts, type PendingQueueStore } from "./pendingQueue";
import type { PostDoc, StructuredCardDraft } from "./types";

function makePost(overrides: Partial<PostDoc> = {}): PostDoc {
  return {
    id: "post-1",
    rawText: "Need drinking water at 22 Birch Rd",
    authorUid: "user-1",
    authorName: "Maya",
    aiSource: "pending",
    routeCode: "offline_queued",
    routeReason: "Offline — queued for cloud",
    fallbackReason: null,
    latencyMs: null,
    modelVersion: null,
    cardCount: 0,
    claimedBy: null,
    claimedAt: null,
    clientCreatedAt: 1000,
    createdAtMs: 1000,
    hasPendingWrites: false,
    ...overrides,
  };
}

function createInMemoryStore(initialPosts: PostDoc[]): {
  store: PendingQueueStore;
  postsMap: Map<string, PostDoc>;
  completedCards: Array<{ postId: string; items: StructuredCardDraft[] }>;
} {
  const postsMap = new Map(initialPosts.map((p) => [p.id, { ...p }]));
  const completedCards: Array<{ postId: string; items: StructuredCardDraft[] }> = [];

  const store: PendingQueueStore = {
    async tryClaim(_boardId, postId, clientId, nowMs, leaseMs) {
      const post = postsMap.get(postId);
      if (!post || post.aiSource !== "pending") return null;
      const activeOther =
        post.claimedBy !== null &&
        post.claimedBy !== clientId &&
        post.claimedAt !== null &&
        nowMs - post.claimedAt < leaseMs;
      if (activeOther) return null;
      const updated = { ...post, claimedBy: clientId, claimedAt: nowMs };
      postsMap.set(postId, updated);
      return updated;
    },

    async completeWithCards(_boardId, post, items, telemetry) {
      completedCards.push({ postId: post.id, items });
      postsMap.set(post.id, {
        ...post,
        aiSource: telemetry.aiSource,
        routeCode: telemetry.routeCode,
        routeReason: telemetry.routeReason,
        fallbackReason: telemetry.fallbackReason,
        latencyMs: telemetry.latencyMs,
        modelVersion: telemetry.modelVersion,
        cardCount: items.length,
        claimedBy: null,
        claimedAt: null,
      });
    },

    async releaseClaim(_boardId, postId, clientId) {
      const post = postsMap.get(postId);
      if (post && post.claimedBy === clientId) {
        postsMap.set(postId, { ...post, claimedBy: null, claimedAt: null });
      }
    },
  };

  return { store, postsMap, completedCards };
}

describe("processPendingPosts", () => {
  it("prevents two concurrent clients from processing the same pending post", async () => {
    const post = makePost();
    const { store, postsMap, completedCards } = createInMemoryStore([post]);
    const structureInCloud = vi.fn(async () => ({
      status: "structured" as const,
      items: [
        {
          kind: "need" as const,
          category: "water" as const,
          urgency: "high" as const,
          summary: "Needs drinking water at 22 Birch Rd",
          peopleCount: null,
          locationHint: "22 Birch Rd",
        },
      ],
      aiSource: "cloud" as const,
      routeCode: "offline_queued" as const,
      routeReason: "Queued offline — structured in cloud on reconnect",
      fallbackReason: null,
      latencyMs: 1400,
      modelVersion: "gemini-3.5-flash-lite",
      warnings: [],
    }));

    const [resA, resB] = await Promise.all([
      processPendingPosts({
        boardId: "elm-valley",
        posts: [post],
        currentUid: "user-1",
        clientId: "tab-A",
        store,
        structureInCloud,
        now: () => 5000,
      }),
      processPendingPosts({
        boardId: "elm-valley",
        posts: [post],
        currentUid: "user-1",
        clientId: "tab-B",
        store,
        structureInCloud,
        now: () => 5000,
      }),
    ]);

    expect(resA.completed + resB.completed).toBe(1);
    expect(resA.claimed + resB.claimed).toBe(1);
    expect(structureInCloud).toHaveBeenCalledTimes(1);
    expect(completedCards).toHaveLength(1);
    expect(postsMap.get("post-1")?.aiSource).toBe("cloud");
    expect(postsMap.get("post-1")?.claimedBy).toBeNull();
  });

  it("skips posts that still have local pending writes or belong to another author", async () => {
    const unsynced = makePost({ id: "unsynced", hasPendingWrites: true });
    const otherUser = makePost({ id: "other", authorUid: "user-2" });
    const { store, completedCards } = createInMemoryStore([unsynced, otherUser]);
    const structureInCloud = vi.fn();

    const summary = await processPendingPosts({
      boardId: "elm-valley",
      posts: [unsynced, otherUser],
      currentUid: "user-1",
      clientId: "tab-A",
      store,
      structureInCloud,
    });

    expect(summary).toEqual({ claimed: 0, completed: 0, failed: 0 });
    expect(structureInCloud).not.toHaveBeenCalled();
    expect(completedCards).toHaveLength(0);
  });

  it("releases claim on cloud error and allows another client to take over after lease expiry", async () => {
    const stalledPost = makePost({ claimedBy: "crashed-tab", claimedAt: 10_000 });
    const { store, postsMap } = createInMemoryStore([stalledPost]);

    // Before lease expiry, another client must not steal the claim.
    const tooEarly = await processPendingPosts({
      boardId: "elm-valley",
      posts: [stalledPost],
      currentUid: "user-1",
      clientId: "tab-B",
      store,
      structureInCloud: vi.fn(),
      now: () => 10_000 + CLAIM_LEASE_MS - 1,
    });
    expect(tooEarly.claimed).toBe(0);

    // After lease expiry, tab-B claims it, fails cloud call, and cleanly releases the claim.
    const failingCloud = vi.fn(async () => ({
      status: "queued" as const,
      items: [] as [],
      aiSource: "pending" as const,
      routeCode: "cloud_error_queued" as const,
      routeReason: "Cloud unreachable — queued for reconnect",
      fallbackReason: null,
      latencyMs: null,
      modelVersion: null,
      error: "network error",
    }));

    const failedAttempt = await processPendingPosts({
      boardId: "elm-valley",
      posts: [stalledPost],
      currentUid: "user-1",
      clientId: "tab-B",
      store,
      structureInCloud: failingCloud,
      now: () => 10_000 + CLAIM_LEASE_MS + 1,
    });

    expect(failedAttempt).toEqual({ claimed: 1, completed: 0, failed: 1 });
    expect(postsMap.get("post-1")?.claimedBy).toBeNull();
    expect(postsMap.get("post-1")?.aiSource).toBe("pending");
  });
});
