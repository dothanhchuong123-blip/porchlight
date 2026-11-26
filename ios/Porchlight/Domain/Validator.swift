import Foundation

enum ValidationResult: Equatable, Sendable {
    case success(items: [StructuredCardDraft], warnings: [String])
    case failure(reason: String)

    var isOK: Bool {
        if case .success = self { return true }
        return false
    }
}

enum Validator {
    static let maxCards = 4
    static let maxSummaryLength = 80
    static let maxLocationLength = 120
    static let maxPeopleCount = 10_000
    static let maxQuoteLength = 120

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

    /// Keeps a model-provided quote only if it really appears in the note.
    /// Small models paraphrase; a paraphrased "quote" would highlight nothing, so it is dropped.
    static func verifyQuote(_ raw: Any?, rawText: String?) -> String? {
        guard let rawStr = raw as? String, let rawText else { return nil }
        let collapsed = collapseWhitespace(rawStr)
        let stripped = collapsed.replacingOccurrences(
            of: #"^["'“”]+|["'“”.,;]+$"#,
            with: "",
            options: .regularExpression
        )
        guard stripped.count >= 3, stripped.count <= maxQuoteLength else { return nil }
        let haystack = rawText
            .replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
            .lowercased()
        return haystack.contains(stripped.lowercased()) ? stripped : nil
    }

    static func clampSummary(_ raw: String) -> String {
        let collapsed = collapseWhitespace(raw)
        if collapsed.count <= maxSummaryLength {
            return collapsed
        }
        let prefix = String(collapsed.prefix(maxSummaryLength - 1))
        return "\(trimTrailingWhitespace(prefix))…"
    }

    static func normalizeLocationHint(_ raw: Any?) -> String? {
        guard let rawStr = raw as? String else { return nil }
        let collapsed = collapseWhitespace(rawStr)
        guard !collapsed.isEmpty else { return nil }
        let lowered = collapsed.lowercased()
        if lowered == "null" || lowered == "none" || lowered == "n/a" {
            return nil
        }
        if collapsed.count <= maxLocationLength {
            return collapsed
        }
        let prefix = String(collapsed.prefix(maxLocationLength - 1))
        return "\(trimTrailingWhitespace(prefix))…"
    }

    static func normalizePeopleCount(_ raw: Any?) -> Int? {
        guard let num = raw as? NSNumber else { return nil }
        if CFGetTypeID(num) == CFBooleanGetTypeID() { return nil }
        let dbl = num.doubleValue
        guard dbl.isFinite else { return nil }
        let rounded = Int(floor(dbl + 0.5))
        guard rounded >= 1 else { return nil }
        return min(rounded, maxPeopleCount)
    }

    static func verifyStreet(_ raw: Any?, knownStreets: [String]?) -> String? {
        guard let rawStr = raw as? String, let knownStreets, !knownStreets.isEmpty else {
            return nil
        }
        let needle = normalizeStreetName(rawStr)
        guard !needle.isEmpty else { return nil }
        for street in knownStreets {
            let clean = street.trimmingCharacters(in: .whitespacesAndNewlines)
            if !clean.isEmpty && normalizeStreetName(clean) == needle {
                return clean
            }
        }

        let needleTokens = needle.split(separator: " ").map(String.init)
        let needleType = getStreetTypeToken(needleTokens)
        let needleCore = extractStreetCoreTokens(needleTokens)
        guard !needleCore.isEmpty else { return nil }
        let needleCoreKey = needleCore.joined(separator: " ")

        var matched: String?
        for street in knownStreets {
            let clean = street.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !clean.isEmpty else { continue }
            let candTokens = normalizeStreetName(clean).split(separator: " ").map(String.init)
            let candType = getStreetTypeToken(candTokens)
            let candCore = extractStreetCoreTokens(candTokens)
            guard candCore.joined(separator: " ") == needleCoreKey else { continue }
            if let needleType, let candType, needleType != candType { continue }
            if matched != nil {
                if let needleType, candType == needleType {
                    matched = clean
                }
                continue
            }
            matched = clean
        }
        return matched
    }

