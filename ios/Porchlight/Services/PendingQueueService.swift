import Foundation
import os

@MainActor
final class PendingQueueService {
    static let claimLeaseMs: Int64 = 60_000

    private let repository: BoardRepository
    private let structurer: NoteStructurer
    private var inFlightPostIds: Set<String> = []
    private let logger = Logger(subsystem: "com.porchlight.app", category: "PendingQueue")

    init(repository: BoardRepository, structurer: NoteStructurer) {
        self.repository = repository
        self.structurer = structurer
    }

    func processPendingPosts(
        boardId: String,
        posts: [PostDoc],
        currentUid: String,
        clientId: String,
        knownStreets: [String],
        cloudModelName: String = StructurerSpec.cloudModelName
    ) async {
        // Wait until hasPendingWrites is false so the raw post exists on the server before runTransaction runs.
        let eligible = posts.filter { post in
            post.aiSource == .pending &&
            post.authorUid == currentUid &&
            !post.hasPendingWrites &&
            !inFlightPostIds.contains(post.id)
        }

        for candidate in eligible {
            inFlightPostIds.insert(candidate.id)
            var claimedPost: PostDoc?
            defer {
                inFlightPostIds.remove(candidate.id)
            }

            do {
                let nowMs = Int64(Date().timeIntervalSince1970 * 1000)
                guard let claimed = try await repository.tryClaimPendingPost(
                    boardId: boardId,
                    postId: candidate.id,
                    clientId: clientId,
                    nowMs: nowMs,
                    leaseMs: Self.claimLeaseMs
                ) else {
                    continue
                }
                claimedPost = claimed

                let result = await structurer.structureNoteInCloud(
                    rawText: claimed.rawText,
                    knownStreets: knownStreets,
                    cloudModelName: cloudModelName
                )

                switch result {
                case let .structured(items, _, routeCode, routeReason, fallbackReason, latencyMs, modelVersion, _):
                    try await repository.completePendingPostWithCards(
                        boardId: boardId,
                        post: claimed,
                        items: items,
                        routeCode: routeCode,
                        routeReason: routeReason,
                        fallbackReason: fallbackReason,
                        latencyMs: latencyMs,
                        modelVersion: modelVersion
                    )
                    logger.info("Sorted queued post \(claimed.id, privacy: .public) into \(items.count) cards")

                case .queued:
                    await repository.releasePendingPostClaim(boardId: boardId, postId: candidate.id, clientId: clientId)
                }
            } catch {
                logger.warning("Pending queue processing failed for \(candidate.id, privacy: .public): \(error.localizedDescription, privacy: .public)")
                if let claimedPost {
                    await repository.releasePendingPostClaim(boardId: boardId, postId: claimedPost.id, clientId: clientId)
                }
            }
        }
    }
}
