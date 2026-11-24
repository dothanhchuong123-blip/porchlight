import Foundation
import os
import FirebaseAILogic

enum MergeAdviceRunResult: Equatable, Sendable {
    case noCandidates
    case unavailableOffline
    case completed(suggestions: [MergeSuggestion], aiSource: AiSource, modelVersion: String)
    case failed(reason: String)
}

struct RawMergePair: Equatable, Sendable {
    let a: String
    let b: String
    let verdict: String
    let quoteA: String
    let quoteB: String
    let reason: String
}

final class MergeAdvisor {
    static let maxCandidatePairs = 4
    static let duplicateRadiusMeters = 80.0
    static let matchRadiusMeters = 250.0

    private static let trailingStreetSuffixes: Set<String> = [
        "avenue", "street", "road", "drive", "lane", "court", "place",
        "boulevard", "highway", "circle", "trail", "parkway", "terrace", "way",
    ]

    private let logger = Logger(subsystem: "com.porchlight.app", category: "MergeAdvisor")
    private var ai: FirebaseAI { FirebaseAI.firebaseAI(backend: .googleAI()) }

    func advise(
        newCardIds: Set<String>?,
        allCards: [CardDoc],
        allowCloudFallback: Bool,
        onDeviceAvailable: Bool,
        cloudModelName: String = StructurerSpec.cloudModelName
    ) async -> MergeAdviceRunResult {
        let candidates = Self.pickCandidates(newCardIds: newCardIds, allCards: allCards)
        guard !candidates.isEmpty else {
            return .noCandidates
        }

        if !allowCloudFallback && !onDeviceAvailable {
            return .unavailableOffline
        }

        let prompt = Self.buildPrompt(for: candidates)
        let session: GenerativeModelSession
        if allowCloudFallback {
            let resolvedModel = cloudModelName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                ? StructurerSpec.cloudModelName
                : cloudModelName
            let cloudModel = ai.geminiModel(name: resolvedModel)
            let systemModel = FirebaseAI.SystemLanguageModel.default
            session = ai.generativeModelSession(
                model: HybridModel(primary: systemModel, secondary: cloudModel),
                instructions: MergeSpec.systemPrompt
            )
        } else {
            session = ai.generativeModelSession(
                model: FirebaseAI.SystemLanguageModel.default,
                instructions: MergeSpec.systemPrompt
            )
        }

        do {
            let response = try await session.respond(to: prompt, generating: MergeAdviceGenerationOutput.self)
            let rawModelVersion = String(response.rawResponse.modelVersion.prefix(80))
            let actualSource = NoteStructurer.aiSource(fromModelVersion: rawModelVersion)
            let jsonText = response.rawContent.jsonString
            let validated = Self.validateSuggestions(
                rawJsonText: jsonText,
                candidates: candidates,
                aiSource: actualSource,
                modelVersion: rawModelVersion
            )
            logger.info(
                "Merge check finished: candidates=\(candidates.count) suggestions=\(validated.count) source=\(actualSource.rawValue, privacy: .public) model=\(rawModelVersion, privacy: .public)"
            )
            return .completed(suggestions: validated, aiSource: actualSource, modelVersion: rawModelVersion)
        } catch {
            logger.warning("Merge check failed: \(error.localizedDescription, privacy: .public)")
            return .failed(reason: error.localizedDescription)
        }
    }

    // MARK: - Candidate Selection (Pure & Deterministic)

