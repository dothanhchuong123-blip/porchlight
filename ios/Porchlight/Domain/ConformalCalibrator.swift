import CryptoKit
import Foundation

struct NonConformityBreakdown: Equatable, Sendable {
    let quoteDeficit: Double
    let cueDeficit: Double
    let complexityRisk: Double
    let selfDisagreement: Double?
    let quorumDisagreement: Double?
}

struct NonConformityResult: Equatable, Sendable {
    let score: Double
    let threshold: Double
    let exceeded: Bool
    let needsSecondCheck: Bool
    let breakdown: NonConformityBreakdown
}

struct CalibrationPair: Equatable, Sendable {
    let score: Double
    let loss: Double
    let isCriticalGroundTruth: Bool
    let predictedCritical: Bool
    let reviewedAtMs: Int64?

    init(
        score: Double,
        loss: Double,
        isCriticalGroundTruth: Bool = false,
        predictedCritical: Bool = false,
        reviewedAtMs: Int64? = nil
    ) {
        self.score = score
        self.loss = loss
        self.isCriticalGroundTruth = isCriticalGroundTruth
        self.predictedCritical = predictedCritical
        self.reviewedAtMs = reviewedAtMs
    }
}

struct CalibrationOutput: Equatable, Sendable {
    let threshold: Double
    let crcThreshold: Double
    let sampleCount: Int
    let isWarmStart: Bool
    let empiricalRisk: Double
    let crcUpperBound: Double
    let onDeviceCoverage: Double
    let criticalRecall: Double?
}

struct RiskCoveragePoint: Equatable, Sendable {
    let alpha: Double
    let threshold: Double
    let empiricalRisk: Double
    let crcUpperBound: Double
    let onDeviceCoverage: Double
    let criticalRecall: Double?
}

enum ConformalCalibrator {
    static let quoteWeight: Double = 0.28
    static let cueWeight: Double = 0.32
    static let complexityWeight: Double = 0.15
    static let selfWeight: Double = 0.15
    static let quorumWeight: Double = 0.10

    static let defaultPriorThreshold: Double = 0.42
    static let minThreshold: Double = 0.08
    static let maxThreshold: Double = 0.92
    static let defaultMinCalibrationSamples: Int = 10
    static let defaultAciStepSize: Double = 0.05
    static let defaultTargetAlpha: Double = 0.05
    static let distilledPromptMaxChars: Int = 900
    static let distillationMaxPatches: Int = 3
    static let calibrationDomainPrefix = "porchlight:cal:v1:"

    private static let criticalCuePatterns: [NSRegularExpression] = [
        try! NSRegularExpression(
            pattern: #"\b(insulin|oxygen|concentrator|cpap|bipap|dialysis|nebulizer|epi[\s-]?pen|ventilator)\b"#,
            options: [.caseInsensitive]
        ),
        try! NSRegularExpression(
            pattern: #"\b(trapped|unconscious|not breathing|cannot breathe|can't breathe|chest pain|seizure|bleeding heavily|anaphylaxis|overdose)\b"#,
            options: [.caseInsensitive]
        ),
        try! NSRegularExpression(
            pattern: #"\b(rising water|on the roof|flooding inside|house flooded)\b"#,
            options: [.caseInsensitive]
        ),
        try! NSRegularExpression(
            pattern: #"\b(\d+(?:\.\d+)?|few|couple)\s*(h|hr|hrs|hour|hours|min|mins|minutes)\s*(left|remaining|of battery|of oxygen)\b"#,
            options: [.caseInsensitive]
        ),
    ]

    private static let urgentCuePatterns: [NSRegularExpression] = [
        try! NSRegularExpression(
            pattern: #"\b(downed (?:power )?line|live wire|sparking|gas leak|bridge (?:is )?(?:out|washed out|collapsed)|road washed out)\b"#,
            options: [.caseInsensitive]
        ),
        try! NSRegularExpression(
            pattern: #"\b(out of (?:drinking )?water|no drinking water|baby formula|elderly|wheelchair|stranded)\b"#,
            options: [.caseInsensitive]
        ),
    ]

