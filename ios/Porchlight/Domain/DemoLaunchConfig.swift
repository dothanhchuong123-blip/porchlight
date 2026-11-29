import Foundation

enum DemoLaunchScreen: Equatable, Sendable {
    case board
    case compose
    case relay
    case shareSound
    case soundCard(String)
    case card(String)
}

struct DemoLaunchConfig: Equatable, Sendable {
    let name: String?
    let boardId: String?
    let offline: Bool?
    let noModel: Bool?
    let screen: DemoLaunchScreen?
    let pendingNote: String?
    let composeNote: String?
    let soundProfile: AcousticProfile?
    let dismissIntro: Bool

    static var isHookCompiledIn: Bool {
        #if DEBUG
        return true
        #else
        return false
        #endif
    }

    static func currentFromProcessInfo() -> DemoLaunchConfig? {
        #if DEBUG
        return parseIfEnabled(arguments: ProcessInfo.processInfo.arguments, isDebugBuild: true)
        #else
        return nil
        #endif
    }

    static func parseIfEnabled(arguments: [String], isDebugBuild: Bool) -> DemoLaunchConfig? {
        guard isDebugBuild else { return nil }
        #if DEBUG
        return parse(arguments: arguments)
        #else
        return nil
        #endif
    }

    #if DEBUG
    static let oxygenNoteText = "My dad at 112 Whitson Ave has 2 hours left on his oxygen battery."
    static let insulinNoteText = "Mrs. Lopez at 100 Whitson Ave needs her insulin kept cold, about 1 hour of ice left. The culvert bridge on Asheville Rd washed out."

    static func resolveNotePreset(_ raw: String) -> String {
        switch raw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() {
        case "oxygen":
            return oxygenNoteText
        case "insulin":
            return insulinNoteText
        default:
            return raw
        }
    }

    private static func parseBool(_ raw: String) -> Bool? {
        switch raw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() {
        case "1", "true", "yes", "on":
            return true
        case "0", "false", "no", "off":
            return false
        default:
            return nil
        }
    }

    private static func parseScreen(_ raw: String) -> DemoLaunchScreen? {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        switch trimmed.lowercased() {
        case "board":
            return .board
        case "compose":
            return .compose
        case "relay", "nearby", "phones-nearby":
            return .relay
        case "share-sound", "sound":
            return .shareSound
        default:
            if trimmed.lowercased().hasPrefix("sound-card:") {
                let id = String(trimmed.dropFirst(11)).trimmingCharacters(in: .whitespacesAndNewlines)
                if !id.isEmpty {
                    return .soundCard(id)
                }
            } else if trimmed.lowercased().hasPrefix("card:") {
                let id = String(trimmed.dropFirst(5)).trimmingCharacters(in: .whitespacesAndNewlines)
                if !id.isEmpty {
                    return .card(id)
                }
            }
            return nil
        }
    }

    private static func parseSoundProfile(_ raw: String) -> AcousticProfile? {
        switch raw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() {
        case "room_fast", "roomfast", "room-fast", "across_table":
            return .roomFast
        case "radio_safe", "radiosafe", "radio-safe", "walkie":
            return .radioSafe
        default:
            return nil
        }
    }

    private static func parse(arguments: [String]) -> DemoLaunchConfig? {
        var name: String?
        var boardId: String?
        var offline: Bool?
        var noModel: Bool?
        var screen: DemoLaunchScreen?
        var pendingNote: String?
        var composeNote: String?
        var soundProfile: AcousticProfile?
        var explicitDismissIntro: Bool?
        var hasAnyHookArg = false

        var idx = 1
        while idx < arguments.count {
            let flag = arguments[idx]
            let nextValue: String? = (idx + 1 < arguments.count) ? arguments[idx + 1] : nil
            switch flag {
            case "-demoName":
                if let val = nextValue {
                    name = val
                    hasAnyHookArg = true
                    idx += 2
                    continue
                }
            case "-demoBoard":
                if let val = nextValue {
                    boardId = DisplayHelpers.sanitizeBoardId(val)
                    hasAnyHookArg = true
                    idx += 2
                    continue
                }
            case "-demoOffline":
                if let val = nextValue, let parsed = parseBool(val) {
                    offline = parsed
                    hasAnyHookArg = true
                    idx += 2
                    continue
                }
            case "-demoNoModel":
                if let val = nextValue, let parsed = parseBool(val) {
                    noModel = parsed
                    hasAnyHookArg = true
                    idx += 2
                    continue
                }
            case "-demoScreen":
                if let val = nextValue, let parsed = parseScreen(val) {
                    screen = parsed
                    hasAnyHookArg = true
                    idx += 2
                    continue
                }
            case "-demoPendingNote":
                if let val = nextValue {
                    pendingNote = resolveNotePreset(val)
                    hasAnyHookArg = true
                    idx += 2
                    continue
                }
            case "-demoComposeNote":
                if let val = nextValue {
                    composeNote = resolveNotePreset(val)
                    hasAnyHookArg = true
                    idx += 2
                    continue
                }
            case "-demoSoundProfile":
                if let val = nextValue, let parsed = parseSoundProfile(val) {
                    soundProfile = parsed
                    hasAnyHookArg = true
                    idx += 2
                    continue
                }
            case "-demoDismissIntro":
                if let val = nextValue, let parsed = parseBool(val) {
                    explicitDismissIntro = parsed
                    hasAnyHookArg = true
                    idx += 2
                    continue
                }
            default:
                break
            }
            idx += 1
        }

        guard hasAnyHookArg else { return nil }
        return DemoLaunchConfig(
            name: name,
            boardId: boardId,
            offline: offline,
            noModel: noModel,
            screen: screen,
            pendingNote: pendingNote,
            composeNote: composeNote,
            soundProfile: soundProfile,
            dismissIntro: explicitDismissIntro ?? true
        )
    }
    #endif
}
