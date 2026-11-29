import Foundation
import XCTest
@testable import Porchlight

final class DemoLaunchConfigTests: XCTestCase {
    func testParsesRelayAndPendingOxygenNoteInDebug() {
        let args = [
            "Porchlight",
            "-demoName", "Sam",
            "-demoOffline", "1",
            "-demoNoModel", "1",
            "-demoScreen", "relay",
            "-demoPendingNote", "oxygen",
        ]
        let parsed = DemoLaunchConfig.parseIfEnabled(arguments: args, isDebugBuild: true)
        XCTAssertEqual(parsed?.name, "Sam")
        XCTAssertEqual(parsed?.offline, true)
        XCTAssertEqual(parsed?.noModel, true)
        XCTAssertEqual(parsed?.screen, .relay)
        XCTAssertEqual(
            parsed?.pendingNote,
            "My dad at 112 Whitson Ave has 2 hours left on his oxygen battery."
        )
        XCTAssertEqual(parsed?.dismissIntro, true)
    }

    func testParsesComposeInsulinShareSoundAndCardTargets() {
        let compose = DemoLaunchConfig.parseIfEnabled(
            arguments: ["Porchlight", "-demoName", "Maya", "-demoScreen", "compose", "-demoComposeNote", "insulin"],
            isDebugBuild: true
        )
        XCTAssertEqual(compose?.screen, .compose)
        XCTAssertEqual(
            compose?.composeNote,
            "Mrs. Lopez at 100 Whitson Ave needs her insulin kept cold, about 1 hour of ice left. The culvert bridge on Asheville Rd washed out."
        )

        let sound = DemoLaunchConfig.parseIfEnabled(
            arguments: ["Porchlight", "-demoScreen", "share-sound", "-demoSoundProfile", "room_fast", "-demoBoard", "sound-check-1card"],
            isDebugBuild: true
        )
        XCTAssertEqual(sound?.screen, .shareSound)
        XCTAssertEqual(sound?.soundProfile, .roomFast)
        XCTAssertEqual(sound?.boardId, "sound-check-1card")

        let card = DemoLaunchConfig.parseIfEnabled(
            arguments: ["Porchlight", "-demoScreen", "card:seed-v2-oxygen-imminent_0"],
            isDebugBuild: true
        )
        XCTAssertEqual(card?.screen, .card("seed-v2-oxygen-imminent_0"))

        let soundCard = DemoLaunchConfig.parseIfEnabled(
            arguments: ["Porchlight", "-demoScreen", "sound-card:my-insulin-card", "-demoSoundProfile", "room_fast"],
            isDebugBuild: true
        )
        XCTAssertEqual(soundCard?.screen, .soundCard("my-insulin-card"))
        XCTAssertEqual(soundCard?.soundProfile, .roomFast)

        XCTAssertNil(
            DemoLaunchConfig.parseIfEnabled(
                arguments: ["Porchlight", "-demoScreen", "sound-card:my-insulin-card"],
                isDebugBuild: false
            )
        )
    }

    func testReturnsNilWhenNoDemoFlagsProvided() {
        XCTAssertNil(DemoLaunchConfig.parseIfEnabled(arguments: ["Porchlight", "-AppleLanguages", "(en)"], isDebugBuild: true))
    }

    func testDisabledWhenNotDebugBuild() {
        let args = [
            "Porchlight",
            "-demoName", "Sam",
            "-demoOffline", "1",
            "-demoScreen", "relay",
        ]
        XCTAssertNil(DemoLaunchConfig.parseIfEnabled(arguments: args, isDebugBuild: false))
    }

    func testHookIsGatedBehindIfDebugInSource() throws {
        let testFile = URL(fileURLWithPath: #filePath)
        let iosRoot = testFile.deletingLastPathComponent().deletingLastPathComponent()

        let appStoreText = try String(contentsOf: iosRoot.appendingPathComponent("Porchlight/State/AppStore.swift"), encoding: .utf8)
        XCTAssertTrue(appStoreText.contains("#if DEBUG"))
        XCTAssertTrue(appStoreText.contains("applyDemoLaunchConfigIfNeeded"))

        let configText = try String(contentsOf: iosRoot.appendingPathComponent("Porchlight/Domain/DemoLaunchConfig.swift"), encoding: .utf8)
        XCTAssertTrue(configText.contains("#if DEBUG"))
        XCTAssertTrue(configText.contains("#else\n        return nil\n        #endif"))

        let boardText = try String(contentsOf: iosRoot.appendingPathComponent("Porchlight/Views/BoardScreen.swift"), encoding: .utf8)
        XCTAssertTrue(boardText.contains("#if DEBUG"))
        XCTAssertTrue(boardText.contains("applyDemoPendingScreenIfReady"))
    }
}
