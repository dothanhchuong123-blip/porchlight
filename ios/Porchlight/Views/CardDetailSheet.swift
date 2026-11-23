import SwiftUI

struct CardDetailSheet: View {
    @Bindable var store: AppStore
    let cardId: String
    @Environment(\.dismiss) private var dismiss

    @State private var isUpdating: Bool = false

    private var card: CardDoc? {
        store.cards.first(where: { $0.id == cardId })
    }

    var body: some View {
        ScrollView {
            if let card {
                let badge = DisplayHelpers.getMarginBadge(
                    kind: card.kind,
                    urgency: card.urgency,
                    status: card.status
                )
                let provenance = DisplayHelpers.getCardProvenance(
                    card: card,
                    viewerUid: store.authService.uid
                )

                VStack(alignment: .leading, spacing: 18) {
                    HStack {
                        HStack(spacing: 8) {
                            Text(badge.word)
                                .font(PorchlightFont.mono(11, weight: .medium, relativeTo: .caption2))
                                .tracking(0.8)
                                .foregroundStyle(badge.tone == .critical ? PorchlightColor.critical : (badge.tone == .go ? PorchlightColor.go : PorchlightColor.ink2))

                            Text("\(DisplayHelpers.kindLabel(card.kind)) · \(DisplayHelpers.categoryLabel(card.category))")
                                .font(PorchlightFont.sans(14, weight: .semibold, relativeTo: .subheadline))
                                .foregroundStyle(PorchlightColor.ink2)
                        }

                        Spacer()

                        Button {
                            dismiss()
                        } label: {
                            Text("Close")
                                .font(PorchlightFont.mono(13, weight: .medium, relativeTo: .footnote))
                                .foregroundStyle(PorchlightColor.ink)
                                .underline()
                                .frame(minWidth: 44, minHeight: 44)
                        }
                        .buttonStyle(.plain)
                    }

                    Text(card.summary)
                        .font(PorchlightFont.sans(22, weight: .bold, relativeTo: .title2))
                        .foregroundStyle(PorchlightColor.ink)
                        .fixedSize(horizontal: false, vertical: true)

                    VStack(alignment: .leading, spacing: 6) {
                        Text("WHAT THEY WROTE")
                            .font(PorchlightFont.mono(11, weight: .medium, relativeTo: .caption2))
                            .tracking(0.8)
                            .foregroundStyle(PorchlightColor.ink3)

                        Text(card.rawText)
                            .font(PorchlightFont.sans(15, relativeTo: .body))
                            .foregroundStyle(PorchlightColor.ink)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    .padding(14)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(PorchlightColor.paperRaised)
                    .overlay(Rectangle().stroke(PorchlightColor.rule, lineWidth: 1))

                    VStack(alignment: .leading, spacing: 8) {
                        detailRow("Urgency", value: DisplayHelpers.urgencyLabel(card.urgency), highlightCritical: card.urgency == .critical)
                        detailRow("Status", value: DisplayHelpers.statusLabel(card.status))
                        if let people = card.peopleCount {
                            detailRow("People", value: "\(people)")
                        }
                        if let locationHint = card.locationHint {
                            detailRow("Location", value: locationHint)
                        }
                        if let street = card.street {
                            detailRow("Street", value: street)
                        }
                        detailRow("Posted by", value: "\(card.authorName) · \(DisplayHelpers.formatRelativeTime(timestampMs: card.clientCreatedAt))")
                        detailRow(
                            "Sorting",
                            value: provenance,
                            valueColor: card.aiSource == .onDevice ? PorchlightColor.lampInk : PorchlightColor.ink2
                        )
                        if let modelVersion = card.modelVersion {
                            detailRow("Model", value: modelVersion)
                        }
                        if let latency = DisplayHelpers.formatLatency(card.latencyMs) {
                            detailRow("Latency", value: latency)
                        }
                        detailRow("Route", value: DisplayHelpers.humanizeRouteCode(card.routeCode))
                        detailRow("Sync", value: card.hasPendingWrites ? "Waiting to sync" : "Synced to board")
                    }

                    HairlineDivider()

                    VStack(alignment: .leading, spacing: 10) {
                        Text("UPDATE STATUS")
                            .font(PorchlightFont.mono(11, weight: .medium, relativeTo: .caption2))
                            .tracking(0.8)
                            .foregroundStyle(PorchlightColor.ink3)

                        HStack(spacing: 10) {
                            statusButton(
                                title: "Mark matched",
                                targetStatus: .matched,
                                currentStatus: card.status
                            )
                            statusButton(
                                title: "Mark resolved",
                                targetStatus: .resolved,
                                currentStatus: card.status
                            )
                        }

                        if card.status != .open {
                            statusButton(
                                title: "Reopen",
                                targetStatus: .open,
                                currentStatus: card.status
                            )
                        }
                    }
                }
                .padding(20)
            } else {
                VStack(alignment: .leading, spacing: 12) {
                    Text("Notice no longer on this board.")
                        .font(PorchlightFont.sans(16, relativeTo: .body))
                        .foregroundStyle(PorchlightColor.ink2)

                    Button {
                        dismiss()
                    } label: {
                        Text("Close")
                            .font(PorchlightFont.mono(13, weight: .medium, relativeTo: .footnote))
                            .foregroundStyle(PorchlightColor.ink)
                            .underline()
                            .frame(minHeight: 44)
                    }
                    .buttonStyle(.plain)
                }
                .padding(20)
            }
        }
        .background(PorchlightColor.paper.ignoresSafeArea())
    }

    private func detailRow(
        _ label: String,
        value: String,
        highlightCritical: Bool = false,
        valueColor: Color? = nil
    ) -> some View {
        HStack(alignment: .top, spacing: 12) {
            Text(label)
                .font(PorchlightFont.mono(12, relativeTo: .caption))
                .foregroundStyle(PorchlightColor.ink3)
                .frame(width: 90, alignment: .leading)

            Text(value)
                .font(PorchlightFont.sans(14, weight: highlightCritical ? .semibold : .regular, relativeTo: .subheadline))
                .foregroundStyle(highlightCritical ? PorchlightColor.critical : (valueColor ?? PorchlightColor.ink))
                .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private func statusButton(title: String, targetStatus: CardStatus, currentStatus: CardStatus) -> some View {
        let isActive = currentStatus == targetStatus
        return Button {
            guard let card, !isActive, !isUpdating else { return }
            isUpdating = true
            Task {
                await store.updateCardStatus(card, status: targetStatus)
                isUpdating = false
            }
        } label: {
            Text(title)
                .font(PorchlightFont.sans(14, weight: .semibold, relativeTo: .subheadline))
                .foregroundStyle(isActive ? PorchlightColor.onInk : PorchlightColor.ink)
                .frame(maxWidth: .infinity, minHeight: 44)
                .background(isActive ? PorchlightColor.ink : PorchlightColor.paperRaised)
                .overlay(Rectangle().stroke(PorchlightColor.ruleStrong, lineWidth: 1))
        }
        .buttonStyle(.plain)
        .disabled(isActive || isUpdating)
    }
}
