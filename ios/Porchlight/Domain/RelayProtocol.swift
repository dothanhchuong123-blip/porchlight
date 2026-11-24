import CryptoKit
import Foundation
import zlib

struct RelayCard: Codable, Equatable, Sendable {
    let id: String
    let postId: String
    let rawText: String
    let kind: CardKind
    let category: CardCategory
    let urgency: CardUrgency
    let summary: String
    let peopleCount: Int?
    let locationHint: String?
    let street: String?
    let duplicateOf: String?
    let geo: CardGeoPoint?
    let status: CardStatus
    let statusUpdatedAt: Int64
    let aiSource: AiSource
    let routeCode: RouteCode
    let routeReason: String
    let fallbackReason: String?
    let latencyMs: Int?
    let modelVersion: String?
    let authorUid: String
    let authorName: String
    let clientCreatedAt: Int64
    let authorKey: String
    let sig: String
    let relayedBy: String?
    let relayedByName: String?
    let relayHops: Int
    let sortedByName: String?
    let sortedByKey: String?
    let sortedBySig: String?
    let conformalScore: Double?
    let conformalThreshold: Double?
    let needsSecondCheck: Bool?
    let deferredFromOnDevice: Bool?
    let calibrationProfileVersion: Int?
    let hazard: CardHazard?
    let deadline: CardDeadline?
    let supplyCapability: CardSupplyCapability?

    init(
        id: String,
        postId: String,
        rawText: String,
        kind: CardKind,
        category: CardCategory,
        urgency: CardUrgency,
        summary: String,
        peopleCount: Int? = nil,
        locationHint: String? = nil,
        street: String? = nil,
        duplicateOf: String? = nil,
        geo: CardGeoPoint? = nil,
        status: CardStatus = .open,
        statusUpdatedAt: Int64? = nil,
        aiSource: AiSource = .onDevice,
        routeCode: RouteCode = .onDeviceReady,
        routeReason: String = "",
        fallbackReason: String? = nil,
        latencyMs: Int? = nil,
        modelVersion: String? = nil,
        authorUid: String,
        authorName: String,
        clientCreatedAt: Int64,
        authorKey: String,
        sig: String,
        relayedBy: String? = nil,
        relayedByName: String? = nil,
        relayHops: Int = 0,
        sortedByName: String? = nil,
        sortedByKey: String? = nil,
        sortedBySig: String? = nil,
        conformalScore: Double? = nil,
        conformalThreshold: Double? = nil,
        needsSecondCheck: Bool? = nil,
        deferredFromOnDevice: Bool? = nil,
        calibrationProfileVersion: Int? = nil,
        hazard: CardHazard? = nil,
        deadline: CardDeadline? = nil,
        supplyCapability: CardSupplyCapability? = nil
    ) {
        self.id = id
        self.postId = postId
        self.rawText = rawText
        self.kind = kind
        self.category = category
        self.urgency = urgency
        self.summary = summary
        self.peopleCount = peopleCount
        self.locationHint = locationHint
        self.street = street
        self.duplicateOf = duplicateOf
        self.geo = geo
        self.status = status
        self.statusUpdatedAt = statusUpdatedAt ?? clientCreatedAt
        self.aiSource = aiSource
        self.routeCode = routeCode
        self.routeReason = routeReason
        self.fallbackReason = fallbackReason
        self.latencyMs = latencyMs
        self.modelVersion = modelVersion
        self.authorUid = authorUid
        self.authorName = authorName
        self.clientCreatedAt = clientCreatedAt
        self.authorKey = authorKey
        self.sig = sig
        self.relayedBy = relayedBy
        self.relayedByName = relayedByName
        self.relayHops = relayHops
        self.sortedByName = sortedByName
        self.sortedByKey = sortedByKey
        self.sortedBySig = sortedBySig
        self.conformalScore = conformalScore
        self.conformalThreshold = conformalThreshold
        self.needsSecondCheck = needsSecondCheck
        self.deferredFromOnDevice = deferredFromOnDevice
        self.calibrationProfileVersion = calibrationProfileVersion
        self.hazard = hazard
        self.deadline = deadline
        self.supplyCapability = supplyCapability
    }

