import Foundation

struct OverpassLatLng: Decodable, Equatable, Sendable {
    let lat: Double
    let lon: Double
}

struct OverpassElement: Decodable, Equatable, Sendable {
    let type: String
    let id: Int64
    let lat: Double?
    let lon: Double?
    let geometry: [OverpassLatLng]?
    let center: OverpassLatLng?
    let tags: [String: String]?
}

struct OverpassResponse: Decodable, Equatable, Sendable {
    let elements: [OverpassElement]
}

struct MapLatLng: Equatable, Codable, Sendable {
    let lat: Double
    let lng: Double
}

struct ProcessOverpassResult: Equatable, Sendable {
    let encoded: EncodedMapV1
    let streetNames: [String]
    let serializedBytes: Int
    let radiusM: Int
}

enum MapBuilder {
    static let defaultRadiusM = 600
    static let minRadiusM = 300
    static let maxMapBytes = 700 * 1024
    static let encodingVersion = "q0.5-delta-v1"
    static let attribution = "© OpenStreetMap contributors"

    private static let degToRad = Double.pi / 180.0

    private static let roadClassPriority: [String: Int] = [
        "primary": 0,
        "secondary": 1,
        "tertiary": 2,
        "residential": 3,
        "unclassified": 4,
        "living_street": 5,
        "service": 6,
    ]

    /// Matches JS `Math.round(v)` (ties toward +infinity) so negative half-values round identically.
    static func jsRound(_ v: Double) -> Int {
        Int(floor(v + 0.5))
    }

    static func round1(_ v: Double) -> Double {
        let r = Double(jsRound(v * 10.0)) / 10.0
        return r == 0 ? 0 : r
    }

    static func projectLatLng(lat: Double, lng: Double, center: MapLatLng) -> MapXY {
        let cosLat = cos(center.lat * degToRad)
        let x = (lng - center.lng) * cosLat * 111_320.0
        let y = -(lat - center.lat) * 110_540.0
        return MapXY(x: x, y: y)
    }

    static func unprojectXY(x: Double, y: Double, center: MapLatLng) -> MapLatLng {
        let cosLat = cos(center.lat * degToRad)
        let lat = center.lat - y / 110_540.0
        let lng = center.lng + x / (cosLat * 111_320.0)
        return MapLatLng(lat: lat, lng: lng)
    }

    static func buildOverpassQuery(center: MapLatLng, radiusM: Int = defaultRadiusM) -> String {
        let r = Double(radiusM)
        let dLat = r / 110_540.0
        let cosLat = max(0.01, cos(center.lat * degToRad))
        let dLng = r / (111_320.0 * cosLat)
        let south = String(format: "%.6f", center.lat - dLat)
        let west = String(format: "%.6f", center.lng - dLng)
        let north = String(format: "%.6f", center.lat + dLat)
        let east = String(format: "%.6f", center.lng + dLng)
        let bbox = "\(south),\(west),\(north),\(east)"
        return """
        [out:json][timeout:25];
        (
          way["highway"~"^(primary|secondary|tertiary|residential|unclassified|living_street|service)$"]["name"](\(bbox));
          way["highway"~"^(residential|unclassified|living_street)$"][!"name"](\(bbox));
          way["building"](\(bbox));
          nwr["addr:housenumber"](\(bbox));
        );
        out geom tags;
        """
    }

    static func buildBoardId(name: String, randomSuffix: String? = nil) -> String {
        let folded = Validator.foldLatinAccents(name)
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .lowercased()
            .replacingOccurrences(of: "[^a-z0-9]+", with: "-", options: .regularExpression)
            .replacingOccurrences(of: "^-+|-+$", with: "", options: .regularExpression)
        let sliced = String(folded.prefix(38))
            .replacingOccurrences(of: "-+$", with: "", options: .regularExpression)
        let suffix: String
        if let randomSuffix, !randomSuffix.isEmpty {
            suffix = randomSuffix
        } else {
            let chars = Array("abcdefghijklmnopqrstuvwxyz0123456789")
            suffix = String((0..<4).map { _ in chars.randomElement()! })
        }
        return "\(sliced.isEmpty ? "board" : sliced)-\(suffix)"
    }

    static func encodeCoords(_ points: [MapXY]) -> String {
        guard !points.isEmpty else { return "" }
        var ints: [Int] = []
        ints.reserveCapacity(points.count * 2)
        var prevX = 0
        var prevY = 0
        for i in 0..<points.count {
            let qx = jsRound(points[i].x * 2.0)
            let qy = jsRound(points[i].y * 2.0)
            if i == 0 {
                ints.append(qx)
                ints.append(qy)
            } else {
                let dx = qx - prevX
                let dy = qy - prevY
                if dx == 0 && dy == 0 { continue }
                ints.append(dx)
                ints.append(dy)
            }
            prevX = qx
            prevY = qy
        }
        return ints.map(String.init).joined(separator: ",")
    }

