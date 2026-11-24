import XCTest
@testable import Porchlight

final class RouterTests: XCTestCase {
    func testTreatsSupportedLatinAndJapaneseWithKanaAsSupported() {
        XCTAssertFalse(Router.isLikelyUnsupportedLanguage("Mrs. Lopez needs insulin kept cold on Elm Rd."))
        XCTAssertFalse(Router.isLikelyUnsupportedLanguage("Necesitamos agua potable en la calle Oak."))
        XCTAssertFalse(Router.isLikelyUnsupportedLanguage("Wir haben einen Generator für Nachbarn."))
        XCTAssertFalse(Router.isLikelyUnsupportedLanguage("Nous avons besoin de couvertures chaudes."))
        XCTAssertFalse(Router.isLikelyUnsupportedLanguage("エルム通りで水と電池が必要です。"))
    }

    func testFlagsUnsupportedScriptsHanWithoutKanaAndVietnamese() {
        XCTAssertTrue(Router.isLikelyUnsupportedLanguage("نحتاج إلى مياه للشرب في شارع إلم"))
        XCTAssertTrue(Router.isLikelyUnsupportedLanguage("Нам нужна питьевая вода и генератор"))
        XCTAssertTrue(Router.isLikelyUnsupportedLanguage("엘름가에 식수와 발전기가 필요합니다"))
        XCTAssertTrue(Router.isLikelyUnsupportedLanguage("榆树路需要饮用水和发电机供电"))
        XCTAssertTrue(Router.isLikelyUnsupportedLanguage("Nhà bà Lopez ở đường Elm cần giữ lạnh thuốc"))
    }

    func testDoesNotTriggerOnVeryShortStringsOrAddressFragments() {
        XCTAssertFalse(Router.isLikelyUnsupportedLanguage("14 Oak"))
        XCTAssertFalse(Router.isLikelyUnsupportedLanguage(""))
    }

    func testRoutesShortSupportedNoteOnDeviceWhenAvailable() {
        let decision = Router.routeNote(
            RouteInput(
                text: "Mrs. Lopez on Elm Rd needs insulin kept cold.",
                onDeviceStatus: .available,
                isOnline: true
            )
        )
        XCTAssertEqual(
            decision,
            RouteDecision(route: .onDevice, code: .onDeviceReady, reason: "On-device model ready")
        )
    }

    func testRoutesLongNoteToCloudWhenOnline() {
        let longNote = String(repeating: "a", count: Router.onDeviceMaxChars + 1)
        let decision = Router.routeNote(
            RouteInput(
                text: longNote,
                onDeviceStatus: .available,
                isOnline: true
            )
        )
        XCTAssertEqual(
            decision,
            RouteDecision(route: .cloud, code: .longNote, reason: "Long note")
        )
    }

    func testRoutesUnsupportedLanguageToCloudWhenOnline() {
        let decision = Router.routeNote(
            RouteInput(
                text: "Нам срочно нужна питьевая вода на улице Вязов",
                onDeviceStatus: .available,
                isOnline: true
            )
        )
        XCTAssertEqual(
            decision,
            RouteDecision(route: .cloud, code: .language, reason: "Language")
        )
    }

    func testRoutesToCloudWhenOnDeviceUnavailableDownloadableDownloadingOrUnsupported() {
        XCTAssertEqual(
            Router.routeNote(RouteInput(text: "Need water", onDeviceStatus: .unavailable, isOnline: true)).code,
            .onDeviceUnavailable
        )
        XCTAssertEqual(
            Router.routeNote(RouteInput(text: "Need water", onDeviceStatus: .downloadable, isOnline: true)).code,
            .onDeviceUnavailable
        )
        XCTAssertEqual(
            Router.routeNote(RouteInput(text: "Need water", onDeviceStatus: .downloading, isOnline: true)).code,
            .onDeviceDownloading
        )
        XCTAssertEqual(
            Router.routeNote(RouteInput(text: "Need water", onDeviceStatus: .unsupported, isOnline: true)).code,
            .onDeviceUnsupported
        )
    }

    func testQueuesWhenOfflineWithNoModelOrRunsOnDeviceWhenAvailable() {
        XCTAssertEqual(
            Router.routeNote(RouteInput(text: "Need baby formula", onDeviceStatus: .unavailable, isOnline: false)),
            RouteDecision(route: .queue, code: .offlineQueued, reason: "Offline — queued for cloud")
        )
        XCTAssertEqual(
            Router.routeNote(RouteInput(text: "Need baby formula", onDeviceStatus: .available, isOnline: false)),
            RouteDecision(route: .onDevice, code: .onDeviceReady, reason: "Offline — running on device")
        )
    }

    func testHonorsSimulatedOfflineEvenWhileOnline() {
        XCTAssertEqual(
            Router.routeNote(
                RouteInput(
                    text: "Need baby formula",
                    onDeviceStatus: .unavailable,
                    isOnline: true,
                    simulatedOffline: true
                )
            ),
            RouteDecision(
                route: .queue,
                code: .simulatedOfflineQueued,
                reason: "Simulated offline — queued for cloud"
            )
        )
        XCTAssertEqual(
            Router.routeNote(
                RouteInput(
                    text: "Need baby formula",
                    onDeviceStatus: .available,
                    isOnline: true,
                    simulatedOffline: true
                )
            ),
            RouteDecision(
                route: .onDevice,
                code: .simulatedOfflineDevice,
                reason: "Simulated offline — on-device AI"
            )
        )
    }

    func testRemoteConfigForceCloudOverridesOnlineOnly() {
        XCTAssertEqual(
            Router.routeNote(
                RouteInput(
                    text: "Need drinking water",
                    onDeviceStatus: .available,
                    isOnline: true,
                    simulatedOffline: false,
                    forceCloud: true
                )
            ),
            RouteDecision(
                route: .cloud,
                code: .remoteConfigForceCloud,
                reason: "Cloud routing enabled by board config"
            )
        )

        XCTAssertEqual(
            Router.routeNote(
                RouteInput(
                    text: "Need drinking water",
                    onDeviceStatus: .available,
                    isOnline: false,
                    simulatedOffline: false,
                    forceCloud: true
                )
            ),
            RouteDecision(
                route: .onDevice,
                code: .onDeviceReady,
                reason: "Offline — running on device"
            )
        )
    }
}
