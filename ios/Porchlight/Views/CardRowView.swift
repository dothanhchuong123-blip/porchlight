import SwiftUI

struct CardRowView: View {
    let card: CardDoc
    let viewerUid: String?
    let onTap: () -> Void

    private var badge: (word: String, tone: MarginTone) {
        DisplayHelpers.getMarginBadge(kind: card.kind, urgency: card.urgency, status: card.status)
    }

    private var badgeColor: Color {
        switch badge.tone {
        case .critical:
            return PorchlightColor.critical
        case .go:
            return PorchlightColor.go
        case .today:
            return PorchlightColor.ink
        case .calm:
            return PorchlightColor.ink3
        }
    }

    private var provenanceText: String {
        DisplayHelpers.getCardProvenance(card: card, viewerUid: viewerUid)
    }

    private var placeText: String? {
        if let hint = card.locationHint, !hint.isEmpty {
            return hint
        }
        if let street = card.street, !street.isEmpty {
            return street
        }
        return nil
    }

    var body: some View {
        Button(action: onTap) {
            VStack(alignment: .leading, spacing: 8) {
                HStack(alignment: .firstTextBaseline, spacing: 10) {
                    Text(badge.word)
                        .font(PorchlightFont.mono(11, weight: .medium, relativeTo: .caption2))
                        .tracking(0.8)
                        .foregroundStyle(badgeColor)
                        .frame(width: 68, alignment: .leading)

                    VStack(alignment: .leading, spacing: 5) {
                        HStack(spacing: 6) {
                            Text("\(DisplayHelpers.kindVerb(card.kind)) \(DisplayHelpers.categoryLabel(card.category).lowercased())")
                                .font(PorchlightFont.sans(13, weight: .semibold, relativeTo: .footnote))
                                .foregroundStyle(PorchlightColor.ink2)

                            if card.status != .open {
                                Text("· \(DisplayHelpers.statusLabel(card.status))")
                                    .font(PorchlightFont.mono(11, relativeTo: .caption2))
                                    .foregroundStyle(PorchlightColor.ink3)
                            }
                        }

                        Text(card.summary)
                            .font(PorchlightFont.sans(17, weight: .medium, relativeTo: .headline))
                            .foregroundStyle(card.status == .resolved ? PorchlightColor.ink3 : PorchlightColor.ink)
                            .fixedSize(horizontal: false, vertical: true)

                        if placeText != nil || card.peopleCount != nil {
                            HStack(spacing: 6) {
                                if let placeText {
                                    Text(placeText)
                                }
                                if placeText != nil && card.peopleCount != nil {
                                    Text("·")
                                }
                                if let people = card.peopleCount {
                                    Text("\(people) \(people == 1 ? "person" : "people")")
                                }
                            }
                            .font(PorchlightFont.sans(13, relativeTo: .footnote))
                            .foregroundStyle(PorchlightColor.ink2)
                        }

                        footnoteLine
                            .font(PorchlightFont.mono(11, relativeTo: .caption2))
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
            .padding(.vertical, 14)
            .padding(.horizontal, 16)
            .frame(minHeight: 44, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    private var footnoteLine: Text {
        let base = Text("\(card.authorName) · \(DisplayHelpers.formatRelativeTime(timestampMs: card.clientCreatedAt)) · ")
            .foregroundColor(PorchlightColor.ink3)
        let prov = Text(provenanceText)
            .foregroundColor(card.aiSource == .onDevice ? PorchlightColor.lampInk : PorchlightColor.ink3)
        if card.hasPendingWrites {
            return base + prov + Text(" · waiting to sync").foregroundColor(PorchlightColor.ink2)
        }
        return base + prov
    }
}

struct PendingPostRowView: View {
    let post: PostDoc

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Text("NOTE")
                .font(PorchlightFont.mono(11, weight: .medium, relativeTo: .caption2))
                .tracking(0.8)
                .foregroundStyle(PorchlightColor.ink3)
                .frame(width: 68, alignment: .leading)

            VStack(alignment: .leading, spacing: 5) {
                Text(post.rawText)
                    .font(PorchlightFont.sans(15, relativeTo: .body))
                    .foregroundStyle(PorchlightColor.ink)
                    .lineLimit(3)

                pendingFootnoteLine
                    .font(PorchlightFont.mono(11, relativeTo: .caption2))
                    .fixedSize(horizontal: false, vertical: true)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.vertical, 14)
        .padding(.horizontal, 16)
    }

    private var pendingFootnoteLine: Text {
        let base = Text("\(post.authorName) · \(DisplayHelpers.formatRelativeTime(timestampMs: post.clientCreatedAt)) · waiting for a signal to sort")
            .foregroundColor(PorchlightColor.ink3)
        if post.hasPendingWrites {
            return base + Text(" · waiting to sync").foregroundColor(PorchlightColor.ink2)
        }
        return base
    }
}
