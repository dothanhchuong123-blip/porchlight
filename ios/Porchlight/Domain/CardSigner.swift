import CryptoKit
import Foundation
import os
import Security

struct SignedCardPayload: Equatable, Sendable {
    let id: String
    let postId: String
    let rawText: String
    let kind: CardKind
    let category: CardCategory
    let urgency: CardUrgency
    let summary: String
    let peopleCount: Int?
    let street: String?
    let authorUid: String
    let authorName: String
    let clientCreatedAt: Int64

    init(
        id: String,
        postId: String,
        rawText: String,
        kind: CardKind,
        category: CardCategory,
        urgency: CardUrgency,
        summary: String,
        peopleCount: Int?,
        street: String?,
        authorUid: String,
        authorName: String,
        clientCreatedAt: Int64
    ) {
        self.id = id
        self.postId = postId
        self.rawText = rawText
        self.kind = kind
        self.category = category
        self.urgency = urgency
        self.summary = summary
        self.peopleCount = peopleCount
        self.street = street
        self.authorUid = authorUid
        self.authorName = authorName
        self.clientCreatedAt = clientCreatedAt
    }

    init(card: CardDoc) {
        self.init(
            id: card.id,
            postId: card.postId,
            rawText: card.rawText,
            kind: card.kind,
            category: card.category,
            urgency: card.urgency,
            summary: card.summary,
            peopleCount: card.peopleCount,
            street: card.street,
            authorUid: card.authorUid,
            authorName: card.authorName,
            clientCreatedAt: card.clientCreatedAt
        )
    }

    init(relayCard: RelayCard) {
        self.init(
            id: relayCard.id,
            postId: relayCard.postId,
            rawText: relayCard.rawText,
            kind: relayCard.kind,
            category: relayCard.category,
            urgency: relayCard.urgency,
            summary: relayCard.summary,
            peopleCount: relayCard.peopleCount,
            street: relayCard.street,
            authorUid: relayCard.authorUid,
            authorName: relayCard.authorName,
            clientCreatedAt: relayCard.clientCreatedAt
        )
    }
}

struct SignedRawNotePayload: Equatable, Sendable {
    let boardId: String
    let postId: String
    let rawText: String
    let authorUid: String
    let authorName: String
    let clientCreatedAt: Int64
}

struct SignedCardSortAttestation: Equatable, Sendable {
    let id: String
    let postId: String
    let rawText: String
    let kind: CardKind
    let category: CardCategory
    let urgency: CardUrgency
    let summary: String
    let peopleCount: Int?
    let street: String?
    let authorKey: String
    let modelVersion: String
    let clientCreatedAt: Int64

    init(
        id: String,
        postId: String,
        rawText: String,
        kind: CardKind,
        category: CardCategory,
        urgency: CardUrgency,
        summary: String,
        peopleCount: Int?,
        street: String?,
        authorKey: String,
        modelVersion: String,
        clientCreatedAt: Int64
    ) {
        self.id = id
        self.postId = postId
        self.rawText = rawText
        self.kind = kind
        self.category = category
        self.urgency = urgency
        self.summary = summary
        self.peopleCount = peopleCount
        self.street = street
        self.authorKey = authorKey
        self.modelVersion = modelVersion
        self.clientCreatedAt = clientCreatedAt
    }

    init?(card: CardDoc) {
        guard let authorKey = card.authorKey?.trimmingCharacters(in: .whitespacesAndNewlines),
              !authorKey.isEmpty,
              let modelVersion = card.modelVersion?.trimmingCharacters(in: .whitespacesAndNewlines),
              !modelVersion.isEmpty else {
            return nil
        }
        self.init(
            id: card.id,
            postId: card.postId,
            rawText: card.rawText,
            kind: card.kind,
            category: card.category,
            urgency: card.urgency,
            summary: card.summary,
            peopleCount: card.peopleCount,
            street: card.street,
            authorKey: authorKey,
            modelVersion: modelVersion,
            clientCreatedAt: card.clientCreatedAt
        )
    }

