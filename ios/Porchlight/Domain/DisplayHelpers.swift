import Foundation

enum MarginTone: Equatable, Sendable {
    case critical
    case today
    case go
    case calm
}

enum DisplayHelpers {
    static let defaultBoardId = "swannanoa-demo"
    static let noStreetLabel = "No street given"

    static func kindLabel(_ kind: CardKind) -> String {
        switch kind {
        case .need: return "Need"
        case .offer: return "Offer"
        case .info: return "Info"
        }
    }

    static func kindVerb(_ kind: CardKind) -> String {
        switch kind {
        case .need: return "Needs"
        case .offer: return "Can share"
        case .info: return "Update"
        }
    }

    static func categoryLabel(_ category: CardCategory) -> String {
        switch category {
        case .water: return "Water"
        case .food: return "Food"
        case .medical: return "Medical"
        case .power: return "Power"
        case .shelter: return "Shelter"
        case .transport: return "Transport"
        case .rescue: return "Rescue"
        case .supplies: return "Supplies"
        case .other: return "Other"
        }
    }

    static func urgencyLabel(_ urgency: CardUrgency) -> String {
        switch urgency {
        case .critical: return "Needs help now"
        case .high: return "Needs help today"
        case .normal: return "Normal"
        }
    }

    static func statusLabel(_ status: CardStatus) -> String {
        switch status {
        case .open: return "Open"
        case .matched: return "Matched"
        case .resolved: return "Done"
        }
    }

    static func getMarginBadge(
        kind: CardKind,
        urgency: CardUrgency,
        status: CardStatus = .open
    ) -> (word: String, tone: MarginTone) {
        if status == .resolved {
            return ("Done", .calm)
        }
        if kind == .offer {
            return ("Can share", .go)
        }
        if kind == .info {
            return ("Update", .calm)
        }
        if urgency == .critical {
            return ("Needs help now", .critical)
        }
        if urgency == .high {
            return ("Needs help today", .today)
        }
        return ("Needs", .calm)
    }

    static func formatLatency(_ latencyMs: Int?) -> String? {
        guard let latencyMs, latencyMs >= 0 else { return nil }
        if latencyMs < 1000 {
            return "\(latencyMs) ms"
        }
        return String(format: "%.1f s", Double(latencyMs) / 1000.0)
    }

    static func formatCompactLatency(_ latencyMs: Int?) -> String? {
        guard let latencyMs, latencyMs >= 0 else { return nil }
        if latencyMs < 1000 {
            return "\(latencyMs)ms"
        }
        return String(format: "%.1fs", Double(latencyMs) / 1000.0)
    }

    private static let queuedRouteCodes: Set<RouteCode> = [
        .offlineQueued,
        .simulatedOfflineQueued,
        .cloudErrorQueued,
    ]

    /// Matches web/src/lib/display.ts -> getCardProvenance
    static func getCardProvenance(card: CardDoc, viewerUid: String?) -> String {
        getCardProvenance(
            aiSource: card.aiSource,
            routeCode: card.routeCode,
            latencyMs: card.latencyMs,
            authorUid: card.authorUid,
            viewerUid: viewerUid,
            sortedByName: card.sortedByName
        )
    }

    static func getCardProvenance(
        aiSource: AiSource,
        routeCode: RouteCode,
        latencyMs: Int?,
        authorUid: String,
        viewerUid: String?,
        sortedByName: String? = nil
    ) -> String {
        if aiSource == .onDevice {
            if let sortedByName = sortedByName?.trimmingCharacters(in: .whitespacesAndNewlines),
               !sortedByName.isEmpty {
                if let latency = formatLatency(latencyMs) {
                    return "sorted on \(sortedByName) in \(latency)"
                }
                return "sorted on \(sortedByName)"
            }
            let phone = (viewerUid != nil && authorUid == viewerUid) ? "your phone" : "a phone"
            if let latency = formatLatency(latencyMs) {
                return "sorted on \(phone) in \(latency)"
            }
            return "sorted on \(phone)"
        }
        if routeCode == .cloudRetryInvalidOutput {
            return "sorted in the cloud (retry)"
        }
        if queuedRouteCodes.contains(routeCode) {
            return "saved offline, sorted in the cloud later"
        }
        return "sorted in the cloud"
    }

    static func humanizeRouteCode(_ routeCode: RouteCode) -> String {
        switch routeCode {
        case .onDeviceReady:
            return "On-device model was ready"
        case .longNote:
            return "Long note, sent to the cloud"
        case .language:
            return "Language the on-device model doesn't support yet"
        case .onDeviceUnavailable:
            return "Offline sorting isn't set up on this device"
        case .onDeviceDownloading:
            return "Offline sorting was still downloading"
        case .onDeviceUnsupported:
            return "This device can't sort on-device"
        case .offlineQueued, .simulatedOfflineQueued:
            return "No signal and no offline sorting, so it was saved and sorted later"
        case .simulatedOfflineDevice:
            return "No signal (simulated), so it was sorted on this phone"
        case .cloudRetryInvalidOutput:
            return "Phone's answer didn't check out, so we asked the cloud"
        case .cloudErrorQueued:
            return "Cloud didn't respond, so it was saved and retried later"
        case .neighborDevice:
            return "Borrowed a nearby device's on-device model with no signal"
        case .remoteConfigForceCloud:
            return "Routed to the cloud by Remote Config"
        case .conformalDeferral:
            return "On-device confidence was below the safety bar, so we checked in the cloud"
        }
    }

