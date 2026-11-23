import Foundation
import os
import FirebaseFirestore

final class BoardRepository {
    private var db: Firestore { Firestore.firestore() }
    private let logger = Logger(subsystem: "com.porchlight.app", category: "Firestore")

    func ensureBoardDoc(boardId: String, isOffline: Bool) async {
        guard !isOffline else { return }
        let ref = db.collection("boards").document(boardId)
        do {
            let snap = try await ref.getDocument()
            if !snap.exists {
                let displayName = DisplayHelpers.formatBoardName(boardId)
                try await ref.setData([
                    "name": displayName,
                    "area": displayName,
                    "createdAt": FieldValue.serverTimestamp(),
                ])
            }
        } catch {
            logger.debug("ensureBoardDoc skipped: \(error.localizedDescription, privacy: .public)")
        }
    }

    func subscribeBoardMeta(
        boardId: String,
        onMeta: @escaping @MainActor (BoardMeta) -> Void
    ) -> ListenerRegistration {
        let ref = db.collection("boards").document(boardId)
        return ref.addSnapshotListener { snapshot, _ in
            let fallbackName = DisplayHelpers.formatBoardName(boardId)
            guard let snapshot, snapshot.exists, let data = snapshot.data() else {
                Task { @MainActor in
                    onMeta(BoardMeta.empty(boardId: boardId))
                }
                return
            }
            let name = Self.asNonEmptyString(data["name"]) ?? fallbackName
            let area = Self.asNonEmptyString(data["area"])
            let streetNames = (data["streetNames"] as? [Any])?
                .compactMap { ($0 as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) }
                .filter { !$0.isEmpty } ?? []
            Task { @MainActor in
                onMeta(BoardMeta(name: name, area: area, streetNames: streetNames))
            }
        }
    }

    func subscribeCards(
        boardId: String,
        onData: @escaping @MainActor ([CardDoc], Bool) -> Void,
        onError: @escaping @MainActor (Error) -> Void
    ) -> ListenerRegistration {
        let query = db.collection("boards").document(boardId).collection("cards")
            .order(by: "clientCreatedAt", descending: true)
            .limit(to: 200)

        return query.addSnapshotListener(includeMetadataChanges: true) { snapshot, error in
            if let error {
                Task { @MainActor in onError(error) }
                return
            }
            guard let snapshot else { return }
            let cards = snapshot.documents.map { doc in
                Self.parseCardDoc(id: doc.documentID, data: doc.data(), hasPendingWrites: doc.metadata.hasPendingWrites)
            }
            let fromCache = snapshot.metadata.isFromCache
            Task { @MainActor in
                onData(cards, fromCache)
            }
        }
    }

    func subscribePosts(
        boardId: String,
        onData: @escaping @MainActor ([PostDoc], Bool) -> Void,
        onError: @escaping @MainActor (Error) -> Void
    ) -> ListenerRegistration {
        let query = db.collection("boards").document(boardId).collection("posts")
            .order(by: "clientCreatedAt", descending: true)
            .limit(to: 100)

        return query.addSnapshotListener(includeMetadataChanges: true) { snapshot, error in
            if let error {
                Task { @MainActor in onError(error) }
                return
            }
            guard let snapshot else { return }
            let posts = snapshot.documents.map { doc in
                Self.parsePostDoc(id: doc.documentID, data: doc.data(), hasPendingWrites: doc.metadata.hasPendingWrites)
            }
            let fromCache = snapshot.metadata.isFromCache
            Task { @MainActor in
                onData(posts, fromCache)
            }
        }
    }

