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
        case .offer: return "Can give"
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
        case .critical: return "Critical"
        case .high: return "High"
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
            return ("DONE", .calm)
        }
        if kind == .offer {
            return ("OFFER", .go)
        }
        if kind == .info {
            return ("UPDATE", .calm)
        }
        if urgency == .critical {
            return ("CRITICAL", .critical)
        }
        if urgency == .high {
            return ("TODAY", .today)
        }
        return ("NEED", .calm)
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
            viewerUid: viewerUid
        )
    }

    static func getCardProvenance(
        aiSource: AiSource,
        routeCode: RouteCode,
        latencyMs: Int?,
        authorUid: String,
        viewerUid: String?
    ) -> String {
        if aiSource == .onDevice {
            let compact = formatCompactLatency(latencyMs)
            let whose = (viewerUid != nil && authorUid == viewerUid) ? "your" : "their"
            if let compact {
                return "sorted on \(whose) phone in \(compact)"
            }
            return "sorted on \(whose) phone"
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
