import SwiftUI

struct OfflineSortingStatusCard: View {
    let availability: AppleIntelligenceAvailability

    private var statusTitle: String {
        switch availability {
        case .ready:
            return "On — sorts notes on this iPhone, even with no signal."
        case .downloading:
            return "Downloading — Apple Intelligence is finishing its on-device download."
        case .turnedOffInSettings:
            return "Turned off in Settings — turn on Apple Intelligence in iPhone Settings to sort notes offline."
        case .deviceUnsupported:
            return "This iPhone doesn't support offline sorting."
        }
    }

    private var fallbackLine: String {
        switch availability {
        case .ready:
            return "Notes never leave this phone when there is no signal."
        case .downloading:
            return "Cloud sorting still works while offline sorting finishes downloading."
        case .turnedOffInSettings, .deviceUnsupported:
            return "Cloud sorting still works whenever there's signal, and nearby neighbors' phones can help sort offline."
        }
    }

    private var accentColor: Color {
        availability == .ready ? PorchlightColor.lampEdge : PorchlightColor.cloudInk
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("OFFLINE SORTING")
                .font(PorchlightFont.sans(11, weight: .bold, relativeTo: .caption2))
                .tracking(0.8)
                .foregroundStyle(availability == .ready ? PorchlightColor.lampInk : PorchlightColor.cloudInk)

            Text("Sorts notes on this phone, even with no signal.")
                .font(PorchlightFont.sans(13.5, relativeTo: .footnote))
                .foregroundStyle(PorchlightColor.ink2)

            Text(statusTitle)
                .font(PorchlightFont.sans(14.5, weight: .semibold, relativeTo: .subheadline))
                .foregroundStyle(PorchlightColor.ink)
                .fixedSize(horizontal: false, vertical: true)

            Text(fallbackLine)
                .font(PorchlightFont.sans(13, relativeTo: .footnote))
                .foregroundStyle(PorchlightColor.ink2)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(.leading, 14)
        .padding(.trailing, 12)
        .padding(.vertical, 12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(PorchlightColor.paperRaised, in: .rect(cornerRadius: 0))
        .overlay(alignment: .leading) {
            Rectangle()
                .fill(accentColor)
                .frame(width: 4)
                .accessibilityHidden(true)
        }
    }
}
