import Foundation

struct ExtractedPhysicsResult: Equatable, Sendable {
    let hazard: CardHazard?
    let deadline: CardDeadline?
    let supplyCapability: CardSupplyCapability?
    let warnings: [String]
}

enum PhysicsValidator {
    static let maxLabelLength = 40
    static let minDeadlineHours = 0.1
    static let maxDeadlineHours = 720.0
    static let minSupplyCapacity = 1
    static let maxSupplyCapacity = 500
    private static let msPerHour = 3_600_000.0
    private static let durationContextRadius = 24

    static let explicitDurationNumericPattern =
        #"\b(\d+(?:\.\d+)?|half(?:\s+an?)?|one|two|three|four|five|six|seven|eight|ten|twelve|couple(?:\s+of)?|few)\s*(m|min|mins|minute|minutes|h|hr|hrs|hour|hours|day|days)\b"#

    static let explicitDurationWindowPattern =
        #"\b(tonight|before dark|by dark|by sundown|until morning)\b"#

    private static let numericRegex = try! NSRegularExpression(
        pattern: explicitDurationNumericPattern,
        options: [.caseInsensitive]
    )

    private static let windowRegex = try! NSRegularExpression(
        pattern: explicitDurationWindowPattern,
        options: [.caseInsensitive]
    )

    static let promptFragment = """
    Optional physical world-model fields on each item (return null unless explicitly stated in the message):
    - hazard: { "blockage": "vehicle_only" | "impassable_all" | "live_wire_avoid", "quote": string } or null. Use only for physical road/bridge/wire blockages with an exact substring quote.
    - deadline: { "hoursRemaining": number, "resourceLabel": string, "quote": string } or null. Use ONLY when the message states an explicit remaining duration (e.g. "3 hours left", "90 mins", "before dark") with an exact substring quote. Never guess a duration.
    - supplyCapability: { "item": string, "capacityCount": integer, "quote": string } or null. Use for offers with concrete capacity or bridge equipment (e.g. "can power 3 fridges" -> capacityCount: 3, "100 ft heavy extension cord" -> capacityCount: 1) with an exact substring quote.
    """