    init?(card: CardDoc) {
        guard let authorKey = card.authorKey, !authorKey.isEmpty,
              let sig = card.sig, !sig.isEmpty else {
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
            locationHint: card.locationHint,
            street: card.street,
            duplicateOf: card.duplicateOf,
            geo: card.geo,
            status: card.status,
            statusUpdatedAt: card.statusUpdatedAt ?? card.clientCreatedAt,
            aiSource: card.aiSource,
            routeCode: card.routeCode,
            routeReason: card.routeReason,
            fallbackReason: card.fallbackReason,
            latencyMs: card.latencyMs,
            modelVersion: card.modelVersion,
            authorUid: card.authorUid,
            authorName: card.authorName,
            clientCreatedAt: card.clientCreatedAt,
            authorKey: authorKey,
            sig: sig,
            relayedBy: card.relayedBy,
            relayedByName: card.relayedByName,
            relayHops: card.relayHops ?? 0,
            sortedByName: card.sortedByName,
            sortedByKey: card.sortedByKey,
            sortedBySig: card.sortedBySig,
            conformalScore: card.conformalScore,
            conformalThreshold: card.conformalThreshold,
            needsSecondCheck: card.needsSecondCheck ? true : nil,
            deferredFromOnDevice: card.deferredFromOnDevice ? true : nil,
            calibrationProfileVersion: card.calibrationProfileVersion,
            hazard: card.hazard,
            deadline: card.deadline,
            supplyCapability: card.supplyCapability
        )
    }

    var signedPayload: SignedCardPayload {
        SignedCardPayload(relayCard: self)
    }

    func verifySignature() -> Bool {
        guard CardSigner.verify(signedPayload, authorKeyBase64: authorKey, sigBase64: sig) else {
            return false
        }

        let trimmedKey = sortedByKey?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let trimmedSig = sortedBySig?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        if !trimmedKey.isEmpty || !trimmedSig.isEmpty {
            guard !trimmedKey.isEmpty,
                  !trimmedSig.isEmpty,
                  let attestation = SignedCardSortAttestation(relayCard: self) else {
                return false
            }
            return CardSigner.verifyCardSortAttestation(
                attestation,
                sorterKeyBase64: trimmedKey,
                sigBase64: trimmedSig
            )
        }
        return true
    }

    func isWithinHopLimit() -> Bool {
        relayHops >= 0 && relayHops < RelayProtocol.maxRelayHops
    }
}

struct RelayHello: Codable, Equatable, Sendable {
    let protocolVersion: Int
    let boardId: String
    let displayName: String
    let devicePublicKey: String
    let canLendCompute: Bool
    let modelVersion: String?
    let calibrationVersions: [String: Int]?

    init(
        protocolVersion: Int,
        boardId: String,
        displayName: String,
        devicePublicKey: String,
        canLendCompute: Bool = false,
        modelVersion: String? = nil,
        calibrationVersions: [String: Int]? = nil
    ) {
        self.protocolVersion = protocolVersion
        self.boardId = boardId
        self.displayName = displayName
        self.devicePublicKey = devicePublicKey
        self.canLendCompute = canLendCompute
        self.modelVersion = modelVersion
        self.calibrationVersions = calibrationVersions
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        self.protocolVersion = try container.decode(Int.self, forKey: .protocolVersion)
        self.boardId = try container.decode(String.self, forKey: .boardId)
        self.displayName = try container.decode(String.self, forKey: .displayName)
        self.devicePublicKey = try container.decode(String.self, forKey: .devicePublicKey)
        self.canLendCompute = try container.decodeIfPresent(Bool.self, forKey: .canLendCompute) ?? false
        self.modelVersion = try container.decodeIfPresent(String.self, forKey: .modelVersion)
        self.calibrationVersions = try container.decodeIfPresent([String: Int].self, forKey: .calibrationVersions)
    }
}

struct RelayHave: Codable, Equatable, Sendable {
    let boardId: String
    let versions: [String: String]
}

struct RelayWant: Codable, Equatable, Sendable {
    let boardId: String
    let cardIds: [String]
}

struct RelayCards: Codable, Equatable, Sendable {
    let boardId: String
    let cards: [RelayCard]
}

struct RelayDone: Codable, Equatable, Sendable {
    let boardId: String
    let sentCount: Int
    let receivedCount: Int
}