    private static func pointToSegmentDistanceSq(_ p: MapXY, _ a: MapXY, _ b: MapXY) -> Double {
        let dx = b.x - a.x
        let dy = b.y - a.y
        let lenSq = dx * dx + dy * dy
        if lenSq <= 1e-9 {
            let ex = p.x - a.x
            let ey = p.y - a.y
            return ex * ex + ey * ey
        }
        let t = max(0, min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq))
        let projX = a.x + t * dx
        let projY = a.y + t * dy
        let ex = p.x - projX
        let ey = p.y - projY
        return ex * ex + ey * ey
    }

    static func simplifyPolyline(_ points: [MapXY], toleranceM: Double) -> [MapXY] {
        guard points.count > 2, toleranceM > 0 else { return points }
        let tolSq = toleranceM * toleranceM
        var keep = Array(repeating: false, count: points.count)
        keep[0] = true
        keep[points.count - 1] = true

        var stack: [(Int, Int)] = [(0, points.count - 1)]
        while let (start, end) = stack.popLast() {
            if end - start <= 1 { continue }
            var maxDistSq = 0.0
            var maxIdx = -1
            let a = points[start]
            let b = points[end]
            for i in (start + 1)..<end {
                let distSq = pointToSegmentDistanceSq(points[i], a, b)
                if distSq > maxDistSq {
                    maxDistSq = distSq
                    maxIdx = i
                }
            }
            if maxDistSq > tolSq && maxIdx != -1 {
                keep[maxIdx] = true
                stack.append((start, maxIdx))
                stack.append((maxIdx, end))
            }
        }

        var out: [MapXY] = []
        for i in 0..<points.count where keep[i] {
            out.append(points[i])
        }
        return out
    }

    static func simplifyClosedRing(_ ring: [MapXY], toleranceM: Double) -> [MapXY] {
        guard ring.count >= 3 else { return [] }
        let first = ring[0]
        let last = ring[ring.count - 1]
        let open = hypot(first.x - last.x, first.y - last.y) < 0.05 ? Array(ring.dropLast()) : ring
        guard open.count >= 3 else { return [] }
        if toleranceM <= 0 || open.count <= 4 { return open }

        var anchorB = 1
        var maxDistSq = -1.0
        for i in 1..<open.count {
            let dx = open[i].x - open[0].x
            let dy = open[i].y - open[0].y
            let dSq = dx * dx + dy * dy
            if dSq > maxDistSq {
                maxDistSq = dSq
                anchorB = i
            }
        }

        let half1 = simplifyPolyline(Array(open[0...anchorB]), toleranceM: toleranceM)
        let half2 = simplifyPolyline(Array(open[anchorB...]) + [open[0]], toleranceM: toleranceM)
        let combined = Array(half1.dropLast()) + Array(half2.dropLast())
        return combined.count >= 3 ? combined : open
    }

    static func polygonAreaAndCentroid(_ ring: [MapXY]) -> (areaM2: Double, centroid: MapXY) {
        guard ring.count >= 3 else { return (0, MapXY(x: 0, y: 0)) }
        var signedArea2 = 0.0
        var cxSum = 0.0
        var cySum = 0.0
        for i in 0..<ring.count {
            let p0 = ring[i]
            let p1 = ring[(i + 1) % ring.count]
            let cross = p0.x * p1.y - p1.x * p0.y
            signedArea2 += cross
            cxSum += (p0.x + p1.x) * cross
            cySum += (p0.y + p1.y) * cross
        }
        let areaM2 = abs(signedArea2) * 0.5
        if abs(signedArea2) < 1e-6 {
            let sx = ring.reduce(0.0) { $0 + $1.x }
            let sy = ring.reduce(0.0) { $0 + $1.y }
            return (0, MapXY(x: sx / Double(ring.count), y: sy / Double(ring.count)))
        }
        return (areaM2, MapXY(x: cxSum / (3.0 * signedArea2), y: cySum / (3.0 * signedArea2)))
    }

    static func pointInPolygon(_ point: MapXY, ring: [MapXY]) -> Bool {
        guard ring.count >= 3 else { return false }
        var inside = false
        var j = ring.count - 1
        for i in 0..<ring.count {
            let xi = ring[i].x, yi = ring[i].y
            let xj = ring[j].x, yj = ring[j].y
            let intersects = (yi > point.y) != (yj > point.y) &&
                point.x < ((xj - xi) * (point.y - yi)) / (yj - yi) + xi
            if intersects { inside.toggle() }
            j = i
        }
        return inside
    }

    private static func clipSegmentToSquare(_ a: MapXY, _ b: MapXY, limit: Double) -> (MapXY, MapXY)? {
        var t0 = 0.0
        var t1 = 1.0
        let dx = b.x - a.x
        let dy = b.y - a.y
        let p = [-dx, dx, -dy, dy]
        let q = [a.x + limit, limit - a.x, a.y + limit, limit - a.y]

        for i in 0..<4 {
            if abs(p[i]) < 1e-9 {
                if q[i] < 0 { return nil }
            } else {
                let r = q[i] / p[i]
                if p[i] < 0 {
                    if r > t1 { return nil }
                    if r > t0 { t0 = r }
                } else {
                    if r < t0 { return nil }
                    if r < t1 { t1 = r }
                }
            }
        }
        return (
            MapXY(x: a.x + t0 * dx, y: a.y + t0 * dy),
            MapXY(x: a.x + t1 * dx, y: a.y + t1 * dy)
        )
    }

    private static func clipPolylineToSquare(_ pts: [MapXY], limit: Double) -> [[MapXY]] {
        var pieces: [[MapXY]] = []
        var current: [MapXY] = []
        for i in 1..<pts.count {
            guard let (ca, cb) = clipSegmentToSquare(pts[i - 1], pts[i], limit: limit) else {
                if current.count >= 2 { pieces.append(current) }
                current = []
                continue
            }
            if current.isEmpty {
                current = [ca, cb]
            } else {
                let last = current[current.count - 1]
                if hypot(last.x - ca.x, last.y - ca.y) <= 0.5 {
                    current.append(cb)
                } else {
                    if current.count >= 2 { pieces.append(current) }
                    current = [ca, cb]
                }
            }
        }
        if current.count >= 2 { pieces.append(current) }
        return pieces
    }

    private static func stitchPolylines(_ rawLines: [[MapXY]]) -> [[MapXY]] {
        var pool = rawLines.filter { $0.count >= 2 }
        if pool.count <= 1 { return pool }

        let joinTolM = 2.0
        var stitched: [[MapXY]] = []

        while !pool.isEmpty {
            var current = pool.removeFirst()
            var merged = true
            while merged {
                merged = false
                let head = current[0]
                let tail = current[current.count - 1]
                for i in 0..<pool.count {
                    let cand = pool[i]
                    let cHead = cand[0]
                    let cTail = cand[cand.count - 1]

                    if hypot(tail.x - cHead.x, tail.y - cHead.y) <= joinTolM {
                        current.append(contentsOf: cand.dropFirst())
                        pool.remove(at: i)
                        merged = true
                        break
                    }
                    if hypot(tail.x - cTail.x, tail.y - cTail.y) <= joinTolM {
                        let rev = Array(cand.reversed())
                        current.append(contentsOf: rev.dropFirst())
                        pool.remove(at: i)
                        merged = true
                        break
                    }
                    if hypot(head.x - cTail.x, head.y - cTail.y) <= joinTolM {
                        current.insert(contentsOf: cand.dropLast(), at: 0)
                        pool.remove(at: i)
                        merged = true
                        break
                    }
                    if hypot(head.x - cHead.x, head.y - cHead.y) <= joinTolM {
                        let rev = Array(cand.reversed())
                        current.insert(contentsOf: rev.dropLast(), at: 0)
                        pool.remove(at: i)
                        merged = true
                        break
                    }
                }
            }
            stitched.append(current)
        }

        stitched.sort { HazardGraph.polylineLength($0) > HazardGraph.polylineLength($1) }
        if let first = stitched.first {
            var primary = first
            let pStart = primary[0]
            let pEnd = primary[primary.count - 1]
            let pDx = pEnd.x - pStart.x
            let pDy = pEnd.y - pStart.y
            if abs(pDx) >= abs(pDy) {
                if pDx < 0 { primary.reverse() }
            } else if pDy < 0 {
                primary.reverse()
            }
            stitched[0] = primary

            let refDx = primary[primary.count - 1].x - primary[0].x
            let refDy = primary[primary.count - 1].y - primary[0].y
            for i in 1..<stitched.count {
                let seg = stitched[i]
                let sDx = seg[seg.count - 1].x - seg[0].x
                let sDy = seg[seg.count - 1].y - seg[0].y
                if sDx * refDx + sDy * refDy < 0 {
                    stitched[i].reverse()
                }
            }
        }
        return stitched
    }

    private static func parseHouseNumber(_ raw: String?) -> (num: Int, text: String)? {
        guard let trimmed = raw?.trimmingCharacters(in: .whitespacesAndNewlines), !trimmed.isEmpty else {
            return nil
        }
        let digits = String(trimmed.prefix(while: { $0.isNumber }).prefix(6))
        guard let num = Int(digits), num > 0 else { return nil }
        return (num, trimmed)
    }

    private struct StreetProjection {
        let streetId: String
        let distM: Double
        let side: Int
        let posM: Double
    }

    private static func projectPointToStreet(_ point: MapXY, street: DecodedStreet) -> StreetProjection {
        var bestDistSq = Double.infinity
        var bestSide = 1
        var bestPosM = 0.0

        for pIdx in 0..<street.polylines.count {
            let line = street.polylines[pIdx]
            let baseOffset = street.polylineOffsets[pIdx]
            var runningM = 0.0

            for i in 1..<line.count {
                let a = line[i - 1]
                let b = line[i]
                let dx = b.x - a.x
                let dy = b.y - a.y
                let segLenSq = dx * dx + dy * dy
                let segLen = sqrt(segLenSq)
                let t = segLenSq > 1e-9
                    ? max(0, min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / segLenSq))
                    : 0.0
                let projX = a.x + t * dx
                let projY = a.y + t * dy
                let ex = point.x - projX
                let ey = point.y - projY
                let distSq = ex * ex + ey * ey

                if distSq < bestDistSq {
                    bestDistSq = distSq
                    let cross = dx * (point.y - a.y) - dy * (point.x - a.x)
                    bestSide = cross >= 0 ? 1 : -1
                    bestPosM = baseOffset + runningM + t * segLen
                }
                runningM += segLen
            }
        }

        return StreetProjection(
            streetId: street.id,
            distM: sqrt(bestDistSq),
            side: bestSide,
            posM: bestPosM
        )
    }

    private static func assignPointToNamedStreet(
        point: MapXY,
        addrStreet: String?,
        namedStreets: [DecodedStreet]
    ) -> StreetProjection? {
        guard !namedStreets.isEmpty else { return nil }
        if let addrStreet, !addrStreet.isEmpty,
           let matched = Validator.matchStreet(addrStreet, in: namedStreets, normalizedKey: { $0.normalizedKey }) {
            let proj = projectPointToStreet(point, street: matched)
            if proj.distM <= 150.0 {
                return proj
            }
        }
        var best: StreetProjection?
        for street in namedStreets {
            let proj = projectPointToStreet(point, street: street)
            if best == nil || proj.distM < best!.distM {
                best = proj
            }
        }
        return best
    }

    private static func slugStreetId(_ normalizedKey: String, fallbackIndex: Int) -> String {
        let slug = normalizedKey
            .replacingOccurrences(of: "[^a-z0-9]+", with: "-", options: .regularExpression)
            .replacingOccurrences(of: "^-+|-+$", with: "", options: .regularExpression)
        return slug.isEmpty ? "st-\(fallbackIndex)" : "st-\(slug)"
    }

    private static func computeBbox(_ points: [MapXY]) -> EncodedMapV1.MapBounds {
        var minX = Double.infinity
        var minY = Double.infinity
        var maxX = -Double.infinity
        var maxY = -Double.infinity
        for p in points {
            if p.x < minX { minX = p.x }
            if p.y < minY { minY = p.y }
            if p.x > maxX { maxX = p.x }
            if p.y > maxY { maxY = p.y }
        }
        return EncodedMapV1.MapBounds(minX: minX, minY: minY, maxX: maxX, maxY: maxY)
    }

    private struct AttemptOptions {
        let simplifyToleranceM: Double
        let minBuildingAreaM2: Double
        let dropUnnamedRoads: Bool
        let dropServiceRoads: Bool
        let maxBuildings: Int?
        let radiusM: Int
        let includeAddresses: Bool
        let maxStreets: Int?
    }

    private static func buildMapAttempt(
        osm: OverpassResponse,
        center: MapLatLng,
        opts: AttemptOptions
    ) -> ProcessOverpassResult {
        struct StreetBucket {
            var name: String
            var normalizedKey: String
            var roadClass: String
            var rawPolylines: [[MapXY]]
            var unnamed: Bool
        }

        struct RawBuilding {
            let id: String
            let ring: [MapXY]
            let centroid: MapXY
            let areaM2: Double
            let bbox: EncodedMapV1.MapBounds
            var houseNumber: Int?
            var houseNumberText: String?
            var addrStreet: String?
        }

        struct RawAddressPoint {
            let id: String
            let point: MapXY
            let houseNumber: Int
            let houseNumberText: String
            let addrStreet: String?
        }

        var streetBuckets: [String: StreetBucket] = [:]
        var bucketOrder: [String] = []
        var rawBuildings: [RawBuilding] = []
        var buildingWayIds = Set<Int64>()
        var rawAddrPoints: [RawAddressPoint] = []
        let radiusD = Double(opts.radiusM)
        let buildingRadiusLimit = radiusD * 1.05

        for el in osm.elements {
            let tags = el.tags ?? [:]

            if el.type == "way", let highway = tags["highway"], let geom = el.geometry, geom.count >= 2 {
                guard let roadPriority = roadClassPriority[highway] else { continue }
                let rawName = (tags["name"] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                if highway == "service" && (rawName.isEmpty || opts.dropServiceRoads) { continue }
                if rawName.isEmpty && opts.dropUnnamedRoads { continue }

                let pts = geom.map { projectLatLng(lat: $0.lat, lng: $0.lon, center: center) }
                let clipped = clipPolylineToSquare(pts, limit: radiusD * 1.25)
                guard !clipped.isEmpty else { continue }

                if !rawName.isEmpty {
                    let key = Validator.normalizeStreetName(rawName)
                    guard !key.isEmpty else { continue }
                    if var existing = streetBuckets[key] {
                        existing.rawPolylines.append(contentsOf: clipped)
                        if roadPriority < (roadClassPriority[existing.roadClass] ?? 99) {
                            existing.roadClass = highway
                        }
                        if rawName.count > existing.name.count {
                            existing.name = rawName
                        }
                        streetBuckets[key] = existing
                    } else {
                        bucketOrder.append(key)
                        streetBuckets[key] = StreetBucket(
                            name: rawName,
                            normalizedKey: key,
                            roadClass: highway,
                            rawPolylines: clipped,
                            unnamed: false
                        )
                    }
                } else if highway == "residential" || highway == "unclassified" || highway == "living_street" {
                    let uKey = "unnamed-\(el.id)"
                    bucketOrder.append(uKey)
                    streetBuckets[uKey] = StreetBucket(
                        name: "",
                        normalizedKey: "",
                        roadClass: highway,
                        rawPolylines: clipped,
                        unnamed: true
                    )
                }
                continue
            }

            if el.type == "way", tags["building"] != nil, let geom = el.geometry, geom.count >= 3 {
                if opts.maxBuildings == 0 { continue }
                buildingWayIds.insert(el.id)
                let projected = geom.map { projectLatLng(lat: $0.lat, lng: $0.lon, center: center) }
                let simplified = simplifyClosedRing(projected, toleranceM: opts.simplifyToleranceM)
                guard simplified.count >= 3 else { continue }
                let (areaM2, centroid) = polygonAreaAndCentroid(simplified)
                if areaM2 < opts.minBuildingAreaM2 { continue }
                if hypot(centroid.x, centroid.y) > buildingRadiusLimit { continue }
                let parsedNum = parseHouseNumber(tags["addr:housenumber"])
                rawBuildings.append(
                    RawBuilding(
                        id: "b-\(el.id)",
                        ring: simplified,
                        centroid: centroid,
                        areaM2: areaM2,
                        bbox: computeBbox(simplified),
                        houseNumber: parsedNum?.num,
                        houseNumberText: parsedNum?.text,
                        addrStreet: tags["addr:street"]?.trimmingCharacters(in: .whitespacesAndNewlines)
                    )
                )
            }
        }

        if let maxB = opts.maxBuildings, rawBuildings.count > maxB {
            rawBuildings.sort {
                ($0.centroid.x * $0.centroid.x + $0.centroid.y * $0.centroid.y) <
                    ($1.centroid.x * $1.centroid.x + $1.centroid.y * $1.centroid.y)
            }
            rawBuildings = Array(rawBuildings.prefix(maxB))
        }

        if opts.includeAddresses {
            for el in osm.elements {
                let tags = el.tags ?? [:]
                guard let parsedNum = parseHouseNumber(tags["addr:housenumber"]) else { continue }
                if el.type == "way" && buildingWayIds.contains(el.id) { continue }

                let point: MapXY?
                if let lat = el.lat, let lon = el.lon {
                    point = projectLatLng(lat: lat, lng: lon, center: center)
                } else if let c = el.center {
                    point = projectLatLng(lat: c.lat, lng: c.lon, center: center)
                } else if let geom = el.geometry, !geom.isEmpty {
                    let projected = geom.map { projectLatLng(lat: $0.lat, lng: $0.lon, center: center) }
                    point = polygonAreaAndCentroid(projected).centroid
                } else {
                    point = nil
                }

                guard let pt = point, hypot(pt.x, pt.y) <= buildingRadiusLimit else { continue }
                let addrStreet = tags["addr:street"]?.trimmingCharacters(in: .whitespacesAndNewlines)
                rawAddrPoints.append(
                    RawAddressPoint(
                        id: "a-\(el.type)-\(el.id)",
                        point: pt,
                        houseNumber: parsedNum.num,
                        houseNumberText: parsedNum.text,
                        addrStreet: (addrStreet?.isEmpty == false) ? addrStreet : nil
                    )
                )
            }
        }

        var standaloneAddrPoints: [RawAddressPoint] = []
        for addr in rawAddrPoints {
            var attached = false
            for idx in 0..<rawBuildings.count {
                let b = rawBuildings[idx]
                if addr.point.x < b.bbox.minX || addr.point.x > b.bbox.maxX ||
                    addr.point.y < b.bbox.minY || addr.point.y > b.bbox.maxY {
                    continue
                }
                if pointInPolygon(addr.point, ring: b.ring) {
                    if b.houseNumber == nil {
                        rawBuildings[idx].houseNumber = addr.houseNumber
                        rawBuildings[idx].houseNumberText = addr.houseNumberText
                        if rawBuildings[idx].addrStreet == nil {
                            rawBuildings[idx].addrStreet = addr.addrStreet
                        }
                    }
                    attached = true
                    break
                }
            }
            if !attached {
                standaloneAddrPoints.append(addr)
            }
        }

        var streetEntries: [(encoded: EncodedMapV1.EncodedStreet, distSq: Double)] = []
        var streetIdx = 0
        for bucketKey in bucketOrder {
            guard let bucket = streetBuckets[bucketKey] else { continue }
            let stitched = stitchPolylines(bucket.rawPolylines)
            let simplifiedLines = stitched
                .map { simplifyPolyline($0, toleranceM: min(0.75, opts.simplifyToleranceM)) }
                .filter { $0.count >= 2 }
            guard !simplifiedLines.isEmpty else { continue }
            let polylines = simplifiedLines.map(encodeCoords).filter { !$0.isEmpty }
            guard !polylines.isEmpty else { continue }

            let id = bucket.unnamed ? bucketKey : slugStreetId(bucket.normalizedKey, fallbackIndex: streetIdx)
            streetIdx += 1

            let entry = EncodedMapV1.EncodedStreet(
                id: id,
                name: bucket.name,
                normalizedKey: bucket.normalizedKey,
                roadClass: bucket.roadClass,
                polylines: polylines,
                unnamed: bucket.unnamed ? true : nil
            )
            var minDistSq = Double.infinity
            for line in simplifiedLines {
                for p in line {
                    let d = p.x * p.x + p.y * p.y
                    if d < minDistSq { minDistSq = d }
                }
            }
            streetEntries.append((entry, minDistSq))
        }

        if let maxS = opts.maxStreets, streetEntries.count > maxS {
            streetEntries.sort { lhs, rhs in
                let lu = lhs.encoded.unnamed ?? false
                let ru = rhs.encoded.unnamed ?? false
                if lu != ru { return !lu }
                return lhs.distSq < rhs.distSq
            }
            streetEntries = Array(streetEntries.prefix(maxS))
        }

        var encodedStreets = streetEntries.map(\.encoded)
        encodedStreets.sort { lhs, rhs in
            let lu = lhs.unnamed ?? false
            let ru = rhs.unnamed ?? false
            if lu != ru { return !lu }
            return lhs.name < rhs.name
        }

        let decodedNamedStreets: [DecodedStreet] = encodedStreets
            .filter { !($0.unnamed ?? false) && !$0.name.isEmpty }
            .map { s in
                let polylines = s.polylines.map(HazardGraph.decodeCoords).filter { $0.count >= 2 }
                var offsets: [Double] = []
                var total = 0.0
                for line in polylines {
                    offsets.append(total)
                    total += HazardGraph.polylineLength(line)
                }
                return DecodedStreet(
                    id: s.id,
                    name: s.name,
                    normalizedKey: s.normalizedKey,
                    roadClass: s.roadClass,
                    polylines: polylines,
                    polylineOffsets: offsets,
                    totalLengthM: total,
                    unnamed: false
                )
            }

        let encodedBuildings: [EncodedMapV1.EncodedBuilding] = rawBuildings.map { b in
            let proj = assignPointToNamedStreet(point: b.centroid, addrStreet: b.addrStreet, namedStreets: decodedNamedStreets)
            return EncodedMapV1.EncodedBuilding(
                id: b.id,
                ring: encodeCoords(b.ring),
                cx: round1(b.centroid.x),
                cy: round1(b.centroid.y),
                areaM2: Double(jsRound(b.areaM2)),
                houseNumber: b.houseNumber,
                houseNumberText: b.houseNumberText,
                addrStreet: b.addrStreet,
                streetId: proj?.streetId,
                distToStreetM: proj.map { round1($0.distM) },
                side: proj?.side,
                streetPosM: proj.map { round1($0.posM) }
            )
        }

        let encodedAddresses: [EncodedMapV1.EncodedAddress] = standaloneAddrPoints.map { a in
            let proj = assignPointToNamedStreet(point: a.point, addrStreet: a.addrStreet, namedStreets: decodedNamedStreets)
            return EncodedMapV1.EncodedAddress(
                id: a.id,
                x: round1(a.point.x),
                y: round1(a.point.y),
                houseNumber: a.houseNumber,
                houseNumberText: a.houseNumberText,
                addrStreet: a.addrStreet,
                streetId: proj?.streetId,
                distToStreetM: proj.map { round1($0.distM) },
                side: proj?.side,
                streetPosM: proj.map { round1($0.posM) }
            )
        }

        var minX = Double.infinity
        var minY = Double.infinity
        var maxX = -Double.infinity
        var maxY = -Double.infinity
        func expand(_ p: MapXY) {
            if p.x < minX { minX = p.x }
            if p.y < minY { minY = p.y }
            if p.x > maxX { maxX = p.x }
            if p.y > maxY { maxY = p.y }
        }
        for s in encodedStreets {
            for poly in s.polylines {
                for p in HazardGraph.decodeCoords(poly) { expand(p) }
            }
        }
        for b in encodedBuildings {
            for p in HazardGraph.decodeCoords(b.ring) { expand(p) }
        }
        if !minX.isFinite {
            minX = -radiusD
            minY = -radiusD
            maxX = radiusD
            maxY = radiusD
        }

        let encoded = EncodedMapV1(
            streets: encodedStreets,
            buildings: encodedBuildings,
            addresses: encodedAddresses,
            bounds: EncodedMapV1.MapBounds(
                minX: floor(minX),
                minY: floor(minY),
                maxX: ceil(maxX),
                maxY: ceil(maxY)
            ),
            encoding: encodingVersion,
            attribution: attribution
        )

        let streetNames = decodedNamedStreets.map(\.name)
        let bytes = serializedFirestoreByteCount(encoded)
        return ProcessOverpassResult(encoded: encoded, streetNames: streetNames, serializedBytes: bytes, radiusM: opts.radiusM)
    }

    static func toFirestoreDictionary(_ encoded: EncodedMapV1) -> [String: Any] {
        let streets: [[String: Any]] = encoded.streets.map { s in
            var dict: [String: Any] = [
                "id": s.id,
                "name": s.name,
                "normalizedKey": s.normalizedKey,
                "roadClass": s.roadClass,
                "polylines": s.polylines,
            ]
            if let unnamed = s.unnamed, unnamed {
                dict["unnamed"] = true
            }
            return dict
        }

        let buildings: [[String: Any]] = encoded.buildings.map { b in
            [
                "id": b.id,
                "ring": b.ring,
                "cx": b.cx,
                "cy": b.cy,
                "areaM2": Int(b.areaM2),
                "houseNumber": b.houseNumber ?? NSNull(),
                "houseNumberText": b.houseNumberText ?? NSNull(),
                "addrStreet": b.addrStreet ?? NSNull(),
                "streetId": b.streetId ?? NSNull(),
                "distToStreetM": b.distToStreetM ?? NSNull(),
                "side": b.side ?? NSNull(),
                "streetPosM": b.streetPosM ?? NSNull(),
            ]
        }

        let addresses: [[String: Any]] = encoded.addresses.map { a in
            [
                "id": a.id,
                "x": a.x,
                "y": a.y,
                "houseNumber": a.houseNumber,
                "houseNumberText": a.houseNumberText,
                "addrStreet": a.addrStreet ?? NSNull(),
                "streetId": a.streetId ?? NSNull(),
                "distToStreetM": a.distToStreetM ?? NSNull(),
                "side": a.side ?? NSNull(),
                "streetPosM": a.streetPosM ?? NSNull(),
            ]
        }

        return [
            "streets": streets,
            "buildings": buildings,
            "addresses": addresses,
            "bounds": [
                "minX": encoded.bounds.minX,
                "minY": encoded.bounds.minY,
                "maxX": encoded.bounds.maxX,
                "maxY": encoded.bounds.maxY,
            ],
            "encoding": encoded.encoding,
            "attribution": encoded.attribution,
        ]
    }

    static func serializedFirestoreByteCount(_ encoded: EncodedMapV1) -> Int {
        let dict = toFirestoreDictionary(encoded)
        if let data = try? JSONSerialization.data(withJSONObject: dict, options: []) {
            return data.count
        }
        return (try? JSONEncoder().encode(encoded).count) ?? Int.max
    }

    static func processOverpassData(
        _ osm: OverpassResponse,
        center: MapLatLng,
        initialRadiusM: Int = defaultRadiusM
    ) -> ProcessOverpassResult {
        let startRadius = max(minRadiusM, initialRadiusM)
        let shrunk480 = max(minRadiusM, min(startRadius, 480))
        let shrunk380 = max(minRadiusM, min(startRadius, 380))
        let shrunk300 = min(startRadius, minRadiusM)

        let attempts: [AttemptOptions] = [
            AttemptOptions(simplifyToleranceM: 0.75, minBuildingAreaM2: 0, dropUnnamedRoads: false, dropServiceRoads: false, maxBuildings: nil, radiusM: startRadius, includeAddresses: true, maxStreets: nil),
            AttemptOptions(simplifyToleranceM: 1.25, minBuildingAreaM2: 15, dropUnnamedRoads: false, dropServiceRoads: false, maxBuildings: nil, radiusM: startRadius, includeAddresses: true, maxStreets: nil),
            AttemptOptions(simplifyToleranceM: 2.0, minBuildingAreaM2: 25, dropUnnamedRoads: false, dropServiceRoads: false, maxBuildings: nil, radiusM: startRadius, includeAddresses: true, maxStreets: nil),
            AttemptOptions(simplifyToleranceM: 2.5, minBuildingAreaM2: 30, dropUnnamedRoads: true, dropServiceRoads: true, maxBuildings: nil, radiusM: startRadius, includeAddresses: true, maxStreets: nil),
            AttemptOptions(simplifyToleranceM: 3.0, minBuildingAreaM2: 35, dropUnnamedRoads: true, dropServiceRoads: true, maxBuildings: 1500, radiusM: startRadius, includeAddresses: true, maxStreets: nil),
            AttemptOptions(simplifyToleranceM: 3.0, minBuildingAreaM2: 35, dropUnnamedRoads: true, dropServiceRoads: true, maxBuildings: 1000, radiusM: startRadius, includeAddresses: true, maxStreets: nil),
            AttemptOptions(simplifyToleranceM: 3.0, minBuildingAreaM2: 35, dropUnnamedRoads: true, dropServiceRoads: true, maxBuildings: 600, radiusM: startRadius, includeAddresses: true, maxStreets: nil),
            AttemptOptions(simplifyToleranceM: 3.5, minBuildingAreaM2: 40, dropUnnamedRoads: true, dropServiceRoads: true, maxBuildings: 350, radiusM: startRadius, includeAddresses: true, maxStreets: nil),
            AttemptOptions(simplifyToleranceM: 3.5, minBuildingAreaM2: 40, dropUnnamedRoads: true, dropServiceRoads: true, maxBuildings: 500, radiusM: shrunk480, includeAddresses: true, maxStreets: nil),
            AttemptOptions(simplifyToleranceM: 3.5, minBuildingAreaM2: 40, dropUnnamedRoads: true, dropServiceRoads: true, maxBuildings: 350, radiusM: shrunk380, includeAddresses: true, maxStreets: nil),
            AttemptOptions(simplifyToleranceM: 4.0, minBuildingAreaM2: 40, dropUnnamedRoads: true, dropServiceRoads: true, maxBuildings: 250, radiusM: shrunk300, includeAddresses: true, maxStreets: nil),
            AttemptOptions(simplifyToleranceM: 4.0, minBuildingAreaM2: 40, dropUnnamedRoads: true, dropServiceRoads: true, maxBuildings: 100, radiusM: shrunk300, includeAddresses: false, maxStreets: nil),
            AttemptOptions(simplifyToleranceM: 4.5, minBuildingAreaM2: 40, dropUnnamedRoads: true, dropServiceRoads: true, maxBuildings: 0, radiusM: shrunk300, includeAddresses: false, maxStreets: nil),
        ]

        var finalResult: ProcessOverpassResult?
        for attempt in attempts {
            let candidate = buildMapAttempt(osm: osm, center: center, opts: attempt)
            finalResult = candidate
            if candidate.serializedBytes <= maxMapBytes {
                return candidate
            }
        }

        for maxStreets in [250, 120, 60, 30, 10, 0] {
            let candidate = buildMapAttempt(
                osm: osm,
                center: center,
                opts: AttemptOptions(
                    simplifyToleranceM: 5.0,
                    minBuildingAreaM2: 40,
                    dropUnnamedRoads: true,
                    dropServiceRoads: true,
                    maxBuildings: 0,
                    radiusM: shrunk300,
                    includeAddresses: false,
                    maxStreets: maxStreets
                )
            )
            finalResult = candidate
            if candidate.serializedBytes <= maxMapBytes {
                return candidate
            }
        }

        return finalResult!
    }
}
