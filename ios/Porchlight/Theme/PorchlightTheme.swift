import SwiftUI
import UIKit

enum PorchlightColor {
    static let night = color(0x0C0F13)
    static let mapRoad = color(0x181D24)
    static let mapHouse = color(0x1C2229)
    static let mapHouseEdge = color(0x262D36)
    static let mapLabel = color(0x67717C)
    static let mapText = color(0xECE6DA)
    static let mapText2 = color(0x9AA2AB)
    static let nightCritical = color(0xFF9A76)
    static let mapHazard = color(0xFF6B3D)
    static let mapOffer = color(0x8FC9B4)
    static let mapFoot = mapText2
    static let mapRound = mapText
    static let mapStale = mapText2
    static let dockText = adaptive(0xB9B1A4, 0x514B43)

    static let paper = adaptive(0xF6F2EA, 0x1C1A17)
    static let paperRaised = adaptive(0xEFE9DE, 0x25221E)
    static let ink = adaptive(0x1A1814, 0xEFEAE0)
    static let ink2 = adaptive(0x514B43, 0xC9C2B5)
    // Deepen the light reference's muted ink for AA on both paper surfaces.
    static let ink3 = adaptive(0x70685D, 0x9D968A)
    static let rule = adaptive(0xE3DCCF, 0x34312C)
    static let critical = adaptive(0xBF3418, 0xFF8A70)
    static let share = adaptive(0x2C6A4F, 0x8FC9B4)
    static let lampEdge = color(0xDD8F1F)
    static let lampInk = adaptive(0x8A5300, 0xF0B45A)
    static let lampMark = color(0xF0AD48, alpha: 0.38)
    static let cloudInk = adaptive(0x3B5878, 0x8FB0D4)
    static let cloudMark = adaptive(0x3B5878, 0x8FB0D4, alpha: 0.16)

    static func urgency(_ tone: MarginTone, kind: CardKind) -> Color {
        switch tone {
        case .critical: return critical
        case .today: return ink
        case .go: return share
        case .calm: return kind == .need ? ink2 : ink3
        }
    }

    static func engine(_ source: AiSource) -> Color {
        switch source {
        case .onDevice: return lampInk
        case .cloud: return cloudInk
        case .pending: return ink2
        }
    }

    private static func color(_ hex: UInt32, alpha: CGFloat = 1) -> Color {
        Color(uiColor: uiColor(hex, alpha: alpha))
    }

    private static func adaptive(_ light: UInt32, _ dark: UInt32, alpha: CGFloat = 1) -> Color {
        Color(uiColor: UIColor { traits in
            uiColor(traits.userInterfaceStyle == .dark ? dark : light, alpha: alpha)
        })
    }

    private static func uiColor(_ hex: UInt32, alpha: CGFloat) -> UIColor {
        UIColor(
            red: CGFloat((hex >> 16) & 0xFF) / 255,
            green: CGFloat((hex >> 8) & 0xFF) / 255,
            blue: CGFloat(hex & 0xFF) / 255,
            alpha: alpha
        )
    }
}

enum PorchlightFont {
    static func sans(_ size: CGFloat, weight: Font.Weight = .regular, relativeTo style: Font.TextStyle = .body) -> Font {
        let face: String
        switch weight {
        case .bold, .heavy, .black: face = "Bold"
        case .semibold: face = "SemiBold"
        case .medium: face = "Medium"
        default: face = "Regular"
        }
        return .custom("AtkinsonHyperlegibleNext-\(face)", size: size, relativeTo: style)
    }

    // One family for everything: Atkinson Hyperlegible Next, designed by the
    // Braille Institute for low-vision readers. Matches web/src/styles/tokens.css.
    static let urgency = Font.custom("AtkinsonHyperlegibleNext-Bold", size: 13.5, relativeTo: .footnote)
    static let headline = Font.custom("AtkinsonHyperlegibleNext-SemiBold", size: 32, relativeTo: .largeTitle)
    static let title = Font.custom("AtkinsonHyperlegibleNext-SemiBold", size: 23, relativeTo: .title2)
    static let quote = Font.custom("AtkinsonHyperlegibleNext-Regular", size: 19, relativeTo: .body)
    static let note = Font.custom("AtkinsonHyperlegibleNext-Regular", size: 22, relativeTo: .body)
    static let italic = Font.custom("AtkinsonHyperlegibleNext-Italic", size: 14.5, relativeTo: .footnote)
    static let timer = Font.custom("AtkinsonHyperlegibleNext-Regular", size: 52, relativeTo: .largeTitle).monospacedDigit()
}

struct HairlineDivider: View {
    var color: Color = PorchlightColor.rule
    var height: CGFloat = 1

    var body: some View {
        Rectangle()
            .fill(color)
            .frame(height: height)
            .accessibilityHidden(true)
    }
}

struct PorchlightButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var isEnabled
    var primary = true

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(PorchlightFont.sans(primary ? 16.5 : 15, weight: .semibold))
            .multilineTextAlignment(.center)
            .foregroundStyle(primary ? PorchlightColor.paper : PorchlightColor.ink)
            .padding(.horizontal, 12)
            .padding(.vertical, 10)
            .frame(maxWidth: .infinity, minHeight: 56)
            .background(primary ? PorchlightColor.ink : PorchlightColor.paper, in: .rect(cornerRadius: 16))
            .overlay {
                if !primary {
                    RoundedRectangle(cornerRadius: 16).strokeBorder(PorchlightColor.rule, lineWidth: 1.5)
                }
            }
            .contentShape(.rect(cornerRadius: 16))
            .opacity(isEnabled ? (configuration.isPressed ? 0.75 : 1) : 0.45)
    }
}

struct SheetHeading: View {
    let title: String
    var actionTitle = "Close"
    let action: () -> Void

    var body: some View {
        HStack {
            Text(title)
                .font(PorchlightFont.title)
                .accessibilityAddTraits(.isHeader)
            Spacer()
            Button(actionTitle, action: action)
                .buttonStyle(PorchlightTextButtonStyle())
        }
        .foregroundStyle(PorchlightColor.ink)
    }
}

struct PorchlightTextButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(PorchlightFont.sans(15, weight: .medium))
            .foregroundStyle(PorchlightColor.ink2)
            .frame(minWidth: 44, minHeight: 44)
            .contentShape(Rectangle())
            .opacity(configuration.isPressed ? 0.65 : 1)
    }
}

struct ProgressRuleView: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    var color: Color
    @State private var phase: CGFloat = -0.34

    var body: some View {
        GeometryReader { proxy in
            Rectangle()
                .fill(color)
                .frame(width: proxy.size.width * 0.34)
                .offset(x: (reduceMotion ? 0 : phase) * proxy.size.width)
        }
        .frame(height: 2)
        .background(PorchlightColor.rule)
        .clipShape(.rect(cornerRadius: 2))
        .accessibilityHidden(true)
        .onAppear {
            guard !reduceMotion else { return }
            withAnimation(.timingCurve(0.2, 0.8, 0.2, 1, duration: 1.4).repeatForever(autoreverses: false)) {
                phase = 1
            }
        }
    }
}
