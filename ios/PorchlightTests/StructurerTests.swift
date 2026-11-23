import XCTest
@testable import Porchlight

final class StructurerTests: XCTestCase {
    func testProvenanceComesStrictlyFromModelVersion() {
        XCTAssertEqual(
            NoteStructurer.aiSource(fromModelVersion: "apple-foundation-models-system-language-model"),
            .onDevice
        )
        XCTAssertEqual(
            NoteStructurer.aiSource(fromModelVersion: "gemini-3.5-flash-lite"),
            .cloud
        )
        XCTAssertEqual(
            NoteStructurer.aiSource(fromModelVersion: "unknown-model-version"),
            .cloud
        )
        XCTAssertEqual(
            NoteStructurer.aiSource(fromModelVersion: ""),
            .cloud
        )
    }
}
