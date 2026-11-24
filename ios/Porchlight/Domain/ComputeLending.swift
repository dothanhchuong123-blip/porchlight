import Foundation

struct VerifiedBorrowedCardDraft: Equatable, Sendable {
    let draft: StructuredCardDraft
    let cardId: String
    let cardClientCreatedAt: Int64
    let cardSortSig: String
}

enum SortRequestValidation: Equatable, Sendable {
    case valid
    case rejected(reason: String)
}

enum BorrowedSortVerification: Equatable, Sendable {
    case accepted(
        items: [VerifiedBorrowedCardDraft],
        sorterName: String,
        sorterKey: String,
        modelVersion: String,
        latencyMs: Int
    )
    case rejected(reason: String)
}

enum ComputeLending {
    static let maxRequestsPerPeerPerSession = 8

    static func makeSignedRequest(
        boardId: String,
        post: PostDoc,
        knownStreets: [String],
        signer: CardSigner
    ) throws -> RelaySortRequest {
        let cappedStreets = knownStreets
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
            .prefix(80)
        let payload = SignedRawNotePayload(
            boardId: boardId,
            postId: post.id,
            rawText: post.rawText,
            authorUid: post.authorUid,
            authorName: post.authorName,
            clientCreatedAt: post.clientCreatedAt
        )
        let signature = try signer.signRawNote(payload)
        return RelaySortRequest(
            boardId: boardId,
            postId: post.id,
            rawText: post.rawText,
            authorUid: post.authorUid,
            authorName: post.authorName,
            clientCreatedAt: post.clientCreatedAt,
            knownStreets: Array(cappedStreets),
            authorKey: signature.authorKey,
            rawNoteSig: signature.sig
        )
    }

    static func validateIncomingRequest(
        _ req: RelaySortRequest,
        expectedBoardId: String,
        localOnDeviceAvailable: Bool,
        lendingEnabled: Bool
    ) -> SortRequestValidation {
        guard lendingEnabled else {
            return .rejected(reason: "Compute lending is disabled")
        }
        guard localOnDeviceAvailable else {
            return .rejected(reason: "On-device model is not available on this device")
        }
        guard req.boardId == expectedBoardId else {
            return .rejected(reason: "Board mismatch")
        }
        let trimmedText = req.rawText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmedText.isEmpty else {
            return .rejected(reason: "Empty note")
        }
        guard trimmedText.count <= Router.onDeviceMaxChars else {
            return .rejected(reason: "Note exceeds on-device character limit")
        }
        guard !Router.isLikelyUnsupportedLanguage(req.rawText) else {
            return .rejected(reason: "Unsupported language for on-device sorting")
        }
        let payload = SignedRawNotePayload(
            boardId: req.boardId,
            postId: req.postId,
            rawText: req.rawText,
            authorUid: req.authorUid,
            authorName: req.authorName,
            clientCreatedAt: req.clientCreatedAt
        )
        guard CardSigner.verifyRawNote(payload, authorKeyBase64: req.authorKey, sigBase64: req.rawNoteSig) else {
            return .rejected(reason: "Invalid author signature on raw note")
        }
        return .valid
    }

