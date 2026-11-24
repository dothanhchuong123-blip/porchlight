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
}
