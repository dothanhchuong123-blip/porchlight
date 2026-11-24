import CryptoKit
import XCTest
@testable import Porchlight

final class RelayProtocolTests: XCTestCase {
    private func makeSignedCard(
        id: String,
        summary: String = "Need water",
        status: CardStatus = .open,
        statusUpdatedAt: Int64? = nil,
        clientCreatedAt: Int64 = 1_732_440_000_000,
        relayedBy: String? = nil,
        relayedByName: String? = nil,
        relayHops: Int? = nil,
        signer: CardSigner = CardSigner(privateKey: Curve25519.Signing.PrivateKey())
    ) throws -> CardDoc {
        let payload = SignedCardPayload(
            id: id,
            postId: "post-\(id)",
            rawText: "Raw text for \(id)",
            kind: .need,
            category: .water,
            urgency: .high,
            summary: summary,
            peopleCount: 1,
            street: "Elm Rd",
            authorUid: "u-author",
            authorName: "Ray",
            clientCreatedAt: clientCreatedAt
        )
        let (authorKey, sig) = try signer.sign(payload)
        return CardDoc(
            id: id,
            postId: payload.postId,
            rawText: payload.rawText,
            kind: payload.kind,
            category: payload.category,
            urgency: payload.urgency,
            summary: payload.summary,
            peopleCount: payload.peopleCount,
            locationHint: "Elm Rd",
            street: payload.street,
            status: status,
            aiSource: .onDevice,
            routeCode: .onDeviceReady,
            routeReason: "On-device model ready",
            authorUid: payload.authorUid,
            authorName: payload.authorName,
            clientCreatedAt: clientCreatedAt,
            createdAtMs: clientCreatedAt + 500,
            hasPendingWrites: relayedBy == nil,
            authorKey: authorKey,
            sig: sig,
            relayedBy: relayedBy,
            relayedByName: relayedByName,
            relayHops: relayHops,
            statusUpdatedAt: statusUpdatedAt ?? clientCreatedAt
        )
    }

    func testHaveAndWantDiffingCoversMissingChangedSyncedAndCap() throws {
        let signer = CardSigner(privateKey: Curve25519.Signing.PrivateKey())
        let c1 = try makeSignedCard(id: "c1", status: .open, statusUpdatedAt: 1000, signer: signer)
        let c2 = try makeSignedCard(id: "c2", status: .open, statusUpdatedAt: 1000, signer: signer)
        let c2Updated = try makeSignedCard(id: "c2", status: .matched, statusUpdatedAt: 2000, signer: signer)
        let c3 = try makeSignedCard(id: "c3", status: .open, statusUpdatedAt: 1000, signer: signer)

        let localHave = RelayProtocol.buildHaveVersions(from: [c1, c2])
        let remoteHave = RelayProtocol.buildHaveVersions(from: [c1, c2Updated, c3])

        let want = RelayProtocol.computeWant(localVersions: localHave, remoteVersions: remoteHave)
        XCTAssertEqual(want, ["c2", "c3"])

        // Once synced with same status, second meeting asks for nothing.
        let syncedLocal = RelayProtocol.buildHaveVersions(from: [c1, c2Updated, c3])
        XCTAssertEqual(RelayProtocol.computeWant(localVersions: syncedLocal, remoteVersions: remoteHave), [])

        // Cap at 500 cards.
        var manyCards: [CardDoc] = []
        for idx in 0..<520 {
            manyCards.append(try makeSignedCard(id: String(format: "m-%03d", idx), clientCreatedAt: Int64(1000 + idx), signer: signer))
        }
        let cappedHave = RelayProtocol.buildHaveVersions(from: manyCards)
        XCTAssertEqual(cappedHave.count, RelayProtocol.maxCardsPerMessage)
    }

    func testVersionHashIgnoresRelayMetadataAndLocalPendingFlags() throws {
        let signer = CardSigner(privateKey: Curve25519.Signing.PrivateKey())
        let original = try makeSignedCard(
            id: "c-same",
            status: .open,
            statusUpdatedAt: 1000,
            relayedBy: nil,
            relayedByName: nil,
            relayHops: nil,
            signer: signer
        )
        let relayed = try makeSignedCard(
            id: "c-same",
            status: .open,
            statusUpdatedAt: 1000,
            relayedBy: "u-ana",
            relayedByName: "Ana",
            relayHops: 2,
            signer: signer
        )

        XCTAssertEqual(RelayProtocol.versionHash(for: original), RelayProtocol.versionHash(for: relayed))
    }