    static func buildSignedResponse(
        for req: RelaySortRequest,
        drafts: [StructuredCardDraft],
        modelVersion: String,
        latencyMs: Int,
        sorterUid: String,
        sorterName: String,
        signer: CardSigner
    ) throws -> RelaySortResponse? {
        guard NoteStructurer.aiSource(fromModelVersion: modelVersion) == .onDevice else {
            return nil
        }

        let cleanModelVersion = String(modelVersion.trimmingCharacters(in: .whitespacesAndNewlines).prefix(80))
        guard !cleanModelVersion.isEmpty else { return nil }

        let cleanSorterName = String(sorterName.trimmingCharacters(in: .whitespacesAndNewlines).prefix(60))
        let safeSorterName = cleanSorterName.isEmpty ? "Neighbor" : cleanSorterName
        let cappedStreets = req.knownStreets
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
            .prefix(80)
        let streetList = Array(cappedStreets)

        // Filter to drafts with verbatim quotes before indexing card IDs so indices remain contiguous 0..k-1.
        let quotedDrafts = drafts.prefix(Validator.maxCards).compactMap { draft -> (StructuredCardDraft, String)? in
            guard let verifiedQuote = Validator.verifyQuote(draft.quote, rawText: req.rawText) else {
                return nil
            }
            return (draft, verifiedQuote)
        }
        guard !quotedDrafts.isEmpty else {
            return nil
        }

        var items: [RelaySortItem] = []
        var itemSigs: [String] = []
        var sorterKey = signer.publicKeyBase64

        for (index, entry) in quotedDrafts.enumerated() {
            let draft = entry.0
            let verifiedQuote = entry.1
            let cardId = "\(req.postId)_\(index)"
            let cardClientCreatedAt = req.clientCreatedAt + Int64(index)
            let clampedSummary = Validator.clampSummary(draft.summary)
            let finalSummary = clampedSummary.isEmpty ? "Neighborhood update" : clampedSummary
            let peopleCount = draft.peopleCount.map { min(max($0, 1), Validator.maxPeopleCount) }
            let locationHint = draft.locationHint.flatMap { Validator.normalizeLocationHint($0) }
            let street: String? = if let rawStreet = draft.street {
                streetList.isEmpty
                    ? Validator.normalizeLocationHint(rawStreet)
                    : Validator.verifyStreet(rawStreet, knownStreets: streetList)
            } else {
                nil
            }

            let attestation = SignedCardSortAttestation(
                id: cardId,
                postId: req.postId,
                rawText: req.rawText,
                kind: draft.kind,
                category: draft.category,
                urgency: draft.urgency,
                summary: finalSummary,
                peopleCount: peopleCount,
                street: street,
                authorKey: req.authorKey,
                modelVersion: cleanModelVersion,
                clientCreatedAt: cardClientCreatedAt
            )
            let signedItem = try signer.signCardSortAttestation(attestation)
            sorterKey = signedItem.sorterKey
            itemSigs.append(signedItem.sig)

            items.append(
                RelaySortItem(
                    kind: draft.kind,
                    category: draft.category,
                    urgency: draft.urgency,
                    summary: finalSummary,
                    peopleCount: peopleCount,
                    locationHint: locationHint,
                    street: street,
                    quote: verifiedQuote,
                    cardSortSig: signedItem.sig
                )
            )
        }

        let rawTextHash = CardSigner.sha256Hex(req.rawText)
        let boundedLatency = max(0, latencyMs)
        let receipt = SignedSortReceiptPayload(
            boardId: req.boardId,
            postId: req.postId,
            rawTextHash: rawTextHash,
            modelVersion: cleanModelVersion,
            latencyMs: boundedLatency,
            sorterUid: sorterUid,
            sorterName: safeSorterName,
            itemSigs: itemSigs
        )
        let signedReceipt = try signer.signSortReceipt(receipt)

        return RelaySortResponse(
            boardId: req.boardId,
            postId: req.postId,
            rawTextHash: rawTextHash,
            items: items,
            modelVersion: cleanModelVersion,
            latencyMs: boundedLatency,
            sorterUid: sorterUid,
            sorterName: safeSorterName,
            sorterKey: sorterKey,
            receiptSig: signedReceipt.sig
        )
    }

