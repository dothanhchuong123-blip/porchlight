import CryptoKit
import XCTest
@testable import Porchlight

final class CardSignerTests: XCTestCase {
    func testCanonicalJSONIsDeterministicAndIncludesExplicitNulls() throws {
        let payload = SignedCardPayload(
            id: "post-1_0",
            postId: "post-1",
            rawText: "Need water at 14/16 \"Elm\"\nLine 2",
            kind: .need,
            category: .water,
            urgency: .critical,
            summary: "Needs water on Elm",
            peopleCount: nil,
            street: nil,
            authorUid: "u-ray",
            authorName: "Ray",
            clientCreatedAt: 1_732_440_000_000
        )

        let json1 = try XCTUnwrap(String(data: CardSigner.canonicalJSON(for: payload), encoding: .utf8))
        let json2 = try XCTUnwrap(String(data: CardSigner.canonicalJSON(for: payload), encoding: .utf8))
        XCTAssertEqual(json1, json2)

        let expected = #"{"authorName":"Ray","authorUid":"u-ray","category":"water","clientCreatedAt":1732440000000,"id":"post-1_0","kind":"need","peopleCount":null,"postId":"post-1","rawText":"Need water at 14/16 \"Elm\"\nLine 2","street":null,"summary":"Needs water on Elm","urgency":"critical"}"#
        XCTAssertEqual(json1, expected)
    }

    func testSignAndVerifyPassAndTamperedByteFails() throws {
        let key = Curve25519.Signing.PrivateKey()
        let signer = CardSigner(privateKey: key)

        let payload = SignedCardPayload(
            id: "post-ray_0",
            postId: "post-ray",
            rawText: "Ray on Elm Rd, insulin needs a fridge, power out 3 days",
            kind: .need,
            category: .medical,
            urgency: .critical,
            summary: "Insulin needs refrigeration, power out 3 days",
            peopleCount: 1,
            street: "Elm Rd",
            authorUid: "u-ray",
            authorName: "Ray",
            clientCreatedAt: 1_732_440_000_000
        )

        let (authorKey, sig) = try signer.sign(payload)
        XCTAssertTrue(CardSigner.verify(payload, authorKeyBase64: authorKey, sigBase64: sig))

        // Tamper one character of summary
        let tamperedSummary = SignedCardPayload(
            id: payload.id,
            postId: payload.postId,
            rawText: payload.rawText,
            kind: payload.kind,
            category: payload.category,
            urgency: payload.urgency,
            summary: "Insulin needs refrigeration, power out 4 days",
            peopleCount: payload.peopleCount,
            street: payload.street,
            authorUid: payload.authorUid,
            authorName: payload.authorName,
            clientCreatedAt: payload.clientCreatedAt
        )
        XCTAssertFalse(CardSigner.verify(tamperedSummary, authorKeyBase64: authorKey, sigBase64: sig))

        // Tamper one byte of base64 signature
        var sigBytes = try XCTUnwrap(Data(base64Encoded: sig))
        sigBytes[0] ^= 0x01
        XCTAssertFalse(
            CardSigner.verify(
                payload,
                authorKeyBase64: authorKey,
                sigBase64: sigBytes.base64EncodedString()
            )
        )
    }

