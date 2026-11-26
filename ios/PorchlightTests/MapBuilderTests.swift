import Foundation
import XCTest
@testable import Porchlight

final class MapBuilderTests: XCTestCase {
    private struct MapFixture: Decodable {
        let center: MapLatLng
        let osm: OverpassResponse
        let expected: EncodedMapV1
        let expectedStreetNames: [String]
        let expectedRadiusM: Int
    }

    private struct BoardIdVectorFile: Decodable {
        struct BoardIdCase: Decodable {
            let name: String
            let suffix: String
            let expectedBoardId: String
        }
        let boardIdCases: [BoardIdCase]
    }

    func testSharedMapEncodingMatchesWebExactly() throws {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .appendingPathComponent("shared-vectors/map-encode-fixture.json")
        let fixture = try JSONDecoder().decode(MapFixture.self, from: Data(contentsOf: url))

        let result = MapBuilder.processOverpassData(fixture.osm, center: fixture.center)
        XCTAssertEqual(result.encoded, fixture.expected)
        XCTAssertEqual(result.streetNames, fixture.expectedStreetNames)
        XCTAssertEqual(result.radiusM, fixture.expectedRadiusM)
        XCTAssertLessThanOrEqual(result.serializedBytes, MapBuilder.maxMapBytes)
    }

    func testBuildBoardIdMatchesWebTransliterationVectors() throws {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .appendingPathComponent("shared-vectors/street-matching-vectors.json")
        let vectors = try JSONDecoder().decode(BoardIdVectorFile.self, from: Data(contentsOf: url))
        for c in vectors.boardIdCases {
            XCTAssertEqual(
                MapBuilder.buildBoardId(name: c.name, randomSuffix: c.suffix),
                c.expectedBoardId,
                "Failed for \(c.name)"
            )
        }
    }

    func testDenseCityFixtureStaysUnder700KB() {
        var elements: [OverpassElement] = []
        for s in 0..<40 {
            let offset = -0.0045 + Double(s) * 0.00022
            elements.append(
                OverpassElement(
                    type: "way",
                    id: Int64(100 + s),
                    lat: nil,
                    lon: nil,
                    geometry: [
                        OverpassLatLng(lat: 48.8566 + offset, lon: 2.3522 - 0.006),
                        OverpassLatLng(lat: 48.8566 + offset, lon: 2.3522 + 0.006),
                    ],
                    center: nil,
                    tags: ["highway": s % 5 == 0 ? "service" : "residential", "name": s % 5 == 0 ? "" : "Rue \(s)"]
                )
            )
        }
        for i in 0..<4500 {
            let row = i / 68
            let col = i % 68
            let lat = 48.8515 + Double(row) * 0.00016
            let lon = 2.345 + Double(col) * 0.00021
            var pts: [OverpassLatLng] = []
            for v in 0..<8 {
                let ang = (Double(v) / 8.0) * Double.pi * 2.0
                pts.append(
                    OverpassLatLng(
                        lat: lat + sin(ang) * 0.00006,
                        lon: lon + cos(ang) * 0.00008
                    )
                )
            }
            pts.append(pts[0])
            elements.append(
                OverpassElement(
                    type: "way",
                    id: Int64(10_000 + i),
                    lat: nil,
                    lon: nil,
                    geometry: pts,
                    center: nil,
                    tags: ["building": "apartments", "addr:housenumber": "\((i % 200) + 1)"]
                )
            )
        }

        let result = MapBuilder.processOverpassData(
            OverpassResponse(elements: elements),
            center: MapLatLng(lat: 48.8566, lng: 2.3522)
        )
        XCTAssertLessThanOrEqual(result.serializedBytes, MapBuilder.maxMapBytes)
        XCTAssertGreaterThanOrEqual(result.radiusM, MapBuilder.minRadiusM)
    }
}
