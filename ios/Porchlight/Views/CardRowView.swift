import SwiftUI

struct CardRowView: View {
    let card: CardDoc
    let viewerUid: String?
    let onTap: () -> Void

    private var badge: (word: String, tone: MarginTone) {
        DisplayHelpers.getMarginBadge(kind: card.kind, urgency: card.urgency, status: card.status)
    }

    var body: some View {
        Button(action: onTap) {
            VStack(alignment: .leading, spacing: 6) {
                ViewThatFits(in: .horizontal) {
                    HStack(alignment: .firstTextBaseline, spacing: 12) {
                        urgency.fixedSize()
                        Spacer(minLength: 0)
                        placeAndTime.fixedSize()
                    }
                    VStack(alignment: .leading, spacing: 3) {
                        urgency
                        placeAndTime
                    }
                }

                Text("“\(card.rawText)”")
                    .font(PorchlightFont.quote)
                    .lineSpacing(3)
                    .lineLimit(3)
                    .foregroundStyle(PorchlightColor.ink)

                metadata
                    .font(PorchlightFont.sans(13.5, relativeTo: .footnote))
                    .padding(.top, 2)
            }
            .padding(.leading, 16)
            .padding(.vertical, 16)
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
            .overlay(alignment: .leading) {
                if card.aiSource == .onDevice {
                    OnDeviceEdge().padding(.vertical, 18)
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .contain)
    }

    private var urgency: some View {
        Text(badge.word)
            .font(PorchlightFont.urgency)
            .foregroundStyle(PorchlightColor.urgency(badge.tone, kind: card.kind))
    }

    private var placeAndTime: some View {
        let place = card.locationHint ?? card.street
        let time = DisplayHelpers.formatRelativeTime(timestampMs: card.clientCreatedAt)
        return Text([place, time].compactMap { $0 }.joined(separator: " · "))
            .font(PorchlightFont.sans(13, relativeTo: .footnote).monospacedDigit())
            .foregroundStyle(PorchlightColor.ink3)
    }

    private var metadata: Text {
        let author = card.authorUid == viewerUid ? "You" : card.authorName
        let provenance = DisplayHelpers.getCardProvenance(card: card, viewerUid: viewerUid)
        let info = [card.status == .matched ? "Matched" : nil,
                    card.hasPendingWrites ? "Not sent yet, will send when there's signal" : nil]
            .compactMap { $0 }
        let name = Text(author).foregroundColor(PorchlightColor.ink2)
        let engine = Text(provenance).foregroundColor(PorchlightColor.engine(card.aiSource))
        let rest = Text(info.isEmpty ? "" : " · " + info.joined(separator: " · "))
            .foregroundColor(PorchlightColor.ink2)
        return Text("\(name) · \(engine)\(rest)")
    }
}

struct PendingPostRowView: View {
    let post: PostDoc

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("Waiting for a signal to sort")
                .font(PorchlightFont.urgency)
                .foregroundStyle(PorchlightColor.ink2)
            Text("“\(post.rawText)”")
                .font(PorchlightFont.quote)
                .lineSpacing(3)
                .lineLimit(3)
                .foregroundStyle(PorchlightColor.ink)
            let time = DisplayHelpers.formatRelativeTime(timestampMs: post.clientCreatedAt)
            Text("\(post.authorName) · \(time)")
                .font(PorchlightFont.sans(13.5, relativeTo: .footnote))
                .foregroundStyle(PorchlightColor.ink3)
            if post.hasPendingWrites {
                Text("Not sent yet, will send when there's signal")
                    .font(PorchlightFont.sans(13.5, weight: .medium, relativeTo: .footnote))
                    .foregroundStyle(PorchlightColor.ink2)
                    .accessibilityLabel("Waiting to sync. Not sent yet, will send when there's signal")
            }
        }
        .padding(.leading, 16)
        .padding(.vertical, 16)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

struct OnDeviceEdge: View {
    var body: some View {
        RoundedRectangle(cornerRadius: 2)
            .fill(PorchlightColor.lampEdge)
            .frame(width: 3)
            .accessibilityHidden(true)
    }
}
