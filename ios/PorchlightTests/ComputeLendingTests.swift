import CryptoKit
import XCTest
@testable import Porchlight

final class ComputeLendingTests: XCTestCase {
    private func makePost(
        id: String = "post-ana-1",
        rawText: String = "Ana on Elm Rd needs drinking water for 3 people",
        authorUid: String = "u-ana",
        authorName: String = "Ana",
        clientCreatedAt: Int64 = 1_732_440_000_000
    ) -> PostDoc {
        PostDoc(
            id: id,
            rawText: rawText,
            authorUid: authorUid,
            authorName: authorName,
            aiSource: .pending,
            routeCode: .offlineQueued,
            routeReason: "Offline — queued for cloud",
            fallbackReason: nil,
            latencyMs: nil,
            modelVersion: nil,
            cardCount: 0,
            claimedBy: nil,
            claimedAt: nil,
            clientCreatedAt: clientCreatedAt,
            createdAtMs: clientCreatedAt,
            hasPendingWrites: true
        )
    }

    func testEndToEndDualSignedComputeLendingHandshakeSucceeds() throws {
        let anaSigner = CardSigner(privateKey: Curve25519.Signing.PrivateKey())
        let raySigner = CardSigner(privateKey: Curve25519.Signing.PrivateKey())
        let post = makePost()
        let streets = ["Elm Rd", "Whitson Avenue"]

        let request = try ComputeLending.makeSignedRequest(
            boardId: "swannanoa-demo",
            post: post,
            knownStreets: streets,
            signer: anaSigner
        )

        let validation = ComputeLending.validateIncomingRequest(
            request,
            expectedBoardId: "swannanoa-demo",
            localOnDeviceAvailable: true,
            lendingEnabled: true
        )
        XCTAssertEqual(validation, .valid)

        let draft = StructuredCardDraft(
            kind: .need,
            category: .water,
            urgency: .high,
            summary: "Needs drinking water for 3 people on Elm Rd",
            peopleCount: 3,
            locationHint: "Elm Rd",
            street: "Elm Rd",
            quote: "needs drinking water for 3 people"
        )

        let response = try XCTUnwrap(
            try ComputeLending.buildSignedResponse(
                for: request,
                drafts: [draft],
                modelVersion: "apple-foundation-models-system-language-model",
                latencyMs: 1420,
                sorterUid: "u-ray",
                sorterName: "Ray's iPad",
                signer: raySigner
            )
        )

        let verified = ComputeLending.verifyResponse(
            response,
            against: post,
            boardId: "swannanoa-demo",
            authorKey: anaSigner.publicKeyBase64,
            knownStreets: streets
        )

        guard case let .accepted(items, sorterName, sorterKey, modelVersion, latencyMs) = verified else {
            return XCTFail("Expected accepted verification, got \(verified)")
        }
        XCTAssertEqual(items.count, 1)
        XCTAssertEqual(items[0].cardId, "post-ana-1_0")
        XCTAssertEqual(items[0].draft.kind, .need)
        XCTAssertEqual(items[0].draft.category, .water)
        XCTAssertEqual(items[0].draft.quote, "needs drinking water for 3 people")
        XCTAssertEqual(sorterName, "Ray's iPad")
        XCTAssertEqual(sorterKey, raySigner.publicKeyBase64)
        XCTAssertEqual(modelVersion, "apple-foundation-models-system-language-model")
        XCTAssertEqual(latencyMs, 1420)
    }

    func testIncomingRequestRejectsTamperingPolicyAndLimits() throws {
        let anaSigner = CardSigner(privateKey: Curve25519.Signing.PrivateKey())
        let post = makePost()
        let validRequest = try ComputeLending.makeSignedRequest(
            boardId: "swannanoa-demo",
            post: post,
            knownStreets: ["Elm Rd"],
            signer: anaSigner
        )

        let tamperedRequest = RelaySortRequest(
            boardId: validRequest.boardId,
            postId: validRequest.postId,
            rawText: "Tampered text on Elm Rd",
            authorUid: validRequest.authorUid,
            authorName: validRequest.authorName,
            clientCreatedAt: validRequest.clientCreatedAt,
            knownStreets: validRequest.knownStreets,
            authorKey: validRequest.authorKey,
            rawNoteSig: validRequest.rawNoteSig
        )
        XCTAssertEqual(
            ComputeLending.validateIncomingRequest(
                tamperedRequest,
                expectedBoardId: "swannanoa-demo",
                localOnDeviceAvailable: true,
                lendingEnabled: true
            ),
            .rejected(reason: "Invalid author signature on raw note")
        )

        XCTAssertEqual(
            ComputeLending.validateIncomingRequest(
                validRequest,
                expectedBoardId: "swannanoa-demo",
                localOnDeviceAvailable: true,
                lendingEnabled: false
            ),
            .rejected(reason: "Compute lending is disabled")
        )

        XCTAssertEqual(
            ComputeLending.validateIncomingRequest(
                validRequest,
                expectedBoardId: "swannanoa-demo",
                localOnDeviceAvailable: false,
                lendingEnabled: true
            ),
            .rejected(reason: "On-device model is not available on this device")
        )
    }

