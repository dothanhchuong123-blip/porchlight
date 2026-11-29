import CryptoKit
import Foundation
import XCTest
@testable import Porchlight

final class PorchCodecTests: XCTestCase {
    private struct VectorFile: Decodable {
        struct DictCase: Decodable {
            let text: String
            let compressedHex: String
        }
        struct PorchDictContainer: Decodable {
            let entries: [String]
            let cases: [DictCase]
        }
        struct CrcCase: Decodable {
            let inputHex: String
            let crc16Hex: String
        }
        struct CrcContainer: Decodable {
            let cases: [CrcCase]
        }
        struct StreetEntry: Decodable {
            let index: Int
            let name: String
            let normalizedKey: String
        }
        struct StreetContainer: Decodable {
            let rawStreets: [String]
            let expectedEntries: [StreetEntry]
        }
        struct HouseNumberCase: Decodable {
            let locationHint: String?
            let expectedNumber: Int?
        }
        struct CompactCardFixture: Decodable {
            struct HazardObj: Decodable { let blockage: CardHazardBlockage }
            struct DeadlineObj: Decodable { let hoursRemaining: Double }
            let id: String
            let kind: CardKind
            let category: CardCategory
            let urgency: CardUrgency
            let status: CardStatus
            let aiSource: AiSource
            let relayHops: Int
            let street: String?
            let locationHint: String?
            let peopleCount: Int?
            let clientCreatedAt: Int64
            let summary: String
            let authorName: String
            let hazard: HazardObj?
            let deadline: DeadlineObj?
            let needsSecondCheck: Bool
        }
        struct CompactCardsPacket: Decodable {
            let cards: [CompactCardFixture]
            let compactCardHexes: [String]
            let packetHex: String
        }
        struct CalibrationPacket: Decodable {
            let profile: CalibrationProfileDoc
            let canonicalCalString: String
            let packetHex: String
        }
        struct SortRequestPacket: Decodable {
            let request: RelaySortRequest
            let canonicalRawNoteJSON: String
            let packetHex: String
        }
        struct SortResponsePacket: Decodable {
            let response: RelaySortResponse
            let packetHex: String
        }
        struct FullRelayBundlePacket: Decodable {
            let cards: [RelayCard]
            let packetHex: String
        }
        struct WirePacketsContainer: Decodable {
            let boardId: String
            let boardHash4Hex: String
            let knownStreets: [String]
            let authorSeedHex: String
            let authorPubKeyBase64: String
            let sorterSeedHex: String
            let sorterPubKeyBase64: String
            let compactCardsPacket: CompactCardsPacket
            let calibrationProfilePacket: CalibrationPacket
            let sortRequestPacket: SortRequestPacket
            let sortResponsePacket: SortResponsePacket
            let fullRelayBundlePacket: FullRelayBundlePacket
        }

        let porchDict: PorchDictContainer
        let crc16: CrcContainer
        let streetDict: StreetContainer
        let houseNumbers: [HouseNumberCase]
        let wirePackets: WirePacketsContainer
    }

    private func loadVectors() throws -> VectorFile {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .appendingPathComponent("shared-vectors/zero-radio-vectors.json")
        return try JSONDecoder().decode(VectorFile.self, from: Data(contentsOf: url))
    }

    private func dataFromHex(_ hex: String) throws -> Data {
        var out = Data()
        var idx = hex.startIndex
        while idx < hex.endIndex {
            let next = hex.index(idx, offsetBy: 2)
            out.append(try XCTUnwrap(UInt8(hex[idx..<next], radix: 16)))
            idx = next
        }
        return out
    }

    private func hexString(_ data: Data) -> String {
        data.map { String(format: "%02x", $0) }.joined()
    }

    func testMatchesDictionaryCRC16StreetDictAndHouseNumbers() throws {
        let v = try loadVectors()
        XCTAssertEqual(PorchCodec.dictV1, v.porchDict.entries)

        for c in v.porchDict.cases {
            let comp = PorchCodec.compressDisasterText(c.text)
            XCTAssertEqual(hexString(comp), c.compressedHex)
            XCTAssertEqual(try PorchCodec.decompressDisasterText(comp), c.text)
        }

        for c in v.crc16.cases {
            let crc = PorchCodec.crc16CcittFalse(try dataFromHex(c.inputHex))
            XCTAssertEqual(String(format: "%04x", crc), c.crc16Hex)
        }

        let sdict = PorchCodec.buildStreetDictionary(v.streetDict.rawStreets)
        XCTAssertEqual(sdict.entries.count, v.streetDict.expectedEntries.count)
        for (actual, expected) in zip(sdict.entries, v.streetDict.expectedEntries) {
            XCTAssertEqual(actual.index, expected.index)
            XCTAssertEqual(actual.name, expected.name)
            XCTAssertEqual(actual.normalizedKey, expected.normalizedKey)
        }

        for h in v.houseNumbers {
            XCTAssertEqual(PorchCodec.extractHouseNumber(h.locationHint), h.expectedNumber)
        }
    }