    static func formatRelativeTime(timestampMs: Int64, nowMs: Int64 = Int64(Date().timeIntervalSince1970 * 1000)) -> String {
        let diffSec = max(0, Int(((Double(nowMs - timestampMs)) / 1000.0).rounded()))
        if diffSec < 45 { return "just now" }
        let diffMin = Int((Double(diffSec) / 60.0).rounded())
        if diffMin < 60 { return "\(diffMin) min ago" }
        let diffHours = Int((Double(diffMin) / 60.0).rounded())
        if diffHours < 24 { return "\(diffHours)h ago" }
        let diffDays = Int((Double(diffHours) / 24.0).rounded())
        if diffDays == 1 { return "yesterday" }
        if diffDays < 7 { return "\(diffDays)d ago" }
        let date = Date(timeIntervalSince1970: Double(timestampMs) / 1000.0)
        return date.formatted(.dateTime.month(.abbreviated).day())
    }

    static func sanitizeBoardId(_ raw: String?) -> String {
        guard let raw else { return defaultBoardId }
        let cleaned = raw
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .lowercased()
            .replacingOccurrences(of: "[^a-z0-9-]+", with: "-", options: .regularExpression)
            .replacingOccurrences(of: "^-+|-+$", with: "", options: .regularExpression)
        let prefix = String(cleaned.prefix(48))
        return prefix.isEmpty ? defaultBoardId : prefix
    }

    static func formatBoardName(_ boardId: String) -> String {
        boardId
            .split(separator: "-")
            .filter { !$0.isEmpty }
            .map { part in
                let lower = part.lowercased()
                return lower.prefix(1).uppercased() + lower.dropFirst()
            }
            .joined(separator: " ")
    }

    private static func urgencyRank(_ urgency: CardUrgency) -> Int {
        switch urgency {
        case .critical: return 0
        case .high: return 1
        case .normal: return 2
        }
    }

    /// Sorts active (open/matched) cards ahead of resolved cards, then urgency-first, then newest.
    static func sortCards(_ cards: [CardDoc]) -> [CardDoc] {
        cards.sorted { lhs, rhs in
            let lResolved = lhs.status == .resolved ? 1 : 0
            let rResolved = rhs.status == .resolved ? 1 : 0
            if lResolved != rResolved { return lResolved < rResolved }

            let lRank = urgencyRank(lhs.urgency)
            let rRank = urgencyRank(rhs.urgency)
            if lRank != rRank { return lRank < rRank }

            return lhs.clientCreatedAt > rhs.clientCreatedAt
        }
    }
}

// MARK: - Board headline numbers

/// The few fields the board tally needs, so it can be tested without a full CardDoc.
struct TallyCard: Equatable, Sendable {
    let id: String
    let kind: CardKind
    let urgency: CardUrgency
    let status: CardStatus
    let duplicateOf: String?

    init(id: String, kind: CardKind, urgency: CardUrgency, status: CardStatus, duplicateOf: String? = nil) {
        self.id = id
        self.kind = kind
        self.urgency = urgency
        self.status = status
        self.duplicateOf = duplicateOf
    }

    init(_ card: CardDoc) {
        self.init(id: card.id, kind: card.kind, urgency: card.urgency, status: card.status, duplicateOf: card.duplicateOf)
    }
}

struct BoardTally: Equatable, Sendable {
    /// Unresolved needs after folding duplicate reports: one lit porch per household asking.
    let litPorches: Int
    /// Unresolved critical needs (open or matched), duplicates folded.
    let needHelpNow: Int
    /// Unresolved offers, duplicates folded.
    let canShare: Int
}

extension DisplayHelpers {
    /// Same rule as `computeBoardTally` in web/src/lib/display.ts; keep them in sync.
    static func boardTally(_ cards: [TallyCard]) -> BoardTally {
        let byId = Dictionary(cards.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })

        func isFolded(_ card: TallyCard) -> Bool {
            guard let targetId = card.duplicateOf?.trimmingCharacters(in: .whitespaces),
                  !targetId.isEmpty, targetId != card.id,
                  let target = byId[targetId], target.status != .resolved else { return false }
            if let parentId = target.duplicateOf?.trimmingCharacters(in: .whitespaces),
               !parentId.isEmpty, parentId != target.id,
               let parent = byId[parentId], parent.status != .resolved {
                return false
            }
            return true
        }

        let live = cards.filter { !isFolded($0) && $0.status != .resolved }
        return BoardTally(
            litPorches: live.filter { $0.kind == .need }.count,
            needHelpNow: live.filter { $0.kind == .need && $0.urgency == .critical }.count,
            canShare: live.filter { $0.kind == .offer }.count
        )
    }

    static func boardTally(_ cards: [CardDoc]) -> BoardTally {
        boardTally(cards.map(TallyCard.init))
    }
}

extension DisplayHelpers {
    private static let smallCounts = ["Zero", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"]

    /// Words for zero to nine, digits above. Same as `formatCount` in web/src/lib/format.ts.
    static func formatCount(_ count: Int) -> String {
        smallCounts.indices.contains(count) ? smallCounts[count] : String(count)
    }
}

extension DisplayHelpers {
    /// Same as `formatPlace` in web/src/lib/display.ts: house number from the note plus the
    /// official street ("100 whitson" + "Whitson Avenue" -> "100 Whitson Avenue").
    static func formatPlace(locationHint: String?, street: String?) -> String? {
        let hint = locationHint?.split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
        let cleanHint = (hint?.isEmpty ?? true) ? nil : hint
        guard let official = street?.trimmingCharacters(in: .whitespaces), !official.isEmpty else { return cleanHint }
        if let cleanHint, let range = cleanHint.range(of: #"^\d{1,6}[A-Za-z]?\b"#, options: .regularExpression) {
            return "\(cleanHint[range]) \(official)"
        }
        return official
    }
}