    private static let specialLatinFold: [Character: String] = [
        "đ": "d", "Đ": "D",
        "ð": "d", "Ð": "D",
        "ß": "ss",
        "ø": "o", "Ø": "O",
        "æ": "ae", "Æ": "AE",
        "œ": "oe", "Œ": "OE",
        "ł": "l", "Ł": "L",
        "þ": "th", "Þ": "TH",
        "ı": "i",
    ]

    static func foldLatinAccents(_ input: String) -> String {
        var prefolded = ""
        prefolded.reserveCapacity(input.count)
        for ch in input {
            if let mapped = specialLatinFold[ch] {
                prefolded.append(mapped)
            } else {
                prefolded.append(ch)
            }
        }
        let decomposed = prefolded.decomposedStringWithCanonicalMapping
        var out = ""
        out.reserveCapacity(decomposed.count)
        for scalar in decomposed.unicodeScalars {
            if scalar.properties.generalCategory == .nonspacingMark { continue }
            out.unicodeScalars.append(scalar)
        }
        return out
    }

    private static let streetSuffixes: [String: String] = [
        "ave": "avenue", "av": "avenue", "avenue": "avenue",
        "avda": "avenida",
        "st": "street", "str": "street", "street": "street",
        "rd": "road", "road": "road",
        "dr": "drive", "drive": "drive",
        "ln": "lane", "lane": "lane",
        "ct": "court", "court": "court",
        "pl": "place", "place": "place",
        "blvd": "boulevard", "bd": "boulevard", "boulevard": "boulevard",
        "hwy": "highway", "highway": "highway",
        "cir": "circle", "circle": "circle",
        "trl": "trail", "tr": "trail", "trail": "trail",
        "pkwy": "parkway", "parkway": "parkway",
        "ter": "terrace", "terrace": "terrace",
        "way": "way",
    ]

    private static let directionExpansions: [String: String] = [
        "n": "north", "s": "south", "e": "east", "w": "west",
    ]

    private static let directionCanonical: Set<String> = Set(directionExpansions.values)

    private static let streetTypeTokens: Set<String> = [
        "road", "street", "lane", "court", "drive", "avenue", "boulevard",
        "highway", "place", "circle", "terrace", "parkway", "trail", "way",
        "duong", "pho", "hem", "ngo", "ql",
        "rue", "impasse", "allee", "chemin", "cours", "quai", "passage", "square", "route",
        "calle", "avenida", "rua", "paseo", "plaza", "carrer", "camino", "travessa", "estrada",
        "via", "viale", "corso", "piazza", "vicolo", "largo", "strada",
        "strasse", "weg", "platz", "gasse", "ring",
    ]

    private static let streetConnectors: Set<String> = [
        "de", "du", "des", "la", "le", "les", "del", "della",
        "di", "da", "do", "dos", "das", "van", "von", "d", "l",
    ]

    static func getStreetTypeToken(_ tokens: [String]) -> String? {
        guard !tokens.isEmpty else { return nil }
        if let last = tokens.last, streetTypeTokens.contains(last) { return last }
        if let first = tokens.first, streetTypeTokens.contains(first) { return first }
        return nil
    }

    static func extractStreetCoreTokens(_ tokens: [String]) -> [String] {
        var start = 0
        var end = tokens.count
        while start < end && (streetTypeTokens.contains(tokens[start]) || directionCanonical.contains(tokens[start])) {
            start += 1
        }
        while end > start && (streetTypeTokens.contains(tokens[end - 1]) || directionCanonical.contains(tokens[end - 1])) {
            end -= 1
        }
        guard start < end else { return [] }
        let sliced = Array(tokens[start..<end])
        let filtered = sliced.filter { !streetConnectors.contains($0) }
        return filtered.isEmpty ? sliced : filtered
    }

