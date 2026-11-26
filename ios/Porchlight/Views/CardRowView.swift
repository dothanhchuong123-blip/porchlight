import SwiftUI

struct CardRowView: View {
    let card: CardDoc
    let viewerUid: String?
    var review: ReviewDoc? = nil
    let onTap: () -> Void

    private var badge: (word: String, tone: MarginTone) {
        DisplayHelpers.getMarginBadge(kind: card.kind, urgency: card.urgency, status: card.status)
    }

    private var sourceTag: DisplayHelpers.CardSourceTag {
        DisplayHelpers.formatCardSourceTag(card: card, viewerUid: viewerUid)
    }

    var body: some View {
        Button(action: onTap) {
            VStack(alignment: .leading, spacing: 6) {
                ViewThatFits(in: .horizontal) {
                    HStack(alignment: .firstTextBaseline, spacing: 10) {
                        HStack(alignment: .firstTextBaseline, spacing: 8) {
                            urgency.fixedSize()
                            sourceTagView.fixedSize()
                        }
                        Spacer(minLength: 0)
                        placeAndTime.fixedSize()
                    }
                    VStack(alignment: .leading, spacing: 3) {
                        HStack(alignment: .firstTextBaseline, spacing: 8) {
                            urgency
                            sourceTagView
                        }
                        placeAndTime
                    }
                }

                Text("“\(DisplayHelpers.formatDisplayRawText(card.rawText.isEmpty ? card.summary : card.rawText))”")
                    .font(PorchlightFont.quote)
                    .lineSpacing(3)
                    .lineLimit(3)
                    .foregroundStyle(PorchlightColor.ink)

                footnoteLine
                    .padding(.top, 2)
            }
            .padding(.leading, 16)
            .padding(.vertical, 16)
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
            .overlay(alignment: .leading) {
                if card.aiSource == .onDevice {
                    OnDeviceEdge().padding(.vertical, 18)
                } else {
                    CloudEdge().padding(.vertical, 18)
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .contain)
    }

    private var sourceTagView: some View {
        let color: Color = sourceTag.tone == .phone
            ? PorchlightColor.lampInk
            : (sourceTag.tone == .cloud ? PorchlightColor.cloudInk : PorchlightColor.ink2)
        return Text(sourceTag.label)
            .font(PorchlightFont.sans(11, weight: .bold, relativeTo: .caption2))
            .tracking(0.7)
            .foregroundStyle(color)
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

    private var footnoteLine: some View {
        let foot = DisplayHelpers.selectRowFootnote(card: card, viewerUid: viewerUid, review: review)
        let color: Color
        switch foot.tone {
        case .critical: color = PorchlightColor.critical
        case .device: color = PorchlightColor.lampInk
        case .cloud: color = PorchlightColor.cloudInk
        case .ink2: color = PorchlightColor.ink2
        case .muted: color = PorchlightColor.ink3
        }
        return Text(foot.text)
            .font(PorchlightFont.sans(13.5, weight: foot.tone == .critical ? .semibold : .regular, relativeTo: .footnote).monospacedDigit())
            .foregroundStyle(color)
            .lineLimit(1)
            .truncationMode(.tail)
    }
}

struct PendingPostRowView: View {
    let post: PostDoc

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text("Waiting for a signal to sort")
                    .font(PorchlightFont.urgency)
                    .foregroundStyle(PorchlightColor.ink2)
                Text("SAVED ON PHONE")
                    .font(PorchlightFont.sans(11, weight: .bold, relativeTo: .caption2))
                    .tracking(0.7)
                    .foregroundStyle(PorchlightColor.ink2)
            }
            Text("“\(DisplayHelpers.formatDisplayRawText(post.rawText))”")
                .font(PorchlightFont.quote)
                .lineSpacing(3)
                .lineLimit(3)
                .foregroundStyle(PorchlightColor.ink)
            let time = DisplayHelpers.formatRelativeTime(timestampMs: post.clientCreatedAt)
            Text(post.hasPendingWrites
                 ? "\(post.authorName) · \(time) · Not sent yet"
                 : "\(post.authorName) · \(time)")
                .font(PorchlightFont.sans(13.5, relativeTo: .footnote).monospacedDigit())
                .foregroundStyle(PorchlightColor.ink2)
                .lineLimit(1)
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

struct CloudEdge: View {
    var body: some View {
        RoundedRectangle(cornerRadius: 2)
            .fill(PorchlightColor.cloudInk)
            .frame(width: 3)
            .accessibilityHidden(true)
    }
}