struct RelaySortRequest: Codable, Equatable, Sendable {
    let boardId: String
    let postId: String
    let rawText: String
    let authorUid: String
    let authorName: String
    let clientCreatedAt: Int64
    let knownStreets: [String]
    let authorKey: String
    let rawNoteSig: String
}

struct RelaySortItem: Codable, Equatable, Sendable {
    let kind: CardKind
    let category: CardCategory
    let urgency: CardUrgency
    let summary: String
    let peopleCount: Int?
    let locationHint: String?
    let street: String?
    let quote: String?
    let cardSortSig: String
}

struct RelaySortResponse: Codable, Equatable, Sendable {
    let boardId: String
    let postId: String
    let rawTextHash: String
    let items: [RelaySortItem]
    let modelVersion: String
    let latencyMs: Int
    let sorterUid: String
    let sorterName: String
    let sorterKey: String
    let receiptSig: String
}

struct RelaySortDeclined: Codable, Equatable, Sendable {
    let boardId: String
    let postId: String
    let reason: String
}

struct RelayCalibrationProfile: Codable, Equatable, Sendable {
    let boardId: String
    let profile: CalibrationProfileDoc
}

struct RelayQuorumCheckRequest: Codable, Equatable, Sendable {
    let boardId: String
    let cardId: String
    let postId: String
    let rawText: String
    let knownStreets: [String]
    let requesterModelFamily: ModelFamily?
    let requesterKey: String
    let requestSig: String
}

struct RelayQuorumDraftItem: Codable, Equatable, Sendable {
    let kind: CardKind
    let category: CardCategory
    let urgency: CardUrgency
    let summary: String
    let peopleCount: Int?
    let locationHint: String?
    let street: String?
    let quote: String?
}

struct RelayQuorumCheckResponse: Codable, Equatable, Sendable {
    let boardId: String
    let cardId: String
    let postId: String
    let rawTextHash: String
    let items: [RelayQuorumDraftItem]
    let responderModelFamily: ModelFamily?
    let modelVersion: String
    let latencyMs: Int
    let responderUid: String
    let responderName: String
    let responderKey: String
    let responseSig: String
}

enum RelayMessage: Codable, Equatable, Sendable {
    case hello(RelayHello)
    case have(RelayHave)
    case want(RelayWant)
    case cards(RelayCards)
    case done(RelayDone)
    case sortRequest(RelaySortRequest)
    case sortResponse(RelaySortResponse)
    case sortDeclined(RelaySortDeclined)
    case calibrationProfile(RelayCalibrationProfile)
    case quorumCheckRequest(RelayQuorumCheckRequest)
    case quorumCheckResponse(RelayQuorumCheckResponse)
}

enum RelayCodecError: Error, Equatable, Sendable {
    case messageTooLarge
    case compressionFailed
    case decompressionFailed
    case decompressedTooLarge
    case invalidFormat
}

enum RelayProtocol {
    static let protocolVersion = 1
    static let serviceType = "porch-relay"
    static let maxCardsPerMessage = 500
    static let maxMessageBytes = 256 * 1024
    static let maxDecompressedBytes = 2 * 1024 * 1024
    static let maxRelayHops = 8

    static func boardHash(_ boardId: String) -> String {
        let normalized = boardId.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let digest = SHA256.hash(data: Data(normalized.utf8))
        let hex = digest.map { String(format: "%02x", $0) }.joined()
        return String(hex.prefix(8))
    }

    static func versionHash(
        payload: SignedCardPayload,
        status: CardStatus,
        statusUpdatedAt: Int64,
        duplicateOf: String?
    ) -> String {
        var bytes = CardSigner.canonicalJSON(for: payload)
        let suffix = "|\(status.rawValue)|\(statusUpdatedAt)|\(duplicateOf ?? "")"
        bytes.append(contentsOf: suffix.utf8)
        let digest = SHA256.hash(data: bytes)
        let hex = digest.map { String(format: "%02x", $0) }.joined()
        return String(hex.prefix(16))
    }

    static func versionHash(for card: CardDoc) -> String {
        versionHash(
            payload: SignedCardPayload(card: card),
            status: card.status,
            statusUpdatedAt: card.statusUpdatedAt ?? card.clientCreatedAt,
            duplicateOf: card.duplicateOf
        )
    }