    /// Accent-folds, lowercases, strips punctuation (preserving Unicode letters/digits),
    /// and expands street-type abbreviations and compass directions.
    static func normalizeStreetName(_ raw: String) -> String {
        let folded = foldLatinAccents(raw)
            .lowercased()
            .replacingOccurrences(of: "'", with: "")
            .replacingOccurrences(of: "’", with: "")

        var cleaned = ""
        cleaned.reserveCapacity(folded.count)
        for scalar in folded.unicodeScalars {
            if CharacterSet.letters.contains(scalar) || CharacterSet.decimalDigits.contains(scalar) {
                cleaned.unicodeScalars.append(scalar)
            } else {
                cleaned.append(" ")
            }
        }

        let words = cleaned.split(whereSeparator: { $0.isWhitespace }).map(String.init)
        let expanded = words.map { token -> String in
            if let suffix = streetSuffixes[token] { return suffix }
            if let dir = directionExpansions[token] { return dir }
            return token
        }
        return expanded.joined(separator: " ")
    }

    static func matchStreet<T>(_ streetText: String?, in streets: [T], normalizedKey: (T) -> String) -> T? {
        guard let streetText, !streets.isEmpty else { return nil }
        let queryNorm = normalizeStreetName(streetText)
        guard !queryNorm.isEmpty else { return nil }
        let queryTokens = queryNorm.split(separator: " ").map(String.init)
        guard !queryTokens.isEmpty else { return nil }
        let queryType = getStreetTypeToken(queryTokens)
        let queryCore = extractStreetCoreTokens(queryTokens)

        func overlap(_ a: [String], _ b: [String]) -> Double {
            guard !a.isEmpty, !b.isEmpty else { return 0 }
            let aSet = Set(a)
            let bSet = Set(b)
            var shared = 0
            var sharedCore = 0
            for tok in aSet where bSet.contains(tok) {
                shared += 1
                if !streetTypeTokens.contains(tok) && !directionCanonical.contains(tok) && !streetConnectors.contains(tok) {
                    sharedCore += 1
                }
            }
            guard sharedCore > 0 else { return 0 }
            return Double(2 * shared) / Double(aSet.count + bSet.count)
        }

        var best: T?
        var bestScore = 0.0
        var bestExactType = false
        var bestExactKey = false
        var bestLenDiff = Int.max

        for street in streets {
            let candNorm = normalizeStreetName(normalizedKey(street))
            guard !candNorm.isEmpty else { continue }
            let candTokens = candNorm.split(separator: " ").map(String.init)
            let fullScore = overlap(queryTokens, candTokens)
            let candCore = extractStreetCoreTokens(candTokens)
            let coreScore = (!queryCore.isEmpty && !candCore.isEmpty) ? overlap(queryCore, candCore) : 0.0

            guard fullScore >= 0.6 || coreScore >= 0.8 else { continue }
            let score = max(fullScore, coreScore * 0.99)
            let candType = getStreetTypeToken(candTokens)
            let exactType = queryType != nil && candType == queryType
            let exactKey = candNorm == queryNorm
            let lenDiff = abs(candTokens.count - queryTokens.count)

            let isBetter =
                score > bestScore + 1e-9 ||
                (abs(score - bestScore) <= 1e-9 &&
                    ((exactKey && !bestExactKey) ||
                        (exactKey == bestExactKey && exactType && !bestExactType) ||
                        (exactKey == bestExactKey && exactType == bestExactType && lenDiff < bestLenDiff)))

            if isBetter {
                best = street
                bestScore = score
                bestExactType = exactType
                bestExactKey = exactKey
                bestLenDiff = lenDiff
            }
        }
        return best
    }

    static func clampCardDraft(
        _ draft: StructuredCardDraft,
        knownStreets: [String]? = nil
    ) -> StructuredCardDraft {
        let clampedSummary = clampSummary(draft.summary)
        let summary = clampedSummary.isEmpty ? "Neighborhood update" : clampedSummary
        let street: String? = if let knownStreets {
            verifyStreet(draft.street, knownStreets: knownStreets)
        } else {
            normalizeLocationHint(draft.street)
        }
        return StructuredCardDraft(
            id: draft.id,
            kind: draft.kind,
            category: draft.category,
            urgency: draft.urgency,
            summary: summary,
            peopleCount: normalizePeopleCount(draft.peopleCount),
            locationHint: normalizeLocationHint(draft.locationHint),
            street: street,
            quote: draft.quote,
            conformalScore: draft.conformalScore,
            conformalThreshold: draft.conformalThreshold,
            needsSecondCheck: draft.needsSecondCheck,
            deferredFromOnDevice: draft.deferredFromOnDevice,
            calibrationProfileVersion: draft.calibrationProfileVersion,
            hazard: draft.hazard,
            deadline: draft.deadline,
            supplyCapability: draft.supplyCapability
        )
    }