    func createPostWithCards(
        boardId: String,
        rawText: String,
        items: [StructuredCardDraft],
        authorUid: String,
        authorName: String,
        aiSource: AiSource,
        routeCode: RouteCode,
        routeReason: String,
        fallbackReason: String?,
        latencyMs: Int,
        modelVersion: String,
        isOffline: Bool,
        onDeferredError: (@MainActor (Error) -> Void)? = nil
    ) async throws -> String {
        let postsCol = db.collection("boards").document(boardId).collection("posts")
        let postRef = postsCol.document()
        let postId = postRef.documentID
        let nowMs = Int64(Date().timeIntervalSince1970 * 1000)

        let boundedRawText = String(rawText.prefix(2000))
        let boundedAuthorName = String(authorName.prefix(60))
        let boundedRouteReason = String(routeReason.prefix(160))
        let boundedFallback: Any = fallbackReason.map { String($0.prefix(240)) } ?? NSNull()
        let boundedModel = String(modelVersion.prefix(80))
        let clampedItems = Array(items.prefix(Validator.maxCards))

        let batch = db.batch()
        batch.setData([
            "rawText": boundedRawText,
            "authorUid": authorUid,
            "authorName": boundedAuthorName,
            "aiSource": aiSource.rawValue,
            "routeCode": routeCode.rawValue,
            "routeReason": boundedRouteReason,
            "fallbackReason": boundedFallback,
            "latencyMs": max(0, latencyMs),
            "modelVersion": boundedModel,
            "cardCount": clampedItems.count,
            "claimedBy": NSNull(),
            "claimedAt": NSNull(),
            "geo": NSNull(),
            "clientCreatedAt": nowMs,
            "createdAt": FieldValue.serverTimestamp(),
        ], forDocument: postRef)

        for (index, item) in clampedItems.enumerated() {
            let cardRef = db.collection("boards").document(boardId).collection("cards").document("\(postId)_\(index)")
            let cardSummary = Validator.clampSummary(item.summary)
            let finalSummary = cardSummary.isEmpty ? "Neighborhood update" : cardSummary
            let peopleValue: Any = item.peopleCount.map { min(max($0, 1), Validator.maxPeopleCount) } ?? NSNull()
            let locationValue: Any = item.locationHint.flatMap { Validator.normalizeLocationHint($0) } ?? NSNull()
            let streetValue: Any = item.street.flatMap { Validator.normalizeLocationHint($0) } ?? NSNull()

            batch.setData([
                "postId": postId,
                "rawText": boundedRawText,
                "kind": item.kind.rawValue,
                "category": item.category.rawValue,
                "urgency": item.urgency.rawValue,
                "summary": finalSummary,
                "peopleCount": peopleValue,
                "locationHint": locationValue,
                "street": streetValue,
                "geo": NSNull(),
                "status": CardStatus.open.rawValue,
                "aiSource": aiSource == .onDevice ? AiSource.onDevice.rawValue : AiSource.cloud.rawValue,
                "routeCode": routeCode.rawValue,
                "routeReason": boundedRouteReason,
                "fallbackReason": boundedFallback,
                "latencyMs": max(0, latencyMs),
                "modelVersion": boundedModel,
                "authorUid": authorUid,
                "authorName": boundedAuthorName,
                "clientCreatedAt": nowMs + Int64(index),
                "createdAt": FieldValue.serverTimestamp(),
            ], forDocument: cardRef)
        }

        try await commitOfflineSafe(isOffline: isOffline, onDeferredError: onDeferredError) {
            try await batch.commit()
        }
        return postId
    }

    func createPendingPost(
        boardId: String,
        rawText: String,
        authorUid: String,
        authorName: String,
        routeCode: RouteCode,
        routeReason: String,
        fallbackReason: String?,
        isOffline: Bool,
        onDeferredError: (@MainActor (Error) -> Void)? = nil
    ) async throws -> String {
        let postsCol = db.collection("boards").document(boardId).collection("posts")
        let postRef = postsCol.document()
        let nowMs = Int64(Date().timeIntervalSince1970 * 1000)

        let boundedRawText = String(rawText.prefix(2000))
        let boundedAuthorName = String(authorName.prefix(60))
        let boundedRouteReason = String(routeReason.prefix(160))
        let boundedFallback: Any = fallbackReason.map { String($0.prefix(240)) } ?? NSNull()

        let data: [String: Any] = [
            "rawText": boundedRawText,
            "authorUid": authorUid,
            "authorName": boundedAuthorName,
            "aiSource": AiSource.pending.rawValue,
            "routeCode": routeCode.rawValue,
            "routeReason": boundedRouteReason,
            "fallbackReason": boundedFallback,
            "latencyMs": NSNull(),
            "modelVersion": NSNull(),
            "cardCount": 0,
            "claimedBy": NSNull(),
            "claimedAt": NSNull(),
            "geo": NSNull(),
            "clientCreatedAt": nowMs,
            "createdAt": FieldValue.serverTimestamp(),
        ]

        try await commitOfflineSafe(isOffline: isOffline, onDeferredError: onDeferredError) {
            try await postRef.setData(data)
        }
        return postRef.documentID
    }

