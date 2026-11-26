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
            sortedByName: card.sortedByName,
            deferredFromOnDevice: card.deferredFromOnDevice
        )
    }

    static func getCardProvenance(
        aiSource: AiSource,
        routeCode: RouteCode,
        latencyMs: Int?,
        authorUid: String,
        viewerUid: String?,
        sortedByName: String? = nil,
        deferredFromOnDevice: Bool = false
    ) -> String {
        if deferredFromOnDevice || routeCode == .conformalDeferral {
            return "Uncertain on this phone · checked in the cloud"
        }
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
            return "Borrowed a nearby neighbor's phone to sort with no signal"
        case .remoteConfigForceCloud:
            return "Sent to the cloud automatically"
        case .conformalDeferral:
            return "Phone wasn't sure enough, so the cloud stepped in"
        }
    }

    enum SortBannerTone: Equatable, Sendable {
        case phone
        case cloud
        case saved
    }

    struct SortResultBanner: Equatable, Sendable {
        let kicker: String
        let headline: String
        let tone: SortBannerTone
    }

    static func formatSortResultBanner(
        source: AiSource,
        latencyMs: Int? = nil,
        routeCode: RouteCode? = nil,
        offlineQueued: Bool = false
    ) -> SortResultBanner {
        if offlineQueued || source == .pending {
            return SortResultBanner(
                kicker: "SAVED ON PHONE",
                headline: "No signal and no on-device model. Saved on this phone; it will be sorted when signal returns.",
                tone: .saved
            )
        }

        let duration = latencyMs.flatMap { formatLatency($0) }.map { " in \($0)" } ?? ""

        if source == .onDevice {
            return SortResultBanner(
                kicker: "ON THIS PHONE",
                headline: "Sorted on this phone\(duration). Nothing left the device.",
                tone: .phone
            )
        }

        let why: String
        switch routeCode {
        case .conformalDeferral:
            why = " This phone wasn't sure, so the cloud stepped in."
        case .onDeviceUnavailable, .onDeviceUnsupported, .onDeviceDownloading:
            why = " This phone can't sort offline yet."
        case .cloudRetryInvalidOutput:
            why = " This phone's check didn't hold, so the cloud stepped in."
        case .longNote:
            why = " Long notes are handled in the cloud."
        case .language:
            why = " Offline sorting doesn't support this language yet."
        default:
            why = ""
        }

        return SortResultBanner(
            kicker: "CLOUD",
            headline: "Sorted in the cloud\(duration).\(why)",
            tone: .cloud
        )
    }

    struct CardSourceTag: Equatable, Sendable {
        let label: String
        let tone: SortBannerTone
    }

    static func formatCardSourceTag(card: CardDoc, viewerUid: String? = nil) -> CardSourceTag {
        if card.aiSource == .pending {
            return CardSourceTag(label: "SAVED ON PHONE", tone: .saved)
        }
        if let sortedByName = card.sortedByName?.trimmingCharacters(in: .whitespacesAndNewlines),
           !sortedByName.isEmpty {
            return CardSourceTag(label: "NEIGHBOR'S PHONE", tone: .phone)
        }
        if card.aiSource == .onDevice {
            let isMine = viewerUid != nil && card.authorUid == viewerUid
            return CardSourceTag(label: isMine ? "ON THIS PHONE" : "ON A PHONE", tone: .phone)
        }
        return CardSourceTag(label: "CLOUD", tone: .cloud)
    }

    static func formatBorrowedDeviceLabel(_ sortedByName: String) -> String {
        let trimmed = sortedByName.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return "a neighbor's phone" }
        let lower = trimmed.lowercased()
        let deviceHints = ["phone", "ipad", "tablet", "laptop", "device", "computer", "mac"]
        if deviceHints.contains(where: { lower.contains($0) }) || lower.contains("'s ") {
            return trimmed
        }
        return "\(trimmed)'s phone"
    }

    static func formatBorrowedSortLine(card: CardDoc) -> String? {
        guard let rawName = card.sortedByName?.trimmingCharacters(in: .whitespacesAndNewlines),
              !rawName.isEmpty else {
            return nil
        }
        let deviceLabel = formatBorrowedDeviceLabel(rawName)
        let relayer = card.relayedBy?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let wasCarried = (!relayer.isEmpty && relayer != card.authorUid) || ((card.relayHops ?? 0) > 0)
        return wasCarried
            ? "Sorted on \(deviceLabel), carried here by hand."
            : "Sorted on \(deviceLabel)."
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

    static func classifyBoardLoadError(_ errorDescription: String) -> String {
        let lower = errorDescription.lowercased()
        let verificationHints = [
            "permission",
            "app check",
            "appcheck",
            "debug token",
            "attestation",
            "unauthenticated",
            "code=7",
            "code=16",
        ]
        if verificationHints.contains(where: { lower.contains($0) }) {
            return "Can't reach the board: this device isn't verified yet. If running on a simulator, register its App Check debug token in Firebase Console."
        }
        return "Can't reach the board right now: \(errorDescription)"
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

    static func formatDisplayRawText(_ rawText: String) -> String {
        rawText.replacingOccurrences(
            of: #"^\[Synced via zero-radio packet\]\s*"#,
            with: "",
            options: [.regularExpression, .caseInsensitive]
        )
    }

    enum RowFootnoteTone: Equatable, Sendable {
        case critical
        case device
        case cloud
        case muted
        case ink2
    }

    struct RowFootnote: Equatable, Sendable {
        let text: String
        let tone: RowFootnoteTone
        let hasPendingSuffix: Bool
    }

    static func formatReviewSuggestion(_ review: ReviewDoc?) -> (text: String, quote: String?, isCritical: Bool)? {
        guard let review, review.state == .done else { return nil }
        if review.outcome == .accepted || review.outcome == .dismissed { return nil }
        guard !review.changes.isEmpty else { return nil }
        let primary = review.changes.first { $0.field == .urgency } ?? review.changes[0]
        let label: String
        switch primary.field {
        case .peopleCount:
            label = primary.cloudText
        case .street:
            label = primary.cloudText
        default:
            label = primary.cloudText.lowercased()
        }
        let isCrit = primary.field == .urgency && primary.cloudText.lowercased() == "critical"
        let msg = isCrit
            ? "The cloud took a second look and thinks this is more urgent:"
            : "The cloud took a second look and suggests \(label):"
        return (msg, primary.quote, isCrit)
    }

    static func selectRowFootnote(
        card: CardDoc,
        viewerUid: String? = nil,
        post: PostDoc? = nil,
        extraReports: [CardDoc] = [],
        review: ReviewDoc? = nil,
        nowMs: Int64 = Int64(Date().timeIntervalSince1970 * 1000)
    ) -> RowFootnote {
        var text = ""
        var tone: RowFootnoteTone = .muted

        if card.status != .resolved && card.deadline != nil {
            let clock = SurvivalClock.evaluate(card: card, nowMs: nowMs)
            if clock.state != .none, let label = clock.label, !label.isEmpty {
                text = label
                tone = (clock.state == .imminent || clock.state == .overdue) ? .critical : .ink2
            }
        }

        if text.isEmpty, card.status != .resolved, let hazard = card.hazard {
            switch hazard.blockage {
            case .impassableAll:
                text = "Road closed here"
                tone = .critical
            case .liveWireAvoid:
                text = "Keep clear · live wire"
                tone = .critical
            case .vehicleOnly:
                text = "Foot only past here"
                tone = .ink2
            }
        }

        if text.isEmpty {
            if card.deferredFromOnDevice {
                text = "Phone unsure · asked the cloud"
                tone = .cloud
            } else if card.aiSource == .onDevice {
                if let suggestion = formatReviewSuggestion(review) {
                    text = suggestion.quote.map { "\(suggestion.text) “\($0)”" } ?? suggestion.text
                    tone = .cloud
                } else if card.needsSecondCheck {
                    text = "Marked for a second look"
                    tone = .device
                }
            }
        }

        if text.isEmpty {
            if !extraReports.isEmpty {
                text = "Reported by \(1 + extraReports.count) neighbors"
                tone = .muted
            } else {
                let prov = getCardProvenance(card: card, viewerUid: viewerUid)
                let authorLabel = (viewerUid != nil && card.authorUid == viewerUid) ? "You" : card.authorName
                if card.hasPendingWrites && prov.isEmpty {
                    return RowFootnote(text: "Not sent yet · saved on this phone", tone: .device, hasPendingSuffix: true)
                }
                text = prov.isEmpty ? authorLabel : "\(authorLabel) · \(prov)"
                let onDeviceProv = card.aiSource == .onDevice && !card.deferredFromOnDevice
                tone = onDeviceProv ? .device : .muted
            }
        }

        _ = post
        if card.hasPendingWrites {
            return RowFootnote(text: "\(text) · Not sent yet", tone: tone, hasPendingSuffix: true)
        }
        return RowFootnote(text: text, tone: tone, hasPendingSuffix: false)
    }

    enum ChainStepTone: Equatable, Sendable {
        case neutral
        case device
        case cloud
        case invalid
    }

    struct ChainStep: Identifiable, Equatable, Sendable {
        let id: String
        let label: String
        let detail: String
        let tone: ChainStepTone
    }

    struct ChainOfHandsResult: Equatable, Sendable {
        let steps: [ChainStep]
        let compact: Bool
        let hasFailure: Bool
    }

    static func buildChainOfHands(
        card: CardDoc,
        post: PostDoc? = nil,
        review: ReviewDoc? = nil,
        sigStatus: CardSignatureCheckResult? = nil,
        viewerUid: String? = nil,
        nowMs: Int64 = Int64(Date().timeIntervalSince1970 * 1000)
    ) -> ChainOfHandsResult {
        _ = post
        let hasFailure = sigStatus?.hasFailure ?? false
        var steps: [ChainStep] = []

        let rel = formatRelativeTime(timestampMs: card.clientCreatedAt, nowMs: nowMs)
        let authorSigNote: String
        switch sigStatus?.author ?? .none {
        case .verified: authorSigNote = " · signed by the neighbor who wrote it"
        case .invalid: authorSigNote = " · signature did not match"
        case .none: authorSigNote = ""
        }
        steps.append(ChainStep(
            id: "written",
            label: "Written",
            detail: "Written by \(card.authorName) · \(rel)\(authorSigNote)",
            tone: (sigStatus?.author == .invalid) ? .invalid : .neutral
        ))

        let relayer = card.relayedBy?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let relayedByName = card.relayedByName?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let hasRelay = (!relayer.isEmpty && relayer != card.authorUid) || ((card.relayHops ?? 0) > 0 && !relayedByName.isEmpty)
        if hasRelay {
            let hopNote = (card.relayHops ?? 0) > 1 ? " · \(card.relayHops ?? 0) hops" : ""
            let detail: String
            if relayedByName.hasPrefix("Carried") {
                detail = "\(relayedByName)\(hopNote)"
            } else {
                let carrier = relayedByName.isEmpty ? "a neighbor's phone" : "\(relayedByName)'s phone"
                detail = "Carried by \(carrier)\(hopNote)"
            }
            steps.append(ChainStep(id: "carried", label: "Carried", detail: detail, tone: .device))
        }

        let sortedByName = card.sortedByName?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        if !sortedByName.isEmpty {
            let deviceLabel = formatBorrowedDeviceLabel(sortedByName)
            let sortSigNote: String
            switch sigStatus?.sorter ?? .none {
            case .verified: sortSigNote = " · signed & checked"
            case .invalid: sortSigNote = " · signature did not match"
            case .none: sortSigNote = ""
            }
            steps.append(ChainStep(
                id: "sorted",
                label: "Sorted",
                detail: hasRelay
                    ? "Sorted on \(deviceLabel), carried here by hand\(sortSigNote)"
                    : "Sorted on \(deviceLabel)\(sortSigNote)",
                tone: (sigStatus?.sorter == .invalid) ? .invalid : .device
            ))
        } else if card.deferredFromOnDevice {
            steps.append(ChainStep(
                id: "sorted",
                label: "Sorted",
                detail: "Checked in the cloud (phone was unsure)",
                tone: .cloud
            ))
        } else if card.aiSource == .onDevice {
            let who = (viewerUid != nil && card.authorUid == viewerUid) ? "this phone" : "\(card.authorName)'s phone"
            steps.append(ChainStep(
                id: "sorted",
                label: "Sorted",
                detail: "Sorted on \(who)",
                tone: .device
            ))
        } else {
            steps.append(ChainStep(
                id: "sorted",
                label: "Sorted",
                detail: "Sorted in the cloud",
                tone: .cloud
            ))
        }

        if review?.state == .done {
            steps.append(ChainStep(
                id: "delivery",
                label: "Checked",
                detail: "Checked by cloud second look",
                tone: .cloud
            ))
        } else {
            steps.append(ChainStep(
                id: "delivery",
                label: "Board",
                detail: card.hasPendingWrites ? "Waiting on this phone to send" : "On shared board",
                tone: card.hasPendingWrites ? .device : .neutral
            ))
        }

        let isRoutine = !hasRelay && sortedByName.isEmpty && !card.deferredFromOnDevice &&
            review?.state != .done && !card.hasPendingWrites && !hasFailure
        if isRoutine, steps.count >= 3 {
            return ChainOfHandsResult(
                steps: [
                    steps[0],
                    ChainStep(
                        id: "sorted_board",
                        label: "Board",
                        detail: "\(steps[1].detail) · \(steps[2].detail)",
                        tone: steps[1].tone
                    )
                ],
                compact: true,
                hasFailure: false
            )
        }

        return ChainOfHandsResult(steps: steps, compact: steps.count <= 2 && !hasFailure, hasFailure: hasFailure)
    }
}