    private static func normalizeToken(_ value: Any?) -> String? {
        guard let str = value as? String else { return nil }
        let trimmed = str.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        return trimmed.isEmpty ? nil : trimmed
    }

    static func validateStructuredOutput(
        _ rawJsonText: String,
        rawText: String? = nil,
        knownStreets: [String]? = nil,
        cardClientCreatedAtMs: Int64 = Int64(Date().timeIntervalSince1970 * 1000)
    ) -> ValidationResult {
        let trimmed = rawJsonText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else {
            return .failure(reason: "Model returned an empty response")
        }

        guard let data = trimmed.data(using: .utf8) else {
            return .failure(reason: "Model output was not valid JSON")
        }

        let parsed: Any
        do {
            parsed = try JSONSerialization.jsonObject(with: data, options: [])
        } catch {
            return .failure(reason: "Model output was not valid JSON")
        }

        guard let obj = parsed as? [String: Any], let rawItems = obj["items"] as? [Any] else {
            return .failure(reason: "Model output lacked an items array")
        }

        guard !rawItems.isEmpty else {
            return .failure(reason: "Model returned zero card items")
        }

        var warnings: [String] = []
        let slice = Array(rawItems.prefix(maxCards))
        if rawItems.count > maxCards {
            warnings.append("Clamped \(rawItems.count) items to \(maxCards)")
        }

        var validItems: [StructuredCardDraft] = []

        for (index, element) in slice.enumerated() {
            guard let rawItem = element as? [String: Any] else {
                warnings.append("Dropped item \(index + 1): not an object")
                continue
            }

            guard let rawKind = normalizeToken(rawItem["kind"]),
                  let kind = CardKind(rawValue: rawKind) else {
                warnings.append("Dropped item \(index + 1): unknown or missing kind")
                continue
            }

            guard let rawSummary = rawItem["summary"] as? String else {
                warnings.append("Dropped item \(index + 1): missing summary")
                continue
            }

            let summary = clampSummary(rawSummary)
            guard !summary.isEmpty else {
                warnings.append("Dropped item \(index + 1): blank summary")
                continue
            }

            let rawCategory = normalizeToken(rawItem["category"])
            let category: CardCategory
            if let rawCategory, let parsedCat = CardCategory(rawValue: rawCategory) {
                category = parsedCat
            } else {
                category = .other
                if let rawCategory {
                    warnings.append("Item \(index + 1): dropped unknown category \"\(rawCategory)\", used \"other\"")
                }
            }

            let rawUrgency = normalizeToken(rawItem["urgency"])
            let urgency: CardUrgency
            if let rawUrgency, let parsedUrgency = CardUrgency(rawValue: rawUrgency) {
                urgency = parsedUrgency
            } else {
                urgency = .normal
                if let rawUrgency {
                    warnings.append("Item \(index + 1): dropped unknown urgency \"\(rawUrgency)\", used \"normal\"")
                }
            }

            let physics = PhysicsValidator.extractValidatedPhysics(
                rawItem: rawItem,
                rawText: rawText,
                cardClientCreatedAtMs: cardClientCreatedAtMs
            )
            if !physics.warnings.isEmpty {
                warnings.append(contentsOf: physics.warnings)
            }

            validItems.append(
                StructuredCardDraft(
                    kind: kind,
                    category: category,
                    urgency: urgency,
                    summary: summary,
                    peopleCount: normalizePeopleCount(rawItem["peopleCount"]),
                    locationHint: normalizeLocationHint(rawItem["locationHint"]),
                    street: verifyStreet(rawItem["street"], knownStreets: knownStreets),
                    quote: verifyQuote(rawItem["quote"], rawText: rawText),
                    hazard: physics.hazard,
                    deadline: physics.deadline,
                    supplyCapability: physics.supplyCapability
                )
            )
        }

        if validItems.isEmpty {
            return .failure(reason: "No valid cards extracted from model output")
        }

        return .success(items: validItems, warnings: warnings)
    }
}