    init?(relayCard: RelayCard) {
        guard let modelVersion = relayCard.modelVersion?.trimmingCharacters(in: .whitespacesAndNewlines),
              !modelVersion.isEmpty else {
            return nil
        }
        self.init(
            id: relayCard.id,
            postId: relayCard.postId,
            rawText: relayCard.rawText,
            kind: relayCard.kind,
            category: relayCard.category,
            urgency: relayCard.urgency,
            summary: relayCard.summary,
            peopleCount: relayCard.peopleCount,
            street: relayCard.street,
            authorKey: relayCard.authorKey,
            modelVersion: modelVersion,
            clientCreatedAt: relayCard.clientCreatedAt
        )
    }
}

struct SignedSortReceiptPayload: Equatable, Sendable {
    let boardId: String
    let postId: String
    let rawTextHash: String
    let modelVersion: String
    let latencyMs: Int
    let sorterUid: String
    let sorterName: String
    let itemSigs: [String]
}

enum CardSigState: String, Equatable, Sendable {
    case verified
    case invalid
    case none
}

struct CardSignatureCheckResult: Equatable, Sendable {
    let author: CardSigState
    let sorter: CardSigState
    let summary: String
    let hasFailure: Bool
}

final class CardSigner: @unchecked Sendable {
    private static let keychainService = "com.porchlight.app.relay-signing"
    private static let keychainAccount = "device-ed25519-private-key"
    private static let logger = Logger(subsystem: "com.porchlight.app", category: "CardSigner")

    private let privateKey: Curve25519.Signing.PrivateKey
    let publicKeyBase64: String

    var signingPrivateKey: Curve25519.Signing.PrivateKey {
        privateKey
    }

    init() {
        let key = Self.loadOrCreateKeychainKey()
        self.privateKey = key
        self.publicKeyBase64 = key.publicKey.rawRepresentation.base64EncodedString()
    }

    init(privateKey: Curve25519.Signing.PrivateKey) {
        self.privateKey = privateKey
        self.publicKeyBase64 = privateKey.publicKey.rawRepresentation.base64EncodedString()
    }

    static func sha256Hex(_ string: String) -> String {
        let digest = SHA256.hash(data: Data(string.utf8))
        return digest.map { String(format: "%02x", $0) }.joined()
    }

    func sign(_ payload: SignedCardPayload) throws -> (authorKey: String, sig: String) {
        let data = Self.canonicalJSON(for: payload)
        let signature = try privateKey.signature(for: data)
        return (publicKeyBase64, signature.base64EncodedString())
    }

    static func verify(
        _ payload: SignedCardPayload,
        authorKeyBase64: String,
        sigBase64: String
    ) -> Bool {
        verifyRaw(canonicalJSON(for: payload), keyBase64: authorKeyBase64, sigBase64: sigBase64)
    }

    func signRawNote(_ payload: SignedRawNotePayload) throws -> (authorKey: String, sig: String) {
        let data = Self.canonicalJSON(for: payload)
        let signature = try privateKey.signature(for: data)
        return (publicKeyBase64, signature.base64EncodedString())
    }

    static func verifyRawNote(
        _ payload: SignedRawNotePayload,
        authorKeyBase64: String,
        sigBase64: String
    ) -> Bool {
        verifyRaw(canonicalJSON(for: payload), keyBase64: authorKeyBase64, sigBase64: sigBase64)
    }

    func signCardSortAttestation(_ payload: SignedCardSortAttestation) throws -> (sorterKey: String, sig: String) {
        let data = Self.canonicalJSON(for: payload)
        let signature = try privateKey.signature(for: data)
        return (publicKeyBase64, signature.base64EncodedString())
    }

    static func verifyCardSortAttestation(
        _ payload: SignedCardSortAttestation,
        sorterKeyBase64: String,
        sigBase64: String
    ) -> Bool {
        verifyRaw(canonicalJSON(for: payload), keyBase64: sorterKeyBase64, sigBase64: sigBase64)
    }

    func signSortReceipt(_ payload: SignedSortReceiptPayload) throws -> (sorterKey: String, sig: String) {
        let data = Self.canonicalJSON(for: payload)
        let signature = try privateKey.signature(for: data)
        return (publicKeyBase64, signature.base64EncodedString())
    }

