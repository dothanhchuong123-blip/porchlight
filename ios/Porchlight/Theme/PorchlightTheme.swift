import SwiftUI
import UIKit

enum PorchlightColor {
    static let paper = adaptiveColor(light: 0xF3EFE6, dark: 0x161513)
    static let paperRaised = adaptiveColor(light: 0xFBF9F4, dark: 0x1F1D1A)
    static let ink = adaptiveColor(light: 0x1B1A17, dark: 0xEFEAE0)
    static let ink2 = adaptiveColor(light: 0x4A463F, dark: 0xC9C2B5)
    static let ink3 = adaptiveColor(light: 0x6B655A, dark: 0xA39C8F)
    static let rule = adaptiveColor(light: 0xD9D2C3, dark: 0x34312C)
    static let ruleStrong = adaptiveColor(light: 0x1B1A17, dark: 0xEFEAE0)
    static let critical = adaptiveColor(light: 0xB3261E, dark: 0xFF8A80)
    static let go = adaptiveColor(light: 0x1F5E3B, dark: 0x7FCB9B)
    static let onInk = adaptiveColor(light: 0xF3EFE6, dark: 0x161513)

    // Amber (--lamp): reserved strictly for work that ran on this device.
    static let lamp = adaptiveColor(light: 0xD98A1E, dark: 0xF0B44C)
    static let lampInk = adaptiveColor(light: 0x7A4E00, dark: 0xF5C46E)
    static let lampWash = Color(
        uiColor: UIColor { traits in
            if traits.userInterfaceStyle == .dark {
                return UIColor(red: 240.0 / 255.0, green: 180.0 / 255.0, blue: 76.0 / 255.0, alpha: 0.16)
            }
            return UIColor(red: 217.0 / 255.0, green: 138.0 / 255.0, blue: 30.0 / 255.0, alpha: 0.16)
        }
    )

    private static func adaptiveColor(light: UInt32, dark: UInt32) -> Color {
        Color(
            uiColor: UIColor { traits in
                let hex = traits.userInterfaceStyle == .dark ? dark : light
                return UIColor(
                    red: CGFloat((hex >> 16) & 0xFF) / 255.0,
                    green: CGFloat((hex >> 8) & 0xFF) / 255.0,
                    blue: CGFloat(hex & 0xFF) / 255.0,
                    alpha: 1.0
                )
            }
        )
    }
}

enum PorchlightFont {
    static func sans(_ size: CGFloat, weight: Font.Weight = .regular, relativeTo style: Font.TextStyle = .body) -> Font {
        let name: String
        switch weight {
        case .bold, .heavy, .black:
            name = "PublicSans-Bold"
        case .semibold:
            name = "PublicSans-SemiBold"
        case .medium:
            name = "PublicSans-Medium"
        default:
            name = "PublicSans-Regular"
        }
        return .custom(name, size: size, relativeTo: style)
    }

    static func sansItalic(_ size: CGFloat, relativeTo style: Font.TextStyle = .body) -> Font {
        .custom("PublicSans-Italic", size: size, relativeTo: style)
    }

    static func mono(_ size: CGFloat, weight: Font.Weight = .regular, relativeTo style: Font.TextStyle = .caption) -> Font {
        let name = (weight == .medium || weight == .semibold || weight == .bold)
            ? "JetBrainsMono-Medium"
            : "JetBrainsMono-Regular"
        return .custom(name, size: size, relativeTo: style)
    }
}

struct HairlineDivider: View {
    var color: Color = PorchlightColor.rule
    var height: CGFloat = 1

    var body: some View {
        Rectangle()
            .fill(color)
            .frame(height: height)
    }
}

struct ProgressRuleView: View {
    var color: Color

    @State private var phase: CGFloat = -0.35

    var body: some View {
        GeometryReader { proxy in
            let width = proxy.size.width
            ZStack(alignment: .leading) {
                Rectangle()
                    .fill(PorchlightColor.rule)
                Rectangle()
                    .fill(color)
                    .frame(width: max(48, width * 0.35))
                    .offset(x: phase * width)
            }
            .clipped()
            .onAppear {
                withAnimation(.easeInOut(duration: 1.2).repeatForever(autoreverses: true)) {
                    phase = 0.7
                }
            }
        }
        .frame(height: 2)
    }
}
