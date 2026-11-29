import CryptoKit
import Foundation

enum PorchCodecError: Error, Equatable, Sendable {
    case invalidUtf8
    case invalidCompressedText(String)
    case invalidPacket(String)
    case payloadTooLarge
    case boardHashMismatch
    case crcMismatch
    case wireSignatureInvalid
    case innerCalibrationSignatureInvalid
    case invalidSortCryptoData
}

struct StreetDictionaryEntry: Equatable, Sendable {
    let index: Int
    let name: String
    let normalizedKey: String
}

struct StreetDictionary: Equatable, Sendable {
    let entries: [StreetDictionaryEntry]
    let indexByNormalized: [String: StreetDictionaryEntry]
}

struct CompactCardInput: Equatable, Sendable {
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
    let hazardBlockage: CardHazardBlockage?
    let deadlineHoursRemaining: Double?
    let needsSecondCheck: Bool

    init(
        id: String,
        kind: CardKind,
        category: CardCategory,
        urgency: CardUrgency,
        status: CardStatus,
        aiSource: AiSource,
        relayHops: Int = 0,
        street: String? = nil,
        locationHint: String? = nil,
        peopleCount: Int? = nil,
        clientCreatedAt: Int64,
        summary: String,
        authorName: String,
        hazardBlockage: CardHazardBlockage? = nil,
        deadlineHoursRemaining: Double? = nil,
        needsSecondCheck: Bool = false
    ) {
        self.id = id
        self.kind = kind
        self.category = category
        self.urgency = urgency
        self.status = status
        self.aiSource = aiSource
        self.relayHops = relayHops
        self.street = street
        self.locationHint = locationHint
        self.peopleCount = peopleCount
        self.clientCreatedAt = clientCreatedAt
        self.summary = summary
        self.authorName = authorName
        self.hazardBlockage = hazardBlockage
        self.deadlineHoursRemaining = deadlineHoursRemaining
        self.needsSecondCheck = needsSecondCheck
    }

    init(card: CardDoc) {
        self.init(
            id: card.id,
            kind: card.kind,
            category: card.category,
            urgency: card.urgency,
            status: card.status,
            aiSource: card.aiSource,
            relayHops: card.relayHops ?? 0,
            street: card.street,
            locationHint: card.locationHint,
            peopleCount: card.peopleCount,
            clientCreatedAt: card.clientCreatedAt,
            summary: card.summary,
            authorName: card.authorName,
            hazardBlockage: card.hazard?.blockage,
            deadlineHoursRemaining: card.deadline?.hoursRemaining,
            needsSecondCheck: card.needsSecondCheck
        )
    }
}

struct DecodedCompactCard: Equatable, Sendable {
    let kind: CardKind
    let urgency: CardUrgency
    let status: CardStatus
    let aiSource: AiSource
    let category: CardCategory
    let relayHops: Int
    let street: String?
    let houseNumber: Int?
    let peopleCount: Int?
    let clientCreatedAt: Int64
    let cardIdHash8Hex: String
    let summary: String
    let authorName: String
    let hazardBlockage: CardHazardBlockage?
    let deadlineHoursRemaining: Double?
    let needsSecondCheck: Bool
}

enum PorchPacketType: UInt8, CaseIterable, Sendable {
    case compactCards = 0x01
    case calibrationProfile = 0x02
    case sortRequest = 0x03
    case sortResponse = 0x04
    case fullRelayBundle = 0x05
}

enum DecodedWireBody: Equatable, Sendable {
    case compactCards([DecodedCompactCard])
    case calibrationProfile(CalibrationProfileDoc)
    case sortRequest(RelaySortRequest)
    case sortResponse(RelaySortResponse)
    case fullRelayBundle([RelayCard])
}

struct DecodedWirePacket: Equatable, Sendable {
    let version: UInt8
    let packetType: PorchPacketType
    let boardHash4Hex: String
    let flags: UInt16
    let crc16: UInt16
    let senderPubKeyBase64: String
    let signatureBase64: String
    let body: DecodedWireBody
}

enum WirePacketBodyInput: Sendable {
    case compactCards([CompactCardInput])
    case calibrationProfile(CalibrationProfileDoc)
    case sortRequest(RelaySortRequest)
    case sortResponse(RelaySortResponse)
    case fullRelayBundle([RelayCard], gzip: Bool = false)
}

enum ZeroRadioCarrier: Sendable {
    case sound
    case qr
}

enum PorchCodec {
    static let wireMagic: (UInt8, UInt8) = (0x50, 0x4C) // "PL"
    static let wireVersion: UInt8 = 0x01
    static let wireDomainPrefix = "porchlight:wire:v1:"
    static let calDomainPrefix = "porchlight:cal:v1:"
    static let epoch2026Ms: Int64 = 1_767_225_600_000
    static let maxStreetDictEntries = 254
    static let streetIdxInline: UInt8 = 254
    static let streetIdxNone: UInt8 = 255
    static let flagSummaryOnly: UInt16 = 0x0001
    static let flagGzip: UInt16 = 0x0002
    static let headerSize = 14
    static let trailerSize = 96

    static let dictV1: [String] = [
        "drinking water",
        "available to share",
        "foot traffic only",
        "extension cord",
        "road blocked",
        "downed line",
        "power out",
        "washed out",
        "hours left",
        "wheelchair",
        "medication",
        "generator",
        "live wire",
        "need water",
        "bottled water",
        "oxygen tank",
        "concentrator",
        "refrigerat",
        "insulin",
        "elderly",
        "battery",
        "shelter",
        "formula",
        "trapped",
        "medical",
        "oxygen",
        "bridge ",
        "bridge",
        "people",
        "family",
        "water ",
        "needs ",
        "water",
        "need ",
        "power ",
        "power",
        "blocked",
        "flooded",
        "propane",
        "blanket",
        "diapers",
        "charg",
        "phone",
        "house",
        "street",
        "road ",
        "tree ",
        "down ",
        "help ",
        "food ",
        "fuel ",
        "can share",
        "have ",
        "with ",
        "from ",
        "near ",
        "only ",
        "left",
        "out ",
        "and ",
        "for ",
        "the ",
        " at ",
        " on ",
    ]

    private static let dictBytes: [[UInt8]] = dictV1.map { Array($0.utf8) }
    private static let kindsOrder: [CardKind] = [.need, .offer, .info]
    private static let urgencyOrder: [CardUrgency] = [.normal, .high, .critical]
    private static let statusOrder: [CardStatus] = [.open, .matched, .resolved]
    private static let categoryOrder: [CardCategory] = [
        .water, .food, .medical, .power, .shelter, .transport, .rescue, .supplies, .other,
    ]
    private static let hazardOrder: [CardHazardBlockage] = [
        .vehicleOnly, .impassableAll, .liveWireAvoid,
    ]

