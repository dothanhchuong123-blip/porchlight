import Foundation
import os
import FirebaseFirestore

struct RelayUpsertResult: Equatable, Sendable {
    let insertedIds: [String]
    let updatedIds: [String]
}

final class BoardRepository {
    private var db: Firestore { Firestore.firestore() }
    private let logger = Logger(subsystem: "com.porchlight.app", category: "Firestore")
    let signer: CardSigner

    init(signer: CardSigner = CardSigner()) {
        self.signer = signer
    }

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
            let isDemo = (data["isDemo"] as? Bool) ?? false
            Task { @MainActor in
                onMeta(BoardMeta(name: name, area: area, streetNames: streetNames, isDemo: isDemo))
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

    func loadBoardMap(boardId: String, isOffline: Bool) async -> DecodedNeighborhoodMap? {
        let ref = db.collection("boards").document(boardId).collection("map").document("v1")
        let snapshot: DocumentSnapshot?
        if isOffline {
            snapshot = try? await ref.getDocument(source: .cache)
        } else if let live = try? await ref.getDocument(source: .default), live.exists {
            snapshot = live
        } else {
            snapshot = try? await ref.getDocument(source: .cache)
        }
        guard let snapshot, snapshot.exists, let raw = snapshot.data() else {
            return nil
        }
        let sanitized = Self.sanitizeJSONValue(raw)
        guard JSONSerialization.isValidJSONObject(sanitized),
              let data = try? JSONSerialization.data(withJSONObject: sanitized, options: []) else {
            return nil
        }
        return try? HazardGraph.decodeMapV1(data: data)
    }

    func createMapBoard(
        boardId: String,
        name: String,
        area: String,
        center: MapLatLng,
        processed: ProcessOverpassResult,
        uid: String
    ) async throws {
        let boardRef = db.collection("boards").document(boardId)
        let mapRef = boardRef.collection("map").document("v1")
        let batch = db.batch()
        batch.setData([
            "name": name,
            "area": area,
            "center": ["lat": center.lat, "lng": center.lng],
            "radiusM": processed.radiusM,
            "createdBy": uid,
            "createdAt": FieldValue.serverTimestamp(),
            "mapVersion": 1,
            "streetNames": processed.streetNames,
            "source": "openstreetmap",
            "osmFetchedAt": Int64(Date().timeIntervalSince1970 * 1000),
        ], forDocument: boardRef)
        batch.setData(MapBuilder.toFirestoreDictionary(processed.encoded), forDocument: mapRef)
        try await batch.commit()
    }

    func subscribeCalibrationProfiles(
        boardId: String,
        onProfiles: @escaping @MainActor ([ModelFamily: CalibrationProfileDoc]) -> Void
    ) -> ListenerRegistration {
        let col = db.collection("boards").document(boardId).collection("calibration")
        return col.addSnapshotListener { snapshot, error in
            if let error {
                self.logger.debug("Calibration listener warning: \(error.localizedDescription, privacy: .public)")
                return
            }
            guard let snapshot else { return }
            var profiles: [ModelFamily: CalibrationProfileDoc] = [:]
            for doc in snapshot.documents {
                guard let profile = Self.parseCalibrationProfileDoc(id: doc.documentID, data: doc.data()),
                      ConformalCalibrator.verifyCalibrationProfileSignature(profile) else {
                    continue
                }
                if let existing = profiles[profile.modelFamily], existing.version >= profile.version {
                    continue
                }
                profiles[profile.modelFamily] = profile
            }
            Task { @MainActor in
                onProfiles(profiles)
            }
        }
    }

    func subscribeLatestBrief(
        boardId: String,
        onBrief: @escaping @MainActor (BriefDoc?) -> Void
    ) -> ListenerRegistration {
        let query = db.collection("boards").document(boardId).collection("briefs")
            .order(by: "clientCreatedAt", descending: true)
            .limit(to: 1)
        return query.addSnapshotListener { snapshot, error in
            if let error {
                self.logger.debug("Brief listener warning: \(error.localizedDescription, privacy: .public)")
                return
            }
            let first = snapshot?.documents.first
            let brief = first.flatMap { Self.parseBriefDoc(id: $0.documentID, data: $0.data()) }
            Task { @MainActor in
                onBrief(brief)
            }
        }
    }

    func subscribeMatches(
        boardId: String,
        onMatches: @escaping @MainActor ([MatchDoc]) -> Void
    ) -> ListenerRegistration {
        let query = db.collection("boards").document(boardId).collection("matches")
            .order(by: "clientCreatedAt", descending: true)
            .limit(to: 40)
        return query.addSnapshotListener { snapshot, error in
            if let error {
                self.logger.debug("Matches listener warning: \(error.localizedDescription, privacy: .public)")
                return
            }
            let docs = snapshot?.documents.compactMap {
                Self.parseMatchDoc(id: $0.documentID, data: $0.data())
            } ?? []
            Task { @MainActor in
                onMatches(docs)
            }
        }
    }

    func subscribeReviews(
        boardId: String,
        onReviews: @escaping @MainActor ([String: ReviewDoc]) -> Void
    ) -> ListenerRegistration {
        let col = db.collection("boards").document(boardId).collection("reviews")
        return col.addSnapshotListener { snapshot, error in
            if let error {
                self.logger.debug("Reviews listener warning: \(error.localizedDescription, privacy: .public)")
                return
            }
            var map: [String: ReviewDoc] = [:]
            for doc in snapshot?.documents ?? [] {
                map[doc.documentID] = Self.parseReviewDoc(id: doc.documentID, data: doc.data())
            }
            Task { @MainActor in
                onReviews(map)
            }
        }
    }

    func saveCalibrationProfile(
        boardId: String,
        profile: CalibrationProfileDoc,
        isOffline: Bool,
        onDeferredError: (@MainActor (Error) -> Void)? = nil
    ) async throws {
        guard ConformalCalibrator.verifyCalibrationProfileSignature(profile) else {
            throw NSError(
                domain: "com.porchlight.app",
                code: 4001,
                userInfo: [NSLocalizedDescriptionKey: "Cannot save calibration profile with invalid signature"]
            )
        }
        let docRef = db.collection("boards")
            .document(boardId)
            .collection("calibration")
            .document(profile.modelFamily.rawValue)

        let patchPayloads: [[String: Any]] = profile.patches.prefix(3).map { patch in
            [
                "patternLabel": patch.patternLabel,
                "syntheticExampleInput": patch.syntheticExampleInput,
                "expectedKind": patch.expectedKind.rawValue,
                "expectedCategory": patch.expectedCategory.rawValue,
                "expectedUrgency": patch.expectedUrgency.rawValue,
                "rationale": patch.rationale,
            ]
        }
        var data: [String: Any] = [
            "modelFamily": profile.modelFamily.rawValue,
            "version": profile.version,
            "targetAlpha": profile.targetAlpha,
            "threshold": profile.threshold,
            "sampleCount": profile.sampleCount,
            "isWarmStart": profile.isWarmStart,
            "empiricalRisk": profile.empiricalRisk,
            "onDeviceCoverage": profile.onDeviceCoverage,
            "patches": patchPayloads,
            "updatedAtMs": profile.updatedAtMs,
            "signerUid": profile.signerUid,
            "signerKey": profile.signerKey,
            "sig": profile.sig,
        ]
        if let criticalRecall = profile.criticalRecall, criticalRecall.isFinite {
            data["criticalRecall"] = criticalRecall
        } else {
            data["criticalRecall"] = NSNull()
        }

        let payload = data
        try await commitOfflineSafe(isOffline: isOffline, onDeferredError: onDeferredError) {
            try await docRef.setData(payload, merge: false)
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
            let cardId = "\(postId)_\(index)"
            let cardRef = db.collection("boards").document(boardId).collection("cards").document(cardId)
            let cardSummary = Validator.clampSummary(item.summary)
            let finalSummary = cardSummary.isEmpty ? "Neighborhood update" : cardSummary
            let peopleInt = item.peopleCount.map { min(max($0, 1), Validator.maxPeopleCount) }
            let locationStr = item.locationHint.flatMap { Validator.normalizeLocationHint($0) }
            let streetStr = item.street.flatMap { Validator.normalizeLocationHint($0) }
            let cardClientCreatedAt = nowMs + Int64(index)

            let payload = SignedCardPayload(
                id: cardId,
                postId: postId,
                rawText: boundedRawText,
                kind: item.kind,
                category: item.category,
                urgency: item.urgency,
                summary: finalSummary,
                peopleCount: peopleInt,
                street: streetStr,
                authorUid: authorUid,
                authorName: boundedAuthorName,
                clientCreatedAt: cardClientCreatedAt
            )
            let signature = try signer.sign(payload)
            let normalizedAiSource: AiSource = aiSource == .onDevice ? .onDevice : .cloud

            var cardData = Self.makeCardFirestoreFields(
                postId: postId,
                rawText: boundedRawText,
                kind: item.kind,
                category: item.category,
                urgency: item.urgency,
                summary: finalSummary,
                peopleCount: peopleInt,
                locationHint: locationStr,
                street: streetStr,
                duplicateOf: nil,
                geo: nil,
                status: .open,
                statusUpdatedAt: cardClientCreatedAt,
                aiSource: normalizedAiSource,
                routeCode: routeCode,
                routeReason: boundedRouteReason,
                fallbackReason: fallbackReason.map { String($0.prefix(240)) },
                latencyMs: max(0, latencyMs),
                modelVersion: boundedModel.isEmpty ? nil : boundedModel,
                authorUid: authorUid,
                authorName: boundedAuthorName,
                clientCreatedAt: cardClientCreatedAt,
                authorKey: signature.authorKey,
                sig: signature.sig,
                conformalScore: item.conformalScore,
                conformalThreshold: item.conformalThreshold,
                needsSecondCheck: item.needsSecondCheck,
                deferredFromOnDevice: item.deferredFromOnDevice,
                calibrationProfileVersion: item.calibrationProfileVersion,
                hazard: item.hazard,
                deadline: item.deadline,
                supplyCapability: item.supplyCapability
            )
            cardData["createdAt"] = FieldValue.serverTimestamp()
            batch.setData(cardData, forDocument: cardRef)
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
        let nowMs = Int64(Date().timeIntervalSince1970 * 1000)
        try await commitOfflineSafe(isOffline: isOffline, onDeferredError: onDeferredError) {
            try await cardRef.updateData([
                "status": status.rawValue,
                "statusUpdatedAt": nowMs,
            ])
        }
    }

    func markDuplicate(
        boardId: String,
        cardId: String,
        duplicateOfId: String,
        isOffline: Bool,
        onDeferredError: (@MainActor (Error) -> Void)? = nil
    ) async throws {
        let cardRef = db.collection("boards").document(boardId).collection("cards").document(cardId)
        try await commitOfflineSafe(isOffline: isOffline, onDeferredError: onDeferredError) {
            try await cardRef.updateData([
                "duplicateOf": duplicateOfId,
            ])
        }
    }

    func markMatchedPair(
        boardId: String,
        cardAId: String,
        cardBId: String,
        isOffline: Bool,
        onDeferredError: (@MainActor (Error) -> Void)? = nil
    ) async throws {
        let cardsCol = db.collection("boards").document(boardId).collection("cards")
        let nowMs = Int64(Date().timeIntervalSince1970 * 1000)
        let batch = db.batch()
        batch.updateData([
            "status": CardStatus.matched.rawValue,
            "statusUpdatedAt": nowMs,
        ], forDocument: cardsCol.document(cardAId))
        batch.updateData([
            "status": CardStatus.matched.rawValue,
            "statusUpdatedAt": nowMs,
        ], forDocument: cardsCol.document(cardBId))
        try await commitOfflineSafe(isOffline: isOffline, onDeferredError: onDeferredError) {
            try await batch.commit()
        }
    }

    func acceptReviewSuggestion(
        boardId: String,
        card: CardDoc,
        review: ReviewDoc,
        isOffline: Bool,
        onDeferredError: (@MainActor (Error) -> Void)? = nil
    ) async throws {
        let boardRef = db.collection("boards").document(boardId)
        let cardRef = boardRef.collection("cards").document(card.id)
        let reviewRef = boardRef.collection("reviews").document(card.id)
        var patch: [String: Any] = [:]

        for change in review.changes {
            switch change.field {
            case .kind:
                if let k = CardKind(rawValue: change.cloudText.lowercased()) {
                    patch["kind"] = k.rawValue
                }
            case .category:
                if let c = CardCategory(rawValue: change.cloudText.lowercased()) {
                    patch["category"] = c.rawValue
                }
            case .urgency:
                if let u = CardUrgency(rawValue: change.cloudText.lowercased()) {
                    patch["urgency"] = u.rawValue
                }
            case .peopleCount:
                if let n = Int(change.cloudText) {
                    patch["peopleCount"] = n
                } else {
                    patch["peopleCount"] = NSNull()
                }
            case .street:
                let cleaned = change.cloudText.trimmingCharacters(in: .whitespacesAndNewlines)
                patch["street"] = cleaned.isEmpty ? NSNull() : cleaned
            }
        }

        let batch = db.batch()
        if !patch.isEmpty {
            batch.updateData(patch, forDocument: cardRef)
        }
        batch.updateData(["outcome": ReviewOutcome.accepted.rawValue], forDocument: reviewRef)

        try await commitOfflineSafe(isOffline: isOffline, onDeferredError: onDeferredError) {
            try await batch.commit()
        }
    }

    func dismissReviewSuggestion(
        boardId: String,
        cardId: String,
        isOffline: Bool,
        onDeferredError: (@MainActor (Error) -> Void)? = nil
    ) async throws {
        let reviewRef = db.collection("boards").document(boardId).collection("reviews").document(cardId)
        try await commitOfflineSafe(isOffline: isOffline, onDeferredError: onDeferredError) {
            try await reviewRef.updateData(["outcome": ReviewOutcome.dismissed.rawValue])
        }
    }

    func updateMatchStatus(
        boardId: String,
        matchId: String,
        status: MatchStatus,
        cardsToMatch: (needId: String, offerId: String)? = nil,
        isOffline: Bool,
        onDeferredError: (@MainActor (Error) -> Void)? = nil
    ) async throws {
        let boardRef = db.collection("boards").document(boardId)
        let matchRef = boardRef.collection("matches").document(matchId)
        let batch = db.batch()
        batch.updateData(["status": status.rawValue], forDocument: matchRef)
        if status == .accepted, let pair = cardsToMatch {
            let nowMs = Int64(Date().timeIntervalSince1970 * 1000)
            let cardsCol = boardRef.collection("cards")
            batch.updateData([
                "status": CardStatus.matched.rawValue,
                "statusUpdatedAt": nowMs,
            ], forDocument: cardsCol.document(pair.needId))
            batch.updateData([
                "status": CardStatus.matched.rawValue,
                "statusUpdatedAt": nowMs,
            ], forDocument: cardsCol.document(pair.offerId))
        }
        try await commitOfflineSafe(isOffline: isOffline, onDeferredError: onDeferredError) {
            try await batch.commit()
        }
    }

    func upsertRelayedCards(
        boardId: String,
        cards: [RelayCard],
        localUid: String,
        localDisplayName: String,
        existingCardsById: [String: CardDoc],
        isOffline: Bool,
        onDeferredError: (@MainActor (Error) -> Void)? = nil
    ) async throws -> RelayUpsertResult {
        guard !cards.isEmpty else {
            return RelayUpsertResult(insertedIds: [], updatedIds: [])
        }

        let cardsCol = db.collection("boards").document(boardId).collection("cards")
        let batch = db.batch()
        var insertedIds: [String] = []
        var updatedIds: [String] = []
        let boundedRelayerName = String(localDisplayName.trimmingCharacters(in: .whitespacesAndNewlines).prefix(60))
        let relayerName = boundedRelayerName.isEmpty ? "Neighbor" : boundedRelayerName

        for card in cards {
            let cardRef = cardsCol.document(card.id)
            if let existing = existingCardsById[card.id] {
                let existingUpdatedAt = existing.statusUpdatedAt ?? existing.clientCreatedAt
                let mergedStatus = RelayProtocol.mergeStatus(
                    localStatus: existing.status,
                    localUpdatedAt: existingUpdatedAt,
                    remoteStatus: card.status,
                    remoteUpdatedAt: card.statusUpdatedAt
                )
                let mergedDuplicate = RelayProtocol.mergeDuplicateOf(
                    local: existing.duplicateOf,
                    remote: card.duplicateOf
                )

                var updates: [String: Any] = [:]
                if mergedStatus.status != existing.status || mergedStatus.updatedAt != existingUpdatedAt {
                    updates["status"] = mergedStatus.status.rawValue
                    updates["statusUpdatedAt"] = mergedStatus.updatedAt
                }
                if mergedDuplicate != existing.duplicateOf, let mergedDuplicate {
                    updates["duplicateOf"] = mergedDuplicate
                }
                if !updates.isEmpty {
                    batch.updateData(updates, forDocument: cardRef)
                    updatedIds.append(card.id)
                }
            } else {
                var cardData = Self.makeCardFirestoreFields(
                    postId: card.postId,
                    rawText: String(card.rawText.prefix(2000)),
                    kind: card.kind,
                    category: card.category,
                    urgency: card.urgency,
                    summary: Validator.clampSummary(card.summary),
                    peopleCount: card.peopleCount.map { min(max($0, 1), Validator.maxPeopleCount) },
                    locationHint: card.locationHint.flatMap { Validator.normalizeLocationHint($0) },
                    street: card.street.flatMap { Validator.normalizeLocationHint($0) },
                    duplicateOf: card.duplicateOf,
                    geo: card.geo,
                    status: card.status,
                    statusUpdatedAt: card.statusUpdatedAt,
                    aiSource: card.aiSource == .onDevice ? .onDevice : .cloud,
                    routeCode: card.routeCode,
                    routeReason: String(card.routeReason.prefix(160)),
                    fallbackReason: card.fallbackReason.map { String($0.prefix(240)) },
                    latencyMs: card.latencyMs.map { max(0, $0) },
                    modelVersion: card.modelVersion.map { String($0.prefix(80)) },
                    authorUid: card.authorUid,
                    authorName: String(card.authorName.prefix(60)),
                    clientCreatedAt: card.clientCreatedAt,
                    authorKey: card.authorKey,
                    sig: card.sig,
                    sortedByName: card.sortedByName,
                    sortedByKey: card.sortedByKey,
                    sortedBySig: card.sortedBySig,
                    conformalScore: card.conformalScore,
                    conformalThreshold: card.conformalThreshold,
                    needsSecondCheck: card.needsSecondCheck ?? false,
                    deferredFromOnDevice: card.deferredFromOnDevice ?? false,
                    calibrationProfileVersion: card.calibrationProfileVersion,
                    hazard: card.hazard,
                    deadline: card.deadline,
                    supplyCapability: card.supplyCapability
                )
                if card.authorUid != localUid {
                    cardData["relayedBy"] = localUid
                    cardData["relayedByName"] = relayerName
                    cardData["relayHops"] = min(max(card.relayHops + 1, 1), RelayProtocol.maxRelayHops)
                }
                // Omit createdAt and use merge: true so re-uploading an existing doc passes rules cleanly.
                batch.setData(cardData, forDocument: cardRef, merge: true)
                insertedIds.append(card.id)
            }
        }

        if !insertedIds.isEmpty || !updatedIds.isEmpty {
            try await commitOfflineSafe(isOffline: isOffline, onDeferredError: onDeferredError) {
                try await batch.commit()
            }
        }

        return RelayUpsertResult(insertedIds: insertedIds, updatedIds: updatedIds)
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
            let cardId = "\(post.id)_\(index)"
            let cardRef = db.collection("boards").document(boardId).collection("cards").document(cardId)
            let cardSummary = Validator.clampSummary(item.summary)
            let finalSummary = cardSummary.isEmpty ? "Neighborhood update" : cardSummary
            let peopleInt = item.peopleCount.map { min(max($0, 1), Validator.maxPeopleCount) }
            let locationStr = item.locationHint.flatMap { Validator.normalizeLocationHint($0) }
            let streetStr = item.street.flatMap { Validator.normalizeLocationHint($0) }
            let cardClientCreatedAt = post.clientCreatedAt + Int64(index)

            let payload = SignedCardPayload(
                id: cardId,
                postId: post.id,
                rawText: post.rawText,
                kind: item.kind,
                category: item.category,
                urgency: item.urgency,
                summary: finalSummary,
                peopleCount: peopleInt,
                street: streetStr,
                authorUid: post.authorUid,
                authorName: post.authorName,
                clientCreatedAt: cardClientCreatedAt
            )
            let signature = try signer.sign(payload)

            var cardData = Self.makeCardFirestoreFields(
                postId: post.id,
                rawText: post.rawText,
                kind: item.kind,
                category: item.category,
                urgency: item.urgency,
                summary: finalSummary,
                peopleCount: peopleInt,
                locationHint: locationStr,
                street: streetStr,
                duplicateOf: nil,
                geo: nil,
                status: .open,
                statusUpdatedAt: cardClientCreatedAt,
                aiSource: .cloud,
                routeCode: routeCode,
                routeReason: boundedRouteReason,
                fallbackReason: fallbackReason.map { String($0.prefix(240)) },
                latencyMs: max(0, latencyMs),
                modelVersion: boundedModel.isEmpty ? nil : boundedModel,
                authorUid: post.authorUid,
                authorName: post.authorName,
                clientCreatedAt: cardClientCreatedAt,
                authorKey: signature.authorKey,
                sig: signature.sig,
                conformalScore: item.conformalScore,
                conformalThreshold: item.conformalThreshold,
                needsSecondCheck: item.needsSecondCheck,
                deferredFromOnDevice: item.deferredFromOnDevice,
                calibrationProfileVersion: item.calibrationProfileVersion,
                hazard: item.hazard,
                deadline: item.deadline,
                supplyCapability: item.supplyCapability
            )
            cardData["createdAt"] = FieldValue.serverTimestamp()
            batch.setData(cardData, forDocument: cardRef)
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

    func completePendingPostFromNeighbor(
        boardId: String,
        post: PostDoc,
        verifiedItems: [VerifiedBorrowedCardDraft],
        sorterName: String,
        sorterKey: String,
        modelVersion: String,
        latencyMs: Int,
        isOffline: Bool,
        onDeferredError: (@MainActor (Error) -> Void)? = nil
    ) async throws {
        guard !verifiedItems.isEmpty else { return }

        let batch = db.batch()
        let postRef = db.collection("boards").document(boardId).collection("posts").document(post.id)
        let boundedSorterName = String(sorterName.trimmingCharacters(in: .whitespacesAndNewlines).prefix(60))
        let safeSorterName = boundedSorterName.isEmpty ? "Neighbor" : boundedSorterName
        let boundedRouteReason = String("Borrowed \(safeSorterName)'s on-device model offline".prefix(160))
        let boundedModel = String(modelVersion.trimmingCharacters(in: .whitespacesAndNewlines).prefix(80))
        let boundedAuthorName = String(post.authorName.prefix(60))

        for verified in verifiedItems {
            let item = verified.draft
            let cardRef = db.collection("boards").document(boardId).collection("cards").document(verified.cardId)
            let payload = SignedCardPayload(
                id: verified.cardId,
                postId: post.id,
                rawText: post.rawText,
                kind: item.kind,
                category: item.category,
                urgency: item.urgency,
                summary: item.summary,
                peopleCount: item.peopleCount,
                street: item.street,
                authorUid: post.authorUid,
                authorName: boundedAuthorName,
                clientCreatedAt: verified.cardClientCreatedAt
            )
            let signature = try signer.sign(payload)

            var cardData = Self.makeCardFirestoreFields(
                postId: post.id,
                rawText: post.rawText,
                kind: item.kind,
                category: item.category,
                urgency: item.urgency,
                summary: item.summary,
                peopleCount: item.peopleCount,
                locationHint: item.locationHint,
                street: item.street,
                duplicateOf: nil,
                geo: nil,
                status: .open,
                statusUpdatedAt: verified.cardClientCreatedAt,
                aiSource: .onDevice,
                routeCode: .neighborDevice,
                routeReason: boundedRouteReason,
                fallbackReason: nil,
                latencyMs: max(0, latencyMs),
                modelVersion: boundedModel.isEmpty ? nil : boundedModel,
                authorUid: post.authorUid,
                authorName: boundedAuthorName,
                clientCreatedAt: verified.cardClientCreatedAt,
                authorKey: signature.authorKey,
                sig: signature.sig,
                sortedByName: safeSorterName,
                sortedByKey: sorterKey,
                sortedBySig: verified.cardSortSig
            )
            cardData["createdAt"] = FieldValue.serverTimestamp()
            batch.setData(cardData, forDocument: cardRef)
        }

        batch.updateData([
            "aiSource": AiSource.onDevice.rawValue,
            "routeCode": RouteCode.neighborDevice.rawValue,
            "routeReason": boundedRouteReason,
            "fallbackReason": NSNull(),
            "latencyMs": max(0, latencyMs),
            "modelVersion": boundedModel,
            "cardCount": verifiedItems.count,
            "sortedByName": safeSorterName,
            "sortedByKey": sorterKey,
            "claimedBy": NSNull(),
            "claimedAt": NSNull(),
        ], forDocument: postRef)

        try await commitOfflineSafe(isOffline: isOffline, onDeferredError: onDeferredError) {
            try await batch.commit()
        }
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
            hasPendingWrites: hasPendingWrites,
            sortedByName: asNonEmptyString(data["sortedByName"]),
            sortedByKey: asNonEmptyString(data["sortedByKey"])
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
            geo: parseGeo(data["geo"]),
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
            hasPendingWrites: hasPendingWrites,
            authorKey: asNonEmptyString(data["authorKey"]),
            sig: asNonEmptyString(data["sig"]),
            relayedBy: asNonEmptyString(data["relayedBy"]),
            relayedByName: asNonEmptyString(data["relayedByName"]),
            relayHops: asInt(data["relayHops"]),
            statusUpdatedAt: asInt64(data["statusUpdatedAt"]),
            sortedByName: asNonEmptyString(data["sortedByName"]),
            sortedByKey: asNonEmptyString(data["sortedByKey"]),
            sortedBySig: asNonEmptyString(data["sortedBySig"]),
            conformalScore: parseUnitIntervalDouble(data["conformalScore"]),
            conformalThreshold: parseUnitIntervalDouble(data["conformalThreshold"]),
            needsSecondCheck: (data["needsSecondCheck"] as? Bool) ?? false,
            deferredFromOnDevice: (data["deferredFromOnDevice"] as? Bool) ?? false,
            calibrationProfileVersion: parseCalibrationProfileVersion(data["calibrationProfileVersion"]),
            hazard: parseHazard(data["hazard"]),
            deadline: parseDeadline(data["deadline"]),
            supplyCapability: parseSupplyCapability(data["supplyCapability"])
        )
    }

    private static func makeCardFirestoreFields(
        postId: String,
        rawText: String,
        kind: CardKind,
        category: CardCategory,
        urgency: CardUrgency,
        summary: String,
        peopleCount: Int?,
        locationHint: String?,
        street: String?,
        duplicateOf: String?,
        geo: CardGeoPoint?,
        status: CardStatus,
        statusUpdatedAt: Int64,
        aiSource: AiSource,
        routeCode: RouteCode,
        routeReason: String,
        fallbackReason: String?,
        latencyMs: Int?,
        modelVersion: String?,
        authorUid: String,
        authorName: String,
        clientCreatedAt: Int64,
        authorKey: String,
        sig: String,
        sortedByName: String? = nil,
        sortedByKey: String? = nil,
        sortedBySig: String? = nil,
        conformalScore: Double? = nil,
        conformalThreshold: Double? = nil,
        needsSecondCheck: Bool = false,
        deferredFromOnDevice: Bool = false,
        calibrationProfileVersion: Int? = nil,
        hazard: CardHazard? = nil,
        deadline: CardDeadline? = nil,
        supplyCapability: CardSupplyCapability? = nil
    ) -> [String: Any] {
        let geoValue: Any = geo.map { ["lat": $0.lat, "lng": $0.lng, "accuracyM": $0.accuracyM] } ?? NSNull()
        var dict: [String: Any] = [
            "postId": postId,
            "rawText": rawText,
            "kind": kind.rawValue,
            "category": category.rawValue,
            "urgency": urgency.rawValue,
            "summary": summary.isEmpty ? "Neighborhood update" : summary,
            "peopleCount": peopleCount ?? NSNull(),
            "locationHint": locationHint ?? NSNull(),
            "street": street ?? NSNull(),
            "geo": geoValue,
            "status": status.rawValue,
            "statusUpdatedAt": statusUpdatedAt,
            "aiSource": aiSource.rawValue,
            "routeCode": routeCode.rawValue,
            "routeReason": routeReason,
            "fallbackReason": fallbackReason ?? NSNull(),
            "latencyMs": latencyMs ?? NSNull(),
            "modelVersion": modelVersion ?? NSNull(),
            "authorUid": authorUid,
            "authorName": authorName,
            "clientCreatedAt": clientCreatedAt,
            "authorKey": authorKey,
            "sig": sig,
        ]
        if let duplicateOf, !duplicateOf.isEmpty {
            dict["duplicateOf"] = duplicateOf
        }
        if let sortedByName, !sortedByName.isEmpty {
            dict["sortedByName"] = String(sortedByName.prefix(60))
        }
        if let sortedByKey, !sortedByKey.isEmpty {
            dict["sortedByKey"] = sortedByKey
        }
        if let sortedBySig, !sortedBySig.isEmpty {
            dict["sortedBySig"] = sortedBySig
        }
        if let conformalScore, conformalScore.isFinite {
            dict["conformalScore"] = conformalScore
        }
        if let conformalThreshold, conformalThreshold.isFinite {
            dict["conformalThreshold"] = conformalThreshold
        }
        if needsSecondCheck {
            dict["needsSecondCheck"] = true
        }
        if deferredFromOnDevice {
            dict["deferredFromOnDevice"] = true
        }
        if let calibrationProfileVersion {
            dict["calibrationProfileVersion"] = calibrationProfileVersion
        }
        if let hazard {
            dict["hazard"] = [
                "blockage": hazard.blockage.rawValue,
                "quote": hazard.quote,
            ]
        }
        if let deadline {
            dict["deadline"] = [
                "hoursRemaining": deadline.hoursRemaining,
                "deadlineAtMs": deadline.deadlineAtMs,
                "resourceLabel": deadline.resourceLabel,
                "quote": deadline.quote,
            ]
        }
        if let supplyCapability {
            dict["supplyCapability"] = [
                "item": supplyCapability.item,
                "capacityCount": supplyCapability.capacityCount,
                "quote": supplyCapability.quote,
            ]
        }
        return dict
    }

    static func parseCalibrationProfileDoc(id: String, data: [String: Any]) -> CalibrationProfileDoc? {
        guard let rawFamily = data["modelFamily"] as? String,
              rawFamily == id,
              let modelFamily = ModelFamily(rawValue: rawFamily),
              let version = asInt(data["version"]),
              version >= 1,
              let targetAlpha = asDouble(data["targetAlpha"]),
              targetAlpha >= 0.01, targetAlpha <= 0.5,
              let threshold = asDouble(data["threshold"]),
              threshold >= 0.0, threshold <= 1.0,
              let sampleCount = asInt(data["sampleCount"]),
              sampleCount >= 0,
              let isWarmStart = data["isWarmStart"] as? Bool,
              let empiricalRisk = asDouble(data["empiricalRisk"]),
              empiricalRisk >= 0.0, empiricalRisk <= 1.0,
              let onDeviceCoverage = asDouble(data["onDeviceCoverage"]),
              onDeviceCoverage >= 0.0, onDeviceCoverage <= 1.0,
              let updatedAtMs = asInt64(data["updatedAtMs"]),
              updatedAtMs >= 0,
              let signerUid = asNonEmptyString(data["signerUid"]),
              let signerKey = asNonEmptyString(data["signerKey"]),
              let sig = asNonEmptyString(data["sig"]) else {
            return nil
        }

        let criticalRecall = asDouble(data["criticalRecall"])
        let rawPatches = (data["patches"] as? [[String: Any]]) ?? []
        guard rawPatches.count <= 3 else { return nil }
        var patches: [DistilledPatch] = []
        patches.reserveCapacity(rawPatches.count)
        for p in rawPatches {
            guard let patternLabel = asNonEmptyString(p["patternLabel"]),
                  let syntheticExampleInput = asNonEmptyString(p["syntheticExampleInput"]),
                  let rawKind = p["expectedKind"] as? String,
                  let expectedKind = CardKind(rawValue: rawKind),
                  let rawCat = p["expectedCategory"] as? String,
                  let expectedCategory = CardCategory(rawValue: rawCat),
                  let rawUrg = p["expectedUrgency"] as? String,
                  let expectedUrgency = CardUrgency(rawValue: rawUrg),
                  let rationale = asNonEmptyString(p["rationale"]) else {
                return nil
            }
            patches.append(DistilledPatch(
                patternLabel: patternLabel,
                syntheticExampleInput: syntheticExampleInput,
                expectedKind: expectedKind,
                expectedCategory: expectedCategory,
                expectedUrgency: expectedUrgency,
                rationale: rationale
            ))
        }

        return CalibrationProfileDoc(
            modelFamily: modelFamily,
            version: version,
            targetAlpha: targetAlpha,
            threshold: threshold,
            sampleCount: sampleCount,
            isWarmStart: isWarmStart,
            empiricalRisk: empiricalRisk,
            onDeviceCoverage: onDeviceCoverage,
            criticalRecall: criticalRecall,
            patches: patches,
            updatedAtMs: updatedAtMs,
            signerUid: signerUid,
            signerKey: signerKey,
            sig: sig
        )
    }

    private static func sanitizeJSONValue(_ value: Any) -> Any {
        if let ts = value as? Timestamp {
            return Int64(ts.dateValue().timeIntervalSince1970 * 1000)
        }
        if let dict = value as? [String: Any] {
            var out: [String: Any] = [:]
            out.reserveCapacity(dict.count)
            for (k, v) in dict {
                out[k] = sanitizeJSONValue(v)
            }
            return out
        }
        if let arr = value as? [Any] {
            return arr.map(sanitizeJSONValue)
        }
        return value
    }

    static func parseBriefDoc(id: String, data: [String: Any]) -> BriefDoc? {
        guard let headline = asNonEmptyString(data["headline"]),
              let text = asNonEmptyString(data["text"]) else {
            return nil
        }
        let nowMs = Int64(Date().timeIntervalSince1970 * 1000)
        return BriefDoc(
            id: id,
            headline: headline,
            text: text,
            postCount: max(0, asInt(data["postCount"]) ?? 0),
            model: (data["model"] as? String) ?? "",
            latencyMs: max(0, asInt(data["latencyMs"]) ?? 0),
            createdAtMs: asInt64(data["clientCreatedAt"]) ?? readTimestampMs(data["createdAt"], fallback: nowMs),
            createdBy: (data["createdBy"] as? String) ?? ""
        )
    }

    static func parseMatchDoc(id: String, data: [String: Any]) -> MatchDoc? {
        guard let needId = asNonEmptyString(data["needId"]),
              let offerId = asNonEmptyString(data["offerId"]),
              let reason = asNonEmptyString(data["reason"]) else {
            return nil
        }
        return MatchDoc(
            id: id,
            briefId: (data["briefId"] as? String) ?? "",
            needId: needId,
            offerId: offerId,
            needQuote: (data["quoteNeed"] as? String) ?? "",
            offerQuote: (data["quoteOffer"] as? String) ?? "",
            reason: reason,
            distanceM: asDouble(data["distanceM"]),
            status: MatchStatus(rawValue: (data["status"] as? String) ?? "") ?? .suggested
        )
    }

    static func parseReviewDoc(id: String, data: [String: Any]) -> ReviewDoc {
        let state = ReviewState(rawValue: (data["state"] as? String) ?? "") ?? .claimed
        let agreed = (data["agreed"] as? [Any])?
            .compactMap { ($0 as? String).flatMap(ReviewField.init(rawValue:)) } ?? []

        var changes: [ReviewChange] = []
        if let rawList = data["changes"] as? [[String: Any]] {
            for item in rawList {
                guard let fieldRaw = item["field"] as? String,
                      let field = ReviewField(rawValue: fieldRaw),
                      let quote = asNonEmptyString(item["quote"]),
                      quote.count >= 3 else {
                    continue
                }
                let phoneText: String
                if let s = item["phone"] as? String {
                    phoneText = s
                } else if let n = asInt(item["phone"]) {
                    phoneText = String(n)
                } else {
                    phoneText = ""
                }
                let cloudText: String
                if let s = item["cloud"] as? String {
                    cloudText = s
                } else if let n = asInt(item["cloud"]) {
                    cloudText = String(n)
                } else {
                    cloudText = ""
                }
                changes.append(
                    ReviewChange(
                        field: field,
                        phoneText: phoneText,
                        cloudText: cloudText,
                        quote: quote
                    )
                )
            }
        }

        return ReviewDoc(
            id: id,
            cardId: id,
            state: state,
            agreed: agreed,
            changes: changes,
            model: asNonEmptyString(data["model"]),
            reviewedAtMs: asInt64(data["reviewedAt"]),
            outcome: (data["outcome"] as? String).flatMap(ReviewOutcome.init(rawValue:)),
            outcomeAtMs: asInt64(data["outcomeAt"])
        )
    }

    private static func parseGeo(_ value: Any?) -> CardGeoPoint? {
        guard let map = value as? [String: Any],
              let lat = asDouble(map["lat"]),
              let lng = asDouble(map["lng"]),
              let accuracyM = asDouble(map["accuracyM"]) else {
            return nil
        }
        return CardGeoPoint(lat: lat, lng: lng, accuracyM: accuracyM)
    }

    private static func parseUnitIntervalDouble(_ value: Any?) -> Double? {
        guard let dbl = asDouble(value), dbl >= 0, dbl <= 1 else { return nil }
        return dbl
    }

    private static func parseCalibrationProfileVersion(_ value: Any?) -> Int? {
        guard let ver = asInt(value), ver >= 0, ver <= 1_000_000 else { return nil }
        return ver
    }

    private static func parseHazard(_ value: Any?) -> CardHazard? {
        guard let map = value as? [String: Any],
              let blockageRaw = map["blockage"] as? String,
              let blockage = CardHazardBlockage(rawValue: blockageRaw),
              let quote = map["quote"] as? String,
              quote.count >= 3, quote.count <= 120 else {
            return nil
        }
        return CardHazard(blockage: blockage, quote: quote)
    }

    private static func parseDeadline(_ value: Any?) -> CardDeadline? {
        guard let map = value as? [String: Any],
              let hoursRemaining = asDouble(map["hoursRemaining"]),
              hoursRemaining >= 0.1, hoursRemaining <= 720,
              let deadlineAtMs = asInt64(map["deadlineAtMs"]),
              deadlineAtMs >= 0,
              let resourceLabel = map["resourceLabel"] as? String,
              resourceLabel.count >= 1, resourceLabel.count <= 40,
              let quote = map["quote"] as? String,
              quote.count >= 3, quote.count <= 120 else {
            return nil
        }
        return CardDeadline(
            hoursRemaining: hoursRemaining,
            deadlineAtMs: deadlineAtMs,
            resourceLabel: resourceLabel,
            quote: quote
        )
    }

    private static func parseSupplyCapability(_ value: Any?) -> CardSupplyCapability? {
        guard let map = value as? [String: Any],
              let item = map["item"] as? String,
              item.count >= 1, item.count <= 40,
              let capacityCount = asInt(map["capacityCount"]),
              capacityCount >= 1, capacityCount <= 500,
              let quote = map["quote"] as? String,
              quote.count >= 3, quote.count <= 120 else {
            return nil
        }
        return CardSupplyCapability(item: item, capacityCount: capacityCount, quote: quote)
    }

    private static func asDouble(_ value: Any?) -> Double? {
        guard let num = value as? NSNumber else { return nil }
        if CFGetTypeID(num) == CFBooleanGetTypeID() { return nil }
        let dbl = num.doubleValue
        return dbl.isFinite ? dbl : nil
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
