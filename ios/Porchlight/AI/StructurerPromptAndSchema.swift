import Foundation
import FoundationModels

// Source of truth: web/src/lib/structurer.ts (CLOUD_MODEL_NAME, multiCardSchema, SYSTEM_PROMPT).
// Keep verbatim with web/src/lib/structurer.ts so iOS and web structure notes identically.

enum StructurerSpec {
    static let cloudModelName = "gemini-3.5-flash-lite"
    static let onDeviceModelVersionPrefix = "apple-foundation-models"

    /// Copied verbatim from web/src/lib/structurer.ts (lines 38-57).
    static let systemPrompt = #"""
You split short messages from disaster-affected neighbors into 1 to 4 structured board cards inside { "items": [...] }.

Rules:
- Split distinct needs, offers, or updates into separate items (max 4). Never merge two different people or locations into one item.
- kind: "need" if someone needs help or items, "offer" if someone can give help or items, else "info".
- category: one of water, food, medical, power, shelter, transport, rescue, supplies, other.
- urgency: "critical" only for immediate danger to life (trapped, cannot breathe, insulin or oxygen running out today, medical emergency). "high" for urgent needs within a day. Otherwise "normal".
- summary: neutral, factual, max 80 characters. Do not add advice. Do not invent facts.
- locationHint: copy only the place relevant to that item; null if none.
- street: if Known streets are provided, pick the exact official street name from that list that matches the place (for example mapping "elm road" or "the road by the creek" to the official name, e.g. "Elm Rd" or "Bee Tree Road"); else null.
- peopleCount: integer only if stated or clearly implied for that item; else null.
- quote: copy the shortest exact words from the message that state this item (no rewording); null if none.

Examples:
Input: "Mrs. Lopez on Elm Rd needs her insulin kept cold, power out since Tuesday. I have a generator at 14 Oak St."
Output: {"items":[{"kind":"need","category":"medical","urgency":"critical","summary":"Needs insulin kept cold after power outage","peopleCount":1,"locationHint":"Elm Rd","street":null,"quote":"needs her insulin kept cold"},{"kind":"offer","category":"power","urgency":"normal","summary":"Generator available to share","peopleCount":null,"locationHint":"14 Oak St","street":null,"quote":"I have a generator"}]}

Input: "Bridge on the road by the creek is washed out, passable only on foot."
Known streets: Bee Tree Road, Park Street, Whitson Avenue
Output: {"items":[{"kind":"info","category":"transport","urgency":"high","summary":"Bridge on the road by the creek washed out, foot traffic only","peopleCount":null,"locationHint":"the road by the creek","street":"Bee Tree Road","quote":"Bridge on the road by the creek is washed out","hazard":{"blockage":"vehicle_only","quote":"washed out, passable only on foot"},"deadline":null,"supplyCapability":null}]}
"""# + "\n\n" + PhysicsValidator.promptFragment
}

@Generable
struct CardHazardGenerationOutput: Sendable {
    @Guide(description: "Road blockage severity", .anyOf(["vehicle_only", "impassable_all", "live_wire_avoid"]))
    var blockage: String

    @Guide(description: "Exact verbatim substring from the note describing the blockage")
    var quote: String
}

@Generable
struct CardDeadlineGenerationOutput: Sendable {
    @Guide(description: "Explicit numeric hours remaining stated in the note")
    var hoursRemaining: Double

    @Guide(description: "Short label of expiring resource, max 40 chars")
    var resourceLabel: String

    @Guide(description: "Exact verbatim substring containing the duration")
    var quote: String
}

@Generable
struct CardSupplyCapabilityGenerationOutput: Sendable {
    @Guide(description: "Short supply item label, max 40 chars")
    var item: String

    @Guide(description: "Integer capacity count >= 1")
    var capacityCount: Int

    @Guide(description: "Exact verbatim substring stating capacity")
    var quote: String
}

/// Mirrors `cardItemSchema` in web/src/lib/structurer.ts for Firebase AI Logic `GenerativeModelSession`.
@Generable
struct CardItemGenerationOutput: Sendable {
    @Guide(description: "Card kind", .anyOf(["need", "offer", "info"]))
    var kind: String

    @Guide(
        description: "Card category",
        .anyOf(["water", "food", "medical", "power", "shelter", "transport", "rescue", "supplies", "other"])
    )
    var category: String

    @Guide(description: "Card urgency", .anyOf(["critical", "high", "normal"]))
    var urgency: String

    @Guide(description: "Neutral one-line summary, max 80 characters")
    var summary: String

    @Guide(description: "Number of people affected if stated, else null")
    var peopleCount: Int?

    @Guide(description: "Place mentioned in the note verbatim for this item, else null")
    var locationHint: String?

    @Guide(description: "The official street name from the Known streets list that this item is on, else null")
    var street: String?

    @Guide(description: "Shortest exact phrase copied from the message that states this item, max 60 characters")
    var quote: String?

    @Guide(description: "Optional road/bridge/wire blockage if explicitly stated, else null")
    var hazard: CardHazardGenerationOutput?

    @Guide(description: "Optional explicit remaining duration stated in the message, else null")
    var deadline: CardDeadlineGenerationOutput?

    @Guide(description: "Optional concrete offer capacity or bridge gear, else null")
    var supplyCapability: CardSupplyCapabilityGenerationOutput?
}

/// Mirrors `multiCardSchema` in web/src/lib/structurer.ts (1 to 4 items).
@Generable
struct MultiCardGenerationOutput: Sendable {
    @Guide(description: "1 to 4 structured board cards", .count(1...4))
    var items: [CardItemGenerationOutput]
}