    static func pickCandidates(
        newCardIds: Set<String>?,
        allCards: [CardDoc],
        maxPairs: Int = maxCandidatePairs
    ) -> [MergeCandidatePair] {
        guard maxPairs > 0 else { return [] }

        let openCards = allCards
            .filter { card in
                card.status == .open &&
                ((card.duplicateOf?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty) ?? true)
            }
            .sorted { lhs, rhs in
                let lRank = urgencyRank(lhs.urgency)
                let rRank = urgencyRank(rhs.urgency)
                if lRank != rRank { return lRank < rRank }
                if lhs.clientCreatedAt != rhs.clientCreatedAt {
                    return lhs.clientCreatedAt > rhs.clientCreatedAt
                }
                return lhs.id < rhs.id
            }

        guard openCards.count >= 2 else { return [] }

        let scopeIds: Set<String>? = (newCardIds?.isEmpty == false) ? newCardIds : nil
        var duplicatePairs: [MergeCandidatePair] = []
        var matchPairs: [MergeCandidatePair] = []

        for i in 0..<(openCards.count - 1) {
            for j in (i + 1)..<openCards.count {
                let first = openCards[i]
                let second = openCards[j]
                if first.postId == second.postId { continue }
                if let scopeIds, !scopeIds.contains(first.id) && !scopeIds.contains(second.id) {
                    continue
                }

                let sameStreet = areSameStreet(first, second)
                let distMeters: Double? = if let g1 = first.geo, let g2 = second.geo {
                    distanceMeters(g1, g2)
                } else {
                    nil
                }

                if first.kind == second.kind && first.category == second.category {
                    let closeEnough = sameStreet || (distMeters.map { $0 <= duplicateRadiusMeters } ?? false)
                    if closeEnough {
                        duplicatePairs.append(
                            MergeCandidatePair(a: first, b: second, candidateKind: .duplicate)
                        )
                    }
                } else if (first.kind == .need && second.kind == .offer) || (first.kind == .offer && second.kind == .need) {
                    let needCard = first.kind == .need ? first : second
                    let offerCard = first.kind == .offer ? first : second
                    let compatible = isCompatibleMatch(need: needCard.category, offer: offerCard.category)
                    let closeEnough = sameStreet || (distMeters.map { $0 <= matchRadiusMeters } ?? false)
                    if compatible && closeEnough {
                        matchPairs.append(
                            MergeCandidatePair(a: needCard, b: offerCard, candidateKind: .match)
                        )
                    }
                }
            }
        }

        // Interleave duplicates and matches so both categories are represented within the 4-pair cap.
        var selected: [MergeCandidatePair] = []
        var dupIndex = 0
        var matchIndex = 0
        while selected.count < maxPairs && (dupIndex < duplicatePairs.count || matchIndex < matchPairs.count) {
            if dupIndex < duplicatePairs.count {
                selected.append(duplicatePairs[dupIndex])
                dupIndex += 1
            }
            if selected.count >= maxPairs { break }
            if matchIndex < matchPairs.count {
                selected.append(matchPairs[matchIndex])
                matchIndex += 1
            }
        }
        return selected
    }

    static func isCompatibleMatch(need: CardCategory, offer: CardCategory) -> Bool {
        if need == offer { return true }
        switch need {
        case .medical:
            return offer == .power || offer == .transport || offer == .supplies
        case .power:
            return offer == .supplies
        case .water, .food:
            return offer == .supplies || offer == .transport
        case .shelter:
            return offer == .power || offer == .supplies || offer == .transport
        case .rescue:
            return offer == .transport || offer == .medical
        case .supplies:
            return offer == .food || offer == .water
        case .transport, .other:
            return false
        }
    }

    static func extractNormalizedStreet(for card: CardDoc) -> (full: String, root: String)? {
        let rawSource: String?
        if let street = card.street?.trimmingCharacters(in: .whitespacesAndNewlines), !street.isEmpty {
            rawSource = street
        } else if let hint = card.locationHint?.trimmingCharacters(in: .whitespacesAndNewlines), !hint.isEmpty {
            let beforeComma = hint.split(separator: ",").first.map(String.init)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? hint
            let withoutClause = beforeComma.replacingOccurrences(
                of: #"\s+(?:near|by|at)\b.*$"#,
                with: "",
                options: [.regularExpression, .caseInsensitive]
            ).trimmingCharacters(in: .whitespacesAndNewlines)
            let withoutPrep = withoutClause.replacingOccurrences(
                of: #"^(?:at|on|near|by)\s+"#,
                with: "",
                options: [.regularExpression, .caseInsensitive]
            )
            let withoutHouse = withoutPrep.replacingOccurrences(
                of: #"^(?:(?:no\.?|#)\s*)?\d+[a-z]?(?:\s*[-–]\s*\d+[a-z]?)?\s+"#,
                with: "",
                options: [.regularExpression, .caseInsensitive]
            ).trimmingCharacters(in: .whitespacesAndNewlines)
            rawSource = withoutHouse.isEmpty ? nil : withoutHouse
        } else {
            rawSource = nil
        }

        guard let rawSource else { return nil }
        let full = Validator.normalizeStreetName(rawSource)
        guard !full.isEmpty else { return nil }

        var words = full.split(whereSeparator: { $0.isWhitespace }).map(String.init)
        if words.count > 1, let last = words.last, trailingStreetSuffixes.contains(last) {
            words.removeLast()
        }
        let root = words.joined(separator: " ")
        return (full: full, root: root.isEmpty ? full : root)
    }

    static func areSameStreet(_ lhs: CardDoc, _ rhs: CardDoc) -> Bool {
        guard let a = extractNormalizedStreet(for: lhs),
              let b = extractNormalizedStreet(for: rhs) else {
            return false
        }
        if a.full == b.full { return true }
        // Allow bare root name ("14 Elm" -> "elm") to match suffixed street ("Elm Rd" -> "elm road").
        if a.full == a.root && a.root.count >= 3 && a.root == b.root { return true }
        if b.full == b.root && b.root.count >= 3 && b.root == a.root { return true }
        return false
    }

    static func distanceMeters(_ a: CardGeoPoint, _ b: CardGeoPoint) -> Double {
        let earthRadiusM = 6_371_000.0
        let dLat = (b.lat - a.lat) * .pi / 180.0
        let dLng = (b.lng - a.lng) * .pi / 180.0
        let lat1 = a.lat * .pi / 180.0
        let lat2 = b.lat * .pi / 180.0
        let sinHalfLat = sin(dLat / 2.0)
        let sinHalfLng = sin(dLng / 2.0)
        let h = sinHalfLat * sinHalfLat + cos(lat1) * cos(lat2) * sinHalfLng * sinHalfLng
        return 2.0 * earthRadiusM * asin(min(1.0, sqrt(h)))
    }