    func updateCardStatus(
        boardId: String,
        cardId: String,
        status: CardStatus,
        isOffline: Bool,
        onDeferredError: (@MainActor (Error) -> Void)? = nil
    ) async throws {
        let cardRef = db.collection("boards").document(boardId).collection("cards").document(cardId)
        try await commitOfflineSafe(isOffline: isOffline, onDeferredError: onDeferredError) {
            try await cardRef.updateData(["status": status.rawValue])
        }
    }

    func setNetworkEnabled(_ enabled: Bool) async {
        do {
            if enabled {
                try await db.enableNetwork()
            } else {
                try await db.disableNetwork()
            }
        } catch {
            logger.error("Failed to toggle Firestore network (\(enabled)): \(error.localizedDescription, privacy: .public)")
        }
    }

    // MARK: - Pending Queue Store Helpers

    func tryClaimPendingPost(
        boardId: String,
        postId: String,
        clientId: String,
        nowMs: Int64,
        leaseMs: Int64
    ) async throws -> PostDoc? {
        let postRef = db.collection("boards").document(boardId).collection("posts").document(postId)
        let result = try await db.runTransaction { transaction, errorPointer in
            let snap: DocumentSnapshot
            do {
                snap = try transaction.getDocument(postRef)
            } catch let fetchError as NSError {
                errorPointer?.pointee = fetchError
                return nil
            }
            guard snap.exists, let data = snap.data() else { return nil }
            let post = Self.parsePostDoc(id: snap.documentID, data: data, hasPendingWrites: snap.metadata.hasPendingWrites)
            guard post.aiSource == .pending else { return nil }

            let hasActiveOtherClaim =
                post.claimedBy != nil &&
                post.claimedBy != clientId &&
                post.claimedAt != nil &&
                (nowMs - (post.claimedAt ?? 0)) < leaseMs

            if hasActiveOtherClaim {
                return nil
            }

            transaction.updateData([
                "claimedBy": clientId,
                "claimedAt": nowMs,
            ], forDocument: postRef)

            return PostDoc(
                id: post.id,
                rawText: post.rawText,
                authorUid: post.authorUid,
                authorName: post.authorName,
                aiSource: post.aiSource,
                routeCode: post.routeCode,
                routeReason: post.routeReason,
                fallbackReason: post.fallbackReason,
                latencyMs: post.latencyMs,
                modelVersion: post.modelVersion,
                cardCount: post.cardCount,
                claimedBy: clientId,
                claimedAt: nowMs,
                clientCreatedAt: post.clientCreatedAt,
                createdAtMs: post.createdAtMs,
                hasPendingWrites: post.hasPendingWrites
            )
        }
        return result as? PostDoc
    }

