import XCTest
@testable import Porchlight

final class BoardLinkParserTests: XCTestCase {
    func testBareCode() {
        XCTAssertEqual(BoardLinkParser.parse("  Oak-Street-4F2A "), "oak-street-4f2a")
    }

    func testWebLink() {
        XCTAssertEqual(BoardLinkParser.parse("https://porchlight-hybrid.web.app/?board=elm-row-9x2k&demo=1"), "elm-row-9x2k")
    }

    func testAppLink() {
        XCTAssertEqual(BoardLinkParser.parse("porchlight://board/maple-ct-1a2b"), "maple-ct-1a2b")
    }

    func testEmptyAndBoardlessLinks() {
        XCTAssertNil(BoardLinkParser.parse("   "))
        XCTAssertNil(BoardLinkParser.parse("https://porchlight-hybrid.web.app/"))
    }
}