    private static let sentenceDelimiterPattern = try! NSRegularExpression(pattern: #"[.!?;]+|\r?\n"#)
    private static let addressEntityPattern = try! NSRegularExpression(pattern: #"\b\d{1,5}\s+[A-Z][a-z]+\b"#)
    private static let contrastCuePattern = try! NSRegularExpression(
        pattern: #"\b(also|and i have|meanwhile|plus)\b"#,
        options: [.caseInsensitive]
    )

    private static func clamp(_ value: Double, min minVal: Double, max maxVal: Double) -> Double {
        guard value.isFinite else { return minVal }
        return Swift.min(maxVal, Swift.max(minVal, value))
    }

    private static func urgencyRank(_ urgency: CardUrgency) -> Int {
        switch urgency {
        case .critical: return 2
        case .high: return 1
        case .normal: return 0
        }
    }

    private static func normalizeStreetForComparison(_ street: String?) -> String {
        guard let street else { return "" }
        let trimmed = street.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? "" : Validator.normalizeStreetName(trimmed)
    }

    private static func computeQuoteDeficit(
        rawText: String,
        drafts: [StructuredCardDraft]
    ) -> Double {
        let trimmed = rawText.trimmingCharacters(in: .whitespacesAndNewlines)
        let denom = Double(max(1, min(trimmed.count, 240)))
        if drafts.isEmpty {
            return 1.0
        }

        let collapsedHaystack = rawText
            .replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression)
            .lowercased()

        var spans: [(start: Int, end: Int)] = []
        var hasUngrounded = false

        for draft in drafts {
            guard let verified = Validator.verifyQuote(draft.quote, rawText: rawText) else {
                hasUngrounded = true
                continue
            }
            if let range = collapsedHaystack.range(of: verified.lowercased()) {
                let start = collapsedHaystack.distance(from: collapsedHaystack.startIndex, to: range.lowerBound)
                let end = collapsedHaystack.distance(from: collapsedHaystack.startIndex, to: range.upperBound)
                spans.append((start: start, end: end))
            }
        }

        var uniqueQuoteChars = 0
        if !spans.isEmpty {
            spans.sort { lhs, rhs in
                lhs.start != rhs.start ? lhs.start < rhs.start : lhs.end < rhs.end
            }
            var curStart = spans[0].start
            var curEnd = spans[0].end
            for span in spans.dropFirst() {
                if span.start <= curEnd {
                    curEnd = max(curEnd, span.end)
                } else {
                    uniqueQuoteChars += curEnd - curStart
                    curStart = span.start
                    curEnd = span.end
                }
            }
            uniqueQuoteChars += curEnd - curStart
        }

        let rawDeficit = 1.0 - clamp(Double(uniqueQuoteChars) / denom, min: 0.0, max: 1.0)
        return hasUngrounded ? max(rawDeficit, 0.70) : rawDeficit
    }

    private static func computeCueDeficit(
        rawText: String,
        drafts: [StructuredCardDraft]
    ) -> Double {
        let normalized = rawText
            .replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .lowercased()
        guard !normalized.isEmpty else { return 0.0 }

        var maxRank = 0
        for draft in drafts {
            maxRank = max(maxRank, urgencyRank(draft.urgency))
        }

        let nsNorm = normalized as NSString
        let fullRange = NSRange(location: 0, length: nsNorm.length)

        let matchesCritical = criticalCuePatterns.contains {
            $0.firstMatch(in: normalized, range: fullRange) != nil
        }
        if matchesCritical && maxRank < 2 {
            return 1.0
        }

        let matchesUrgent = urgentCuePatterns.contains {
            $0.firstMatch(in: normalized, range: fullRange) != nil
        }
        if matchesUrgent && maxRank == 0 {
            return 0.65
        }

        return 0.0
    }

    private static func countNonEmptySegments(_ text: String) -> Int {
        let nsText = text as NSString
        let fullRange = NSRange(location: 0, length: nsText.length)
        let matches = sentenceDelimiterPattern.matches(in: text, range: fullRange)

        var count = 0
        var cursor = 0
        for match in matches {
            let len = match.range.location - cursor
            if len > 0 {
                let slice = nsText.substring(with: NSRange(location: cursor, length: len))
                if !slice.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                    count += 1
                }
            }
            cursor = match.range.location + match.range.length
        }
        if cursor < nsText.length {
            let tail = nsText.substring(from: cursor)
            if !tail.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                count += 1
            }
        }
        return max(1, count)
    }

    private static func computeComplexityRisk(
        rawText: String,
        drafts: [StructuredCardDraft]
    ) -> Double {
        let trimmed = rawText.trimmingCharacters(in: .whitespacesAndNewlines)
        let sentenceCount = countNonEmptySegments(trimmed)
        let clauseFactor = clamp(Double(sentenceCount - 1) / 4.0, min: 0.0, max: 1.0)
        let lengthFactor = clamp(Double(trimmed.count) / 1200.0, min: 0.0, max: 1.0)

        let nsRaw = rawText as NSString
        let fullRange = NSRange(location: 0, length: nsRaw.length)

        var addressSet = Set<String>()
        for match in addressEntityPattern.matches(in: rawText, range: fullRange) {
            let token = nsRaw.substring(with: match.range)
                .replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression)
                .lowercased()
            addressSet.insert(token)
        }

        var contrastSet = Set<String>()
        for match in contrastCuePattern.matches(in: rawText, range: fullRange) {
            let token = nsRaw.substring(with: match.range)
                .replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression)
                .lowercased()
            contrastSet.insert(token)
        }

        let entityMatches = addressSet.count + contrastSet.count
        let underSplitPenalty = (drafts.count == 1 && entityMatches >= 2) ? 1.0 : 0.0

        return clamp(
            0.40 * clauseFactor + 0.35 * lengthFactor + 0.25 * underSplitPenalty,
            min: 0.0,
            max: 1.0
        )
    }

    static func computeStructuredDisagreement(
        _ a: [StructuredCardDraft],
        _ b: [StructuredCardDraft]
    ) -> Double {
        if a.isEmpty && b.isEmpty { return 0.0 }
        if a.isEmpty || b.isEmpty { return 1.0 }

        let lengthPenalty = a.count != b.count ? 0.25 : 0.0
        let pairCount = min(a.count, b.count)
        var itemDiffSum = 0.0

        for idx in 0..<pairCount {
            let left = a[idx]
            let right = b[idx]
            let uDiff = left.urgency != right.urgency ? 1.0 : 0.0
            let kDiff = left.kind != right.kind ? 1.0 : 0.0
            let cDiff = left.category != right.category ? 1.0 : 0.0
            let stDiff = normalizeStreetForComparison(left.street) != normalizeStreetForComparison(right.street)
                ? 1.0
                : 0.0
            itemDiffSum += 0.45 * uDiff + 0.25 * kDiff + 0.15 * cDiff + 0.15 * stDiff
        }

        let meanItemDiff = itemDiffSum / Double(pairCount)
        return clamp(lengthPenalty + 0.75 * meanItemDiff, min: 0.0, max: 1.0)
    }

    static func shouldRunSelfProbe(fastScore: Double, knownStreetsCount: Int) -> Bool {
        knownStreetsCount >= 2 && fastScore >= 0.25 && fastScore <= 0.75
    }

    static func computeNonConformityScore(
        rawText: String,
        drafts: [StructuredCardDraft],
        knownStreets: [String]? = nil,
        threshold: Double = defaultPriorThreshold,
        selfProbeDrafts: [StructuredCardDraft]? = nil,
        peerQuorumDrafts: [StructuredCardDraft]? = nil
    ) -> NonConformityResult {
        _ = knownStreets
        let quoteDeficit = computeQuoteDeficit(rawText: rawText, drafts: drafts)
        let cueDeficit = computeCueDeficit(rawText: rawText, drafts: drafts)
        let complexityRisk = computeComplexityRisk(rawText: rawText, drafts: drafts)

        let selfDisagreement: Double? = selfProbeDrafts.map { computeStructuredDisagreement(drafts, $0) }
        let quorumDisagreement: Double? = peerQuorumDrafts.map { computeStructuredDisagreement(drafts, $0) }

        var weightedSum = quoteWeight * quoteDeficit + cueWeight * cueDeficit + complexityWeight * complexityRisk
        var weightTotal = quoteWeight + cueWeight + complexityWeight

        if let selfDisagreement {
            weightedSum += selfWeight * selfDisagreement
            weightTotal += selfWeight
        }
        if let quorumDisagreement {
            weightedSum += quorumWeight * quorumDisagreement
            weightTotal += quorumWeight
        }

        let score = clamp(weightedSum / weightTotal, min: 0.0, max: 1.0)
        let boundedThreshold = clamp(threshold, min: minThreshold, max: maxThreshold)
        let exceeded = score > boundedThreshold

        return NonConformityResult(
            score: score,
            threshold: boundedThreshold,
            exceeded: exceeded,
            needsSecondCheck: exceeded,
            breakdown: NonConformityBreakdown(
                quoteDeficit: quoteDeficit,
                cueDeficit: cueDeficit,
                complexityRisk: complexityRisk,
                selfDisagreement: selfDisagreement,
                quorumDisagreement: quorumDisagreement
            )
        )
    }

    static func stepAciThreshold(
        currentThreshold: Double,
        pair: CalibrationPair,
        targetAlpha: Double,
        stepSize: Double = defaultAciStepSize
    ) -> Double {
        let alpha = clamp(targetAlpha, min: 0.01, max: 0.30)
        let gamma = clamp(stepSize, min: 0.001, max: 0.50)
        let prev = clamp(currentThreshold, min: minThreshold, max: maxThreshold)
        let accepted = clamp(pair.score, min: 0.0, max: 1.0) <= prev
        let realizedLoss = accepted ? clamp(pair.loss, min: 0.0, max: 1.0) : 0.0
        return clamp(prev + gamma * (alpha - realizedLoss), min: minThreshold, max: maxThreshold)
    }

    static func calibrateConformalThreshold(
        pairs: [CalibrationPair],
        targetAlpha: Double,
        priorThreshold: Double = defaultPriorThreshold,
        minCalibrationSamples: Int = defaultMinCalibrationSamples,
        prevThreshold: Double? = nil,
        aciStepSize: Double = defaultAciStepSize
    ) -> CalibrationOutput {
        let alpha = clamp(targetAlpha, min: 0.01, max: 0.30)
        let prior = clamp(priorThreshold, min: minThreshold, max: maxThreshold)
        let minSamples = max(1, minCalibrationSamples)
        let n = pairs.count
        let isWarmStart = n < minSamples

        let normalizedPairs = pairs.map {
            CalibrationPair(
                score: clamp($0.score, min: 0.0, max: 1.0),
                loss: clamp($0.loss, min: 0.0, max: 1.0),
                isCriticalGroundTruth: $0.isCriticalGroundTruth,
                predictedCritical: $0.predictedCritical,
                reviewedAtMs: $0.reviewedAtMs
            )
        }

        let crcThreshold: Double
        if n > 0 {
            var candidateSet: Set<Double> = [0.0, 1.0]
            for pair in normalizedPairs {
                candidateSet.insert(pair.score)
            }
            let candidates = candidateSet.sorted()

            var bestLambda = 0.0
            for lambda in candidates {
                var acceptedLossSum = 0.0
                for pair in normalizedPairs where pair.score <= lambda {
                    acceptedLossSum += pair.loss
                }
                let rHat = (1.0 + acceptedLossSum) / Double(n + 1)
                if rHat <= alpha {
                    bestLambda = lambda
                }
            }
            crcThreshold = clamp(bestLambda, min: minThreshold, max: maxThreshold)
        } else {
            crcThreshold = prior
        }

        var threshold: Double
        if n == 0 {
            threshold = prior
        } else if isWarmStart {
            let weight = Double(n) / Double(minSamples)
            threshold = clamp(
                (1.0 - weight) * prior + weight * crcThreshold,
                min: minThreshold,
                max: maxThreshold
            )
        } else {
            threshold = crcThreshold
        }

        if let prevThreshold {
            var lambda = clamp(prevThreshold, min: minThreshold, max: maxThreshold)
            for pair in normalizedPairs {
                lambda = stepAciThreshold(
                    currentThreshold: lambda,
                    pair: pair,
                    targetAlpha: alpha,
                    stepSize: aciStepSize
                )
            }
            threshold = lambda
        }

        var acceptedCount = 0
        var acceptedLossSum = 0.0
        var criticalTotal = 0
        var criticalCaught = 0

        for pair in normalizedPairs {
            if pair.score <= threshold {
                acceptedCount += 1
                acceptedLossSum += pair.loss
            }
            if pair.isCriticalGroundTruth {
                criticalTotal += 1
                if pair.predictedCritical || pair.score > threshold {
                    criticalCaught += 1
                }
            }
        }

        let empiricalRisk = acceptedCount > 0 ? acceptedLossSum / Double(acceptedCount) : 0.0
        let crcUpperBound = (1.0 + acceptedLossSum) / Double(n + 1)
        let onDeviceCoverage = n > 0 ? Double(acceptedCount) / Double(n) : 1.0
        let criticalRecall = criticalTotal > 0 ? Double(criticalCaught) / Double(criticalTotal) : nil

        return CalibrationOutput(
            threshold: threshold,
            crcThreshold: crcThreshold,
            sampleCount: n,
            isWarmStart: isWarmStart,
            empiricalRisk: empiricalRisk,
            crcUpperBound: crcUpperBound,
            onDeviceCoverage: onDeviceCoverage,
            criticalRecall: criticalRecall
        )
    }

    static func computeRiskCoverageCurve(
        pairs: [CalibrationPair],
        alphas: [Double]
    ) -> [RiskCoveragePoint] {
        alphas.map { rawAlpha in
            let alpha = clamp(rawAlpha, min: 0.01, max: 0.30)
            let calibrated = calibrateConformalThreshold(pairs: pairs, targetAlpha: alpha)
            return RiskCoveragePoint(
                alpha: alpha,
                threshold: calibrated.threshold,
                empiricalRisk: calibrated.empiricalRisk,
                crcUpperBound: calibrated.crcUpperBound,
                onDeviceCoverage: calibrated.onDeviceCoverage,
                criticalRecall: calibrated.criticalRecall
            )
        }
    }

    static func detectModelFamily(_ modelVersion: String?) -> ModelFamily {
        let lower = (modelVersion ?? "")
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .lowercased()
        return lower.contains("apple-foundation-models") ? .appleFoundationModels : .geminiNano
    }

    static func computeTriageLoss(card: CardDoc, review: ReviewDoc) -> Double? {
        guard review.state == .done else { return nil }
        if review.outcome == .dismissed { return 0.0 }

        var urgencyLoss = 0.0
        var kindLoss = 0.0
        var secondaryLoss = 0.0

        for change in review.changes {
            switch change.field {
            case .urgency:
                let phoneUrg = CardUrgency(rawValue: change.phoneText) ?? card.urgency
                let cloudUrg = CardUrgency(rawValue: change.cloudText) ?? card.urgency
                if cloudUrg == .critical && phoneUrg != .critical {
                    urgencyLoss = max(urgencyLoss, 1.0)
                } else if cloudUrg == .high && phoneUrg == .normal {
                    urgencyLoss = max(urgencyLoss, 0.5)
                } else if urgencyRank(phoneUrg) > urgencyRank(cloudUrg) {
                    urgencyLoss = max(urgencyLoss, 0.15)
                }
            case .kind:
                let phoneKind = CardKind(rawValue: change.phoneText) ?? card.kind
                let cloudKind = CardKind(rawValue: change.cloudText) ?? card.kind
                if cloudKind == .need && phoneKind != .need {
                    kindLoss = max(kindLoss, 0.6)
                } else if cloudKind != phoneKind {
                    kindLoss = max(kindLoss, 0.35)
                }
            case .category:
                secondaryLoss += 0.25
            case .street:
                secondaryLoss += 0.20
            case .peopleCount:
                secondaryLoss += 0.10
            }
        }

        return clamp(max(urgencyLoss, kindLoss) + 0.5 * secondaryLoss, min: 0.0, max: 1.0)
    }

    static func buildCalibrationPairs(
        cards: [CardDoc],
        reviewsByCardId: [String: ReviewDoc],
        modelFamily: ModelFamily
    ) -> [CalibrationPair] {
        var pairs: [CalibrationPair] = []
        for card in cards {
            guard card.aiSource == .onDevice else { continue }
            guard detectModelFamily(card.modelVersion) == modelFamily else { continue }
            guard let review = reviewsByCardId[card.id], review.state == .done else { continue }
            guard let loss = computeTriageLoss(card: card, review: review) else { continue }

            let score: Double
            if let existing = card.conformalScore, existing.isFinite {
                score = clamp(existing, min: 0.0, max: 1.0)
            } else {
                score = computeNonConformityScore(
                    rawText: card.rawText,
                    drafts: [
                        StructuredCardDraft(
                            kind: card.kind,
                            category: card.category,
                            urgency: card.urgency,
                            summary: card.summary,
                            peopleCount: card.peopleCount,
                            locationHint: card.locationHint,
                            street: card.street,
                            quote: String(card.summary.prefix(60))
                        )
                    ]
                ).score
            }

            let cloudUrgencyText = review.changes.first(where: { $0.field == .urgency })?.cloudText
            let cloudUrgency = cloudUrgencyText.flatMap(CardUrgency.init(rawValue:)) ?? card.urgency
            let isCriticalGroundTruth = review.outcome == .dismissed
                ? (card.urgency == .critical)
                : (cloudUrgency == .critical)

            pairs.append(
                CalibrationPair(
                    score: score,
                    loss: loss,
                    isCriticalGroundTruth: isCriticalGroundTruth,
                    predictedCritical: card.urgency == .critical,
                    reviewedAtMs: review.reviewedAtMs ?? card.clientCreatedAt
                )
            )
        }
        return pairs
    }

    static func formatDistilledPromptBlock(_ patches: [DistilledPatch]) -> String {
        guard !patches.isEmpty else { return "" }
        let header = "Learned triage lessons:\n"
        var lines: [String] = []
        var currentLength = header.count

        for patch in patches.prefix(distillationMaxPatches) {
            let line = formatSinglePatchLine(patch)
            let separatorLen = lines.isEmpty ? 0 : 1
            if currentLength + separatorLen + line.count > distilledPromptMaxChars {
                break
            }
            lines.append(line)
            currentLength += separatorLen + line.count
        }

        if lines.isEmpty {
            let single = "\(header)\(formatSinglePatchLine(patches[0]))"
            return String(single.prefix(distilledPromptMaxChars))
        }

        return header + lines.joined(separator: "\n")
    }

    private static func formatSinglePatchLine(_ patch: DistilledPatch) -> String {
        "- \(patch.patternLabel): \"\(patch.syntheticExampleInput)\" -> \(patch.expectedKind.rawValue)/\(patch.expectedCategory.rawValue)/\(patch.expectedUrgency.rawValue) (\(patch.rationale))"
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

    private static func canonicalDistilledPatchJSON(_ patch: DistilledPatch) -> String {
        var out = "{"
        out += "\"expectedCategory\":\(jsonString(patch.expectedCategory.rawValue)),"
        out += "\"expectedKind\":\(jsonString(patch.expectedKind.rawValue)),"
        out += "\"expectedUrgency\":\(jsonString(patch.expectedUrgency.rawValue)),"
        out += "\"patternLabel\":\(jsonString(patch.patternLabel)),"
        out += "\"rationale\":\(jsonString(patch.rationale)),"
        out += "\"syntheticExampleInput\":\(jsonString(patch.syntheticExampleInput))"
        out += "}"
        return out
    }

    /// Domain-separated canonical JSON matching Web `canonicalCalibrationPayloadJSON` byte-for-byte.
    static func canonicalCalibrationPayloadJSON(for profile: CalibrationProfileDoc) -> String {
        let criticalRecallJSON = profile.criticalRecall.flatMap { $0.isFinite ? formatFixed6($0) : nil } ?? "null"
        let patchesJSON = "[" + profile.patches.map(canonicalDistilledPatchJSON).joined(separator: ",") + "]"

        var out = calibrationDomainPrefix
        out += "{"
        out += "\"criticalRecall\":\(criticalRecallJSON),"
        out += "\"empiricalRisk\":\(formatFixed6(profile.empiricalRisk)),"
        out += "\"isWarmStart\":\(profile.isWarmStart ? "true" : "false"),"
        out += "\"modelFamily\":\(jsonString(profile.modelFamily.rawValue)),"
        out += "\"onDeviceCoverage\":\(formatFixed6(profile.onDeviceCoverage)),"
        out += "\"patches\":\(patchesJSON),"
        out += "\"sampleCount\":\(profile.sampleCount),"
        out += "\"signerUid\":\(jsonString(profile.signerUid)),"
        out += "\"targetAlpha\":\(formatFixed6(profile.targetAlpha)),"
        out += "\"threshold\":\(formatFixed6(profile.threshold)),"
        out += "\"updatedAtMs\":\(profile.updatedAtMs),"
        out += "\"version\":\(profile.version)"
        out += "}"
        return out
    }

    static func canonicalCalibrationPayloadData(for profile: CalibrationProfileDoc) -> Data {
        Data(canonicalCalibrationPayloadJSON(for: profile).utf8)
    }

    static func verifyCalibrationProfileSignature(_ profile: CalibrationProfileDoc) -> Bool {
        let trimmedKey = profile.signerKey.trimmingCharacters(in: .whitespacesAndNewlines)
        let trimmedSig = profile.sig.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let keyData = Data(base64Encoded: trimmedKey),
              keyData.count == 32,
              let sigData = Data(base64Encoded: trimmedSig),
              sigData.count == 64,
              let publicKey = try? Curve25519.Signing.PublicKey(rawRepresentation: keyData) else {
            return false
        }
        return publicKey.isValidSignature(sigData, for: canonicalCalibrationPayloadData(for: profile))
    }
}