    func completePendingPostWithCards(
        boardId: String,
        post: PostDoc,
        items: [StructuredCardDraft],
        routeCode: RouteCode,
        routeReason: String,
        fallbackReason: String?,
        latencyMs: Int,
        modelVersion: String
    ) async throws {
        let batch = db.batch()
        let postRef = db.collection("boards").document(boardId).collection("posts").document(post.id)
        let boundedRouteReason = String(routeReason.prefix(160))
        let boundedFallback: Any = fallbackReason.map { String($0.prefix(240)) } ?? NSNull()
        let boundedModel = String(modelVersion.prefix(80))
        let clampedItems = Array(items.prefix(Validator.maxCards))

        for (index, item) in clampedItems.enumerated() {
            let cardRef = db.collection("boards").document(boardId).collection("cards").document("\(post.id)_\(index)")
            let cardSummary = Validator.clampSummary(item.summary)
            let finalSummary = cardSummary.isEmpty ? "Neighborhood update" : cardSummary
            let peopleValue: Any = item.peopleCount.map { min(max($0, 1), Validator.maxPeopleCount) } ?? NSNull()
            let locationValue: Any = item.locationHint.flatMap { Validator.normalizeLocationHint($0) } ?? NSNull()
            let streetValue: Any = item.street.flatMap { Validator.normalizeLocationHint($0) } ?? NSNull()

            batch.setData([
                "postId": post.id,
                "rawText": post.rawText,
                "kind": item.kind.rawValue,
                "category": item.category.rawValue,
                "urgency": item.urgency.rawValue,
                "summary": finalSummary,
                "peopleCount": peopleValue,
                "locationHint": locationValue,
                "street": streetValue,
                "geo": NSNull(),
                "status": CardStatus.open.rawValue,
                "aiSource": AiSource.cloud.rawValue,
                "routeCode": routeCode.rawValue,
                "routeReason": boundedRouteReason,
                "fallbackReason": boundedFallback,
                "latencyMs": max(0, latencyMs),
                "modelVersion": boundedModel,
                "authorUid": post.authorUid,
                "authorName": post.authorName,
                "clientCreatedAt": post.clientCreatedAt + Int64(index),
                "createdAt": FieldValue.serverTimestamp(),
            ], forDocument: cardRef)
        }

        batch.updateData([
            "aiSource": AiSource.cloud.rawValue,
            "routeCode": routeCode.rawValue,
            "routeReason": boundedRouteReason,
            "fallbackReason": boundedFallback,
            "latencyMs": max(0, latencyMs),
            "modelVersion": boundedModel,
            "cardCount": clampedItems.count,
            "claimedBy": NSNull(),
            "claimedAt": NSNull(),
        ], forDocument: postRef)

        try await batch.commit()
    }

    func releasePendingPostClaim(boardId: String, postId: String, clientId: String) async {
        let postRef = db.collection("boards").document(boardId).collection("posts").document(postId)
        do {
            _ = try await db.runTransaction { transaction, errorPointer in
                let snap: DocumentSnapshot
                do {
                    snap = try transaction.getDocument(postRef)
                } catch let fetchError as NSError {
                    errorPointer?.pointee = fetchError
                    return nil
                }
                guard snap.exists, let data = snap.data() else { return nil }
                if (data["claimedBy"] as? String) == clientId {
                    transaction.updateData([
                        "claimedBy": NSNull(),
                        "claimedAt": NSNull(),
                    ], forDocument: postRef)
                }
                return nil
            }
        } catch {
            logger.debug("releasePendingPostClaim failed: \(error.localizedDescription, privacy: .public)")
        }
    }

    // MARK: - Offline-safe Commit & Parsing

    private func commitOfflineSafe(
        isOffline: Bool,
        onDeferredError: (@MainActor (Error) -> Void)?,
        operation: @escaping @Sendable () async throws -> Void
    ) async throws {
        if isOffline {
            Task {
                do {
                    try await operation()
                } catch {
                    if let onDeferredError {
                        await onDeferredError(error)
                    }
                }
            }
            return
        }

        try await withThrowingTaskGroup(of: Bool.self) { group in
            group.addTask {
                try await operation()
                return true
            }
            group.addTask {
                try await Task.sleep(for: .seconds(4))
                return false
            }
            let finishedEarly = try await group.next() ?? false
            group.cancelAll()
            _ = finishedEarly
        }
    }