    func testStatusMergeHigherTimestampWinsAndTiesGoToResolved() {
        let newerWins = RelayProtocol.mergeStatus(
            localStatus: .resolved,
            localUpdatedAt: 1000,
            remoteStatus: .matched,
            remoteUpdatedAt: 2000
        )
        XCTAssertEqual(newerWins.status, .matched)
        XCTAssertEqual(newerWins.updatedAt, 2000)

        let localNewer = RelayProtocol.mergeStatus(
            localStatus: .matched,
            localUpdatedAt: 3000,
            remoteStatus: .open,
            remoteUpdatedAt: 2000
        )
        XCTAssertEqual(localNewer.status, .matched)
        XCTAssertEqual(localNewer.updatedAt, 3000)

        let tieResolved = RelayProtocol.mergeStatus(
            localStatus: .matched,
            localUpdatedAt: 2000,
            remoteStatus: .resolved,
            remoteUpdatedAt: 2000
        )
        XCTAssertEqual(tieResolved.status, .resolved)

        let tieMatchedOverOpen = RelayProtocol.mergeStatus(
            localStatus: .open,
            localUpdatedAt: 2000,
            remoteStatus: .matched,
            remoteUpdatedAt: 2000
        )
        XCTAssertEqual(tieMatchedOverOpen.status, .matched)
    }

    func testGzipWireRoundTripAndSizeLimit() throws {
        let signer = CardSigner(privateKey: Curve25519.Signing.PrivateKey())
        let card = try makeSignedCard(id: "c-wire", signer: signer)
        let relayCard = try XCTUnwrap(RelayCard(card: card))

        let wire = try RelayProtocol.encodeWire(.cards(RelayCards(boardId: "swannanoa-demo", cards: [relayCard])))
        XCTAssertLessThanOrEqual(wire.count, RelayProtocol.maxMessageBytes)
        // Gzip magic bytes 0x1F 0x8B
        XCTAssertEqual(wire[0], 0x1F)
        XCTAssertEqual(wire[1], 0x8B)

        let decoded = try RelayProtocol.decodeWire(wire)
        XCTAssertEqual(decoded, .cards(RelayCards(boardId: "swannanoa-demo", cards: [relayCard])))

        let oversized = Data(repeating: 0x41, count: RelayProtocol.maxMessageBytes + 1)
        XCTAssertThrowsError(try RelayProtocol.decodeWire(oversized)) { error in
            XCTAssertEqual(error as? RelayCodecError, .messageTooLarge)
        }
    }

    func testBoardHashIsDeterministicEightHexChars() {
        let h1 = RelayProtocol.boardHash("Swannanoa-Demo")
        let h2 = RelayProtocol.boardHash(" swannanoa-demo ")
        XCTAssertEqual(h1, h2)
        XCTAssertEqual(h1.count, 8)
        XCTAssertNotEqual(h1, RelayProtocol.boardHash("other-board"))
    }

    func testRelayCardDualSignatureVerificationAndLegacyHelloCompatibility() throws {
        let authorSigner = CardSigner(privateKey: Curve25519.Signing.PrivateKey())
        let sorterSigner = CardSigner(privateKey: Curve25519.Signing.PrivateKey())
        let cardId = "post-dual_0"
        let clientCreatedAt: Int64 = 1_732_440_000_000
        let modelVersion = "apple-foundation-models-system-language-model"

        let payload = SignedCardPayload(
            id: cardId,
            postId: "post-dual",
            rawText: "Need water on Elm Rd",
            kind: .need,
            category: .water,
            urgency: .high,
            summary: "Needs water on Elm Rd",
            peopleCount: nil,
            street: "Elm Rd",
            authorUid: "u-ana",
            authorName: "Ana",
            clientCreatedAt: clientCreatedAt
        )
        let (authorKey, authorSig) = try authorSigner.sign(payload)

        let attestation = SignedCardSortAttestation(
            id: cardId,
            postId: payload.postId,
            rawText: payload.rawText,
            kind: payload.kind,
            category: payload.category,
            urgency: payload.urgency,
            summary: payload.summary,
            peopleCount: payload.peopleCount,
            street: payload.street,
            authorKey: authorKey,
            modelVersion: modelVersion,
            clientCreatedAt: clientCreatedAt
        )
        let (sorterKey, sortSig) = try sorterSigner.signCardSortAttestation(attestation)

        let validDualCard = RelayCard(
            id: cardId,
            postId: payload.postId,
            rawText: payload.rawText,
            kind: payload.kind,
            category: payload.category,
            urgency: payload.urgency,
            summary: payload.summary,
            street: payload.street,
            modelVersion: modelVersion,
            authorUid: payload.authorUid,
            authorName: payload.authorName,
            clientCreatedAt: clientCreatedAt,
            authorKey: authorKey,
            sig: authorSig,
            sortedByName: "Ray's iPad",
            sortedByKey: sorterKey,
            sortedBySig: sortSig
        )
        XCTAssertTrue(validDualCard.verifySignature())

        let missingSortKeyCard = RelayCard(
            id: cardId,
            postId: payload.postId,
            rawText: payload.rawText,
            kind: payload.kind,
            category: payload.category,
            urgency: payload.urgency,
            summary: payload.summary,
            street: payload.street,
            modelVersion: modelVersion,
            authorUid: payload.authorUid,
            authorName: payload.authorName,
            clientCreatedAt: clientCreatedAt,
            authorKey: authorKey,
            sig: authorSig,
            sortedByName: "Ray's iPad",
            sortedByKey: nil,
            sortedBySig: sortSig
        )
        XCTAssertFalse(missingSortKeyCard.verifySignature())

        // Legacy RelayHello without canLendCompute decodes with default false
        let legacyHelloJSON = #"{"protocolVersion":1,"boardId":"swannanoa-demo","displayName":"Ray","devicePublicKey":"abc"}"#
        let decodedHello = try JSONDecoder().decode(RelayHello.self, from: Data(legacyHelloJSON.utf8))
        XCTAssertFalse(decodedHello.canLendCompute)
        XCTAssertNil(decodedHello.modelVersion)

        // SortRequest wire round trip
        let rawSig = try authorSigner.signRawNote(
            SignedRawNotePayload(
                boardId: "swannanoa-demo",
                postId: "post-dual",
                rawText: payload.rawText,
                authorUid: payload.authorUid,
                authorName: payload.authorName,
                clientCreatedAt: clientCreatedAt
            )
        )
        let req = RelaySortRequest(
            boardId: "swannanoa-demo",
            postId: "post-dual",
            rawText: payload.rawText,
            authorUid: payload.authorUid,
            authorName: payload.authorName,
            clientCreatedAt: clientCreatedAt,
            knownStreets: ["Elm Rd"],
            authorKey: rawSig.authorKey,
            rawNoteSig: rawSig.sig
        )
        let wire = try RelayProtocol.encodeWire(.sortRequest(req))
        XCTAssertEqual(try RelayProtocol.decodeWire(wire), .sortRequest(req))
    }