    private static let cornerRegex = try! NSRegularExpression(
        pattern: "^(?:at\\s+)?(?:the\\s+)?(?:corner|intersection)\\s+of\\b",
        options: [.caseInsensitive]
    )
    private static let prepRegex = try! NSRegularExpression(
        pattern: "^(?:at|on|near|by)\\s+",
        options: [.caseInsensitive]
    )
    private static let noRegex = try! NSRegularExpression(
        pattern: "^(?:no\\.?\\s*|#\\s*)",
        options: [.caseInsensitive]
    )
    private static let ordinalRegex = try! NSRegularExpression(
        pattern: "^\\d+(?:st|nd|rd|th)\\b",
        options: [.caseInsensitive]
    )
    private static let houseNumRegex = try! NSRegularExpression(
        pattern: "^(\\d{1,6})(?:-?[A-Za-z](?=\\s|$)|(?=\\s|$))"
    )

    static func crc16CcittFalse(_ data: Data) -> UInt16 {
        var crc: UInt16 = 0xFFFF
        for byte in data {
            crc ^= UInt16(byte) << 8
            for _ in 0..<8 {
                if (crc & 0x8000) != 0 {
                    crc = (crc << 1) ^ 0x1021
                } else {
                    crc = crc << 1
                }
            }
        }
        return crc
    }

    static func buildStreetDictionary(_ streetNames: [String]) -> StreetDictionary {
        var seen: [String: String] = [:]
        for raw in streetNames {
            let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !trimmed.isEmpty else { continue }
            let norm = Validator.normalizeStreetName(trimmed)
            guard !norm.isEmpty, seen[norm] == nil else { continue }
            seen[norm] = trimmed
        }

        let sortedKeys = seen.keys
            .sorted { lhs, rhs in lhs.utf8.lexicographicallyPrecedes(rhs.utf8) }
            .prefix(maxStreetDictEntries)

        var entries: [StreetDictionaryEntry] = []
        var byNorm: [String: StreetDictionaryEntry] = [:]
        for (idx, key) in sortedKeys.enumerated() {
            let name = seen[key] ?? key
            let entry = StreetDictionaryEntry(index: idx, name: name, normalizedKey: key)
            entries.append(entry)
            byNorm[key] = entry
        }
        return StreetDictionary(entries: entries, indexByNormalized: byNorm)
    }

    static func compressDisasterText(_ text: String) -> Data {
        let input = Array(text.utf8)
        var out: [UInt8] = []
        out.reserveCapacity(input.count)
        var i = 0

        while i < input.count {
            if input[i] >= 0x7F {
                let start = i
                while i < input.count && input[i] >= 0x7F && (i - start) < 255 {
                    i += 1
                }
                out.append(0xFF)
                out.append(UInt8(i - start))
                out.append(contentsOf: input[start..<i])
                continue
            }

            var bestIdx = -1
            var bestLen = 0
            for d in 0..<dictBytes.count {
                let pat = dictBytes[d]
                if pat.count <= bestLen || i + pat.count > input.count { continue }
                var matched = true
                for j in 0..<pat.count {
                    if input[i + j] != pat[j] {
                        matched = false
                        break
                    }
                }
                if matched {
                    bestIdx = d
                    bestLen = pat.count
                }
            }

            if bestIdx >= 0 {
                out.append(0x80 + UInt8(bestIdx))
                i += bestLen
            } else {
                out.append(input[i])
                i += 1
            }
        }

        return Data(out)
    }

    static func decompressDisasterText(_ data: Data) throws -> String {
        let bytes = [UInt8](data)
        var out: [UInt8] = []
        out.reserveCapacity(bytes.count * 2)
        var i = 0

        while i < bytes.count {
            let b = bytes[i]
            if b <= 0x7E {
                out.append(b)
                i += 1
            } else if b >= 0x80 && b <= 0xBF {
                out.append(contentsOf: dictBytes[Int(b - 0x80)])
                i += 1
            } else if b == 0xFF {
                guard i + 1 < bytes.count else {
                    throw PorchCodecError.invalidCompressedText("Truncated non-ASCII escape")
                }
                let len = Int(bytes[i + 1])
                guard len >= 1, i + 2 + len <= bytes.count else {
                    throw PorchCodecError.invalidCompressedText("Invalid non-ASCII escape length")
                }
                out.append(contentsOf: bytes[(i + 2)..<(i + 2 + len)])
                i += 2 + len
            } else {
                throw PorchCodecError.invalidCompressedText("Invalid byte 0x\(String(b, radix: 16))")
            }
        }

        guard let str = String(bytes: out, encoding: .utf8) else {
            throw PorchCodecError.invalidUtf8
        }
        return str
    }

    static func extractHouseNumber(_ locationHint: String?) -> Int? {
        guard let locationHint else { return nil }
        let trimmed = locationHint
            .replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }

        let nsTrimmed = trimmed as NSString
        if cornerRegex.firstMatch(in: trimmed, range: NSRange(location: 0, length: nsTrimmed.length)) != nil {
            return nil
        }

        var step = prepRegex.stringByReplacingMatches(
            in: trimmed,
            range: NSRange(location: 0, length: nsTrimmed.length),
            withTemplate: ""
        ).trimmingCharacters(in: .whitespacesAndNewlines)

        let nsStep = step as NSString
        step = noRegex.stringByReplacingMatches(
            in: step,
            range: NSRange(location: 0, length: nsStep.length),
            withTemplate: ""
        )

        let nsStep2 = step as NSString
        let fullRange = NSRange(location: 0, length: nsStep2.length)
        if ordinalRegex.firstMatch(in: step, range: fullRange) != nil {
            return nil
        }

