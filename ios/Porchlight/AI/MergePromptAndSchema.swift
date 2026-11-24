import Foundation
import FoundationModels

enum MergeVerdict: String, Codable, Equatable, Sendable {
    case same
    case match
    case neither
}

enum MergeCandidateKind: Equatable, Sendable {
    case duplicate
    case match
}

struct MergeCandidatePair: Equatable, Sendable {
    let a: CardDoc
    let b: CardDoc
    let candidateKind: MergeCandidateKind
}

struct MergeSuggestion: Identifiable, Equatable, Sendable {
    let cardAId: String
    let cardBId: String
    let verdict: MergeVerdict
    let quoteA: String
    let quoteB: String
    let reason: String
    let aiSource: AiSource
    let modelVersion: String

    var id: String {
        Self.pairKey(cardAId, cardBId)
    }

    var provenanceLabel: String {
        aiSource == .onDevice ? "Checked on this phone" : "Checked in the cloud"
    }

    static func pairKey(_ a: String, _ b: String) -> String {
        a <= b ? "\(a)|\(b)" : "\(b)|\(a)"
    }
}

@Generable
struct MergePairGenerationOutput: Sendable {
    @Guide(description: "Exact card ID for card a")
    var a: String

    @Guide(description: "Exact card ID for card b")
    var b: String

    @Guide(description: "Relationship between card a and card b", .anyOf(["same", "match", "neither"]))
    var verdict: String

    @Guide(description: "Exact verbatim phrase copied from card a rawText")
    var quoteA: String

    @Guide(description: "Exact verbatim phrase copied from card b rawText")
    var quoteB: String

    @Guide(description: "Neutral factual reason, max 80 characters")
    var reason: String
}

@Generable
struct MergeAdviceGenerationOutput: Sendable {
    @Guide(description: "Evaluated candidate pairs, 0 to 4 items", .count(0...4))
    var pairs: [MergePairGenerationOutput]
}

enum MergeSpec {
    static let systemPrompt = #"""
You review candidate pairs of neighborhood disaster board notices inside { "pairs": [...] }.

For each candidate pair (a, b), choose one verdict:
- "same": both notices report the same incident, hazard, or duplicate request or offer at the same place.
- "match": one notice is a need and the other is an offer nearby that can practically help it.
- "neither": unrelated notices, mismatched items, or not enough evidence.

Rules:
- Keep exact card IDs for "a" and "b".
- "quoteA" MUST be a short exact substring copied verbatim from card a's rawText (at least 3 characters). Never paraphrase.
- "quoteB" MUST be a short exact substring copied verbatim from card b's rawText (at least 3 characters). Never paraphrase.
- "reason": neutral, factual explanation, max 80 characters. Do not give medical or safety advice. Do not invent facts.
- Only include pairs with verdict "same" or "match" (or include "neither" if clearly unrelated).

Example:
Pairs:
1) a="c1" (need, medical, Elm Rd, Ray): "Ray on Elm Rd, insulin needs a fridge, power out 3 days"
   b="c2" (offer, power, 14 Elm, Ana): "I have a generator and an extension cord, Ana at 14 Elm"
2) a="c3" (info, power, Elm Rd, Ray): "Elm Rd line down near the church"
   b="c4" (info, power, Elm Rd, Ana): "Elm Rd line down near the church"
Output: {"pairs":[{"a":"c1","b":"c2","verdict":"match","quoteA":"insulin needs a fridge","quoteB":"I have a generator","reason":"Ana's generator could help Ray's insulin fridge"},{"a":"c3","b":"c4","verdict":"same","quoteA":"Elm Rd line down near the church","quoteB":"Elm Rd line down near the church","reason":"Ray and Ana both reported the downed line on Elm Rd"}]}
"""#
}
