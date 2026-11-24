import Foundation

struct RouteInput: Equatable, Sendable {
    let text: String
    let onDeviceStatus: OnDeviceStatus
    let isOnline: Bool
    let simulatedOffline: Bool
    let forceCloud: Bool

    init(
        text: String,
        onDeviceStatus: OnDeviceStatus,
        isOnline: Bool,
        simulatedOffline: Bool = false,
        forceCloud: Bool = false
    ) {
        self.text = text
        self.onDeviceStatus = onDeviceStatus
        self.isOnline = isOnline
        self.simulatedOffline = simulatedOffline
        self.forceCloud = forceCloud
    }
}

enum Router {
    /// Conservative character budget so on-device sessions stay well under token caps.
    static let onDeviceMaxChars = 1200

    private static let letterPattern = try! NSRegularExpression(pattern: "\\p{L}")
    private static let latinOrJaPattern = try! NSRegularExpression(
        pattern: "[\\p{Script=Latin}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Han}]"
    )
    private static let kanaPattern = try! NSRegularExpression(
        pattern: "[\\p{Script=Hiragana}\\p{Script=Katakana}]"
    )
    private static let hanPattern = try! NSRegularExpression(pattern: "\\p{Script=Han}")
    private static let vietnameseSpecificPattern = try! NSRegularExpression(
        pattern: "[\\u01A0\\u01A1\\u01AF\\u01B0\\u1EA0-\\u1EF9]"
    )

    static func isLikelyUnsupportedLanguage(_ text: String) -> Bool {
        let nsText = text as NSString
        let fullRange = NSRange(location: 0, length: nsText.length)
        let letterMatches = letterPattern.matches(in: text, range: fullRange)
        if letterMatches.count < 6 {
            return false
        }

        var unsupportedScriptCount = 0
        var hanCount = 0
        var kanaCount = 0

        for match in letterMatches {
            let letterRange = match.range
            if latinOrJaPattern.firstMatch(in: text, range: letterRange) == nil {
                unsupportedScriptCount += 1
                continue
            }
            if kanaPattern.firstMatch(in: text, range: letterRange) != nil {
                kanaCount += 1
            } else if hanPattern.firstMatch(in: text, range: letterRange) != nil {
                hanCount += 1
            }
        }

        let total = Double(letterMatches.count)
        if Double(unsupportedScriptCount) / total >= 0.25 {
            return true
        }

        if Double(hanCount) / total >= 0.3 && kanaCount == 0 {
            return true
        }

        let vietnameseMatches = vietnameseSpecificPattern.matches(in: text, range: fullRange)
        if vietnameseMatches.count >= 2 {
            return true
        }

        return false
    }

    static func routeNote(_ input: RouteInput) -> RouteDecision {
        let effectiveOnline = input.isOnline && !input.simulatedOffline
        let trimmedLength = input.text.trimmingCharacters(in: .whitespacesAndNewlines).count
        let isLong = trimmedLength > onDeviceMaxChars
        let unsupportedLang = isLikelyUnsupportedLanguage(input.text)

        if effectiveOnline {
            if isLong {
                return RouteDecision(route: .cloud, code: .longNote, reason: "Long note")
            }
            if unsupportedLang {
                return RouteDecision(route: .cloud, code: .language, reason: "Language")
            }
            if input.forceCloud {
                return RouteDecision(
                    route: .cloud,
                    code: .remoteConfigForceCloud,
                    reason: "Cloud routing enabled by board config"
                )
            }
            if input.onDeviceStatus == .available {
                return RouteDecision(
                    route: .onDevice,
                    code: .onDeviceReady,
                    reason: "On-device model ready"
                )
            }

            switch input.onDeviceStatus {
            case .downloading:
                return RouteDecision(
                    route: .cloud,
                    code: .onDeviceDownloading,
                    reason: "Offline AI downloading"
                )
            case .downloadable:
                return RouteDecision(
                    route: .cloud,
                    code: .onDeviceUnavailable,
                    reason: "Offline AI not downloaded"
                )
            case .unsupported:
                return RouteDecision(
                    route: .cloud,
                    code: .onDeviceUnsupported,
                    reason: "Device lacks on-device AI"
                )
            case .unavailable, .available:
                return RouteDecision(
                    route: .cloud,
                    code: .onDeviceUnavailable,
                    reason: "On-device AI unavailable"
                )
            }
        }

        if input.onDeviceStatus == .available {
            if input.simulatedOffline {
                return RouteDecision(
                    route: .onDevice,
                    code: .simulatedOfflineDevice,
                    reason: "Simulated offline — on-device AI"
                )
            }
            return RouteDecision(
                route: .onDevice,
                code: .onDeviceReady,
                reason: "Offline — running on device"
            )
        }

        if input.simulatedOffline {
            return RouteDecision(
                route: .queue,
                code: .simulatedOfflineQueued,
                reason: "Simulated offline — queued for cloud"
            )
        }

        return RouteDecision(
            route: .queue,
            code: .offlineQueued,
            reason: "Offline — queued for cloud"
        )
    }
}