    static func verifySortReceipt(
        _ payload: SignedSortReceiptPayload,
        sorterKeyBase64: String,
        sigBase64: String
    ) -> Bool {
        verifyRaw(canonicalJSON(for: payload), keyBase64: sorterKeyBase64, sigBase64: sigBase64)
    }

    func signCalibrationProfile(_ profile: CalibrationProfileDoc) throws -> CalibrationProfileDoc {
        let data = ConformalCalibrator.canonicalCalibrationPayloadData(for: profile)
        let signature = try privateKey.signature(for: data)
        return CalibrationProfileDoc(
            modelFamily: profile.modelFamily,
            version: profile.version,
            targetAlpha: profile.targetAlpha,
            threshold: profile.threshold,
            sampleCount: profile.sampleCount,
            isWarmStart: profile.isWarmStart,
            empiricalRisk: profile.empiricalRisk,
            onDeviceCoverage: profile.onDeviceCoverage,
            criticalRecall: profile.criticalRecall,
            patches: profile.patches,
            updatedAtMs: profile.updatedAtMs,
            signerUid: profile.signerUid,
            signerKey: publicKeyBase64,
            sig: signature.base64EncodedString()
        )
    }

    private static let quorumDomainPrefix = "porchlight:quorum:v1:"

    private static func quorumRequestData(
        boardId: String,
        cardId: String,
        postId: String,
        rawText: String
    ) -> Data {
        let textHash = sha256Hex(rawText)
        let canonical = "\(quorumDomainPrefix)req|\(boardId)|\(cardId)|\(postId)|\(textHash)"
        return Data(canonical.utf8)
    }

    private static func quorumResponseData(
        boardId: String,
        cardId: String,
        postId: String,
        rawTextHash: String,
        modelVersion: String
    ) -> Data {
        let canonical = "\(quorumDomainPrefix)resp|\(boardId)|\(cardId)|\(postId)|\(rawTextHash)|\(modelVersion)"
        return Data(canonical.utf8)
    }

    func signQuorumRequest(
        boardId: String,
        cardId: String,
        postId: String,
        rawText: String
    ) throws -> (requesterKey: String, sig: String) {
        let data = Self.quorumRequestData(boardId: boardId, cardId: cardId, postId: postId, rawText: rawText)
        let signature = try privateKey.signature(for: data)
        return (publicKeyBase64, signature.base64EncodedString())
    }

    static func verifyQuorumRequest(_ req: RelayQuorumCheckRequest) -> Bool {
        let data = quorumRequestData(
            boardId: req.boardId,
            cardId: req.cardId,
            postId: req.postId,
            rawText: req.rawText
        )
        return verifyRaw(data, keyBase64: req.requesterKey, sigBase64: req.requestSig)
    }

    func signQuorumResponse(
        boardId: String,
        cardId: String,
        postId: String,
        rawTextHash: String,
        modelVersion: String
    ) throws -> (responderKey: String, sig: String) {
        let data = Self.quorumResponseData(
            boardId: boardId,
            cardId: cardId,
            postId: postId,
            rawTextHash: rawTextHash,
            modelVersion: modelVersion
        )
        let signature = try privateKey.signature(for: data)
        return (publicKeyBase64, signature.base64EncodedString())
    }

    static func verifyQuorumResponse(_ resp: RelayQuorumCheckResponse) -> Bool {
        let data = quorumResponseData(
            boardId: resp.boardId,
            cardId: resp.cardId,
            postId: resp.postId,
            rawTextHash: resp.rawTextHash,
            modelVersion: resp.modelVersion
        )
        return verifyRaw(data, keyBase64: resp.responderKey, sigBase64: resp.responseSig)
    }

    private static func verifyRaw(_ data: Data, keyBase64: String, sigBase64: String) -> Bool {
        guard let keyData = Data(base64Encoded: keyBase64),
              keyData.count == 32,
              let sigData = Data(base64Encoded: sigBase64),
              sigData.count == 64,
              let publicKey = try? Curve25519.Signing.PublicKey(rawRepresentation: keyData) else {
            return false
        }
        return publicKey.isValidSignature(sigData, for: data)
    }