    private static func collapseWhitespace(_ string: String) -> String {
        string.replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private static func trimTrailingWhitespace(_ string: String) -> String {
        var result = string
        while let last = result.last, last.isWhitespace {
            result.removeLast()
        }
        return result
    }

    private static func normalizeLabel(_ raw: Any?, maxLength: Int = maxLabelLength) -> String? {
        guard let str = raw as? String else { return nil }
        let collapsed = collapseWhitespace(str)
        guard !collapsed.isEmpty else { return nil }
        let lowered = collapsed.lowercased()
        if lowered == "null" || lowered == "none" || lowered == "n/a" {
            return nil
        }
        if collapsed.count <= maxLength {
            return collapsed
        }
        let prefix = String(collapsed.prefix(maxLength - 1))
        return "\(trimTrailingWhitespace(prefix))…"
    }

    private static func finiteDouble(_ raw: Any?) -> Double? {
        guard let num = raw as? NSNumber else { return nil }
        if CFGetTypeID(num) == CFBooleanGetTypeID() { return nil }
        let dbl = num.doubleValue
        return dbl.isFinite ? dbl : nil
    }

    private static func matchesDurationRegex(_ text: String) -> Bool {
        let range = NSRange(text.startIndex..<text.endIndex, in: text)
        if numericRegex.firstMatch(in: text, options: [], range: range) != nil {
            return true
        }
        return windowRegex.firstMatch(in: text, options: [], range: range) != nil
    }

    private static func isSentenceBoundary(_ chars: [Character], index: Int) -> Bool {
        let ch = chars[index]
        if ch == "\n" || ch == "!" || ch == "?" || ch == ";" {
            return true
        }
        if ch == "." {
            let prevIsDigit = index > 0 && chars[index - 1].isASCII && chars[index - 1].isNumber
            let nextIsDigit = index + 1 < chars.count && chars[index + 1].isASCII && chars[index + 1].isNumber
            return !(prevIsDigit && nextIsDigit)
        }
        return false
    }

    private static func sliceLocalSentenceWindow(
        haystack: String,
        matchStart: String.Index,
        matchEnd: String.Index
    ) -> String {
        let chars = Array(haystack)
        let matchStartOffset = haystack.distance(from: haystack.startIndex, to: matchStart)
        let matchEndOffset = haystack.distance(from: haystack.startIndex, to: matchEnd)

        let minStart = max(0, matchStartOffset - durationContextRadius)
        var start = matchStartOffset
        while start > minStart {
            if isSentenceBoundary(chars, index: start - 1) {
                break
            }
            start -= 1
        }

        let maxEnd = min(chars.count, matchEndOffset + durationContextRadius)
        var end = min(chars.count, matchEndOffset)
        while end < maxEnd {
            if isSentenceBoundary(chars, index: end) {
                break
            }
            end += 1
        }

        return String(chars[start..<end])
    }

    static func hasExplicitDuration(quote: String, rawText: String) -> Bool {
        let cleanQuote = collapseWhitespace(quote)
        guard !cleanQuote.isEmpty else { return false }
        if matchesDurationRegex(cleanQuote) {
            return true
        }

        let normalizedLines = rawText
            .replacingOccurrences(of: "\r\n", with: "\n")
            .replacingOccurrences(of: "\r", with: "\n")
            .replacingOccurrences(of: "[ \\t\\f\\v]+", with: " ", options: .regularExpression)
        if let range = normalizedLines.range(of: cleanQuote, options: [.caseInsensitive]) {
            let local = sliceLocalSentenceWindow(
                haystack: normalizedLines,
                matchStart: range.lowerBound,
                matchEnd: range.upperBound
            )
            return matchesDurationRegex(local)
        }

        let collapsed = rawText.replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
        guard let range = collapsed.range(of: cleanQuote, options: [.caseInsensitive]) else {
            return false
        }
        let local = sliceLocalSentenceWindow(
            haystack: collapsed,
            matchStart: range.lowerBound,
            matchEnd: range.upperBound
        )
        return matchesDurationRegex(local)
    }

    static func validateHazard(_ raw: Any?, rawText: String?) -> CardHazard? {
        guard let dict = raw as? [String: Any], let rawText else { return nil }
        guard let rawBlockage = dict["blockage"] as? String else { return nil }
        let token = rawBlockage.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard let blockage = CardHazardBlockage(rawValue: token) else { return nil }
        guard let quote = Validator.verifyQuote(dict["quote"], rawText: rawText) else { return nil }
        return CardHazard(blockage: blockage, quote: quote)
    }

    static func validateDeadline(
        _ raw: Any?,
        rawText: String?,
        cardClientCreatedAtMs: Int64
    ) -> CardDeadline? {
        guard let dict = raw as? [String: Any], let rawText, cardClientCreatedAtMs >= 0 else {
            return nil
        }
        guard let hoursRemaining = finiteDouble(dict["hoursRemaining"]),
              hoursRemaining >= minDeadlineHours,
              hoursRemaining <= maxDeadlineHours else {
            return nil
        }
        guard let quote = Validator.verifyQuote(dict["quote"], rawText: rawText) else {
            return nil
        }
        guard hasExplicitDuration(quote: quote, rawText: rawText) else {
            return nil
        }
        guard let resourceLabel = normalizeLabel(dict["resourceLabel"]) else {
            return nil
        }

        let deltaMs = Int64(floor(hoursRemaining * msPerHour + 0.5))
        return CardDeadline(
            hoursRemaining: hoursRemaining,
            deadlineAtMs: cardClientCreatedAtMs + deltaMs,
            resourceLabel: resourceLabel,
            quote: quote
        )
    }

    static func validateSupplyCapability(_ raw: Any?, rawText: String?) -> CardSupplyCapability? {
        guard let dict = raw as? [String: Any], let rawText else { return nil }
        guard let quote = Validator.verifyQuote(dict["quote"], rawText: rawText) else { return nil }
        guard let item = normalizeLabel(dict["item"]) else { return nil }
        guard let rawCap = finiteDouble(dict["capacityCount"]) else { return nil }
        let rounded = Int(floor(rawCap + 0.5))
        guard rounded >= minSupplyCapacity else { return nil }
        return CardSupplyCapability(
            item: item,
            capacityCount: min(maxSupplyCapacity, rounded),
            quote: quote
        )
    }

    static func extractValidatedPhysics(
        rawItem: Any?,
        rawText: String?,
        cardClientCreatedAtMs: Int64
    ) -> ExtractedPhysicsResult {
        guard let dict = rawItem as? [String: Any] else {
            return ExtractedPhysicsResult(hazard: nil, deadline: nil, supplyCapability: nil, warnings: [])
        }
        var warnings: [String] = []

        let rawHazard = dict["hazard"]
        let hazard = validateHazard(rawHazard, rawText: rawText)
        if let rawHazard, !(rawHazard is NSNull), hazard == nil {
            warnings.append("Dropped ungrounded or invalid hazard predicate")
        }

        let rawDeadline = dict["deadline"]
        let deadline = validateDeadline(
            rawDeadline,
            rawText: rawText,
            cardClientCreatedAtMs: cardClientCreatedAtMs
        )
        if let rawDeadline, !(rawDeadline is NSNull), deadline == nil {
            warnings.append("Dropped ungrounded or non-duration deadline predicate")
        }

        let rawSupply = dict["supplyCapability"]
        let supplyCapability = validateSupplyCapability(rawSupply, rawText: rawText)
        if let rawSupply, !(rawSupply is NSNull), supplyCapability == nil {
            warnings.append("Dropped ungrounded or invalid supplyCapability predicate")
        }

        return ExtractedPhysicsResult(
            hazard: hazard,
            deadline: deadline,
            supplyCapability: supplyCapability,
            warnings: warnings
        )
    }
}