    func testMatchesAllFiveWirePacketTypesByteForByteAndTamperChecks() throws {
        let v = try loadVectors()
        let wp = v.wirePackets
        let streetDict = PorchCodec.buildStreetDictionary(wp.knownStreets)
        let authorKey = try Curve25519.Signing.PrivateKey(rawRepresentation: try dataFromHex(wp.authorSeedHex))
        let sorterKey = try Curve25519.Signing.PrivateKey(rawRepresentation: try dataFromHex(wp.sorterSeedHex))

        XCTAssertEqual(authorKey.publicKey.rawRepresentation.base64EncodedString(), wp.authorPubKeyBase64)
        XCTAssertEqual(sorterKey.publicKey.rawRepresentation.base64EncodedString(), wp.sorterPubKeyBase64)
        XCTAssertEqual(hexString(PorchCodec.computeBoardHash4(wp.boardId)), wp.boardHash4Hex)

        // 0x01 Compact cards
        let compactInputs = wp.compactCardsPacket.cards.map { c in
            CompactCardInput(
                id: c.id,
                kind: c.kind,
                category: c.category,
                urgency: c.urgency,
                status: c.status,
                aiSource: c.aiSource,
                relayHops: c.relayHops,
                street: c.street,
                locationHint: c.locationHint,
                peopleCount: c.peopleCount,
                clientCreatedAt: c.clientCreatedAt,
                summary: c.summary,
                authorName: c.authorName,
                hazardBlockage: c.hazard?.blockage,
                deadlineHoursRemaining: c.deadline?.hoursRemaining,
                needsSecondCheck: c.needsSecondCheck
            )
        }

        for (idx, input) in compactInputs.enumerated() {
            let encoded = PorchCodec.encodeCompactCard(input, streetDict: streetDict)
            XCTAssertEqual(hexString(encoded), wp.compactCardsPacket.compactCardHexes[idx])
        }

        let compactPacket = try PorchCodec.encodeWirePacket(
            boardId: wp.boardId,
            streetDict: streetDict,
            privateKey: authorKey,
            body: .compactCards(compactInputs)
        )
        // CryptoKit uses hedged Ed25519 signatures (non-deterministic last 64B); header + payload + CRC16 + pubkey match byte-for-byte.
        let compactRef = try dataFromHex(wp.compactCardsPacket.packetHex)
        XCTAssertEqual(compactPacket.count, compactRef.count)
        XCTAssertEqual(compactPacket.prefix(compactPacket.count - 64), compactRef.prefix(compactRef.count - 64))

        // Verify cross-platform decode of the WebCrypto-signed golden vector AND fresh CryptoKit packet
        for candidate in [compactRef, compactPacket] {
            let decodedCompact = try PorchCodec.decodeWirePacket(candidate, expectedBoardId: wp.boardId, streetDict: streetDict)
            guard case let .compactCards(decodedCards) = decodedCompact.body else {
                return XCTFail("Expected compactCards")
            }
            XCTAssertEqual(decodedCards.count, 3)
            let importedCard = PorchCodec.compactCardToCardDoc(
                decodedCards[0],
                carrier: .sound,
                senderPubKeyBase64: decodedCompact.senderPubKeyBase64,
                signatureBase64: decodedCompact.signatureBase64,
                receivedAtMs: 1_767_250_000_000
            )
            XCTAssertTrue(importedCard.rawText.hasPrefix("[Synced via zero-radio packet] "))
            XCTAssertEqual(importedCard.routeReason, "Carried via sound")
            XCTAssertTrue(importedCard.needsSecondCheck)

            // The packet signature was checked on arrival; the card detail must not
            // re-check it as a per-card signature and report a false mismatch.
            let status = CardSigner.verifyCardSignatures(importedCard)
            XCTAssertFalse(status.hasFailure)
            XCTAssertEqual(status.author, .none)
            XCTAssertEqual(status.summary, "Carried as a signed packet, checked by the phone that received it")
        }

        // 0x02 Calibration Profile
        let calProfile = wp.calibrationProfilePacket.profile
        XCTAssertEqual(PorchCodec.canonicalCalibrationSignableString(for: calProfile), wp.calibrationProfilePacket.canonicalCalString)
        let calPacket = try PorchCodec.encodeWirePacket(
            boardId: wp.boardId,
            streetDict: streetDict,
            privateKey: authorKey,
            body: .calibrationProfile(calProfile)
        )
        let calRef = try dataFromHex(wp.calibrationProfilePacket.packetHex)
        XCTAssertEqual(calPacket.count, calRef.count)
        XCTAssertEqual(calPacket.prefix(calPacket.count - 64), calRef.prefix(calRef.count - 64))
        for candidate in [calRef, calPacket] {
            let decodedCal = try PorchCodec.decodeWirePacket(candidate, expectedBoardId: wp.boardId, streetDict: streetDict)
            guard case let .calibrationProfile(parsedCal) = decodedCal.body else {
                return XCTFail("Expected calibrationProfile")
            }
            XCTAssertEqual(parsedCal, calProfile)
        }

        // 0x03 SORT_REQUEST
        let reqPacket = try PorchCodec.encodeWirePacket(
            boardId: wp.boardId,
            streetDict: streetDict,
            privateKey: authorKey,
            body: .sortRequest(wp.sortRequestPacket.request)
        )
        let reqRef = try dataFromHex(wp.sortRequestPacket.packetHex)
        XCTAssertEqual(reqPacket.count, reqRef.count)
        XCTAssertEqual(reqPacket.prefix(reqPacket.count - 64), reqRef.prefix(reqRef.count - 64))
        _ = try PorchCodec.decodeWirePacket(reqRef, expectedBoardId: wp.boardId, streetDict: streetDict)

        // 0x04 SORT_RESPONSE
        let respPacket = try PorchCodec.encodeWirePacket(
            boardId: wp.boardId,
            streetDict: streetDict,
            privateKey: sorterKey,
            body: .sortResponse(wp.sortResponsePacket.response)
        )
        let respRef = try dataFromHex(wp.sortResponsePacket.packetHex)
        XCTAssertEqual(respPacket.count, respRef.count)
        XCTAssertEqual(respPacket.prefix(respPacket.count - 64), respRef.prefix(respRef.count - 64))
        _ = try PorchCodec.decodeWirePacket(respRef, expectedBoardId: wp.boardId, streetDict: streetDict)

        // 0x05 FULL_RELAY_BUNDLE
        let fullPacket = try PorchCodec.encodeWirePacket(
            boardId: wp.boardId,
            streetDict: streetDict,
            privateKey: authorKey,
            body: .fullRelayBundle(wp.fullRelayBundlePacket.cards, gzip: false)
        )
        let fullRef = try dataFromHex(wp.fullRelayBundlePacket.packetHex)
        XCTAssertEqual(fullPacket.count, fullRef.count)
        XCTAssertEqual(fullPacket.prefix(fullPacket.count - 64), fullRef.prefix(fullRef.count - 64))
        for candidate in [fullRef, fullPacket] {
            let decodedFull = try PorchCodec.decodeWirePacket(candidate, expectedBoardId: wp.boardId, streetDict: streetDict)
            guard case let .fullRelayBundle(parsedRelayCards) = decodedFull.body else {
                return XCTFail("Expected fullRelayBundle")
            }
            XCTAssertEqual(parsedRelayCards, wp.fullRelayBundlePacket.cards)
        }

        // Tamper checks
        XCTAssertThrowsError(try PorchCodec.decodeWirePacket(calPacket, expectedBoardId: "other-board", streetDict: streetDict))
        var badCrc = [UInt8](calPacket)
        badCrc[20] ^= 0x01
        XCTAssertThrowsError(try PorchCodec.decodeWirePacket(Data(badCrc), expectedBoardId: wp.boardId, streetDict: streetDict))

        var badSig = [UInt8](calPacket)
        badSig[badSig.count - 1] ^= 0x80
        XCTAssertThrowsError(try PorchCodec.decodeWirePacket(Data(badSig), expectedBoardId: wp.boardId, streetDict: streetDict))
    }