    /// Deterministic JSON with alphabetical keys, explicit nulls, RFC 8259 escaping, and no whitespace.
    static func canonicalJSON(for payload: SignedCardPayload) -> Data {
        let peopleJSON = payload.peopleCount.map(String.init) ?? "null"
        let streetJSON = payload.street.map(jsonString) ?? "null"

        var out = "{"
        out += "\"authorName\":\(jsonString(payload.authorName)),"
        out += "\"authorUid\":\(jsonString(payload.authorUid)),"
        out += "\"category\":\(jsonString(payload.category.rawValue)),"
        out += "\"clientCreatedAt\":\(payload.clientCreatedAt),"
        out += "\"id\":\(jsonString(payload.id)),"
        out += "\"kind\":\(jsonString(payload.kind.rawValue)),"
        out += "\"peopleCount\":\(peopleJSON),"
        out += "\"postId\":\(jsonString(payload.postId)),"
        out += "\"rawText\":\(jsonString(payload.rawText)),"
        out += "\"street\":\(streetJSON),"
        out += "\"summary\":\(jsonString(payload.summary)),"
        out += "\"urgency\":\(jsonString(payload.urgency.rawValue))"
        out += "}"
        return Data(out.utf8)
    }

    static func canonicalJSON(for payload: SignedRawNotePayload) -> Data {
        var out = "{"
        out += "\"authorName\":\(jsonString(payload.authorName)),"
        out += "\"authorUid\":\(jsonString(payload.authorUid)),"
        out += "\"boardId\":\(jsonString(payload.boardId)),"
        out += "\"clientCreatedAt\":\(payload.clientCreatedAt),"
        out += "\"postId\":\(jsonString(payload.postId)),"
        out += "\"rawText\":\(jsonString(payload.rawText))"
        out += "}"
        return Data(out.utf8)
    }

    static func canonicalJSON(for payload: SignedCardSortAttestation) -> Data {
        let peopleJSON = payload.peopleCount.map(String.init) ?? "null"
        let streetJSON = payload.street.map(jsonString) ?? "null"

        var out = "{"
        out += "\"authorKey\":\(jsonString(payload.authorKey)),"
        out += "\"category\":\(jsonString(payload.category.rawValue)),"
        out += "\"clientCreatedAt\":\(payload.clientCreatedAt),"
        out += "\"id\":\(jsonString(payload.id)),"
        out += "\"kind\":\(jsonString(payload.kind.rawValue)),"
        out += "\"modelVersion\":\(jsonString(payload.modelVersion)),"
        out += "\"peopleCount\":\(peopleJSON),"
        out += "\"postId\":\(jsonString(payload.postId)),"
        out += "\"rawText\":\(jsonString(payload.rawText)),"
        out += "\"street\":\(streetJSON),"
        out += "\"summary\":\(jsonString(payload.summary)),"
        out += "\"urgency\":\(jsonString(payload.urgency.rawValue))"
        out += "}"
        return Data(out.utf8)
    }

    static func canonicalJSON(for payload: SignedSortReceiptPayload) -> Data {
        let sigsJSON = "[" + payload.itemSigs.map(jsonString).joined(separator: ",") + "]"

        var out = "{"
        out += "\"boardId\":\(jsonString(payload.boardId)),"
        out += "\"itemSigs\":\(sigsJSON),"
        out += "\"latencyMs\":\(payload.latencyMs),"
        out += "\"modelVersion\":\(jsonString(payload.modelVersion)),"
        out += "\"postId\":\(jsonString(payload.postId)),"
        out += "\"rawTextHash\":\(jsonString(payload.rawTextHash)),"
        out += "\"sorterName\":\(jsonString(payload.sorterName)),"
        out += "\"sorterUid\":\(jsonString(payload.sorterUid))"
        out += "}"
        return Data(out.utf8)
    }

    private static func jsonString(_ value: String) -> String {
        var result = "\""
        result.reserveCapacity(value.count + 2)
        for scalar in value.unicodeScalars {
            switch scalar.value {
            case 0x22: result += "\\\""
            case 0x5C: result += "\\\\"
            case 0x08: result += "\\b"
            case 0x0C: result += "\\f"
            case 0x0A: result += "\\n"
            case 0x0D: result += "\\r"
            case 0x09: result += "\\t"
            case 0x00..<0x20:
                result += String(format: "\\u%04x", scalar.value)
            default:
                result.unicodeScalars.append(scalar)
            }
        }
        result += "\""
        return result
    }