    static func verifyResponse(
        _ resp: RelaySortResponse,
        against post: PostDoc,
        boardId: String,
        authorKey: String,
        knownStreets: [String]
    ) -> BorrowedSortVerification {
        guard resp.boardId == boardId, resp.postId == post.id else {
            return .rejected(reason: "Sort response does not match board or post")
        }

        let expectedHash = CardSigner.sha256Hex(post.rawText)
        guard resp.rawTextHash == expectedHash else {
            return .rejected(reason: "Sort response text hash mismatch")
        }

        guard NoteStructurer.aiSource(fromModelVersion: resp.modelVersion) == .onDevice else {
            return .rejected(reason: "Sort response did not come from an on-device model")
        }

        let cleanModelVersion = resp.modelVersion.trimmingCharacters(in: .whitespacesAndNewlines)
        let cleanSorterName = String(resp.sorterName.trimmingCharacters(in: .whitespacesAndNewlines).prefix(60))
        let cleanSorterUid = resp.sorterUid.trimmingCharacters(in: .whitespacesAndNewlines)
        let cleanSorterKey = resp.sorterKey.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleanModelVersion.isEmpty,
              !cleanSorterName.isEmpty,
              !cleanSorterUid.isEmpty,
              !cleanSorterKey.isEmpty else {
            return .rejected(reason: "Sort response is missing sorter identity or model version")
        }

        guard !resp.items.isEmpty, resp.items.count <= Validator.maxCards else {
            return .rejected(reason: "Sort response has invalid item count")
        }

        let itemSigs = resp.items.map(\.cardSortSig)
        let receipt = SignedSortReceiptPayload(
            boardId: resp.boardId,
            postId: resp.postId,
            rawTextHash: resp.rawTextHash,
            modelVersion: resp.modelVersion,
            latencyMs: resp.latencyMs,
            sorterUid: resp.sorterUid,
            sorterName: resp.sorterName,
            itemSigs: itemSigs
        )
        guard CardSigner.verifySortReceipt(receipt, sorterKeyBase64: cleanSorterKey, sigBase64: resp.receiptSig) else {
            return .rejected(reason: "Invalid sort receipt signature")
        }

        let cappedStreets = knownStreets
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
            .prefix(80)
        let streetList = Array(cappedStreets)

        var verifiedItems: [VerifiedBorrowedCardDraft] = []
        for (index, item) in resp.items.enumerated() {
            let trimmedSummary = item.summary.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !trimmedSummary.isEmpty,
                  item.summary.count <= Validator.maxSummaryLength else {
                return .rejected(reason: "Invalid summary length in sort response")
            }

            if let people = item.peopleCount, people < 1 || people > Validator.maxPeopleCount {
                return .rejected(reason: "Invalid peopleCount in sort response")
            }

            guard let verifiedQuote = Validator.verifyQuote(item.quote, rawText: post.rawText) else {
                return .rejected(reason: "Sort response contains unverified quote")
            }

            if let rawStreet = item.street, !streetList.isEmpty {
                guard Validator.verifyStreet(rawStreet, knownStreets: streetList) == rawStreet else {
                    return .rejected(reason: "Sort response street not in known streets")
                }
            }

            let cardId = "\(post.id)_\(index)"
            let cardCreatedAt = post.clientCreatedAt + Int64(index)
            let attestation = SignedCardSortAttestation(
                id: cardId,
                postId: post.id,
                rawText: post.rawText,
                kind: item.kind,
                category: item.category,
                urgency: item.urgency,
                summary: item.summary,
                peopleCount: item.peopleCount,
                street: item.street,
                authorKey: authorKey,
                modelVersion: resp.modelVersion,
                clientCreatedAt: cardCreatedAt
            )
            guard CardSigner.verifyCardSortAttestation(
                attestation,
                sorterKeyBase64: cleanSorterKey,
                sigBase64: item.cardSortSig
            ) else {
                return .rejected(reason: "Invalid card attestation signature")
            }

            let draft = StructuredCardDraft(
                kind: item.kind,
                category: item.category,
                urgency: item.urgency,
                summary: item.summary,
                peopleCount: item.peopleCount,
                locationHint: item.locationHint.flatMap { Validator.normalizeLocationHint($0) },
                street: item.street,
                quote: verifiedQuote
            )
            verifiedItems.append(
                VerifiedBorrowedCardDraft(
                    draft: draft,
                    cardId: cardId,
                    cardClientCreatedAt: cardCreatedAt,
                    cardSortSig: item.cardSortSig
                )
            )
        }

        guard !verifiedItems.isEmpty else {
            return .rejected(reason: "No verified items in sort response")
        }

        return .accepted(
            items: verifiedItems,
            sorterName: cleanSorterName,
            sorterKey: cleanSorterKey,
            modelVersion: cleanModelVersion,
            latencyMs: max(0, resp.latencyMs)
        )
    }
}
