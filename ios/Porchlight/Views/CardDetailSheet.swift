import SwiftUI

struct CardDetailSheet: View {
    @Bindable var store: AppStore
    let cardId: String
    var onSendBySound: ((CardDoc) -> Void)? = nil
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var typeSize

    @State private var isUpdating = false

    private var card: CardDoc? {
        store.cards.first { $0.id == cardId }
    }

    private var sigStatus: CardSignatureCheckResult? {
        card.map(CardSigner.verifyCardSignatures)
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                SheetHeading(title: "Notice") { dismiss() }
                if let card {
                    theirWordsSection(card)
                    readSection(card)
                    secondLookSection(card)
                    chainSection(card)
                    actionsSection(card)
                } else {
                    Text("This notice is no longer on the board.")
                        .font(PorchlightFont.note)
                        .foregroundStyle(PorchlightColor.ink2)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 24)
            .padding(.top, 16)
            .padding(.bottom, 136)
        }
        .background(PorchlightColor.paper.ignoresSafeArea())
        .foregroundStyle(PorchlightColor.ink)
    }

    private func theirWordsSection(_ card: CardDoc) -> some View {
        let badge = DisplayHelpers.getMarginBadge(kind: card.kind, urgency: card.urgency, status: card.status)
        let sourceTag = DisplayHelpers.formatCardSourceTag(card: card, viewerUid: store.authService.uid)
        let borrowedLine = DisplayHelpers.formatBorrowedSortLine(card: card)
        let tagColor: Color = sourceTag.tone == .phone
            ? PorchlightColor.lampInk
            : (sourceTag.tone == .cloud ? PorchlightColor.cloudInk : PorchlightColor.ink2)
        let place = card.locationHint ?? card.street ?? "No street given"
        let time = DisplayHelpers.formatRelativeTime(timestampMs: card.clientCreatedAt)

        return VStack(alignment: .leading, spacing: 10) {
            VStack(alignment: .leading, spacing: 8) {
                HStack(alignment: .firstTextBaseline, spacing: 10) {
                    Text(badge.word)
                        .font(PorchlightFont.urgency)
                        .foregroundStyle(PorchlightColor.urgency(badge.tone, kind: card.kind))
                    Text(sourceTag.label)
                        .font(PorchlightFont.sans(11, weight: .bold, relativeTo: .caption2))
                        .tracking(0.7)
                        .foregroundStyle(tagColor)
                }
                Text(card.summary)
                    .font(PorchlightFont.title)
                Text("\(place) · \(time)")
                    .font(PorchlightFont.sans(13.5, relativeTo: .subheadline).monospacedDigit())
                    .foregroundStyle(PorchlightColor.ink2)
                if let borrowedLine {
                    Text(borrowedLine)
                        .font(PorchlightFont.sans(14, weight: .semibold, relativeTo: .subheadline))
                        .foregroundStyle(PorchlightColor.lampInk)
                        .padding(.leading, 12)
                        .padding(.vertical, 8)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(PorchlightColor.paperRaised)
                        .overlay(alignment: .leading) {
                            Rectangle().fill(PorchlightColor.lampEdge).frame(width: 3)
                        }
                }
                Text("Their words")
                    .font(PorchlightFont.sans(13, weight: .semibold, relativeTo: .footnote))
                    .foregroundStyle(PorchlightColor.ink2)
                    .accessibilityIdentifier("WHAT THEY WROTE")
                Text("“\(DisplayHelpers.formatDisplayRawText(card.rawText))”")
                    .font(PorchlightFont.note)
                    .lineSpacing(6)
                    .textSelection(.enabled)
            }
            .padding(.leading, 16)
            .frame(maxWidth: .infinity, alignment: .leading)
            .overlay(alignment: .leading) {
                if card.aiSource == .onDevice {
                    OnDeviceEdge().padding(.vertical, 4)
                } else {
                    CloudEdge().padding(.vertical, 4)
                }
            }

            if sigStatus?.hasFailure == true {
                Text("Signature check did not match — check with the neighbor in person before acting.")
                    .font(PorchlightFont.sans(14, weight: .semibold, relativeTo: .subheadline))
                    .foregroundStyle(PorchlightColor.critical)
                    .padding(.leading, 12)
                    .overlay(alignment: .leading) {
                        Rectangle().fill(PorchlightColor.critical).frame(width: 3)
                    }
            }
        }
    }

    private func readSection(_ card: CardDoc) -> some View {
        let clock = card.status == .resolved
            ? SurvivalClockEvaluation(state: .none, remainingMs: nil, label: nil, urgencyScore: 0)
            : SurvivalClock.evaluate(card: card, nowMs: Int64(Date().timeIntervalSince1970 * 1000))
        let isUrgentClock = clock.state == .imminent || clock.state == .overdue

        return VStack(alignment: .leading, spacing: 0) {
            sectionHeader("What this phone read")

            detailRow(
                "Kind",
                "\(DisplayHelpers.kindLabel(card.kind)) · \(DisplayHelpers.categoryLabel(card.category))"
            )
            HairlineDivider()
            detailRow(
                "Urgency",
                "\(DisplayHelpers.urgencyLabel(card.urgency)) · \(DisplayHelpers.statusLabel(card.status))",
                critical: card.urgency == .critical
            )
            if let people = card.peopleCount {
                HairlineDivider()
                detailRow("People", "\(people) \(people == 1 ? "person" : "people")")
            }
            if let place = card.street ?? card.locationHint {
                HairlineDivider()
                let hintQuote = (card.locationHint != nil && card.locationHint != card.street)
                    ? " · “\(card.locationHint!)”"
                    : ""
                detailRow("Street", "\(place)\(hintQuote)")
            }
            if let clockLabel = clock.label, !clockLabel.isEmpty {
                HairlineDivider()
                let quoteSuffix = card.deadline.map { " · “\($0.quote)”" } ?? ""
                detailRow("Clock", "\(clockLabel)\(quoteSuffix)", critical: isUrgentClock)
            }
            if let hazard = card.hazard, card.status != .resolved {
                HairlineDivider()
                detailRow(
                    "Road",
                    "\(hazardWord(hazard.blockage)) · “\(hazard.quote)”",
                    critical: hazard.blockage != .vehicleOnly
                )
            }
            if let supply = card.supplyCapability {
                HairlineDivider()
                detailRow("Can share", "\(supply.capacityCount)× \(supply.item) · “\(supply.quote)”")
            }
            if card.needsSecondCheck && store.reviewsByCardId[card.id]?.state != .done {
                HairlineDivider()
                detailRow("Second look", "Marked for a second look when online")
            }
        }
    }

    @ViewBuilder
    private func secondLookSection(_ card: CardDoc) -> some View {
        if card.aiSource == .onDevice,
           let review = store.reviewsByCardId[card.id],
           review.state == .done,
           (!review.changes.isEmpty || !review.agreed.isEmpty) {
            let hasChanges = !review.changes.isEmpty
            let isAuthor = store.authService.uid != nil && card.authorUid == store.authService.uid
            let canAct = isAuthor && hasChanges && (review.outcome == nil || review.outcome == .pending)

            VStack(alignment: .leading, spacing: 10) {
                Text(hasChanges ? "Second look — cloud suggested a change" : "Second look — cloud agreed")
                    .font(PorchlightFont.sans(14.5, weight: .bold, relativeTo: .subheadline))
                    .foregroundStyle(PorchlightColor.cloudInk)

                if let suggestion = DisplayHelpers.formatReviewSuggestion(review) {
                    Text(suggestion.text)
                        .font(PorchlightFont.sans(14, weight: .semibold, relativeTo: .subheadline))
                        .foregroundStyle(suggestion.isCritical ? PorchlightColor.critical : PorchlightColor.cloudInk)
                }

                if hasChanges {
                    VStack(alignment: .leading, spacing: 8) {
                        ForEach(Array(review.changes.enumerated()), id: \.offset) { _, change in
                            VStack(alignment: .leading, spacing: 3) {
                                Text("\(reviewFieldLabel(change.field)): \(reviewValueLabel(change.field, change.phoneText)) → \(reviewValueLabel(change.field, change.cloudText))")
                                    .font(PorchlightFont.sans(14, weight: .semibold, relativeTo: .subheadline))
                                    .foregroundStyle(
                                        change.field == .urgency && change.cloudText.lowercased() == "critical"
                                        ? PorchlightColor.critical
                                        : PorchlightColor.ink
                                    )
                                if let quote = change.quote {
                                    Text("“\(quote)”")
                                        .font(PorchlightFont.italic)
                                        .foregroundStyle(PorchlightColor.cloudInk)
                                }
                            }
                        }
                    }
                } else {
                    Text("The cloud double-checked this phone's sorting and agreed.")
                        .font(PorchlightFont.sans(13.5, relativeTo: .footnote))
                        .foregroundStyle(PorchlightColor.ink2)
                }

                if review.outcome == .accepted {
                    Text("Applied the cloud's answer.")
                        .font(PorchlightFont.sans(13, weight: .medium, relativeTo: .footnote))
                        .foregroundStyle(PorchlightColor.ink2)
                } else if review.outcome == .dismissed {
                    Text("Kept the phone's version.")
                        .font(PorchlightFont.sans(13, weight: .medium, relativeTo: .footnote))
                        .foregroundStyle(PorchlightColor.ink2)
                }

                if canAct {
                    HStack(spacing: 10) {
                        Button("Accept change") {
                            isUpdating = true
                            Task {
                                await store.acceptReviewSuggestion(card, review: review)
                                isUpdating = false
                            }
                        }
                        .buttonStyle(PorchlightButtonStyle())
                        .disabled(isUpdating)

                        Button("Keep phone's version") {
                            isUpdating = true
                            Task {
                                await store.dismissReviewSuggestion(card.id)
                                isUpdating = false
                            }
                        }
                        .buttonStyle(PorchlightButtonStyle(primary: false))
                        .disabled(isUpdating)
                    }
                }
            }
            .padding(.leading, 14)
            .padding(.trailing, 12)
            .padding(.vertical, 12)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(PorchlightColor.paperRaised)
            .overlay(alignment: .leading) {
                Rectangle().fill(PorchlightColor.cloudInk).frame(width: 4)
            }
        }
    }

    private func reviewFieldLabel(_ field: ReviewField) -> String {
        switch field {
        case .kind: return "Type"
        case .category: return "Category"
        case .urgency: return "Urgency"
        case .peopleCount: return "People"
        case .street: return "Street"
        }
    }

    private func reviewValueLabel(_ field: ReviewField, _ value: String) -> String {
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return "none" }
        switch field {
        case .kind:
            return CardKind(rawValue: trimmed.lowercased()).map(DisplayHelpers.kindLabel) ?? trimmed
        case .category:
            return CardCategory(rawValue: trimmed.lowercased()).map(DisplayHelpers.categoryLabel) ?? trimmed
        case .urgency:
            return CardUrgency(rawValue: trimmed.lowercased()).map(DisplayHelpers.urgencyLabel) ?? trimmed
        case .peopleCount:
            if let n = Int(trimmed) {
                return "\(n) \(n == 1 ? "person" : "people")"
            }
            return trimmed
        case .street:
            return trimmed
        }
    }

    private func hazardWord(_ blockage: CardHazardBlockage) -> String {
        switch blockage {
        case .liveWireAvoid: return "Keep clear · live wire"
        case .impassableAll: return "Road closed"
        case .vehicleOnly: return "Foot only past here"
        }
    }

    private func chainSection(_ card: CardDoc) -> some View {
        let chain = DisplayHelpers.buildChainOfHands(
            card: card,
            review: store.reviewsByCardId[card.id],
            sigStatus: sigStatus,
            viewerUid: store.authService.uid
        )

        return VStack(alignment: .leading, spacing: 10) {
            sectionHeader("Chain of hands")

            if chain.hasFailure {
                Text("Signature check did not match — check with the neighbor in person before acting.")
                    .font(PorchlightFont.sans(14, weight: .semibold, relativeTo: .subheadline))
                    .foregroundStyle(PorchlightColor.critical)
            }

            if chain.compact {
                VStack(alignment: .leading, spacing: 6) {
                    ForEach(chain.steps) { step in
                        Text(step.detail)
                            .font(PorchlightFont.sans(14, relativeTo: .subheadline).monospacedDigit())
                            .foregroundStyle(PorchlightColor.ink2)
                    }
                }
            } else {
                VStack(alignment: .leading, spacing: 0) {
                    ForEach(Array(chain.steps.enumerated()), id: \.element.id) { idx, step in
                        HStack(alignment: .top, spacing: 12) {
                            VStack(spacing: 0) {
                                Circle()
                                    .fill(stepDotColor(step.tone))
                                    .frame(width: 8, height: 8)
                                    .padding(.top, 5)
                                if idx < chain.steps.count - 1 {
                                    Rectangle()
                                        .fill(PorchlightColor.rule)
                                        .frame(width: 1)
                                        .frame(maxHeight: .infinity)
                                }
                            }
                            .frame(width: 10)

                            Text(step.detail)
                                .font(PorchlightFont.sans(14, weight: step.tone == .invalid ? .semibold : .regular, relativeTo: .subheadline).monospacedDigit())
                                .foregroundStyle(step.tone == .invalid ? PorchlightColor.critical : PorchlightColor.ink2)
                                .padding(.bottom, idx < chain.steps.count - 1 ? 14 : 0)
                        }
                    }
                }
            }
        }
    }

    private func stepDotColor(_ tone: DisplayHelpers.ChainStepTone) -> Color {
        switch tone {
        case .device: return PorchlightColor.lampEdge
        case .cloud: return PorchlightColor.cloudInk
        case .invalid: return PorchlightColor.critical
        case .neutral: return PorchlightColor.ink3
        }
    }

    private func sectionHeader(_ title: String) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title)
                .font(PorchlightFont.sans(15, weight: .semibold, relativeTo: .headline))
                .foregroundStyle(PorchlightColor.ink)
                .accessibilityAddTraits(.isHeader)
            HairlineDivider(color: PorchlightColor.ink, height: 1.5)
        }
        .padding(.bottom, 6)
    }

    private func detailRow(_ label: String, _ value: String, critical: Bool = false) -> some View {
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 2))
            : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 12))
        return layout {
            Text(label)
                .foregroundStyle(PorchlightColor.ink3)
                .frame(width: typeSize.isAccessibilitySize ? nil : 86, alignment: .leading)
            Text(value)
                .foregroundStyle(critical ? PorchlightColor.critical : PorchlightColor.ink)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .font(PorchlightFont.sans(14, weight: critical ? .semibold : .regular, relativeTo: .subheadline).monospacedDigit())
        .padding(.vertical, 9)
        .accessibilityElement(children: .combine)
    }

    private func actionsSection(_ card: CardDoc) -> some View {
        let isPinned = store.pinnedRoundCardIds.contains(card.id)
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(spacing: 10))
            : AnyLayout(HStackLayout(spacing: 10))

        return VStack(alignment: .leading, spacing: 12) {
            HairlineDivider()
            Text("Update status")
                .font(PorchlightFont.sans(15, weight: .semibold, relativeTo: .subheadline))
            layout {
                statusButton("Mark matched", target: .matched, card: card)
                statusButton("Mark resolved", target: .resolved, card: card)
            }
            if card.status != .open {
                statusButton("Reopen", target: .open, card: card)
            }
            if card.status != .resolved {
                Button {
                    store.togglePinToRound(card.id)
                } label: {
                    HStack {
                        Text(isPinned ? "In your round" : "Add to my round")
                            .font(PorchlightFont.sans(15.5, weight: .semibold, relativeTo: .body))
                            .foregroundStyle(PorchlightColor.ink)
                        Spacer()
                        Text(isPinned ? "Tap to remove" : "Priority stop")
                            .font(PorchlightFont.sans(13.5, relativeTo: .subheadline))
                            .foregroundStyle(isPinned ? PorchlightColor.lampInk : PorchlightColor.ink2)
                    }
                    .padding(.horizontal, 16)
                    .frame(minHeight: 48)
                    .overlay(
                        RoundedRectangle(cornerRadius: 16, style: .continuous)
                            .strokeBorder(isPinned ? PorchlightColor.lampEdge : PorchlightColor.rule, lineWidth: 1.5)
                    )
                }
                .buttonStyle(.plain)
            }
            if let onSendBySound {
                Button("Send this notice by sound") {
                    onSendBySound(card)
                }
                .buttonStyle(PorchlightButtonStyle(primary: false))
                .accessibilityIdentifier("send-notice-by-sound-button")
            }
        }
    }

    private func statusButton(_ title: String, target: CardStatus, card: CardDoc) -> some View {
        Button(title) {
            isUpdating = true
            Task {
                await store.updateCardStatus(card, status: target)
                isUpdating = false
            }
        }
        .buttonStyle(PorchlightButtonStyle(primary: false))
        .disabled(card.status == target || isUpdating)
    }
}
