import SwiftUI

struct CardDetailSheet: View {
    @Bindable var store: AppStore
    let cardId: String
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var typeSize

    @State private var isUpdating = false

    private var card: CardDoc? {
        store.cards.first { $0.id == cardId }
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                SheetHeading(title: "Notice") { dismiss() }
                if let card {
                    note(card)
                    details(card)
                    statusActions(card)
                } else {
                    Text("This notice is no longer on the board.")
                        .font(PorchlightFont.note)
                        .foregroundStyle(PorchlightColor.ink2)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 24)
            .padding(.vertical, 16)
        }
        .background(PorchlightColor.paper.ignoresSafeArea())
        .foregroundStyle(PorchlightColor.ink)
    }

    private func note(_ card: CardDoc) -> some View {
        let badge = DisplayHelpers.getMarginBadge(kind: card.kind, urgency: card.urgency, status: card.status)
        return VStack(alignment: .leading, spacing: 8) {
            Text(badge.word)
                .font(PorchlightFont.urgency)
                .foregroundStyle(PorchlightColor.urgency(badge.tone, kind: card.kind))
            Text("What they wrote")
                .font(PorchlightFont.sans(13, weight: .medium, relativeTo: .footnote))
                .foregroundStyle(PorchlightColor.ink3)
                .accessibilityIdentifier("WHAT THEY WROTE")
            Text("“\(card.rawText)”")
                .font(PorchlightFont.note)
                .lineSpacing(6)
                .textSelection(.enabled)
            Text(DisplayHelpers.getCardProvenance(card: card, viewerUid: store.authService.uid))
                .font(PorchlightFont.sans(13.5, weight: .medium, relativeTo: .footnote))
                .foregroundStyle(PorchlightColor.engine(card.aiSource))
        }
        .padding(.leading, 16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .overlay(alignment: .leading) {
            if card.aiSource == .onDevice {
                OnDeviceEdge().padding(.vertical, 4)
            }
        }
    }

    private func details(_ card: CardDoc) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(card.summary)
                .font(PorchlightFont.quote)
                .accessibilityAddTraits(.isHeader)
            HairlineDivider(color: PorchlightColor.ink, height: 1.5)
            detailRow("Type", "\(DisplayHelpers.kindLabel(card.kind)) · \(DisplayHelpers.categoryLabel(card.category))")
            detailRow("Urgency", DisplayHelpers.urgencyLabel(card.urgency))
            detailRow("Status", DisplayHelpers.statusLabel(card.status))
            if let people = card.peopleCount {
                detailRow("People", people.formatted())
            }
            if let location = card.locationHint {
                detailRow("Location", location)
            }
            if let street = card.street {
                detailRow("Street", street)
            }
            let time = DisplayHelpers.formatRelativeTime(timestampMs: card.clientCreatedAt)
            detailRow("Posted by", "\(card.authorName) · \(time)")
            if let relayedBy = card.relayedBy, relayedBy != card.authorUid {
                detailRow("Carried by", "\(card.relayedByName ?? "Neighbor")'s phone")
            }
            if let sortedByName = card.sortedByName, !sortedByName.isEmpty {
                detailRow("Sorted on", "\(sortedByName) (nearby device)")
            }
            detailRow("Sync", card.hasPendingWrites ? "Not sent yet, will send when there's signal" : "Sent")
            if let model = card.modelVersion {
                detailRow("Model", model)
            }
            if let latency = DisplayHelpers.formatLatency(card.latencyMs) {
                detailRow("Sorting time", latency)
            }
            detailRow("Route", DisplayHelpers.humanizeRouteCode(card.routeCode))
            if card.sig != nil {
                detailRow(
                    card.sortedBySig != nil ? "Signatures" : "Signature",
                    card.sortedBySig != nil
                        ? "Author + neighbor device (Ed25519)"
                        : "Author signed (Ed25519)"
                )
            }
        }
    }

    private func detailRow(_ label: String, _ value: String) -> some View {
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 2))
            : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 12))
        return layout {
            Text(label)
                .foregroundStyle(PorchlightColor.ink3)
                .frame(width: typeSize.isAccessibilitySize ? nil : 86, alignment: .leading)
            Text(value)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .font(PorchlightFont.sans(14, relativeTo: .subheadline))
        .accessibilityElement(children: .combine)
    }

    private func statusActions(_ card: CardDoc) -> some View {
        let layout = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(spacing: 10)) : AnyLayout(HStackLayout(spacing: 10))
        return VStack(alignment: .leading, spacing: 10) {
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