    // MARK: - Prompt & Validation

    static func buildPrompt(for candidates: [MergeCandidatePair]) -> String {
        let lines = candidates.enumerated().map { idx, pair in
            let hintA = pair.a.street ?? pair.a.locationHint ?? "no street"
            let hintB = pair.b.street ?? pair.b.locationHint ?? "no street"
            return """
            \(idx + 1)) a="\(pair.a.id)" (\(pair.a.kind.rawValue), \(pair.a.category.rawValue), \(hintA), \(pair.a.authorName)): rawText="\(String(pair.a.rawText.prefix(400)))"
               b="\(pair.b.id)" (\(pair.b.kind.rawValue), \(pair.b.category.rawValue), \(hintB), \(pair.b.authorName)): rawText="\(String(pair.b.rawText.prefix(400)))"
            """
        }
        return "Candidate pairs:\n\(lines.joined(separator: "\n"))"
    }

    static func validateSuggestions(
        rawJsonText: String,
        candidates: [MergeCandidatePair],
        aiSource: AiSource,
        modelVersion: String
    ) -> [MergeSuggestion] {
        let trimmed = rawJsonText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty,
              let data = trimmed.data(using: .utf8),
              let parsed = try? JSONSerialization.jsonObject(with: data, options: []),
              let obj = parsed as? [String: Any],
              let rawPairs = obj["pairs"] as? [Any] else {
            return []
        }

        let extracted: [RawMergePair] = rawPairs.compactMap { item in
            guard let dict = item as? [String: Any],
                  let a = dict["a"] as? String,
                  let b = dict["b"] as? String,
                  let verdict = dict["verdict"] as? String,
                  let quoteA = dict["quoteA"] as? String,
                  let quoteB = dict["quoteB"] as? String,
                  let reason = dict["reason"] as? String else {
                return nil
            }
            return RawMergePair(a: a, b: b, verdict: verdict, quoteA: quoteA, quoteB: quoteB, reason: reason)
        }

        return validateSuggestions(
            rawPairs: extracted,
            candidates: candidates,
            aiSource: aiSource,
            modelVersion: modelVersion
        )
    }

    static func validateSuggestions(
        rawPairs: [RawMergePair],
        candidates: [MergeCandidatePair],
        aiSource: AiSource,
        modelVersion: String
    ) -> [MergeSuggestion] {
        var seenKeys: Set<String> = []
        var results: [MergeSuggestion] = []

        for pair in rawPairs {
            let verdictToken = pair.verdict.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            guard let verdict = MergeVerdict(rawValue: verdictToken),
                  verdict == .same || verdict == .match else {
                continue
            }

            let idA = pair.a.trimmingCharacters(in: .whitespacesAndNewlines)
            let idB = pair.b.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !idA.isEmpty, !idB.isEmpty, idA != idB else { continue }

            let matchedCandidate: MergeCandidatePair?
            let swappedOrder: Bool
            if let direct = candidates.first(where: { $0.a.id == idA && $0.b.id == idB }) {
                matchedCandidate = direct
                swappedOrder = false
            } else if let reversed = candidates.first(where: { $0.a.id == idB && $0.b.id == idA }) {
                matchedCandidate = reversed
                swappedOrder = true
            } else {
                matchedCandidate = nil
                swappedOrder = false
            }

            guard let candidate = matchedCandidate else { continue }

            let rawQuoteA = swappedOrder ? pair.quoteB : pair.quoteA
            let rawQuoteB = swappedOrder ? pair.quoteA : pair.quoteB

            guard let verifiedQuoteA = Validator.verifyQuote(rawQuoteA, rawText: candidate.a.rawText),
                  let verifiedQuoteB = Validator.verifyQuote(rawQuoteB, rawText: candidate.b.rawText) else {
                continue
            }

            let clampedReason = Validator.clampSummary(pair.reason)
            guard !clampedReason.isEmpty else { continue }

            let key = MergeSuggestion.pairKey(candidate.a.id, candidate.b.id)
            guard seenKeys.insert(key).inserted else { continue }

            results.append(
                MergeSuggestion(
                    cardAId: candidate.a.id,
                    cardBId: candidate.b.id,
                    verdict: verdict,
                    quoteA: verifiedQuoteA,
                    quoteB: verifiedQuoteB,
                    reason: clampedReason,
                    aiSource: aiSource,
                    modelVersion: modelVersion
                )
            )
        }

        return results
    }

    private static func urgencyRank(_ urgency: CardUrgency) -> Int {
        switch urgency {
        case .critical: return 0
        case .high: return 1
        case .normal: return 2
        }
    }
}