    func testBorrowerRejectsForgedCloudModelBadQuoteAndTamperedFields() throws {
        let anaSigner = CardSigner(privateKey: Curve25519.Signing.PrivateKey())
        let raySigner = CardSigner(privateKey: Curve25519.Signing.PrivateKey())
        let post = makePost()
        let streets = ["Elm Rd"]
        let request = try ComputeLending.makeSignedRequest(
            boardId: "swannanoa-demo",
            post: post,
            knownStreets: streets,
            signer: anaSigner
        )
        let draft = StructuredCardDraft(
            kind: .need,
            category: .water,
            urgency: .high,
            summary: "Needs drinking water",
            peopleCount: 3,
            locationHint: "Elm Rd",
            street: "Elm Rd",
            quote: "needs drinking water"
        )

        // Lender refuses to emit a cloud modelVersion as on-device
        XCTAssertNil(
            try ComputeLending.buildSignedResponse(
                for: request,
                drafts: [draft],
                modelVersion: "gemini-3.5-flash-lite",
                latencyMs: 900,
                sorterUid: "u-ray",
                sorterName: "Ray",
                signer: raySigner
            )
        )

        // Lender drops drafts with fabricated quotes
        let fabricatedDraft = StructuredCardDraft(
            kind: .need,
            category: .water,
            urgency: .critical,
            summary: "Needs drinking water",
            quote: "paraphrased quote not in raw text"
        )
        XCTAssertNil(
            try ComputeLending.buildSignedResponse(
                for: request,
                drafts: [fabricatedDraft],
                modelVersion: "apple-foundation-models-system-language-model",
                latencyMs: 900,
                sorterUid: "u-ray",
                sorterName: "Ray",
                signer: raySigner
            )
        )

        let validResponse = try XCTUnwrap(
            try ComputeLending.buildSignedResponse(
                for: request,
                drafts: [draft],
                modelVersion: "apple-foundation-models-system-language-model",
                latencyMs: 900,
                sorterUid: "u-ray",
                sorterName: "Ray",
                signer: raySigner
            )
        )

        // 1. Tamper urgency on the signed item -> attestation signature fails
        let tamperedItem = RelaySortItem(
            kind: validResponse.items[0].kind,
            category: validResponse.items[0].category,
            urgency: .critical,
            summary: validResponse.items[0].summary,
            peopleCount: validResponse.items[0].peopleCount,
            locationHint: validResponse.items[0].locationHint,
            street: validResponse.items[0].street,
            quote: validResponse.items[0].quote,
            cardSortSig: validResponse.items[0].cardSortSig
        )
        let tamperedSummaryResp = RelaySortResponse(
            boardId: validResponse.boardId,
            postId: validResponse.postId,
            rawTextHash: validResponse.rawTextHash,
            items: [tamperedItem],
            modelVersion: validResponse.modelVersion,
            latencyMs: validResponse.latencyMs,
            sorterUid: validResponse.sorterUid,
            sorterName: validResponse.sorterName,
            sorterKey: validResponse.sorterKey,
            receiptSig: validResponse.receiptSig
        )
        XCTAssertEqual(
            ComputeLending.verifyResponse(
                tamperedSummaryResp,
                against: post,
                boardId: "swannanoa-demo",
                authorKey: anaSigner.publicKeyBase64,
                knownStreets: streets
            ),
            .rejected(reason: "Invalid card attestation signature")
        )

        // 2. Wrong rawTextHash -> rejected
        let wrongHashResp = RelaySortResponse(
            boardId: validResponse.boardId,
            postId: validResponse.postId,
            rawTextHash: "0000",
            items: validResponse.items,
            modelVersion: validResponse.modelVersion,
            latencyMs: validResponse.latencyMs,
            sorterUid: validResponse.sorterUid,
            sorterName: validResponse.sorterName,
            sorterKey: validResponse.sorterKey,
            receiptSig: validResponse.receiptSig
        )
        XCTAssertEqual(
            ComputeLending.verifyResponse(
                wrongHashResp,
                against: post,
                boardId: "swannanoa-demo",
                authorKey: anaSigner.publicKeyBase64,
                knownStreets: streets
            ),
            .rejected(reason: "Sort response text hash mismatch")
        )

        // 3. Replayed against a different authorKey -> rejected
        let otherSigner = CardSigner(privateKey: Curve25519.Signing.PrivateKey())
        XCTAssertEqual(
            ComputeLending.verifyResponse(
                validResponse,
                against: post,
                boardId: "swannanoa-demo",
                authorKey: otherSigner.publicKeyBase64,
                knownStreets: streets
            ),
            .rejected(reason: "Invalid card attestation signature")
        )
    }
}