        guard let match = houseNumRegex.firstMatch(in: step, range: fullRange),
              match.numberOfRanges >= 2 else {
            return nil
        }
        let numStr = nsStep2.substring(with: match.range(at: 1))
        guard let num = Int(numStr), num >= 1, num <= 65535 else {
            return nil
        }
        return num
    }

    private static func truncateUtf8ByScalar(_ text: String, maxBytes: Int) -> Data {
        let full = Data(text.utf8)
        if full.count <= maxBytes { return full }
        var out = Data()
        out.reserveCapacity(maxBytes)
        for scalar in text.unicodeScalars {
            let chunk = Data(String(scalar).utf8)
            if out.count + chunk.count > maxBytes { break }
            out.append(chunk)
        }
        return out
    }

    private static func compressSummaryClamped(_ summary: String) -> Data {
        let clean = summary
            .replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
        var candidate = clean.isEmpty ? "Neighborhood update" : clean
        var compressed = compressDisasterText(candidate)
        while compressed.count > 120 && candidate.count > 1 {
            candidate.removeLast()
            compressed = compressDisasterText(candidate)
        }
        if compressed.count > 120 {
            return compressed.prefix(120)
        }
        return compressed
    }

    static func computeBoardHash4(_ boardId: String) -> Data {
        let normalized = boardId.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let digest = SHA256.hash(data: Data(normalized.utf8))
        return Data(digest.prefix(4))
    }

    private static func hexString(_ data: Data) -> String {
        data.map { String(format: "%02x", $0) }.joined()
    }

    private static func bytesFromHex(_ hex: String) -> Data? {
        let clean = hex.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard clean.count % 2 == 0 else { return nil }
        var out = Data()
        out.reserveCapacity(clean.count / 2)
        var idx = clean.startIndex
        while idx < clean.endIndex {
            let next = clean.index(idx, offsetBy: 2)
            guard let byte = UInt8(clean[idx..<next], radix: 16) else { return nil }
            out.append(byte)
            idx = next
        }
        return out
    }

    static func encodeCompactCard(_ card: CompactCardInput, streetDict: StreetDictionary) -> Data {
        let kindIdx = kindsOrder.firstIndex(of: card.kind) ?? 2
        let urgencyIdx = urgencyOrder.firstIndex(of: card.urgency) ?? 0
        let statusIdx = statusOrder.firstIndex(of: card.status) ?? 0
        let catIdx = categoryOrder.firstIndex(of: card.category) ?? 8
        let aiBit = card.aiSource == .cloud ? 1 : 0
        let houseNum = extractHouseNumber(card.locationHint)
        let hasHouseNum = houseNum != nil ? 1 : 0

        let headerByte = UInt8(
            ((kindIdx & 0x03) << 6) |
            ((urgencyIdx & 0x03) << 4) |
            ((statusIdx & 0x03) << 2) |
            ((aiBit & 0x01) << 1) |
            hasHouseNum
        )

        let hops = max(0, min(8, card.relayHops))
        let catHopsByte = UInt8(((catIdx & 0x0F) << 4) | (hops & 0x0F))

        var streetIdx: UInt8 = streetIdxNone
        var inlineStreetData: Data?
        if let rawStreet = card.street?.trimmingCharacters(in: .whitespacesAndNewlines), !rawStreet.isEmpty {
            let norm = Validator.normalizeStreetName(rawStreet)
            if !norm.isEmpty, let entry = streetDict.indexByNormalized[norm] {
                streetIdx = UInt8(entry.index)
            } else {
                streetIdx = streetIdxInline
                inlineStreetData = truncateUtf8ByScalar(rawStreet, maxBytes: 48)
            }
        }

        let peopleByte: UInt8 = if let p = card.peopleCount, p >= 1 {
            UInt8(min(255, p))
        } else {
            0
        }

        let deltaMinRaw = Int64(floor(Double(card.clientCreatedAt - epoch2026Ms) / 60_000.0))
        let createdDeltaMin = UInt32(max(0, min(Int64(UInt32.max), deltaMinRaw)))

        let cardIdDigest = SHA256.hash(data: Data(card.id.utf8))
        let compSummary = compressSummaryClamped(card.summary)
        let trimmedAuthor = card.authorName.trimmingCharacters(in: .whitespacesAndNewlines)
        let authorBytes = truncateUtf8ByScalar(trimmedAuthor.isEmpty ? "Neighbor" : trimmedAuthor, maxBytes: 24)

        let hasHazard = card.hazardBlockage != nil
        let hasDeadline = (card.deadlineHoursRemaining ?? 0) > 0 && (card.deadlineHoursRemaining?.isFinite == true)
        let optFlags: UInt8 =
            (hasHazard ? 0x01 : 0) |
            (hasDeadline ? 0x02 : 0) |
            (card.needsSecondCheck ? 0x04 : 0)

        var out = Data()
        out.append(headerByte)
        out.append(catHopsByte)
        out.append(streetIdx)
        if let hn = houseNum {
            let v = UInt16(hn)
            out.append(UInt8((v >> 8) & 0xFF))
            out.append(UInt8(v & 0xFF))
        }
        if let inlineStreetData {
            out.append(UInt8(inlineStreetData.count))
            out.append(inlineStreetData)
        }
        out.append(peopleByte)
        out.append(UInt8((createdDeltaMin >> 24) & 0xFF))
        out.append(UInt8((createdDeltaMin >> 16) & 0xFF))
        out.append(UInt8((createdDeltaMin >> 8) & 0xFF))
        out.append(UInt8(createdDeltaMin & 0xFF))
        out.append(contentsOf: cardIdDigest.prefix(8))
        out.append(UInt8(compSummary.count))
        out.append(compSummary)
        out.append(UInt8(authorBytes.count))
        out.append(authorBytes)
        out.append(optFlags)

        if let blockage = card.hazardBlockage {
            let hIdx = hazardOrder.firstIndex(of: blockage) ?? 0
            out.append(UInt8(hIdx))
        }
        if hasDeadline, let hrs = card.deadlineHoursRemaining {
            let tenths = UInt16(max(1, min(65535, Int((hrs * 10.0).rounded()))))
            out.append(UInt8((tenths >> 8) & 0xFF))
            out.append(UInt8(tenths & 0xFF))
        }
        return out
    }

    private struct BinaryReader {
        let bytes: [UInt8]
        var offset: Int = 0

        var remaining: Int { bytes.count - offset }

        mutating func readUInt8() throws -> UInt8 {
            guard remaining >= 1 else { throw PorchCodecError.invalidPacket("Unexpected EOF uint8") }
            let v = bytes[offset]
            offset += 1
            return v
        }

        mutating func readUInt16BE() throws -> UInt16 {
            guard remaining >= 2 else { throw PorchCodecError.invalidPacket("Unexpected EOF uint16") }
            let v = (UInt16(bytes[offset]) << 8) | UInt16(bytes[offset + 1])
            offset += 2
            return v
        }

        mutating func readUInt32BE() throws -> UInt32 {
            guard remaining >= 4 else { throw PorchCodecError.invalidPacket("Unexpected EOF uint32") }
            let v =
                (UInt32(bytes[offset]) << 24) |
                (UInt32(bytes[offset + 1]) << 16) |
                (UInt32(bytes[offset + 2]) << 8) |
                UInt32(bytes[offset + 3])
            offset += 4
            return v
        }

        mutating func readInt64BE() throws -> Int64 {
            guard remaining >= 8 else { throw PorchCodecError.invalidPacket("Unexpected EOF int64") }
            var v: UInt64 = 0
            for i in 0..<8 {
                v = (v << 8) | UInt64(bytes[offset + i])
            }
            offset += 8
            return Int64(bitPattern: v)
        }

        mutating func readData(_ count: Int) throws -> Data {
            guard count >= 0, remaining >= count else {
                throw PorchCodecError.invalidPacket("Unexpected EOF reading \(count) bytes")
            }
            let data = Data(bytes[offset..<(offset + count)])
            offset += count
            return data
        }

        mutating func readStr8() throws -> String {
            let len = Int(try readUInt8())
            let data = try readData(len)
            guard let str = String(data: data, encoding: .utf8) else {
                throw PorchCodecError.invalidUtf8
            }
            return str
        }

        mutating func readStr16() throws -> String {
            let len = Int(try readUInt16BE())
            let data = try readData(len)
            guard let str = String(data: data, encoding: .utf8) else {
                throw PorchCodecError.invalidUtf8
            }
            return str
        }
    }

    private static func appendUInt16BE(_ data: inout Data, _ v: UInt16) {
        data.append(UInt8((v >> 8) & 0xFF))
        data.append(UInt8(v & 0xFF))
    }

    private static func appendUInt32BE(_ data: inout Data, _ v: UInt32) {
        data.append(UInt8((v >> 24) & 0xFF))
        data.append(UInt8((v >> 16) & 0xFF))
        data.append(UInt8((v >> 8) & 0xFF))
        data.append(UInt8(v & 0xFF))
    }

    private static func appendInt64BE(_ data: inout Data, _ v: Int64) {
        let u = UInt64(bitPattern: v)
        for shift in stride(from: 56, through: 0, by: -8) {
            data.append(UInt8((u >> shift) & 0xFF))
        }
    }

    private static func appendStr8(_ data: inout Data, _ str: String, maxBytes: Int = 255) {
        let bytes = truncateUtf8ByScalar(str, maxBytes: maxBytes)
        data.append(UInt8(bytes.count))
        data.append(bytes)
    }

    private static func appendStr16(_ data: inout Data, _ str: String) throws {
        let bytes = Data(str.utf8)
        guard bytes.count <= 65535 else { throw PorchCodecError.payloadTooLarge }
        appendUInt16BE(&data, UInt16(bytes.count))
        data.append(bytes)
    }

    static func decodeCompactCard(_ data: Data, streetDict: StreetDictionary) throws -> DecodedCompactCard {
        var reader = BinaryReader(bytes: [UInt8](data))
        let decoded = try decodeCompactCard(from: &reader, streetDict: streetDict)
        guard reader.remaining == 0 else {
            throw PorchCodecError.invalidPacket("Trailing bytes in compact card")
        }
        return decoded
    }

    private static func decodeCompactCard(
        from reader: inout BinaryReader,
        streetDict: StreetDictionary
    ) throws -> DecodedCompactCard {
        let headerByte = try reader.readUInt8()
        let kindIdx = Int((headerByte >> 6) & 0x03)
        let urgencyIdx = Int((headerByte >> 4) & 0x03)
        let statusIdx = Int((headerByte >> 2) & 0x03)
        let aiBit = Int((headerByte >> 1) & 0x01)
        let hasHouseNum = (headerByte & 0x01) == 1

        guard kindIdx < kindsOrder.count, urgencyIdx < urgencyOrder.count, statusIdx < statusOrder.count else {
            throw PorchCodecError.invalidPacket("Invalid compact card header enums")
        }

        let catHopsByte = try reader.readUInt8()
        let catIdx = Int((catHopsByte >> 4) & 0x0F)
        let relayHops = Int(catHopsByte & 0x0F)
        guard catIdx < categoryOrder.count else {
            throw PorchCodecError.invalidPacket("Invalid compact card category")
        }

        let streetIdx = try reader.readUInt8()
        let houseNumber: Int? = hasHouseNum ? Int(try reader.readUInt16BE()) : nil

        let street: String?
        if streetIdx == streetIdxInline {
            let len = Int(try reader.readUInt8())
            guard len >= 1, len <= 48 else {
                throw PorchCodecError.invalidPacket("Invalid inline street length")
            }
            let streetData = try reader.readData(len)
            guard let s = String(data: streetData, encoding: .utf8) else {
                throw PorchCodecError.invalidUtf8
            }
            street = s
        } else if streetIdx != streetIdxNone {
            guard Int(streetIdx) < streetDict.entries.count else {
                throw PorchCodecError.invalidPacket("Unknown street dictionary index")
            }
            street = streetDict.entries[Int(streetIdx)].name
        } else {
            street = nil
        }

        let peopleByte = try reader.readUInt8()
        let peopleCount: Int? = peopleByte == 0 ? nil : Int(peopleByte)

        let createdDeltaMin = Int64(try reader.readUInt32BE())
        let clientCreatedAt = epoch2026Ms + createdDeltaMin * 60_000

        let cardIdHash8 = try reader.readData(8)
        let summaryLen = Int(try reader.readUInt8())
        guard summaryLen >= 1, summaryLen <= 120 else {
            throw PorchCodecError.invalidPacket("Invalid compressed summary length")
        }
        let summary = try decompressDisasterText(try reader.readData(summaryLen))

        let authorLen = Int(try reader.readUInt8())
        guard authorLen >= 1, authorLen <= 24 else {
            throw PorchCodecError.invalidPacket("Invalid author length")
        }
        let authorData = try reader.readData(authorLen)
        guard let authorName = String(data: authorData, encoding: .utf8) else {
            throw PorchCodecError.invalidUtf8
        }

        let optFlags = try reader.readUInt8()
        let hasHazard = (optFlags & 0x01) != 0
        let hasDeadline = (optFlags & 0x02) != 0
        let needsSecondCheck = (optFlags & 0x04) != 0

        var hazardBlockage: CardHazardBlockage?
        if hasHazard {
            let hByte = Int(try reader.readUInt8())
            guard hByte < hazardOrder.count else {
                throw PorchCodecError.invalidPacket("Invalid compact card hazard index")
            }
            hazardBlockage = hazardOrder[hByte]
        }

        var deadlineHoursRemaining: Double?
        if hasDeadline {
            let tenths = try reader.readUInt16BE()
            deadlineHoursRemaining = Double(tenths) / 10.0
        }

        return DecodedCompactCard(
            kind: kindsOrder[kindIdx],
            urgency: urgencyOrder[urgencyIdx],
            status: statusOrder[statusIdx],
            aiSource: aiBit == 1 ? .cloud : .onDevice,
            category: categoryOrder[catIdx],
            relayHops: relayHops,
            street: street,
            houseNumber: houseNumber,
            peopleCount: peopleCount,
            clientCreatedAt: clientCreatedAt,
            cardIdHash8Hex: hexString(cardIdHash8),
            summary: summary,
            authorName: authorName,
            hazardBlockage: hazardBlockage,
            deadlineHoursRemaining: deadlineHoursRemaining,
            needsSecondCheck: needsSecondCheck
        )
    }

    static func compactCardToCardDoc(
        _ decoded: DecodedCompactCard,
        carrier: ZeroRadioCarrier,
        senderPubKeyBase64: String,
        signatureBase64: String,
        receivedAtMs: Int64
    ) -> CardDoc {
        let locationHint: String? = if let hn = decoded.houseNumber, let st = decoded.street {
            "\(hn) \(st)"
        } else {
            decoded.street
        }
        let provenance = carrier == .sound ? "Carried via sound" : "Carried via optical QR"
        let hazard: CardHazard? = decoded.hazardBlockage.map {
            CardHazard(blockage: $0, quote: String(decoded.summary.prefix(120)))
        }
        let deadline: CardDeadline? = decoded.deadlineHoursRemaining.map { hrs in
            CardDeadline(
                hoursRemaining: hrs,
                deadlineAtMs: decoded.clientCreatedAt + Int64((hrs * 3_600_000.0).rounded()),
                resourceLabel: "Time-sensitive need",
                quote: String(decoded.summary.prefix(120))
            )
        }

        return CardDoc(
            id: "zr-\(decoded.cardIdHash8Hex)",
            postId: "zr-post-\(decoded.cardIdHash8Hex)",
            rawText: "[Synced via zero-radio packet] \(decoded.summary)",
            kind: decoded.kind,
            category: decoded.category,
            urgency: decoded.urgency,
            summary: decoded.summary,
            peopleCount: decoded.peopleCount,
            locationHint: locationHint,
            street: decoded.street,
            status: decoded.status,
            aiSource: decoded.aiSource,
            routeCode: .neighborDevice,
            routeReason: provenance,
            authorUid: "zr:\(String(senderPubKeyBase64.prefix(12)))",
            authorName: decoded.authorName,
            clientCreatedAt: decoded.clientCreatedAt,
            createdAtMs: decoded.clientCreatedAt,
            hasPendingWrites: true,
            authorKey: senderPubKeyBase64,
            sig: signatureBase64,
            relayedByName: provenance,
            relayHops: min(8, decoded.relayHops + 1),
            statusUpdatedAt: receivedAtMs,
            needsSecondCheck: decoded.needsSecondCheck,
            hazard: hazard,
            deadline: deadline
        )
    }

    // MARK: - Canonical Calibration Verification & Wire JSON (Self-Contained)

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

    private static func formatFixed6(_ value: Double) -> String {
        let safe = value.isFinite ? value : 0.0
        let scaled = Int64(floor(safe * 1_000_000.0 + 0.5))
        let sign = scaled < 0 ? "-" : ""
        let absVal = scaled < 0 ? -scaled : scaled
        let whole = absVal / 1_000_000
        let frac = absVal % 1_000_000
        return "\(sign)\(whole)." + String(format: "%06lld", frac)
    }

    private static func canonicalDistilledPatchJSON(_ patch: DistilledPatch) -> String {
        "{" +
        "\"expectedCategory\":\(jsonString(patch.expectedCategory.rawValue))," +
        "\"expectedKind\":\(jsonString(patch.expectedKind.rawValue))," +
        "\"expectedUrgency\":\(jsonString(patch.expectedUrgency.rawValue))," +
        "\"patternLabel\":\(jsonString(patch.patternLabel))," +
        "\"rationale\":\(jsonString(patch.rationale))," +
        "\"syntheticExampleInput\":\(jsonString(patch.syntheticExampleInput))" +
        "}"
    }

    static func canonicalCalibrationSignableString(for profile: CalibrationProfileDoc) -> String {
        let criticalRecallJSON = profile.criticalRecall.flatMap { $0.isFinite ? formatFixed6($0) : nil } ?? "null"
        let patchesJSON = "[" + profile.patches.map(canonicalDistilledPatchJSON).joined(separator: ",") + "]"
        return calDomainPrefix +
            "{" +
            "\"criticalRecall\":\(criticalRecallJSON)," +
            "\"empiricalRisk\":\(formatFixed6(profile.empiricalRisk))," +
            "\"isWarmStart\":\(profile.isWarmStart ? "true" : "false")," +
            "\"modelFamily\":\(jsonString(profile.modelFamily.rawValue))," +
            "\"onDeviceCoverage\":\(formatFixed6(profile.onDeviceCoverage))," +
            "\"patches\":\(patchesJSON)," +
            "\"sampleCount\":\(profile.sampleCount)," +
            "\"signerUid\":\(jsonString(profile.signerUid))," +
            "\"targetAlpha\":\(formatFixed6(profile.targetAlpha))," +
            "\"threshold\":\(formatFixed6(profile.threshold))," +
            "\"updatedAtMs\":\(profile.updatedAtMs)," +
            "\"version\":\(profile.version)" +
            "}"
    }

    static func serializeCalibrationProfileWireJSON(_ profile: CalibrationProfileDoc) -> String {
        let criticalRecallJSON = profile.criticalRecall.flatMap { $0.isFinite ? formatFixed6($0) : nil } ?? "null"
        let patchesJSON = "[" + profile.patches.map(canonicalDistilledPatchJSON).joined(separator: ",") + "]"
        return "{" +
            "\"criticalRecall\":\(criticalRecallJSON)," +
            "\"empiricalRisk\":\(formatFixed6(profile.empiricalRisk))," +
            "\"isWarmStart\":\(profile.isWarmStart ? "true" : "false")," +
            "\"modelFamily\":\(jsonString(profile.modelFamily.rawValue))," +
            "\"onDeviceCoverage\":\(formatFixed6(profile.onDeviceCoverage))," +
            "\"patches\":\(patchesJSON)," +
            "\"sampleCount\":\(profile.sampleCount)," +
            "\"sig\":\(jsonString(profile.sig))," +
            "\"signerKey\":\(jsonString(profile.signerKey))," +
            "\"signerUid\":\(jsonString(profile.signerUid))," +
            "\"targetAlpha\":\(formatFixed6(profile.targetAlpha))," +
            "\"threshold\":\(formatFixed6(profile.threshold))," +
            "\"updatedAtMs\":\(profile.updatedAtMs)," +
            "\"version\":\(profile.version)" +
            "}"
    }

    static func verifyCalibrationProfileSignature(_ profile: CalibrationProfileDoc) -> Bool {
        let keyB64 = profile.signerKey.trimmingCharacters(in: .whitespacesAndNewlines)
        let sigB64 = profile.sig.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let keyData = Data(base64Encoded: keyB64),
              keyData.count == 32,
              let sigData = Data(base64Encoded: sigB64),
              sigData.count == 64,
              let pubKey = try? Curve25519.Signing.PublicKey(rawRepresentation: keyData) else {
            return false
        }
        let msg = Data(canonicalCalibrationSignableString(for: profile).utf8)
        return pubKey.isValidSignature(sigData, for: msg)
    }

    private static func serializeRelayCardJSON(_ c: RelayCard) -> String {
        var parts: [String] = [
            "\"aiSource\":\(jsonString(c.aiSource.rawValue))",
            "\"authorKey\":\(jsonString(c.authorKey))",
            "\"authorName\":\(jsonString(c.authorName))",
            "\"authorUid\":\(jsonString(c.authorUid))",
        ]
        if let v = c.calibrationProfileVersion {
            parts.append("\"calibrationProfileVersion\":\(v)")
        }
        parts.append("\"category\":\(jsonString(c.category.rawValue))")
        parts.append("\"clientCreatedAt\":\(c.clientCreatedAt)")
        if let v = c.conformalScore {
            parts.append("\"conformalScore\":\(v)")
        }
        if let v = c.conformalThreshold {
            parts.append("\"conformalThreshold\":\(v)")
        }
        if let d = c.deadline, let enc = try? JSONEncoder().encode(d), let str = String(data: enc, encoding: .utf8) {
            parts.append("\"deadline\":\(str)")
        }
        if let v = c.deferredFromOnDevice {
            parts.append("\"deferredFromOnDevice\":\(v ? "true" : "false")")
        }
        parts.append("\"duplicateOf\":\(c.duplicateOf.map(jsonString) ?? "null")")
        parts.append("\"fallbackReason\":\(c.fallbackReason.map(jsonString) ?? "null")")
        if let g = c.geo {
            parts.append("\"geo\":{\"accuracyM\":\(g.accuracyM),\"lat\":\(g.lat),\"lng\":\(g.lng)}")
        } else {
            parts.append("\"geo\":null")
        }
        if let h = c.hazard, let enc = try? JSONEncoder().encode(h), let str = String(data: enc, encoding: .utf8) {
            parts.append("\"hazard\":\(str)")
        }
        parts.append("\"id\":\(jsonString(c.id))")
        parts.append("\"kind\":\(jsonString(c.kind.rawValue))")
        parts.append("\"latencyMs\":\(c.latencyMs.map(String.init) ?? "null")")
        parts.append("\"locationHint\":\(c.locationHint.map(jsonString) ?? "null")")
        parts.append("\"modelVersion\":\(c.modelVersion.map(jsonString) ?? "null")")
        if let v = c.needsSecondCheck {
            parts.append("\"needsSecondCheck\":\(v ? "true" : "false")")
        }
        parts.append("\"peopleCount\":\(c.peopleCount.map(String.init) ?? "null")")
        parts.append("\"postId\":\(jsonString(c.postId))")
        parts.append("\"rawText\":\(jsonString(c.rawText))")
        parts.append("\"relayHops\":\(c.relayHops)")
        parts.append("\"relayedBy\":\(c.relayedBy.map(jsonString) ?? "null")")
        parts.append("\"relayedByName\":\(c.relayedByName.map(jsonString) ?? "null")")
        parts.append("\"routeCode\":\(jsonString(c.routeCode.rawValue))")
        parts.append("\"routeReason\":\(jsonString(c.routeReason))")
        parts.append("\"sig\":\(jsonString(c.sig))")
        parts.append("\"sortedByKey\":\(c.sortedByKey.map(jsonString) ?? "null")")
        parts.append("\"sortedByName\":\(c.sortedByName.map(jsonString) ?? "null")")
        parts.append("\"sortedBySig\":\(c.sortedBySig.map(jsonString) ?? "null")")
        parts.append("\"status\":\(jsonString(c.status.rawValue))")
        parts.append("\"statusUpdatedAt\":\(c.statusUpdatedAt)")
        parts.append("\"street\":\(c.street.map(jsonString) ?? "null")")
        parts.append("\"summary\":\(jsonString(c.summary))")
        if let s = c.supplyCapability, let enc = try? JSONEncoder().encode(s), let str = String(data: enc, encoding: .utf8) {
            parts.append("\"supplyCapability\":\(str)")
        }
        parts.append("\"urgency\":\(jsonString(c.urgency.rawValue))")
        return "{\(parts.joined(separator: ","))}"
    }

    // MARK: - SORT_REQUEST / SORT_RESPONSE Binary Payloads

    private static func encodeSortRequestBody(_ req: RelaySortRequest) throws -> Data {
        var out = Data()
        try appendStr16(&out, req.boardId)
        try appendStr16(&out, req.postId)
        try appendStr16(&out, req.authorUid)
        try appendStr16(&out, req.authorName)
        appendInt64BE(&out, req.clientCreatedAt)
        try appendStr16(&out, req.rawText)

        let streets = Array(req.knownStreets.prefix(80))
        out.append(UInt8(streets.count))
        for st in streets {
            appendStr8(&out, st, maxBytes: 120)
        }

        guard let authorKey = Data(base64Encoded: req.authorKey),
              authorKey.count == 32,
              let sig = Data(base64Encoded: req.rawNoteSig),
              sig.count == 64 else {
            throw PorchCodecError.invalidSortCryptoData
        }
        out.append(authorKey)
        out.append(sig)
        return out
    }

    private static func decodeSortRequestBody(_ payload: Data) throws -> RelaySortRequest {
        var reader = BinaryReader(bytes: [UInt8](payload))
        let boardId = try reader.readStr16()
        let postId = try reader.readStr16()
        let authorUid = try reader.readStr16()
        let authorName = try reader.readStr16()
        let clientCreatedAt = try reader.readInt64BE()
        let rawText = try reader.readStr16()

        let streetCount = Int(try reader.readUInt8())
        var knownStreets: [String] = []
        knownStreets.reserveCapacity(streetCount)
        for _ in 0..<streetCount {
            knownStreets.append(try reader.readStr8())
        }

        let authorKey = try reader.readData(32).base64EncodedString()
        let rawNoteSig = try reader.readData(64).base64EncodedString()
        guard reader.remaining == 0 else {
            throw PorchCodecError.invalidPacket("Trailing bytes in SORT_REQUEST")
        }

        return RelaySortRequest(
            boardId: boardId,
            postId: postId,
            rawText: rawText,
            authorUid: authorUid,
            authorName: authorName,
            clientCreatedAt: clientCreatedAt,
            knownStreets: knownStreets,
            authorKey: authorKey,
            rawNoteSig: rawNoteSig
        )
    }

    private static func encodeSortResponseBody(_ resp: RelaySortResponse) throws -> Data {
        var out = Data()
        try appendStr16(&out, resp.boardId)
        try appendStr16(&out, resp.postId)

        guard let hashBytes = bytesFromHex(resp.rawTextHash), hashBytes.count == 32 else {
            throw PorchCodecError.invalidSortCryptoData
        }
        out.append(hashBytes)
        appendStr8(&out, resp.modelVersion, maxBytes: 80)
        appendUInt32BE(&out, UInt32(max(0, resp.latencyMs)))
        try appendStr16(&out, resp.sorterUid)
        appendStr8(&out, resp.sorterName, maxBytes: 60)

        guard let sorterKey = Data(base64Encoded: resp.sorterKey),
              sorterKey.count == 32,
              let receiptSig = Data(base64Encoded: resp.receiptSig),
              receiptSig.count == 64 else {
            throw PorchCodecError.invalidSortCryptoData
        }
        out.append(sorterKey)
        out.append(receiptSig)

        out.append(UInt8(resp.items.count))
        for item in resp.items {
            let kindIdx = kindsOrder.firstIndex(of: item.kind) ?? 2
            let urgencyIdx = urgencyOrder.firstIndex(of: item.urgency) ?? 0
            let catIdx = categoryOrder.firstIndex(of: item.category) ?? 8
            out.append(UInt8(((kindIdx & 0x03) << 6) | ((urgencyIdx & 0x03) << 4) | (catIdx & 0x0F)))

            let hasPeople = (item.peopleCount ?? 0) >= 1
            let hasLoc = !(item.locationHint?.isEmpty ?? true)
            let hasStreet = !(item.street?.isEmpty ?? true)
            let hasQuote = !(item.quote?.isEmpty ?? true)
            let flagsByte: UInt8 =
                (hasPeople ? 0x01 : 0) |
                (hasLoc ? 0x02 : 0) |
                (hasStreet ? 0x04 : 0) |
                (hasQuote ? 0x08 : 0)
            out.append(flagsByte)

            if hasPeople, let p = item.peopleCount {
                appendUInt16BE(&out, UInt16(min(65535, p)))
            }
            let compSummary = compressSummaryClamped(item.summary)
            out.append(UInt8(compSummary.count))
            out.append(compSummary)

            if hasLoc, let loc = item.locationHint {
                appendStr8(&out, loc, maxBytes: 120)
            }
            if hasStreet, let st = item.street {
                appendStr8(&out, st, maxBytes: 120)
            }
            if hasQuote, let q = item.quote {
                try appendStr16(&out, q)
            }
            guard let itemSig = Data(base64Encoded: item.cardSortSig), itemSig.count == 64 else {
                throw PorchCodecError.invalidSortCryptoData
            }
            out.append(itemSig)
        }
        return out
    }

    private static func decodeSortResponseBody(_ payload: Data) throws -> RelaySortResponse {
        var reader = BinaryReader(bytes: [UInt8](payload))
        let boardId = try reader.readStr16()
        let postId = try reader.readStr16()
        let rawTextHash = hexString(try reader.readData(32))
        let modelVersion = try reader.readStr8()
        let latencyMs = Int(try reader.readUInt32BE())
        let sorterUid = try reader.readStr16()
        let sorterName = try reader.readStr8()
        let sorterKey = try reader.readData(32).base64EncodedString()
        let receiptSig = try reader.readData(64).base64EncodedString()

        let itemCount = Int(try reader.readUInt8())
        guard itemCount >= 1, itemCount <= 4 else {
            throw PorchCodecError.invalidPacket("Invalid SORT_RESPONSE item count")
        }

        var items: [RelaySortItem] = []
        items.reserveCapacity(itemCount)
        for _ in 0..<itemCount {
            let enumsByte = try reader.readUInt8()
            let kindIdx = Int((enumsByte >> 6) & 0x03)
            let urgencyIdx = Int((enumsByte >> 4) & 0x03)
            let catIdx = Int(enumsByte & 0x0F)
            guard kindIdx < kindsOrder.count, urgencyIdx < urgencyOrder.count, catIdx < categoryOrder.count else {
                throw PorchCodecError.invalidPacket("Invalid SORT_RESPONSE enums")
            }

            let flagsByte = try reader.readUInt8()
            let peopleCount: Int? = (flagsByte & 0x01) != 0 ? Int(try reader.readUInt16BE()) : nil
            let compLen = Int(try reader.readUInt8())
            guard compLen >= 1, compLen <= 120 else {
                throw PorchCodecError.invalidPacket("Invalid SORT_RESPONSE summary len")
            }
            let summary = try decompressDisasterText(try reader.readData(compLen))
            let locationHint: String? = (flagsByte & 0x02) != 0 ? try reader.readStr8() : nil
            let street: String? = (flagsByte & 0x04) != 0 ? try reader.readStr8() : nil
            let quote: String? = (flagsByte & 0x08) != 0 ? try reader.readStr16() : nil
            let cardSortSig = try reader.readData(64).base64EncodedString()

            items.append(
                RelaySortItem(
                    kind: kindsOrder[kindIdx],
                    category: categoryOrder[catIdx],
                    urgency: urgencyOrder[urgencyIdx],
                    summary: summary,
                    peopleCount: peopleCount,
                    locationHint: locationHint,
                    street: street,
                    quote: quote,
                    cardSortSig: cardSortSig
                )
            )
        }

        guard reader.remaining == 0 else {
            throw PorchCodecError.invalidPacket("Trailing bytes in SORT_RESPONSE")
        }

        return RelaySortResponse(
            boardId: boardId,
            postId: postId,
            rawTextHash: rawTextHash,
            items: items,
            modelVersion: modelVersion,
            latencyMs: latencyMs,
            sorterUid: sorterUid,
            sorterName: sorterName,
            sorterKey: sorterKey,
            receiptSig: receiptSig
        )
    }

    // MARK: - PorchWirePacket Envelope

    static func encodeWirePacket(
        boardId: String,
        streetDict: StreetDictionary,
        privateKey: Curve25519.Signing.PrivateKey,
        body: WirePacketBodyInput
    ) throws -> Data {
        var flags: UInt16 = 0
        let packetType: PorchPacketType
        let payload: Data

        switch body {
        case let .compactCards(cards):
            guard cards.count <= 255 else { throw PorchCodecError.payloadTooLarge }
            packetType = .compactCards
            flags |= flagSummaryOnly
            var p = Data([UInt8(cards.count)])
            for card in cards {
                p.append(encodeCompactCard(card, streetDict: streetDict))
            }
            payload = p

        case let .calibrationProfile(profile):
            packetType = .calibrationProfile
            payload = Data(serializeCalibrationProfileWireJSON(profile).utf8)

        case let .sortRequest(req):
            packetType = .sortRequest
            payload = try encodeSortRequestBody(req)

        case let .sortResponse(resp):
            packetType = .sortResponse
            payload = try encodeSortResponseBody(resp)

        case let .fullRelayBundle(cards, gzip):
            packetType = .fullRelayBundle
            let json = "[" + cards.map(serializeRelayCardJSON).joined(separator: ",") + "]"
            let compressed = compressDisasterText(json)
            if gzip {
                flags |= flagGzip
                payload = try RelayProtocol.gzipCompress(compressed)
            } else {
                payload = compressed
            }
        }

        guard payload.count <= 65535 else {
            throw PorchCodecError.payloadTooLarge
        }

        let boardHash4 = computeBoardHash4(boardId)
        var headerPrefix = Data()
        headerPrefix.reserveCapacity(12)
        headerPrefix.append(wireMagic.0)
        headerPrefix.append(wireMagic.1)
        headerPrefix.append(wireVersion)
        headerPrefix.append(packetType.rawValue)
        headerPrefix.append(boardHash4)
        appendUInt16BE(&headerPrefix, UInt16(payload.count))
        appendUInt16BE(&headerPrefix, flags)

        var crcInput = headerPrefix
        crcInput.append(payload)
        let crc = crc16CcittFalse(crcInput)

        var packet = Data()
        packet.reserveCapacity(headerSize + payload.count + trailerSize)
        packet.append(headerPrefix)
        appendUInt16BE(&packet, crc)
        packet.append(payload)

        var signable = Data(wireDomainPrefix.utf8)
        signable.append(packet)
        let sig = try privateKey.signature(for: signable)
        packet.append(privateKey.publicKey.rawRepresentation)
        packet.append(sig)
        return packet
    }

    static func decodeWirePacket(
        _ packetData: Data,
        expectedBoardId: String,
        streetDict: StreetDictionary
    ) throws -> DecodedWirePacket {
        guard packetData.count >= headerSize + trailerSize else {
            throw PorchCodecError.invalidPacket("Packet shorter than header + trailer")
        }
        let bytes = [UInt8](packetData)
        guard bytes[0] == wireMagic.0, bytes[1] == wireMagic.1 else {
            throw PorchCodecError.invalidPacket("Invalid magic header")
        }
        guard bytes[2] == wireVersion else {
            throw PorchCodecError.invalidPacket("Unsupported wire version \(bytes[2])")
        }
        guard let packetType = PorchPacketType(rawValue: bytes[3]) else {
            throw PorchCodecError.invalidPacket("Unknown packetType 0x\(String(bytes[3], radix: 16))")
        }

        let expectedHash = [UInt8](computeBoardHash4(expectedBoardId))
        for i in 0..<4 where bytes[4 + i] != expectedHash[i] {
            throw PorchCodecError.boardHashMismatch
        }

        let payloadLen = Int((UInt16(bytes[8]) << 8) | UInt16(bytes[9]))
        let flags = (UInt16(bytes[10]) << 8) | UInt16(bytes[11])
        guard packetData.count == headerSize + payloadLen + trailerSize else {
            throw PorchCodecError.invalidPacket("Packet length mismatch")
        }

        let crcInPacket = (UInt16(bytes[12]) << 8) | UInt16(bytes[13])
        let payload = packetData.subdata(in: headerSize..<(headerSize + payloadLen))
        var crcInput = packetData.subdata(in: 0..<12)
        crcInput.append(payload)
        guard crc16CcittFalse(crcInput) == crcInPacket else {
            throw PorchCodecError.crcMismatch
        }

        let trailerStart = headerSize + payloadLen
        let senderPubKey = packetData.subdata(in: trailerStart..<(trailerStart + 32))
        let ed25519Sig = packetData.subdata(in: (trailerStart + 32)..<(trailerStart + trailerSize))

        guard let publicKey = try? Curve25519.Signing.PublicKey(rawRepresentation: senderPubKey) else {
            throw PorchCodecError.wireSignatureInvalid
        }
        var signable = Data(wireDomainPrefix.utf8)
        signable.append(packetData.subdata(in: 0..<trailerStart))
        guard publicKey.isValidSignature(ed25519Sig, for: signable) else {
            throw PorchCodecError.wireSignatureInvalid
        }

        let body: DecodedWireBody
        switch packetType {
        case .compactCards:
            var reader = BinaryReader(bytes: [UInt8](payload))
            let count = Int(try reader.readUInt8())
            var cards: [DecodedCompactCard] = []
            cards.reserveCapacity(count)
            for _ in 0..<count {
                cards.append(try decodeCompactCard(from: &reader, streetDict: streetDict))
            }
            guard reader.remaining == 0 else {
                throw PorchCodecError.invalidPacket("Trailing bytes in COMPACT_CARDS")
            }
            body = .compactCards(cards)

        case .calibrationProfile:
            let profile = try JSONDecoder().decode(CalibrationProfileDoc.self, from: payload)
            guard verifyCalibrationProfileSignature(profile) else {
                throw PorchCodecError.innerCalibrationSignatureInvalid
            }
            body = .calibrationProfile(profile)

        case .sortRequest:
            body = .sortRequest(try decodeSortRequestBody(payload))

        case .sortResponse:
            body = .sortResponse(try decodeSortResponseBody(payload))

        case .fullRelayBundle:
            let pBytes = [UInt8](payload)
            let isGzip = (flags & flagGzip) != 0 || (pBytes.count >= 2 && pBytes[0] == 0x1F && pBytes[1] == 0x8B)
            let dictData = isGzip ? try RelayProtocol.gzipDecompress(payload) : payload
            let jsonText = try decompressDisasterText(dictData)
            let cards = try JSONDecoder().decode([RelayCard].self, from: Data(jsonText.utf8))
            body = .fullRelayBundle(cards)
        }

        return DecodedWirePacket(
            version: bytes[2],
            packetType: packetType,
            boardHash4Hex: hexString(Data(bytes[4..<8])),
            flags: flags,
            crc16: crcInPacket,
            senderPubKeyBase64: senderPubKey.base64EncodedString(),
            signatureBase64: ed25519Sig.base64EncodedString(),
            body: body
        )
    }
}