    static func versionHash(for card: RelayCard) -> String {
        versionHash(
            payload: card.signedPayload,
            status: card.status,
            statusUpdatedAt: card.statusUpdatedAt,
            duplicateOf: card.duplicateOf
        )
    }

    static func buildHaveVersions(from cards: [CardDoc]) -> [String: String] {
        let signed = cards
            .filter { ($0.authorKey?.isEmpty == false) && ($0.sig?.isEmpty == false) }
            .sorted { lhs, rhs in
                if lhs.clientCreatedAt != rhs.clientCreatedAt {
                    return lhs.clientCreatedAt > rhs.clientCreatedAt
                }
                return lhs.id < rhs.id
            }
            .prefix(maxCardsPerMessage)

        var versions: [String: String] = [:]
        versions.reserveCapacity(signed.count)
        for card in signed {
            versions[card.id] = versionHash(for: card)
        }
        return versions
    }

    static func computeWant(localVersions: [String: String], remoteVersions: [String: String]) -> [String] {
        var missingOrChanged: [String] = []
        for (cardId, remoteHash) in remoteVersions {
            if localVersions[cardId] != remoteHash {
                missingOrChanged.append(cardId)
            }
        }
        missingOrChanged.sort()
        if missingOrChanged.count > maxCardsPerMessage {
            return Array(missingOrChanged.prefix(maxCardsPerMessage))
        }
        return missingOrChanged
    }

    static func statusRank(_ status: CardStatus) -> Int {
        switch status {
        case .open: return 0
        case .matched: return 1
        case .resolved: return 2
        }
    }

    static func mergeStatus(
        localStatus: CardStatus,
        localUpdatedAt: Int64,
        remoteStatus: CardStatus,
        remoteUpdatedAt: Int64
    ) -> (status: CardStatus, updatedAt: Int64) {
        if remoteUpdatedAt > localUpdatedAt {
            return (remoteStatus, remoteUpdatedAt)
        }
        if localUpdatedAt > remoteUpdatedAt {
            return (localStatus, localUpdatedAt)
        }
        return statusRank(remoteStatus) > statusRank(localStatus)
            ? (remoteStatus, remoteUpdatedAt)
            : (localStatus, localUpdatedAt)
    }

    static func mergeDuplicateOf(local: String?, remote: String?) -> String? {
        if let local = local?.trimmingCharacters(in: .whitespacesAndNewlines), !local.isEmpty {
            return local
        }
        if let remote = remote?.trimmingCharacters(in: .whitespacesAndNewlines), !remote.isEmpty {
            return remote
        }
        return nil
    }

    static func encodeWire(_ message: RelayMessage) throws -> Data {
        let jsonData: Data
        do {
            jsonData = try JSONEncoder().encode(message)
        } catch {
            throw RelayCodecError.invalidFormat
        }

        let payload: Data
        switch message {
        case .cards:
            payload = try gzipCompress(jsonData)
        default:
            payload = jsonData.count > 512 ? try gzipCompress(jsonData) : jsonData
        }

        guard payload.count <= maxMessageBytes else {
            throw RelayCodecError.messageTooLarge
        }
        return payload
    }

    static func decodeWire(_ data: Data) throws -> RelayMessage {
        guard !data.isEmpty, data.count <= maxMessageBytes else {
            throw data.count > maxMessageBytes ? RelayCodecError.messageTooLarge : RelayCodecError.invalidFormat
        }

        let jsonData: Data
        if data.count >= 2 && data[data.startIndex] == 0x1F && data[data.startIndex + 1] == 0x8B {
            jsonData = try gzipDecompress(data, maxBytes: maxDecompressedBytes)
        } else {
            jsonData = data
        }

        do {
            return try JSONDecoder().decode(RelayMessage.self, from: jsonData)
        } catch {
            throw RelayCodecError.invalidFormat
        }
    }

