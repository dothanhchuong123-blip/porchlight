import type { StructureResult } from "./structurer";
import type { PostDoc, RouteCode, StructuredCardDraft } from "./types";

/** Claim lease window so a crashed client does not lock a pending post forever. */
export const CLAIM_LEASE_MS = 60_000;

export interface PendingQueueStore {
  tryClaim(
    boardId: string,
    postId: string,
    clientId: string,
    nowMs: number,
    leaseMs: number,
  ): Promise<PostDoc | null>;
  completeWithCards(
    boardId: string,
    post: PostDoc,
    items: StructuredCardDraft[],
    telemetry: {
      aiSource: "cloud";
      routeCode: RouteCode;
      routeReason: string;
      fallbackReason: string | null;
      latencyMs: number;
      modelVersion: string;
    },
  ): Promise<void>;
  releaseClaim(boardId: string, postId: string, clientId: string): Promise<void>;
}

export interface ProcessPendingPostsParams {
  boardId: string;
  posts: readonly PostDoc[];
  currentUid: string;
  clientId: string;
  store: PendingQueueStore;
  structureInCloud: (rawText: string) => Promise<StructureResult>;
  inFlightPostIds?: Set<string>;
  now?: () => number;
  leaseMs?: number;
}

export interface ProcessPendingSummary {
  claimed: number;
  completed: number;
  failed: number;
}

/**
 * Structures synced pending posts owned by the current user using an atomic
 * Firestore transaction claim so concurrent tabs or sessions never duplicate work.
 */
export async function processPendingPosts(
  params: ProcessPendingPostsParams,
): Promise<ProcessPendingSummary> {
  const {
    boardId,
    posts,
    currentUid,
    clientId,
    store,
    structureInCloud,
    inFlightPostIds = new Set<string>(),
    now = () => Date.now(),
    leaseMs = CLAIM_LEASE_MS,
  } = params;

  const summary: ProcessPendingSummary = { claimed: 0, completed: 0, failed: 0 };

  // Wait until hasPendingWrites is false so the raw post exists on the server before runTransaction runs.
  const eligible = posts.filter(
    (post) =>
      post.aiSource === "pending" &&
      post.authorUid === currentUid &&
      !post.hasPendingWrites &&
      !inFlightPostIds.has(post.id),
  );

  for (const candidate of eligible) {
    inFlightPostIds.add(candidate.id);
    let claimedPost: PostDoc | null = null;
    try {
      claimedPost = await store.tryClaim(boardId, candidate.id, clientId, now(), leaseMs);
      if (!claimedPost) {
        continue;
      }
      summary.claimed += 1;

      const structured = await structureInCloud(claimedPost.rawText);
      if (structured.status !== "structured") {
        summary.failed += 1;
        await store.releaseClaim(boardId, candidate.id, clientId);
        continue;
      }

      await store.completeWithCards(boardId, claimedPost, structured.items, {
        aiSource: "cloud",
        routeCode: structured.routeCode,
        routeReason: structured.routeReason,
        fallbackReason: structured.fallbackReason,
        latencyMs: structured.latencyMs,
        modelVersion: structured.modelVersion,
      });
      summary.completed += 1;
    } catch {
      summary.failed += 1;
      if (claimedPost) {
        await store.releaseClaim(boardId, candidate.id, clientId).catch(() => undefined);
      }
    } finally {
      inFlightPostIds.delete(candidate.id);
    }
  }

  return summary;
}