    func testCrossPlatformComputeLendingRoundTripWithComputeLendingAndValidator() throws {
        let v = try loadVectors()
        let wp = v.wirePackets
        let streetDict = PorchCodec.buildStreetDictionary(wp.knownStreets)

        // Decode TypeScript-signed 0x03 SORT_REQUEST in Swift
        let reqData = try dataFromHex(wp.sortRequestPacket.packetHex)
        let decodedReqPacket = try PorchCodec.decodeWirePacket(reqData, expectedBoardId: wp.boardId, streetDict: streetDict)
        guard case let .sortRequest(req) = decodedReqPacket.body else {
            return XCTFail("Expected sortRequest")
        }

        XCTAssertEqual(
            ComputeLending.validateIncomingRequest(
                req,
                expectedBoardId: wp.boardId,
                localOnDeviceAvailable: true,
                lendingEnabled: true
            ),
            .valid
        )

        // 1. Decode TypeScript-signed 0x04 SORT_RESPONSE (from Chrome Gemini Nano) and verify its Ed25519
        //    receipt + card sort attestation + verbatim quote directly (Wave 2 updates NoteStructurer.aiSource for "gemini-nano").
        let respData = try dataFromHex(wp.sortResponsePacket.packetHex)
        let decodedRespPacket = try PorchCodec.decodeWirePacket(respData, expectedBoardId: wp.boardId, streetDict: streetDict)
        guard case let .sortResponse(tsResp) = decodedRespPacket.body else {
            return XCTFail("Expected sortResponse")
        }
        XCTAssertEqual(tsResp.modelVersion, "gemini-nano")
        XCTAssertEqual(tsResp.rawTextHash, CardSigner.sha256Hex(req.rawText))
        XCTAssertNotNil(Validator.verifyQuote(tsResp.items[0].quote, rawText: req.rawText))
        let tsReceipt = SignedSortReceiptPayload(
            boardId: tsResp.boardId,
            postId: tsResp.postId,
            rawTextHash: tsResp.rawTextHash,
            modelVersion: tsResp.modelVersion,
            latencyMs: tsResp.latencyMs,
            sorterUid: tsResp.sorterUid,
            sorterName: tsResp.sorterName,
            itemSigs: tsResp.items.map(\.cardSortSig)
        )
        XCTAssertTrue(CardSigner.verifySortReceipt(tsReceipt, sorterKeyBase64: tsResp.sorterKey, sigBase64: tsResp.receiptSig))
        let tsAttestation = SignedCardSortAttestation(
            id: "\(req.postId)_0",
            postId: req.postId,
            rawText: req.rawText,
            kind: tsResp.items[0].kind,
            category: tsResp.items[0].category,
            urgency: tsResp.items[0].urgency,
            summary: tsResp.items[0].summary,
            peopleCount: tsResp.items[0].peopleCount,
            street: tsResp.items[0].street,
            authorKey: req.authorKey,
            modelVersion: tsResp.modelVersion,
            clientCreatedAt: req.clientCreatedAt
        )
        XCTAssertTrue(CardSigner.verifyCardSortAttestation(tsAttestation, sorterKeyBase64: tsResp.sorterKey, sigBase64: tsResp.items[0].cardSortSig))

        // 2. Full Swift ComputeLending.buildSignedResponse -> 0x04 wire packet -> ComputeLending.verifyResponse round-trip
        let sorterKey = try Curve25519.Signing.PrivateKey(rawRepresentation: try dataFromHex(wp.sorterSeedHex))
        let swiftDraft = StructuredCardDraft(
            kind: .need,
            category: .water,
            urgency: .high,
            summary: "Needs drinking water for 3 people on Elm Road",
            peopleCount: 3,
            locationHint: "14 Elm Road",
            street: "Elm Road",
            quote: "Need drinking water for 3 people"
        )
        let swiftResp = try XCTUnwrap(
            try ComputeLending.buildSignedResponse(
                for: req,
                drafts: [swiftDraft],
                modelVersion: "apple-foundation-models-system-language-model",
                latencyMs: 640,
                sorterUid: "u-ipad",
                sorterName: "Neighbor iPad",
                signer: CardSigner(privateKey: sorterKey)
            )
        )
        let swiftRespWire = try PorchCodec.encodeWirePacket(
            boardId: wp.boardId,
            streetDict: streetDict,
            privateKey: sorterKey,
            body: .sortResponse(swiftResp)
        )
        let decodedSwiftRespPacket = try PorchCodec.decodeWirePacket(swiftRespWire, expectedBoardId: wp.boardId, streetDict: streetDict)
        guard case let .sortResponse(roundTripResp) = decodedSwiftRespPacket.body else {
            return XCTFail("Expected sortResponse")
        }

        let post = PostDoc(
            id: req.postId,
            rawText: req.rawText,
            authorUid: req.authorUid,
            authorName: req.authorName,
            aiSource: .pending,
            routeCode: .offlineQueued,
            routeReason: "Offline",
            fallbackReason: nil,
            latencyMs: nil,
            modelVersion: nil,
            cardCount: 0,
            claimedBy: nil,
            claimedAt: nil,
            clientCreatedAt: req.clientCreatedAt,
            createdAtMs: req.clientCreatedAt,
            hasPendingWrites: true
        )

        let verified = ComputeLending.verifyResponse(
            roundTripResp,
            against: post,
            boardId: wp.boardId,
            authorKey: req.authorKey,
            knownStreets: wp.knownStreets
        )
        guard case let .accepted(items, sorterName, _, modelVersion, latencyMs) = verified else {
            return XCTFail("Expected accepted cross-platform response, got \(verified)")
        }
        XCTAssertEqual(items.count, 1)
        XCTAssertEqual(sorterName, "Neighbor iPad")
        XCTAssertEqual(modelVersion, "apple-foundation-models-system-language-model")
        XCTAssertEqual(latencyMs, 640)
        XCTAssertNotNil(Validator.verifyQuote(items[0].draft.quote, rawText: post.rawText))
    }