    static func parsePostDoc(id: String, data: [String: Any], hasPendingWrites: Bool) -> PostDoc {
        let nowMs = Int64(Date().timeIntervalSince1970 * 1000)
        let clientCreatedAt = asInt64(data["clientCreatedAt"]) ?? nowMs
        let createdAtMs = readTimestampMs(data["createdAt"], fallback: clientCreatedAt)

        return PostDoc(
            id: id,
            rawText: (data["rawText"] as? String) ?? "",
            authorUid: (data["authorUid"] as? String) ?? "",
            authorName: asNonEmptyString(data["authorName"]) ?? "Neighbor",
            aiSource: AiSource(rawValue: (data["aiSource"] as? String) ?? "") ?? .cloud,
            routeCode: RouteCode(rawValue: (data["routeCode"] as? String) ?? "") ?? .onDeviceUnavailable,
            routeReason: (data["routeReason"] as? String) ?? "",
            fallbackReason: asNonEmptyString(data["fallbackReason"]),
            latencyMs: asInt(data["latencyMs"]),
            modelVersion: asNonEmptyString(data["modelVersion"]),
            cardCount: asInt(data["cardCount"]) ?? 0,
            claimedBy: asNonEmptyString(data["claimedBy"]),
            claimedAt: asInt64(data["claimedAt"]),
            clientCreatedAt: clientCreatedAt,
            createdAtMs: createdAtMs,
            hasPendingWrites: hasPendingWrites
        )
    }

    static func parseCardDoc(id: String, data: [String: Any], hasPendingWrites: Bool) -> CardDoc {
        let nowMs = Int64(Date().timeIntervalSince1970 * 1000)
        let clientCreatedAt = asInt64(data["clientCreatedAt"]) ?? nowMs
        let createdAtMs = readTimestampMs(data["createdAt"], fallback: clientCreatedAt)
        let rawAi = AiSource(rawValue: (data["aiSource"] as? String) ?? "") ?? .cloud

        return CardDoc(
            id: id,
            postId: (data["postId"] as? String) ?? "",
            rawText: (data["rawText"] as? String) ?? "",
            kind: CardKind(rawValue: (data["kind"] as? String) ?? "") ?? .info,
            category: CardCategory(rawValue: (data["category"] as? String) ?? "") ?? .other,
            urgency: CardUrgency(rawValue: (data["urgency"] as? String) ?? "") ?? .normal,
            summary: (data["summary"] as? String) ?? "",
            peopleCount: asInt(data["peopleCount"]),
            locationHint: asNonEmptyString(data["locationHint"]),
            street: asNonEmptyString(data["street"]),
            duplicateOf: asNonEmptyString(data["duplicateOf"]),
            status: CardStatus(rawValue: (data["status"] as? String) ?? "") ?? .open,
            aiSource: rawAi == .onDevice ? .onDevice : .cloud,
            routeCode: RouteCode(rawValue: (data["routeCode"] as? String) ?? "") ?? .onDeviceUnavailable,
            routeReason: (data["routeReason"] as? String) ?? "",
            fallbackReason: asNonEmptyString(data["fallbackReason"]),
            latencyMs: asInt(data["latencyMs"]),
            modelVersion: asNonEmptyString(data["modelVersion"]),
            authorUid: (data["authorUid"] as? String) ?? "",
            authorName: asNonEmptyString(data["authorName"]) ?? "Neighbor",
            clientCreatedAt: clientCreatedAt,
            createdAtMs: createdAtMs,
            hasPendingWrites: hasPendingWrites
        )
    }

    private static func asNonEmptyString(_ value: Any?) -> String? {
        guard let str = value as? String else { return nil }
        let trimmed = str.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? nil : str
    }

    private static func asInt(_ value: Any?) -> Int? {
        guard let num = value as? NSNumber else { return nil }
        if CFGetTypeID(num) == CFBooleanGetTypeID() { return nil }
        return num.intValue
    }

    private static func asInt64(_ value: Any?) -> Int64? {
        guard let num = value as? NSNumber else { return nil }
        if CFGetTypeID(num) == CFBooleanGetTypeID() { return nil }
        return num.int64Value
    }

    private static func readTimestampMs(_ value: Any?, fallback: Int64) -> Int64 {
        if let ts = value as? Timestamp {
            return Int64(ts.dateValue().timeIntervalSince1970 * 1000)
        }
        return fallback
    }
}