    static func packCardsMessage(boardId: String, cards: [RelayCard]) throws -> (data: Data, sentCount: Int) {
        let capped = Array(cards.prefix(maxCardsPerMessage))
        if capped.isEmpty {
            let data = try encodeWire(.cards(RelayCards(boardId: boardId, cards: [])))
            return (data, 0)
        }

        if let full = try? encodeWire(.cards(RelayCards(boardId: boardId, cards: capped))) {
            return (full, capped.count)
        }

        var low = 1
        var high = capped.count
        var bestData: Data?
        var bestCount = 0

        while low <= high {
            let mid = (low + high) / 2
            let candidate = Array(capped.prefix(mid))
            if let encoded = try? encodeWire(.cards(RelayCards(boardId: boardId, cards: candidate))) {
                bestData = encoded
                bestCount = mid
                low = mid + 1
            } else {
                high = mid - 1
            }
        }

        guard let bestData, bestCount > 0 else {
            throw RelayCodecError.messageTooLarge
        }
        return (bestData, bestCount)
    }

    static func gzipCompress(_ data: Data) throws -> Data {
        var stream = z_stream()
        let initStatus = deflateInit2_(
            &stream,
            Z_DEFAULT_COMPRESSION,
            Z_DEFLATED,
            MAX_WBITS + 16,
            8,
            Z_DEFAULT_STRATEGY,
            ZLIB_VERSION,
            Int32(MemoryLayout<z_stream>.size)
        )
        guard initStatus == Z_OK else {
            throw RelayCodecError.compressionFailed
        }
        defer { deflateEnd(&stream) }

        var output = Data()
        let chunkSize = 16 * 1024
        var chunk = [UInt8](repeating: 0, count: chunkSize)

        let compressStatus: Int32 = data.withUnsafeBytes { rawBuffer in
            let base = rawBuffer.bindMemory(to: Bytef.self).baseAddress
            stream.next_in = UnsafeMutablePointer(mutating: base)
            stream.avail_in = uInt(data.count)

            var status: Int32 = Z_OK
            repeat {
                chunk.withUnsafeMutableBytes { outBuffer in
                    stream.next_out = outBuffer.bindMemory(to: Bytef.self).baseAddress
                    stream.avail_out = uInt(chunkSize)
                    status = deflate(&stream, Z_FINISH)
                }
                let produced = chunkSize - Int(stream.avail_out)
                if produced > 0 {
                    output.append(chunk, count: produced)
                }
            } while status == Z_OK
            return status
        }

        guard compressStatus == Z_STREAM_END else {
            throw RelayCodecError.compressionFailed
        }
        return output
    }

    static func gzipDecompress(_ data: Data, maxBytes: Int = maxDecompressedBytes) throws -> Data {
        guard !data.isEmpty else {
            throw RelayCodecError.decompressionFailed
        }

        var stream = z_stream()
        let initStatus = inflateInit2_(
            &stream,
            MAX_WBITS + 16,
            ZLIB_VERSION,
            Int32(MemoryLayout<z_stream>.size)
        )
        guard initStatus == Z_OK else {
            throw RelayCodecError.decompressionFailed
        }
        defer { inflateEnd(&stream) }

        var output = Data()
        let chunkSize = 16 * 1024
        var chunk = [UInt8](repeating: 0, count: chunkSize)

        let decompressStatus: Int32 = data.withUnsafeBytes { rawBuffer in
            let base = rawBuffer.bindMemory(to: Bytef.self).baseAddress
            stream.next_in = UnsafeMutablePointer(mutating: base)
            stream.avail_in = uInt(data.count)

            var status: Int32 = Z_OK
            while status == Z_OK {
                chunk.withUnsafeMutableBytes { outBuffer in
                    stream.next_out = outBuffer.bindMemory(to: Bytef.self).baseAddress
                    stream.avail_out = uInt(chunkSize)
                    status = inflate(&stream, Z_NO_FLUSH)
                }
                let produced = chunkSize - Int(stream.avail_out)
                if produced > 0 {
                    if output.count + produced > maxBytes {
                        return Z_MEM_ERROR
                    }
                    output.append(chunk, count: produced)
                }
                if status == Z_STREAM_END {
                    break
                }
                if status == Z_BUF_ERROR && stream.avail_in == 0 {
                    break
                }
            }
            return status
        }

        if decompressStatus == Z_MEM_ERROR {
            throw RelayCodecError.decompressedTooLarge
        }
        guard decompressStatus == Z_STREAM_END else {
            throw RelayCodecError.decompressionFailed
        }
        return output
    }
}