    func testSingleCardSelectionAndPacketVsUrgentCarryBatch() throws {
        let nowMs: Int64 = 1_767_260_000_000
        let normalChosen = CardDoc(
            id: "card-normal-chosen",
            postId: "post-1",
            rawText: "Have extra bottled water at 204 Whitson Ave.",
            kind: .offer,
            category: .water,
            urgency: .normal,
            summary: "Bottled water available at 204 Whitson Ave",
            locationHint: "204 Whitson Ave",
            street: "Whitson Ave",
            authorUid: "u-maya",
            authorName: "Maya",
            clientCreatedAt: nowMs
        )
        let criticalCard = CardDoc(
            id: "card-critical",
            postId: "post-2",
            rawText: "Oxygen battery low at 112 Whitson Ave.",
            kind: .need,
            category: .medical,
            urgency: .critical,
            summary: "Oxygen battery low at 112 Whitson Ave",
            locationHint: "112 Whitson Ave",
            street: "Whitson Ave",
            authorUid: "u-elena",
            authorName: "Elena",
            clientCreatedAt: nowMs
        )
        let highCard = CardDoc(
            id: "card-high",
            postId: "post-3",
            rawText: "Bridge washed out on Asheville Rd.",
            kind: .info,
            category: .transport,
            urgency: .high,
            summary: "Bridge washed out on Asheville Rd",
            street: "Asheville Rd",
            authorUid: "u-sam",
            authorName: "Sam",
            clientCreatedAt: nowMs,
            hazard: CardHazard(blockage: .impassableAll, quote: "washed out")
        )
        let boardCards = [normalChosen, criticalCard, highCard]

        // Carry -> By sound urgent batch still selects all urgent notices and excludes normal-only card.
        let urgentBatch = CarryPacketSelection.selectCards(from: boardCards, scope: .urgent)
        XCTAssertEqual(urgentBatch.map(\.id), ["card-critical", "card-high"])

        // Single-card send packs ONLY the chosen card, even when its urgency is normal.
        let streetDict = PorchCodec.buildStreetDictionary(["Whitson Ave", "Asheville Rd"])
        let signingKey = Curve25519.Signing.PrivateKey()
        let packed = try XCTUnwrap(
            try CarryPacketSelection.encodeCompactCardsPacket(
                cards: boardCards,
                scope: .urgent,
                singleCard: normalChosen,
                boardId: "swannanoa-demo",
                streetDict: streetDict,
                privateKey: signingKey
            )
        )
        XCTAssertEqual(packed.cards.map(\.id), ["card-normal-chosen"])

        let decoded = try PorchCodec.decodeWirePacket(
            packed.data,
            expectedBoardId: "swannanoa-demo",
            streetDict: streetDict
        )
        guard case let .compactCards(decodedCards) = decoded.body else {
            return XCTFail("Expected compactCards")
        }
        XCTAssertEqual(decodedCards.count, 1)
        XCTAssertEqual(decodedCards[0].summary, normalChosen.summary)
        XCTAssertEqual(decodedCards[0].street, "Whitson Ave")
        XCTAssertEqual(decodedCards[0].houseNumber, 204)

        let estSec = AcousticModemDSP.estimateDurationSec(packetLen: packed.data.count, profile: .roomFast)
        XCTAssertGreaterThan(estSec, 0.5)
        XCTAssertLessThan(estSec, 8.0)
    }
}