enum CarryPacketScope: Equatable, Sendable {
    case urgent
    case all
}

enum CarryPacketSelection {
    static func selectCards(
        from cards: [CardDoc],
        scope: CarryPacketScope,
        singleCard: CardDoc? = nil
    ) -> [CardDoc] {
        if let singleCard {
            return [singleCard]
        }
        let unresolved = cards.filter { $0.status != .resolved && ($0.duplicateOf?.isEmpty ?? true) }
        let filtered: [CardDoc]
        if scope == .urgent {
            filtered = unresolved.filter {
                $0.urgency == .critical || $0.urgency == .high || $0.deadline != nil || $0.hazard != nil || $0.hasPendingWrites
            }
        } else {
            filtered = unresolved
        }
        return Array((filtered.isEmpty ? unresolved : filtered).prefix(24))
    }

    static func encodeCompactCardsPacket(
        cards: [CardDoc],
        scope: CarryPacketScope,
        singleCard: CardDoc? = nil,
        boardId: String,
        streetDict: StreetDictionary,
        privateKey: Curve25519.Signing.PrivateKey
    ) throws -> (cards: [CardDoc], data: Data)? {
        let selected = selectCards(from: cards, scope: scope, singleCard: singleCard)
        let compact = selected.map(CompactCardInput.init(card:))
        guard !compact.isEmpty else { return nil }
        let data = try PorchCodec.encodeWirePacket(
            boardId: boardId,
            streetDict: streetDict,
            privateKey: privateKey,
            body: .compactCards(compact)
        )
        return (selected, data)
    }
}
