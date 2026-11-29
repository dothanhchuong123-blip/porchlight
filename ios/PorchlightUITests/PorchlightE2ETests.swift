import XCTest

final class PorchlightE2ETests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    @MainActor
    func testResidentBoardAndComposeFlow() throws {
        let app = XCUIApplication()
        app.launch()

        // 0. Fresh installs open Home: go to the Swannanoa demo board
        let demoButton = app.buttons["home-open-demo"]
        if demoButton.waitForExistence(timeout: 5) {
            demoButton.tap()
        }

        // 1. First-run flow if displayed
        let nameField = app.textFields["firstrun-name-field"]
        if nameField.waitForExistence(timeout: 5) {
            nameField.tap()
            nameField.typeText("Sam on iPhone")
            app.buttons["firstrun-submit-button"].tap()
        }

        // 2. Verify Board loads Swannanoa seeded cards (including web's "Alex on Oak St" post)
        let postButton = app.buttons["board-post-button"]
        XCTAssertTrue(postButton.waitForExistence(timeout: 15), "Board screen should appear")

        // Wait for seeded cards to load from Firestore
        let swannanoaHeader = app.staticTexts["Swannanoa"]
        XCTAssertTrue(swannanoaHeader.waitForExistence(timeout: 15), "Board title 'Swannanoa' should load")

        // Verify at least one seeded card and web note appear
        let insulinCard = app.staticTexts.matching(NSPredicate(format: "label CONTAINS[c] 'insulin'")).firstMatch
        XCTAssertTrue(insulinCard.waitForExistence(timeout: 15), "Seeded insulin card should load on iOS")

        let webCard = app.staticTexts.matching(NSPredicate(format: "label CONTAINS[c] 'flashlights'")).firstMatch
        XCTAssertTrue(webCard.waitForExistence(timeout: 10), "Card posted from web should appear on iOS")

        // Save board screenshot attachment
        let boardAttachment = XCTAttachment(screenshot: app.screenshot())
        boardAttachment.name = "BoardScreen"
        boardAttachment.lifetime = .keepAlways
        add(boardAttachment)

        // 3. Test tapping a card opens detail
        insulinCard.tap()
        let whatTheyWrote = app.staticTexts["WHAT THEY WROTE"]
        XCTAssertTrue(whatTheyWrote.waitForExistence(timeout: 5), "Detail sheet should open")
        let detailAttachment = XCTAttachment(screenshot: app.screenshot())
        detailAttachment.name = "DetailSheet"
        detailAttachment.lifetime = .keepAlways
        add(detailAttachment)
        app.buttons["Close"].tap()

        // 4. Test Demo -> Simulate offline -> Compose note -> Check what happens
        app.buttons["board-demo-button"].tap()
        let offlineToggle = app.switches["demo-offline-toggle"]
        XCTAssertTrue(offlineToggle.waitForExistence(timeout: 5))
        if (offlineToggle.value as? String) == "0" {
            offlineToggle.tap()
        }
        app.buttons["demo-close-button"].tap()

        // Compose while simulated offline
        postButton.tap()
        let editor = app.textViews["compose-editor"]
        XCTAssertTrue(editor.waitForExistence(timeout: 5))
        editor.tap()
        editor.typeText("Have 4 blankets and bottled water on Birch St for anyone without heat.")
        app.buttons["compose-sort-button"].tap()

        // Wait up to 25 seconds for either Review ("Post") or Queued ("Save note for later")
        let reviewPostBtn = app.buttons["compose-post-button"]
        let saveOfflineBtn = app.buttons["compose-save-offline-button"]
        let deadline = Date().addingTimeInterval(25)
        var outcome = "timeout"
        while Date() < deadline {
            if reviewPostBtn.exists {
                outcome = "structured"
                break
            }
            if saveOfflineBtn.exists {
                outcome = "queued"
                break
            }
            RunLoop.current.run(until: Date().addingTimeInterval(0.3))
        }
        NSLog("E2E_OFFLINE_SORT_OUTCOME=%@", outcome)

        let composeAttachment = XCTAttachment(screenshot: app.screenshot())
        composeAttachment.name = "ComposeAfterSort_\(outcome)"
        composeAttachment.lifetime = .keepAlways
        add(composeAttachment)

        if outcome == "structured" {
            reviewPostBtn.tap()
        } else if outcome == "queued" {
            saveOfflineBtn.tap()
        } else {
            XCTFail("Compose neither structured nor queued within 25s")
        }

        // Wait briefly on board to see 'waiting to sync'
        let waitingSync = app.staticTexts.matching(NSPredicate(format: "label CONTAINS[c] 'waiting to sync'")).firstMatch
        let sawWaitingToSync = waitingSync.waitForExistence(timeout: 5)
        NSLog("E2E_SAW_WAITING_TO_SYNC=%d", sawWaitingToSync ? 1 : 0)

        // Reconnect: turn Simulate offline off
        app.buttons["board-demo-button"].tap()
        XCTAssertTrue(offlineToggle.waitForExistence(timeout: 5))
        if (offlineToggle.value as? String) == "1" {
            offlineToggle.tap()
        }
        app.buttons["demo-close-button"].tap()

        // Give Firestore + PendingQueue a few seconds to sync
        RunLoop.current.run(until: Date().addingTimeInterval(8))
    }
}