    func testCalibrationProfileAndQuorumCheckWireRoundTrip() throws {
        let patch = DistilledPatch(
            patternLabel: "Medical devices without power are critical",
            syntheticExampleInput: "Neighbor at 12 River Rd needs CPAP running tonight, power is out.",
            expectedKind: .need,
            expectedCategory: .medical,
            expectedUrgency: .critical,
            rationale: "Life-support or refrigerated medicine during multi-day outage is critical."
        )
        let profile = CalibrationProfileDoc(
            modelFamily: .appleFoundationModels,
            version: 2,
            targetAlpha: 0.05,
            threshold: 0.39,
            sampleCount: 24,
            isWarmStart: false,
            empiricalRisk: 0.02,
            onDeviceCoverage: 0.84,
            criticalRecall: 0.96,
            patches: [patch],
            updatedAtMs: 1_732_440_100_000,
            signerUid: "u-coord",
            signerKey: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
            sig: "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBA=="
        )
        let calMsg = RelayMessage.calibrationProfile(
            RelayCalibrationProfile(boardId: "swannanoa-demo", profile: profile)
        )
        let calWire = try RelayProtocol.encodeWire(calMsg)
        XCTAssertEqual(try RelayProtocol.decodeWire(calWire), calMsg)

        let quorumReq = RelayQuorumCheckRequest(
            boardId: "swannanoa-demo",
            cardId: "post-q_0",
            postId: "post-q",
            rawText: "Oxygen tank at 12 Elm Rd down to 2 hours",
            knownStreets: ["Elm Rd", "Oak St"],
            requesterModelFamily: .appleFoundationModels,
            requesterKey: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
            requestSig: "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBA=="
        )
        let reqWire = try RelayProtocol.encodeWire(.quorumCheckRequest(quorumReq))
        XCTAssertEqual(try RelayProtocol.decodeWire(reqWire), .quorumCheckRequest(quorumReq))

        let quorumRes = RelayQuorumCheckResponse(
            boardId: "swannanoa-demo",
            cardId: "post-q_0",
            postId: "post-q",
            rawTextHash: "abcdef0123456789",
            items: [
                RelayQuorumDraftItem(
                    kind: .need,
                    category: .medical,
                    urgency: .critical,
                    summary: "Oxygen tank down to 2 hours at 12 Elm Rd",
                    peopleCount: 1,
                    locationHint: "12 Elm Rd",
                    street: "Elm Rd",
                    quote: "Oxygen tank at 12 Elm Rd down to 2 hours"
                )
            ],
            responderModelFamily: .geminiNano,
            modelVersion: "gemini-nano",
            latencyMs: 640,
            responderUid: "u-peer",
            responderName: "Ana",
            responderKey: "CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC=",
            responseSig: "DDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDA=="
        )
        let resWire = try RelayProtocol.encodeWire(.quorumCheckResponse(quorumRes))
        XCTAssertEqual(try RelayProtocol.decodeWire(resWire), .quorumCheckResponse(quorumRes))

        // Verify legacy v1 RelayHello decodes with nil calibrationVersions
        let legacyHelloJSON = #"{"protocolVersion":1,"boardId":"swannanoa-demo","displayName":"Ray","devicePublicKey":"abc"}"#
        let decodedHello = try JSONDecoder().decode(RelayHello.self, from: Data(legacyHelloJSON.utf8))
        XCTAssertNil(decodedHello.calibrationVersions)
    }