    private static func loadOrCreateKeychainKey() -> Curve25519.Signing.PrivateKey {
        let query: [CFString: Any] = [
            kSecClass: kSecClassGenericPassword,
            kSecAttrService: keychainService,
            kSecAttrAccount: keychainAccount,
            kSecReturnData: true,
            kSecMatchLimit: kSecMatchLimitOne,
        ]
        var result: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        if status == errSecSuccess,
           let data = result as? Data,
           data.count == 32,
           let existing = try? Curve25519.Signing.PrivateKey(rawRepresentation: data) {
            return existing
        }

        let created = Curve25519.Signing.PrivateKey()
        let raw = created.rawRepresentation
        let addQuery: [CFString: Any] = [
            kSecClass: kSecClassGenericPassword,
            kSecAttrService: keychainService,
            kSecAttrAccount: keychainAccount,
            kSecAttrAccessible: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
            kSecValueData: raw,
        ]
        let addStatus = SecItemAdd(addQuery as CFDictionary, nil)
        if addStatus == errSecDuplicateItem {
            let matchQuery: [CFString: Any] = [
                kSecClass: kSecClassGenericPassword,
                kSecAttrService: keychainService,
                kSecAttrAccount: keychainAccount,
            ]
            let updateStatus = SecItemUpdate(matchQuery as CFDictionary, [kSecValueData: raw] as CFDictionary)
            if updateStatus != errSecSuccess {
                logger.warning("Keychain key update returned status \(updateStatus); using in-memory key")
            }
        } else if addStatus != errSecSuccess {
            logger.warning("Keychain key add returned status \(addStatus); using in-memory key")
        }
        return created
    }

    /// True for a card created from a sound or QR packet by `PorchCodec.compactCardToCardDoc`.
    static func isZeroRadioCarriedCard(_ card: CardDoc) -> Bool {
        card.id.hasPrefix("zr-") && card.rawText.hasPrefix("[Synced via zero-radio packet] ")
    }

    static func verifyCardSignatures(_ card: CardDoc) -> CardSignatureCheckResult {
        let aKey = card.authorKey?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let aSig = card.sig?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        // Cards that arrived by sound or QR carry the whole packet's signature
        // ("porchlight:wire:v1:"), which the receiving phone checked before adding them.
        // It cannot be re-checked as a per-card signature ("porchlight:card:v1:"), so
        // skip that check instead of reporting a false mismatch.
        let carriedPacket = isZeroRadioCarriedCard(card)
        let author: CardSigState
        if carriedPacket || (aKey.isEmpty && aSig.isEmpty) {
            author = .none
        } else if aKey.isEmpty || aSig.isEmpty {
            author = .invalid
        } else {
            author = verify(SignedCardPayload(card: card), authorKeyBase64: aKey, sigBase64: aSig) ? .verified : .invalid
        }

        let sKey = card.sortedByKey?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let sSig = card.sortedBySig?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let sorter: CardSigState
        if sKey.isEmpty && sSig.isEmpty {
            sorter = .none
        } else if sKey.isEmpty || sSig.isEmpty {
            sorter = .invalid
        } else if let attestation = SignedCardSortAttestation(card: card) {
            sorter = verifyCardSortAttestation(attestation, sorterKeyBase64: sKey, sigBase64: sSig) ? .verified : .invalid
        } else {
            sorter = .invalid
        }

        let hasFailure = author == .invalid || sorter == .invalid
        let summary: String
        if hasFailure {
            summary = "Signature check did not match"
        } else if carriedPacket && sorter == .none {
            summary = "Carried as a signed packet, checked by the phone that received it"
        } else if author == .verified && sorter == .verified {
            summary = "Author and neighbor phone verified"
        } else if author == .verified {
            summary = "Author signed and checked"
        } else {
            summary = "Unsigned"
        }
        return CardSignatureCheckResult(author: author, sorter: sorter, summary: summary, hasFailure: hasFailure)
    }
}