    func testRelayMetadataRemainsOutsideSignature() throws {
        let key = Curve25519.Signing.PrivateKey()
        let signer = CardSigner(privateKey: key)
        let payload = SignedCardPayload(
            id: "post-2_0",
            postId: "post-2",
            rawText: "Generator at 14 Elm",
            kind: .offer,
            category: .power,
            urgency: .normal,
            summary: "Generator available",
            peopleCount: nil,
            street: "Elm Rd",
            authorUid: "u-ana",
            authorName: "Ana",
            clientCreatedAt: 1_732_440_100_000
        )
        let (authorKey, sig) = try signer.sign(payload)

        let relayed = RelayCard(
            id: payload.id,
            postId: payload.postId,
            rawText: payload.rawText,
            kind: payload.kind,
            category: payload.category,
            urgency: payload.urgency,
            summary: payload.summary,
            peopleCount: payload.peopleCount,
            locationHint: "14 Elm",
            street: payload.street,
            status: .matched,
            statusUpdatedAt: 1_732_440_200_000,
            aiSource: .onDevice,
            routeCode: .onDeviceReady,
            routeReason: "On-device model ready",
            authorUid: payload.authorUid,
            authorName: payload.authorName,
            clientCreatedAt: payload.clientCreatedAt,
            authorKey: authorKey,
            sig: sig,
            relayedBy: "u-bob",
            relayedByName: "Bob",
            relayHops: 2
        )

        XCTAssertTrue(relayed.verifySignature())
        XCTAssertTrue(relayed.isWithinHopLimit())

        let overHop = RelayCard(
            id: payload.id,
            postId: payload.postId,
            rawText: payload.rawText,
            kind: payload.kind,
            category: payload.category,
            urgency: payload.urgency,
            summary: payload.summary,
            authorUid: payload.authorUid,
            authorName: payload.authorName,
            clientCreatedAt: payload.clientCreatedAt,
            authorKey: authorKey,
            sig: sig,
            relayHops: RelayProtocol.maxRelayHops
        )
        XCTAssertFalse(overHop.isWithinHopLimit())
    }

    func testCrossPlatformDeterministicDualSignatureVector() throws {
        let authorSeed = Data((0..<32).map { UInt8($0 + 1) })
        let sorterSeed = Data((0..<32).map { UInt8($0 + 33) })
        let authorSigner = CardSigner(privateKey: try Curve25519.Signing.PrivateKey(rawRepresentation: authorSeed))
        let sorterSigner = CardSigner(privateKey: try Curve25519.Signing.PrivateKey(rawRepresentation: sorterSeed))

        let payload = SignedCardPayload(
            id: "post-ana_0",
            postId: "post-ana",
            rawText: "Need insulin fridge for 2 people at 14 Elm Rd",
            kind: .need,
            category: .medical,
            urgency: .critical,
            summary: "Needs insulin refrigeration for 2 people",
            peopleCount: 2,
            street: "Elm Rd",
            authorUid: "u-ana",
            authorName: "Ana",
            clientCreatedAt: 1_732_440_000_000
        )
        let (authorKey, freshAuthorSig) = try authorSigner.sign(payload)
        XCTAssertEqual(authorKey, "ebVWLo/mVPlAeLES6KmLp5AfhTrmlb7X4OORC60ElmQ=")
        let fixedAuthorSig = "zdpjWJrxD/zX42/AmOJjX2mRhTEGaBpxdXLjUv/wIS07KhFEkgEyhGe1mmQ5q6e+UxE3VvcBR6Hz+KmlGFp+Bg=="

        let attestation = SignedCardSortAttestation(
            id: payload.id,
            postId: payload.postId,
            rawText: payload.rawText,
            kind: payload.kind,
            category: payload.category,
            urgency: payload.urgency,
            summary: payload.summary,
            peopleCount: payload.peopleCount,
            street: payload.street,
            authorKey: authorKey,
            modelVersion: "apple-foundation-models-system-language-model",
            clientCreatedAt: payload.clientCreatedAt
        )
        let (sorterKey, freshSortSig) = try sorterSigner.signCardSortAttestation(attestation)
        XCTAssertEqual(sorterKey, "5/FioQvsVZr+oZXk3OhLaVaNXSywlj60RsBoXisX8vA=")
        let fixedSortSig = "iDFuvchwIBlOo04EaF1pcG5l911dai2hxrgJ3pERPOzqaWCYgUsE5U6xBOaSUnH3kuZKO8E/QrRClscSwPtPBg=="

        // Verify both the shared cross-platform test vector (also verified in WebCrypto) and fresh signatures.
        XCTAssertTrue(CardSigner.verify(payload, authorKeyBase64: authorKey, sigBase64: fixedAuthorSig))
        XCTAssertTrue(CardSigner.verify(payload, authorKeyBase64: authorKey, sigBase64: freshAuthorSig))
        XCTAssertTrue(CardSigner.verifyCardSortAttestation(attestation, sorterKeyBase64: sorterKey, sigBase64: fixedSortSig))
        XCTAssertTrue(CardSigner.verifyCardSortAttestation(attestation, sorterKeyBase64: sorterKey, sigBase64: freshSortSig))
    }
}