    func testParseCardDocAndRemoteConfigAlphaClamping() {
        let legacyCard = BoardRepository.parseCardDoc(
            id: "legacy_0",
            data: [
                "postId": "legacy",
                "rawText": "Need water on Elm Rd",
                "kind": "need",
                "category": "water",
                "urgency": "high",
                "summary": "Needs water on Elm Rd",
                "status": "open",
                "aiSource": "on_device",
                "routeCode": "on_device_ready",
                "routeReason": "On-device ready",
                "authorUid": "u-ray",
                "authorName": "Ray",
                "clientCreatedAt": Int64(1_732_440_000_000)
            ],
            hasPendingWrites: false
        )
        XCTAssertNil(legacyCard.conformalScore)
        XCTAssertNil(legacyCard.conformalThreshold)
        XCTAssertFalse(legacyCard.needsSecondCheck)
        XCTAssertFalse(legacyCard.deferredFromOnDevice)
        XCTAssertNil(legacyCard.calibrationProfileVersion)
        XCTAssertNil(legacyCard.hazard)
        XCTAssertNil(legacyCard.deadline)
        XCTAssertNil(legacyCard.supplyCapability)

        let frontierCard = BoardRepository.parseCardDoc(
            id: "frontier_0",
            data: [
                "postId": "frontier",
                "rawText": "Bridge washed out on Elm Rd, oxygen tank has 2 hours left",
                "kind": "need",
                "category": "medical",
                "urgency": "critical",
                "summary": "Oxygen tank 2h left, Elm Rd bridge washed out",
                "status": "open",
                "aiSource": "cloud",
                "routeCode": "conformal_deferral",
                "routeReason": "Deferred by conformal risk bar",
                "authorUid": "u-ray",
                "authorName": "Ray",
                "clientCreatedAt": Int64(1_732_440_000_000),
                "conformalScore": 0.72,
                "conformalThreshold": 0.42,
                "needsSecondCheck": true,
                "deferredFromOnDevice": true,
                "calibrationProfileVersion": 4,
                "hazard": [
                    "blockage": "impassable_all",
                    "quote": "Bridge washed out on Elm Rd"
                ],
                "deadline": [
                    "hoursRemaining": 2.0,
                    "deadlineAtMs": Int64(1_732_447_200_000),
                    "resourceLabel": "oxygen tank",
                    "quote": "oxygen tank has 2 hours left"
                ],
                "supplyCapability": [
                    "item": "generator power",
                    "capacityCount": 3,
                    "quote": "can power 3 fridges"
                ]
            ],
            hasPendingWrites: false
        )
        XCTAssertEqual(frontierCard.routeCode, .conformalDeferral)
        XCTAssertEqual(frontierCard.conformalScore, 0.72)
        XCTAssertEqual(frontierCard.conformalThreshold, 0.42)
        XCTAssertTrue(frontierCard.needsSecondCheck)
        XCTAssertTrue(frontierCard.deferredFromOnDevice)
        XCTAssertEqual(frontierCard.calibrationProfileVersion, 4)
        XCTAssertEqual(frontierCard.hazard, CardHazard(blockage: .impassableAll, quote: "Bridge washed out on Elm Rd"))
        XCTAssertEqual(
            frontierCard.deadline,
            CardDeadline(
                hoursRemaining: 2.0,
                deadlineAtMs: 1_732_447_200_000,
                resourceLabel: "oxygen tank",
                quote: "oxygen tank has 2 hours left"
            )
        )
        XCTAssertEqual(
            frontierCard.supplyCapability,
            CardSupplyCapability(item: "generator power", capacityCount: 3, quote: "can power 3 fridges")
        )

        XCTAssertEqual(RemoteConfigService.clampConformalTargetAlpha("0.001"), 0.01)
        XCTAssertEqual(RemoteConfigService.clampConformalTargetAlpha("0.85"), 0.30)
        XCTAssertEqual(RemoteConfigService.clampConformalTargetAlpha("0.12"), 0.12)
        XCTAssertEqual(RemoteConfigService.clampConformalTargetAlpha("invalid"), 0.05)
    }
}
