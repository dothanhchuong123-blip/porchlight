import Foundation

struct MapXY: Equatable, Codable, Sendable {
    var x: Double
    var y: Double
}

struct EncodedMapV1: Equatable, Codable, Sendable {
    struct EncodedStreet: Equatable, Codable, Sendable {
        let id: String
        let name: String
        let normalizedKey: String
        let roadClass: String
        let polylines: [String]
        let unnamed: Bool?
    }

    struct EncodedBuilding: Equatable, Codable, Sendable {
        let id: String
        let ring: String
        let cx: Double
        let cy: Double
        let areaM2: Double
        let houseNumber: Int?
        let houseNumberText: String?
        let addrStreet: String?
        let streetId: String?
        let distToStreetM: Double?
        let side: Int?
        let streetPosM: Double?
    }

    struct EncodedAddress: Equatable, Codable, Sendable {
        let id: String
        let x: Double
        let y: Double
        let houseNumber: Int
        let houseNumberText: String
        let addrStreet: String?
        let streetId: String?
        let distToStreetM: Double?
        let side: Int?
        let streetPosM: Double?
    }

    struct MapBounds: Equatable, Codable, Sendable {
        let minX: Double
        let minY: Double
        let maxX: Double
        let maxY: Double
    }

    let streets: [EncodedStreet]
    let buildings: [EncodedBuilding]
    let addresses: [EncodedAddress]
    let bounds: MapBounds
    let encoding: String
    let attribution: String
}

struct DecodedStreet: Equatable, Sendable {
    let id: String
    let name: String
    let normalizedKey: String
    let roadClass: String
    let polylines: [[MapXY]]
    let polylineOffsets: [Double]
    let totalLengthM: Double
    let unnamed: Bool
}

struct DecodedBuilding: Equatable, Sendable {
    let id: String
    let ring: [MapXY]
    let centroid: MapXY
    let areaM2: Double
    let houseNumber: Int?
    let houseNumberText: String?
    let addrStreet: String?
    let streetId: String?
    let distToStreetM: Double?
    let side: Int?
    let streetPosM: Double?
}

struct DecodedNeighborhoodMap: Equatable, Sendable {
    let streets: [DecodedStreet]
    let streetById: [String: DecodedStreet]
    let buildings: [DecodedBuilding]
    let buildingById: [String: DecodedBuilding]
    let bounds: EncodedMapV1.MapBounds
    let encoding: String
    let attribution: String
}

enum HousePrecision: String, Equatable, Sendable {
    case gps
    case address
    case estimated
}

enum MapPlacement: Equatable, Sendable {
    case house(buildingId: String, precision: HousePrecision)
    case street(streetId: String, from: Double, to: Double)
    case unplaced
}

struct PlacedHazardCard: Equatable, Sendable {
    let card: CardDoc
    let placement: MapPlacement
}

struct StreetEdge: Equatable, Sendable {
    let edgeId: Int
    let u: Int
    let v: Int
    let lengthM: Double
    let streetId: String
    let streetName: String
    let arcFromM: Double
    let arcToM: Double
    let midpoint: MapXY
    let polyline: [MapXY]
    var passableFoot: Bool
    var passableVehicle: Bool
    var hazardCardIds: [String]
}

struct AttributedAdjEntry: Equatable, Sendable {
    let to: Int
    let edgeId: Int
    let weight: Double
}

struct AttributedStreetGraph: Equatable, Sendable {
    let nodes: [MapXY]
    var edges: [StreetEdge]
    let adj: [[AttributedAdjEntry]]
}

struct IsolatedIsland: Equatable, Sendable {
    let componentId: Int
    let streetNames: [String]
    let buildingCount: Int
    let cardIds: [String]
    let criticalCardIds: [String]
    let nearestSeveredEdgeMidpoint: MapXY?
}

struct CriticalBridge: Equatable, Sendable {
    let edgeId: Int
    let streetId: String
    let streetName: String
    let midpoint: MapXY
    let cutBuildingCount: Int
    let cutCriticalCount: Int
}

struct TopologyAnalysis: Equatable, Sendable {
    let hubNodeIdx: Int
    let componentByNode: [Int]
    let isolatedIslands: [IsolatedIsland]
    let criticalBridges: [CriticalBridge]
    let allBridges: [CriticalBridge]
}

enum HazardRouteMode: String, Equatable, Sendable {
    case foot
    case vehicle
}

struct HazardAwareRoute: Equatable, Sendable {
    let points: [MapXY]
    let rawDistanceM: Double
    let distanceM: Int
    let label: String
    let labelPos: MapXY
    let reachable: Bool
    let isIsolatedIsland: Bool
    let detourDeltaM: Double
    let baselineDistanceM: Double?
    let avoidedHazardCardIds: [String]
    let straightLineFallbackPoints: [MapXY]
}

struct SingleSourceDijkstraResult: Equatable, Sendable {
    let dist: [Double]
    let prevNode: [Int]
    let prevEdge: [Int]
}

enum HazardGraph {
    static let snapIntersectionM = 3.0
    static let buildingSnapMaxM = 60.0
    static let houseHazardRadiusM = 40.0
    static let liveWireCrossStreetRadiusM = 25.0
    static let strandedPassableFallbackM = 30.0

    static func decodeCoords(_ encoded: String) -> [MapXY] {
        guard !encoded.isEmpty else { return [] }
        let parts = encoded.split(separator: ",", omittingEmptySubsequences: false)
        guard parts.count >= 2 else { return [] }
        var out: [MapXY] = []
        out.reserveCapacity(parts.count / 2)
        var qx = 0
        var qy = 0
        var i = 0
        while i + 1 < parts.count {
            if let dx = Int(parts[i]), let dy = Int(parts[i + 1]) {
                qx += dx
                qy += dy
                out.append(MapXY(x: Double(qx) * 0.5, y: Double(qy) * 0.5))
            }
            i += 2
        }
        return out
    }

    static func polylineLength(_ pts: [MapXY]) -> Double {
        guard pts.count >= 2 else { return 0 }
        var len = 0.0
        for i in 1..<pts.count {
            len += hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y)
        }
        return len
    }

    static func pointAlongPolyline(_ pts: [MapXY], distM: Double) -> MapXY {
        guard let first = pts.first else { return MapXY(x: 0, y: 0) }
        if pts.count == 1 || distM <= 0 { return first }
        var remaining = distM
        for i in 1..<pts.count {
            let a = pts[i - 1]
            let b = pts[i]
            let segLen = hypot(b.x - a.x, b.y - a.y)
            if segLen <= 1e-9 { continue }
            if remaining <= segLen {
                let t = remaining / segLen
                return MapXY(x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t)
            }
            remaining -= segLen
        }
        return pts.last ?? first
    }

    static func pointAlongStreet(_ street: DecodedStreet, posM: Double) -> MapXY {
        guard !street.polylines.isEmpty else { return MapXY(x: 0, y: 0) }
        let clamped = max(0, min(street.totalLengthM, posM))
        for i in stride(from: street.polylines.count - 1, through: 0, by: -1) {
            let offset = street.polylineOffsets[i]
            if clamped >= offset || i == 0 {
                return pointAlongPolyline(street.polylines[i], distM: clamped - offset)
            }
        }
        return street.polylines[0].first ?? MapXY(x: 0, y: 0)
    }

    static func decodeMapV1(_ encoded: EncodedMapV1) -> DecodedNeighborhoodMap {
        let streets: [DecodedStreet] = encoded.streets.map { s in
            let polylines = s.polylines.map(decodeCoords).filter { $0.count >= 2 }
            var offsets: [Double] = []
            var total = 0.0
            for line in polylines {
                offsets.append(total)
                total += polylineLength(line)
            }
            return DecodedStreet(
                id: s.id,
                name: s.name,
                normalizedKey: s.normalizedKey,
                roadClass: s.roadClass,
                polylines: polylines,
                polylineOffsets: offsets,
                totalLengthM: total,
                unnamed: (s.unnamed ?? false) || s.name.isEmpty
            )
        }
        let streetById = Dictionary(uniqueKeysWithValues: streets.map { ($0.id, $0) })

        let buildings: [DecodedBuilding] = encoded.buildings.compactMap { b in
            let ring = decodeCoords(b.ring)
            guard ring.count >= 3 else { return nil }
            return DecodedBuilding(
                id: b.id,
                ring: ring,
                centroid: MapXY(x: b.cx, y: b.cy),
                areaM2: b.areaM2,
                houseNumber: b.houseNumber,
                houseNumberText: b.houseNumberText,
                addrStreet: b.addrStreet,
                streetId: b.streetId,
                distToStreetM: b.distToStreetM,
                side: b.side,
                streetPosM: b.streetPosM
            )
        }
        let buildingById = Dictionary(uniqueKeysWithValues: buildings.map { ($0.id, $0) })

        return DecodedNeighborhoodMap(
            streets: streets,
            streetById: streetById,
            buildings: buildings,
            buildingById: buildingById,
            bounds: encoded.bounds,
            encoding: encoded.encoding,
            attribution: encoded.attribution
        )
    }

    static func decodeMapV1(data: Data) throws -> DecodedNeighborhoodMap {
        let encoded = try JSONDecoder().decode(EncodedMapV1.self, from: data)
        return decodeMapV1(encoded)
    }

    private static func projectPointOnSegment(
        p: MapXY,
        a: MapXY,
        b: MapXY
    ) -> (t: Double, point: MapXY, dist: Double) {
        let dx = b.x - a.x
        let dy = b.y - a.y
        let lenSq = dx * dx + dy * dy
        if lenSq <= 1e-9 {
            return (0, a, hypot(p.x - a.x, p.y - a.y))
        }
        let t = max(0, min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq))
        let q = MapXY(x: a.x + t * dx, y: a.y + t * dy)
        return (t, q, hypot(p.x - q.x, p.y - q.y))
    }

    private static func segmentIntersection(
        a1: MapXY,
        a2: MapXY,
        b1: MapXY,
        b2: MapXY
    ) -> (ta: Double, tb: Double, point: MapXY)? {
        let dax = a2.x - a1.x
        let day = a2.y - a1.y
        let dbx = b2.x - b1.x
        let dby = b2.y - b1.y
        let denom = dax * dby - day * dbx
        if abs(denom) < 1e-7 { return nil }
        let dx = b1.x - a1.x
        let dy = b1.y - a1.y
        let ta = (dx * dby - dy * dbx) / denom
        let tb = (dx * day - dy * dax) / denom
        if ta > 0.01 && ta < 0.99 && tb > 0.01 && tb < 0.99 {
            return (ta, tb, MapXY(x: a1.x + ta * dax, y: a1.y + ta * day))
        }
        return nil
    }

    static func getPlacementAnchor(_ placement: MapPlacement, map: DecodedNeighborhoodMap) -> MapXY? {
        switch placement {
        case let .house(buildingId, _):
            return map.buildingById[buildingId]?.centroid
        case let .street(streetId, from, to):
            guard let street = map.streetById[streetId] else { return nil }
            return pointAlongStreet(street, posM: (from + to) * 0.5)
        case .unplaced:
            return nil
        }
    }

    static func buildAttributedStreetGraph(map: DecodedNeighborhoodMap) -> AttributedStreetGraph {
        struct RawSegment {
            let a: MapXY
            let b: MapXY
            let streetId: String
            let streetName: String
            let arcStartM: Double
            let segLenM: Double
        }

        var rawSegments: [RawSegment] = []
        for street in map.streets {
            for (pIdx, line) in street.polylines.enumerated() {
                let baseOffset = street.polylineOffsets[pIdx]
                var runningM = 0.0
                for i in 1..<line.count {
                    let a = line[i - 1]
                    let b = line[i]
                    let segLen = hypot(b.x - a.x, b.y - a.y)
                    if segLen >= 0.25 {
                        rawSegments.append(
                            RawSegment(
                                a: a,
                                b: b,
                                streetId: street.id,
                                streetName: street.name,
                                arcStartM: baseOffset + runningM,
                                segLenM: segLen
                            )
                        )
                    }
                    runningM += segLen
                }
            }
        }

        if rawSegments.isEmpty {
            return AttributedStreetGraph(nodes: [], edges: [], adj: [])
        }

        var endpoints: [MapXY] = []
        endpoints.reserveCapacity(rawSegments.count * 2)
        for seg in rawSegments {
            endpoints.append(seg.a)
            endpoints.append(seg.b)
        }

        var splits: [[Double]] = Array(repeating: [0.0, 1.0], count: rawSegments.count)
        for i in 0..<rawSegments.count {
            let s1 = rawSegments[i]
            if i + 1 < rawSegments.count {
                for j in (i + 1)..<rawSegments.count {
                    let s2 = rawSegments[j]
                    if let hit = segmentIntersection(a1: s1.a, a2: s1.b, b1: s2.a, b2: s2.b) {
                        splits[i].append(hit.ta)
                        splits[j].append(hit.tb)
                    }
                }
            }
            for pt in endpoints {
                let proj = projectPointOnSegment(p: pt, a: s1.a, b: s1.b)
                if proj.dist <= snapIntersectionM && proj.t > 0.01 && proj.t < 0.99 {
                    splits[i].append(proj.t)
                }
            }
        }

        var nodes: [MapXY] = []
        var edges: [StreetEdge] = []
        var adj: [[AttributedAdjEntry]] = []

        func internNode(_ pt: MapXY) -> Int {
            for i in 0..<nodes.count {
                if hypot(nodes[i].x - pt.x, nodes[i].y - pt.y) <= snapIntersectionM {
                    return i
                }
            }
            nodes.append(pt)
            adj.append([])
            return nodes.count - 1
        }

        func addEdge(u: Int, v: Int, seg: RawSegment, prevT: Double, curT: Double) {
            guard u != v else { return }
            let w = hypot(nodes[u].x - nodes[v].x, nodes[u].y - nodes[v].y)
            guard w > 0.1 else { return }
            if adj[u].contains(where: { $0.to == v }) { return }

            let edgeId = edges.count
            let arcFromM = seg.arcStartM + seg.segLenM * prevT
            let arcToM = seg.arcStartM + seg.segLenM * curT
            let edge = StreetEdge(
                edgeId: edgeId,
                u: u,
                v: v,
                lengthM: w,
                streetId: seg.streetId,
                streetName: seg.streetName,
                arcFromM: min(arcFromM, arcToM),
                arcToM: max(arcFromM, arcToM),
                midpoint: MapXY(
                    x: (nodes[u].x + nodes[v].x) * 0.5,
                    y: (nodes[u].y + nodes[v].y) * 0.5
                ),
                polyline: [nodes[u], nodes[v]],
                passableFoot: true,
                passableVehicle: true,
                hazardCardIds: []
            )
            edges.append(edge)
            adj[u].append(AttributedAdjEntry(to: v, edgeId: edgeId, weight: w))
            adj[v].append(AttributedAdjEntry(to: u, edgeId: edgeId, weight: w))
        }

        for (i, seg) in rawSegments.enumerated() {
            let ts = splits[i].sorted()
            var prevIdx = internNode(seg.a)
            var prevT = 0.0
            for k in 1..<ts.count {
                let t = ts[k]
                if t - prevT < 1e-4 { continue }
                let pt = MapXY(
                    x: seg.a.x + (seg.b.x - seg.a.x) * t,
                    y: seg.a.y + (seg.b.y - seg.a.y) * t
                )
                let idx = internNode(pt)
                addEdge(u: prevIdx, v: idx, seg: seg, prevT: prevT, curT: t)
                prevIdx = idx
                prevT = t
            }
        }

        return AttributedStreetGraph(nodes: nodes, edges: edges, adj: adj)
    }

    private static func distToEdge(_ pt: MapXY, edge: StreetEdge) -> Double {
        let segDist = projectPointOnSegment(p: pt, a: edge.polyline[0], b: edge.polyline[1]).dist
        let midDist = hypot(pt.x - edge.midpoint.x, pt.y - edge.midpoint.y)
        return min(segDist, midDist)
    }

    private static func markEdge(_ edge: inout StreetEdge, blockage: CardHazardBlockage, cardId: String) {
        edge.passableVehicle = false
        if blockage == .impassableAll || blockage == .liveWireAvoid {
            edge.passableFoot = false
        }
        if !edge.hazardCardIds.contains(cardId) {
            edge.hazardCardIds.append(cardId)
        }
    }

    static func applyHazardsToGraph(
        baseGraph: AttributedStreetGraph,
        map: DecodedNeighborhoodMap,
        placedCards: [PlacedHazardCard]
    ) -> (graph: AttributedStreetGraph, warnings: [String]) {
        var resetEdges = baseGraph.edges
        for i in 0..<resetEdges.count {
            resetEdges[i].passableFoot = true
            resetEdges[i].passableVehicle = true
            resetEdges[i].hazardCardIds = []
        }
        var graph = AttributedStreetGraph(nodes: baseGraph.nodes, edges: resetEdges, adj: baseGraph.adj)
        var warnings: [String] = []
        guard !graph.edges.isEmpty else { return (graph, warnings) }

        let cardById = Dictionary(uniqueKeysWithValues: placedCards.map { ($0.card.id, $0.card) })

        for item in placedCards {
            let card = item.card
            guard let hazard = card.hazard else { continue }
            if card.status == .resolved { continue }
            if let dupId = card.duplicateOf, let primary = cardById[dupId], primary.status == .resolved {
                continue
            }

            let blockage = hazard.blockage
            switch item.placement {
            case .unplaced:
                warnings.append("Unplaced hazard — cannot locate on street map")

            case let .house(buildingId, _):
                guard let building = map.buildingById[buildingId] else {
                    warnings.append("Unplaced hazard — cannot locate on street map")
                    continue
                }
                let pt = building.centroid
                var marked = 0
                for idx in 0..<graph.edges.count {
                    let d = distToEdge(pt, edge: graph.edges[idx])
                    let sameStreet = building.streetId != nil && graph.edges[idx].streetId == building.streetId
                    if blockage == .liveWireAvoid && d <= liveWireCrossStreetRadiusM {
                        markEdge(&graph.edges[idx], blockage: blockage, cardId: card.id)
                        marked += 1
                    } else if sameStreet && d <= houseHazardRadiusM {
                        markEdge(&graph.edges[idx], blockage: blockage, cardId: card.id)
                        marked += 1
                    } else if building.streetId == nil && d <= houseHazardRadiusM {
                        markEdge(&graph.edges[idx], blockage: blockage, cardId: card.id)
                        marked += 1
                    }
                }
                if marked == 0 {
                    var bestIdx: Int?
                    var bestDist = Double.infinity
                    for idx in 0..<graph.edges.count {
                        if let stId = building.streetId, graph.edges[idx].streetId != stId { continue }
                        let d = distToEdge(pt, edge: graph.edges[idx])
                        if d < bestDist {
                            bestDist = d
                            bestIdx = idx
                        }
                    }
                    if bestIdx == nil {
                        for idx in 0..<graph.edges.count {
                            let d = distToEdge(pt, edge: graph.edges[idx])
                            if d < bestDist {
                                bestDist = d
                                bestIdx = idx
                            }
                        }
                    }
                    if let bestIdx, bestDist <= 120.0 {
                        markEdge(&graph.edges[bestIdx], blockage: blockage, cardId: card.id)
                    }
                }

            case let .street(streetId, from, to):
                let streetEdgeIndices = graph.edges.indices
                    .filter { graph.edges[$0].streetId == streetId }
                    .sorted {
                        (graph.edges[$0].arcFromM + graph.edges[$0].arcToM) * 0.5 <
                        (graph.edges[$1].arcFromM + graph.edges[$1].arcToM) * 0.5
                    }
                guard !streetEdgeIndices.isEmpty else { continue }

                let street = map.streetById[streetId]
                let spanLen = max(0, to - from)
                let overlapping = streetEdgeIndices.filter { idx in
                    let e = graph.edges[idx]
                    return e.arcToM >= from - 1.0 && e.arcFromM <= to + 1.0
                }
                let spansWholeStreet =
                    streetEdgeIndices.count > 2 &&
                    ((street != nil && street!.totalLengthM > 0 && spanLen >= street!.totalLengthM * 0.85) ||
                        overlapping.count >= max(3, Int(ceil(Double(streetEdgeIndices.count) * 0.9))))

                var targetIndices: [Int]
                if spansWholeStreet {
                    let midArc = (from + to) * 0.5
                    let byDist = streetEdgeIndices.sorted { lhs, rhs in
                        abs((graph.edges[lhs].arcFromM + graph.edges[lhs].arcToM) * 0.5 - midArc) <
                        abs((graph.edges[rhs].arcFromM + graph.edges[rhs].arcToM) * 0.5 - midArc)
                    }
                    targetIndices = Array(byDist.prefix(streetEdgeIndices.count >= 4 ? 2 : 1))
                } else if !overlapping.isEmpty {
                    targetIndices = overlapping
                } else {
                    let midArc = (from + to) * 0.5
                    let nearest = streetEdgeIndices.min { lhs, rhs in
                        abs((graph.edges[lhs].arcFromM + graph.edges[lhs].arcToM) * 0.5 - midArc) <
                        abs((graph.edges[rhs].arcFromM + graph.edges[rhs].arcToM) * 0.5 - midArc)
                    }
                    targetIndices = nearest.map { [$0] } ?? []
                }

                for idx in targetIndices {
                    markEdge(&graph.edges[idx], blockage: blockage, cardId: card.id)
                    if blockage == .liveWireAvoid {
                        let center = graph.edges[idx].midpoint
                        for otherIdx in 0..<graph.edges.count where otherIdx != idx {
                            if distToEdge(center, edge: graph.edges[otherIdx]) <= liveWireCrossStreetRadiusM {
                                markEdge(&graph.edges[otherIdx], blockage: blockage, cardId: card.id)
                            }
                        }
                    }
                }
            }
        }

        return (graph, warnings)
    }

    static func findNearestGraphNode(
        _ pt: MapXY,
        nodes: [MapXY],
        maxDistM: Double = .infinity,
        restrictedNodes: Set<Int>? = nil
    ) -> Int? {
        var bestIdx: Int?
        var bestDistSq = maxDistM * maxDistM
        for i in 0..<nodes.count {
            if let restrictedNodes, !restrictedNodes.contains(i) { continue }
            let dx = nodes[i].x - pt.x
            let dy = nodes[i].y - pt.y
            let dSq = dx * dx + dy * dy
            if dSq <= bestDistSq {
                bestDistSq = dSq
                bestIdx = i
            }
        }
        return bestIdx
    }

    static func snapPlacementToGraphNode(
        _ placement: MapPlacement,
        map: DecodedNeighborhoodMap,
        graph: AttributedStreetGraph
    ) -> Int? {
        guard let anchor = getPlacementAnchor(placement, map: map), !graph.nodes.isEmpty else {
            return nil
        }
        if case let .street(streetId, _, _) = placement {
            var set: Set<Int> = []
            for e in graph.edges where e.streetId == streetId {
                set.insert(e.u)
                set.insert(e.v)
            }
            if let hit = findNearestGraphNode(anchor, nodes: graph.nodes, maxDistM: 150, restrictedNodes: set) {
                return hit
            }
        }
        if case let .house(buildingId, _) = placement, let streetId = map.buildingById[buildingId]?.streetId {
            var set: Set<Int> = []
            for e in graph.edges where e.streetId == streetId {
                set.insert(e.u)
                set.insert(e.v)
            }
            if let hit = findNearestGraphNode(anchor, nodes: graph.nodes, maxDistM: 120, restrictedNodes: set) {
                return hit
            }
        }
        return findNearestGraphNode(anchor, nodes: graph.nodes, maxDistM: 150)
    }

    static func isEdgePassable(_ edge: StreetEdge, mode: HazardRouteMode?) -> Bool {
        guard let mode else { return true }
        return mode == .foot ? edge.passableFoot : edge.passableVehicle
    }

    static func snapPassablePlacementNode(
        _ placement: MapPlacement,
        map: DecodedNeighborhoodMap,
        graph: AttributedStreetGraph,
        mode: HazardRouteMode = .foot
    ) -> Int? {
        guard let anchor = getPlacementAnchor(placement, map: map),
              !graph.nodes.isEmpty,
              !graph.edges.isEmpty else {
            return nil
        }

        let preferredStreetId: String? = switch placement {
        case let .street(streetId, _, _): streetId
        case let .house(buildingId, _): map.buildingById[buildingId]?.streetId
        case .unplaced: nil
        }

        var bestUnblocked: (edge: StreetEdge, dist: Double, score: Double)?
        var bestPassable: (edge: StreetEdge, dist: Double, score: Double)?

        for edge in graph.edges {
            let d = projectPointOnSegment(p: anchor, a: edge.polyline[0], b: edge.polyline[1]).dist
            let bonus = (preferredStreetId != nil && edge.streetId == preferredStreetId) ? -0.5 : 0.0
            let score = d + bonus
            if bestUnblocked == nil || score < bestUnblocked!.score {
                bestUnblocked = (edge, d, score)
            }
            if isEdgePassable(edge, mode: mode) {
                if bestPassable == nil || score < bestPassable!.score {
                    bestPassable = (edge, d, score)
                }
            }
        }

        guard let bestPassable else { return nil }
        if let bestUnblocked,
           !isEdgePassable(bestUnblocked.edge, mode: mode),
           bestPassable.dist > strandedPassableFallbackM {
            return nil
        }

        let chosen = (bestUnblocked != nil && isEdgePassable(bestUnblocked!.edge, mode: mode))
            ? bestUnblocked!.edge
            : bestPassable.edge
        let du = hypot(anchor.x - graph.nodes[chosen.u].x, anchor.y - graph.nodes[chosen.u].y)
        let dv = hypot(anchor.x - graph.nodes[chosen.v].x, anchor.y - graph.nodes[chosen.v].y)
        return du <= dv ? chosen.u : chosen.v
    }

    static func analyzeTopology(
        graph: AttributedStreetGraph,
        map: DecodedNeighborhoodMap,
        placedCards: [PlacedHazardCard] = []
    ) -> TopologyAnalysis {
        let n = graph.nodes.count
        guard n > 0 else {
            return TopologyAnalysis(
                hubNodeIdx: -1,
                componentByNode: [],
                isolatedIslands: [],
                criticalBridges: [],
                allBridges: []
            )
        }

        var nodeBuildings = Array(repeating: 0, count: n)
        for b in map.buildings {
            if let snapped = findNearestGraphNode(b.centroid, nodes: graph.nodes, maxDistM: buildingSnapMaxM) {
                nodeBuildings[snapped] += 1
            }
        }

        var nodeCardIds: [[String]] = Array(repeating: [], count: n)
        var nodeCriticalIds: [[String]] = Array(repeating: [], count: n)
        for item in placedCards where item.card.status != .resolved {
            if let snapped = snapPlacementToGraphNode(item.placement, map: map, graph: graph) {
                nodeCardIds[snapped].append(item.card.id)
                if item.card.urgency == .critical {
                    nodeCriticalIds[snapped].append(item.card.id)
                }
            }
        }

        // Pass 1: Connected components for hub identification
        var prelimComp = Array(repeating: -1, count: n)
        var compSizes: [(compId: Int, nodes: [Int], buildings: Int, cards: Int)] = []

        for start in 0..<n where prelimComp[start] == -1 {
            let compId = compSizes.count
            var compNodes: [Int] = []
            var queue: [Int] = [start]
            prelimComp[start] = compId
            var buildings = 0
            var cards = 0
            var head = 0
            while head < queue.count {
                let u = queue[head]
                head += 1
                compNodes.append(u)
                buildings += nodeBuildings[u]
                cards += nodeCardIds[u].count
                for entry in graph.adj[u] where graph.edges[entry.edgeId].passableFoot {
                    if prelimComp[entry.to] == -1 {
                        prelimComp[entry.to] = compId
                        queue.append(entry.to)
                    }
                }
            }
            compSizes.append((compId, compNodes, buildings, cards))
        }

        var nearestOriginNode = 0
        var nearestOriginDistSq = Double.infinity
        for u in 0..<n {
            let hasPassable = graph.adj[u].contains { graph.edges[$0.edgeId].passableFoot }
            if !hasPassable && n > 1 { continue }
            let dSq = graph.nodes[u].x * graph.nodes[u].x + graph.nodes[u].y * graph.nodes[u].y
            if dSq < nearestOriginDistSq {
                nearestOriginDistSq = dSq
                nearestOriginNode = u
            }
        }
        let originComp = compSizes[prelimComp[nearestOriginNode]]
        let originCompUsable = nearestOriginDistSq <= 300.0 * 300.0 &&
            (originComp.nodes.count >= 2 || originComp.buildings >= 1 || originComp.cards >= 1)

        var bestComp = compSizes[0]
        if originCompUsable {
            bestComp = originComp
        } else {
            for c in compSizes {
                let scoreC = c.buildings * 10 + c.cards * 5 + c.nodes.count
                let scoreBest = bestComp.buildings * 10 + bestComp.cards * 5 + bestComp.nodes.count
                if scoreC > scoreBest {
                    bestComp = c
                }
            }
        }

        var hubNodeIdx = bestComp.nodes[0]
        var bestOriginDistSq = Double.infinity
        for u in bestComp.nodes {
            let dSq = graph.nodes[u].x * graph.nodes[u].x + graph.nodes[u].y * graph.nodes[u].y
            if dSq < bestOriginDistSq {
                bestOriginDistSq = dSq
                hubNodeIdx = u
            }
        }

        // Pass 2: Iterative Tarjan DFS rooted at hubNodeIdx first
        var componentByNode = Array(repeating: -1, count: n)
        var disc = Array(repeating: -1, count: n)
        var low = Array(repeating: 0, count: n)
        var subBuildings = Array(repeating: 0, count: n)
        var subCritical = Array(repeating: 0, count: n)

        struct DfsFrame {
            let u: Int
            let parentEdgeId: Int
            var adjIdx: Int
            let compId: Int
        }

        var rawBridges: [(edgeId: Int, childNode: Int, compId: Int, isHubComp: Bool)] = []
        var compMeta: [(compId: Int, nodes: [Int], buildingCount: Int, cardIds: [String], criticalCardIds: [String])] = []

        var roots = [hubNodeIdx]
        for i in 0..<n where i != hubNodeIdx {
            roots.append(i)
        }

        var timer = 0
        var nextCompId = 0

        for root in roots where disc[root] == -1 {
            let compId = nextCompId
            nextCompId += 1
            var metaNodes: [Int] = []
            var metaBuildings = 0
            var metaCards: [String] = []
            var metaCritical: [String] = []

            var stack = [DfsFrame(u: root, parentEdgeId: -1, adjIdx: 0, compId: compId)]
            disc[root] = timer
            low[root] = timer
            timer += 1
            componentByNode[root] = compId
            subBuildings[root] = nodeBuildings[root]
            subCritical[root] = nodeCriticalIds[root].count
            metaNodes.append(root)
            metaBuildings += nodeBuildings[root]
            metaCards.append(contentsOf: nodeCardIds[root])
            metaCritical.append(contentsOf: nodeCriticalIds[root])

            while !stack.isEmpty {
                let topIdx = stack.count - 1
                let u = stack[topIdx].u
                let adjList = graph.adj[u]

                if stack[topIdx].adjIdx < adjList.count {
                    let entry = adjList[stack[topIdx].adjIdx]
                    stack[topIdx].adjIdx += 1
                    if !graph.edges[entry.edgeId].passableFoot { continue }
                    if entry.edgeId == stack[topIdx].parentEdgeId { continue }

                    let v = entry.to
                    if disc[v] == -1 {
                        disc[v] = timer
                        low[v] = timer
                        timer += 1
                        componentByNode[v] = compId
                        subBuildings[v] = nodeBuildings[v]
                        subCritical[v] = nodeCriticalIds[v].count
                        metaNodes.append(v)
                        metaBuildings += nodeBuildings[v]
                        metaCards.append(contentsOf: nodeCardIds[v])
                        metaCritical.append(contentsOf: nodeCriticalIds[v])
                        stack.append(DfsFrame(u: v, parentEdgeId: entry.edgeId, adjIdx: 0, compId: compId))
                    } else if disc[v] < low[u] {
                        low[u] = disc[v]
                    }
                } else {
                    let popped = stack.removeLast()
                    if !stack.isEmpty {
                        let p = stack[stack.count - 1].u
                        if low[popped.u] < low[p] {
                            low[p] = low[popped.u]
                        }
                        subBuildings[p] += subBuildings[popped.u]
                        subCritical[p] += subCritical[popped.u]
                        if low[popped.u] > disc[p] {
                            rawBridges.append(
                                (
                                    edgeId: popped.parentEdgeId,
                                    childNode: popped.u,
                                    compId: compId,
                                    isHubComp: compId == componentByNode[hubNodeIdx]
                                )
                            )
                        }
                    }
                }
            }

            compMeta.append((compId, metaNodes, metaBuildings, metaCards, metaCritical))
        }

        var allBridges: [CriticalBridge] = []
        var criticalBridges: [CriticalBridge] = []
        for rb in rawBridges {
            let edge = graph.edges[rb.edgeId]
            let meta = compMeta[rb.compId]
            let childB = subBuildings[rb.childNode]
            let childC = subCritical[rb.childNode]
            let cutB = rb.isHubComp ? childB : min(childB, meta.buildingCount - childB)
            let cutC = rb.isHubComp ? childC : min(childC, meta.criticalCardIds.count - childC)

            let bridge = CriticalBridge(
                edgeId: edge.edgeId,
                streetId: edge.streetId,
                streetName: edge.streetName.isEmpty ? "Unnamed road" : edge.streetName,
                midpoint: edge.midpoint,
                cutBuildingCount: cutB,
                cutCriticalCount: cutC
            )
            allBridges.append(bridge)
            if cutC >= 1 || cutB >= 5 {
                criticalBridges.append(bridge)
            }
        }

        let severedEdges = graph.edges.filter { !$0.passableFoot }
        let hubCompId = componentByNode[hubNodeIdx]
        var isolatedIslands: [IsolatedIsland] = []

        for meta in compMeta where meta.compId != hubCompId {
            if meta.buildingCount == 0 && meta.cardIds.isEmpty { continue }
            let compNodeSet = Set(meta.nodes)
            var streetSet: Set<String> = []
            for edge in graph.edges {
                if (compNodeSet.contains(edge.u) || compNodeSet.contains(edge.v)) && !edge.streetName.isEmpty {
                    streetSet.insert(edge.streetName)
                }
            }

            var nearestMid: MapXY?
            if !severedEdges.isEmpty {
                var bestDistSq = Double.infinity
                for se in severedEdges {
                    for u in meta.nodes {
                        let dx = se.midpoint.x - graph.nodes[u].x
                        let dy = se.midpoint.y - graph.nodes[u].y
                        let dSq = dx * dx + dy * dy
                        if dSq < bestDistSq {
                            bestDistSq = dSq
                            nearestMid = se.midpoint
                        }
                    }
                }
            }

            isolatedIslands.append(
                IsolatedIsland(
                    componentId: meta.compId,
                    streetNames: streetSet.sorted(),
                    buildingCount: meta.buildingCount,
                    cardIds: meta.cardIds,
                    criticalCardIds: meta.criticalCardIds,
                    nearestSeveredEdgeMidpoint: nearestMid
                )
            )
        }

        isolatedIslands.sort { lhs, rhs in
            if lhs.criticalCardIds.count != rhs.criticalCardIds.count {
                return lhs.criticalCardIds.count > rhs.criticalCardIds.count
            }
            return lhs.buildingCount > rhs.buildingCount
        }
        criticalBridges.sort { lhs, rhs in
            if lhs.cutCriticalCount != rhs.cutCriticalCount {
                return lhs.cutCriticalCount > rhs.cutCriticalCount
            }
            return lhs.cutBuildingCount > rhs.cutBuildingCount
        }

        return TopologyAnalysis(
            hubNodeIdx: hubNodeIdx,
            componentByNode: componentByNode,
            isolatedIslands: isolatedIslands,
            criticalBridges: criticalBridges,
            allBridges: allBridges
        )
    }

    private struct MinHeap {
        private var nodes: [Int] = []
        private var keys: [Double] = []

        var isEmpty: Bool { nodes.isEmpty }

        mutating func push(node: Int, key: Double) {
            nodes.append(node)
            keys.append(key)
            var i = nodes.count - 1
            while i > 0 {
                let p = (i - 1) >> 1
                if keys[p] <= keys[i] { break }
                nodes.swapAt(i, p)
                keys.swapAt(i, p)
                i = p
            }
        }

        mutating func pop() -> (node: Int, key: Double)? {
            guard !nodes.isEmpty else { return nil }
            let topNode = nodes[0]
            let topKey = keys[0]
            let lastN = nodes.removeLast()
            let lastK = keys.removeLast()
            if !nodes.isEmpty {
                nodes[0] = lastN
                keys[0] = lastK
                var i = 0
                let count = nodes.count
                while true {
                    let l = (i << 1) + 1
                    let r = l + 1
                    var s = i
                    if l < count && keys[l] < keys[s] { s = l }
                    if r < count && keys[r] < keys[s] { s = r }
                    if s == i { break }
                    nodes.swapAt(i, s)
                    keys.swapAt(i, s)
                    i = s
                }
            }
            return (topNode, topKey)
        }
    }

    static func runSingleSourceDijkstra(
        graph: AttributedStreetGraph,
        startNode: Int,
        mode: HazardRouteMode? = .foot
    ) -> SingleSourceDijkstraResult {
        let n = graph.nodes.count
        var dist = Array(repeating: Double.infinity, count: n)
        var prevNode = Array(repeating: -1, count: n)
        var prevEdge = Array(repeating: -1, count: n)
        guard startNode >= 0 && startNode < n else {
            return SingleSourceDijkstraResult(dist: dist, prevNode: prevNode, prevEdge: prevEdge)
        }

        dist[startNode] = 0
        var heap = MinHeap()
        heap.push(node: startNode, key: 0)

        while let top = heap.pop() {
            let u = top.node
            if top.key > dist[u] { continue }
            for entry in graph.adj[u] {
                let edge = graph.edges[entry.edgeId]
                if !isEdgePassable(edge, mode: mode) { continue }
                let alt = top.key + entry.weight
                if alt < dist[entry.to] {
                    dist[entry.to] = alt
                    prevNode[entry.to] = u
                    prevEdge[entry.to] = entry.edgeId
                    heap.push(node: entry.to, key: alt)
                }
            }
        }

        return SingleSourceDijkstraResult(dist: dist, prevNode: prevNode, prevEdge: prevEdge)
    }

    private struct TempAdjEntry {
        let to: Int
        let edgeId: Int
        let weight: Double
    }

    private static func attachTemporaryAnchor(
        _ pt: MapXY,
        tempNodes: inout [MapXY],
        tempAdj: inout [[TempAdjEntry]],
        edges: [StreetEdge],
        mode: HazardRouteMode?
    ) -> Int? {
        guard !tempNodes.isEmpty else { return nil }
        var bestUnblocked: (edge: StreetEdge, proj: MapXY, dist: Double)?
        var bestPassable: (edge: StreetEdge, proj: MapXY, dist: Double)?

        for edge in edges {
            let proj = projectPointOnSegment(p: pt, a: tempNodes[edge.u], b: tempNodes[edge.v])
            if bestUnblocked == nil || proj.dist < bestUnblocked!.dist {
                bestUnblocked = (edge, proj.point, proj.dist)
            }
            if isEdgePassable(edge, mode: mode) {
                if bestPassable == nil || proj.dist < bestPassable!.dist {
                    bestPassable = (edge, proj.point, proj.dist)
                }
            }
        }

        guard let bestPassable else { return nil }
        if mode != nil,
           let bestUnblocked,
           !isEdgePassable(bestUnblocked.edge, mode: mode),
           bestPassable.dist > strandedPassableFallbackM {
            return nil
        }
        let chosen = (bestUnblocked != nil && isEdgePassable(bestUnblocked!.edge, mode: mode))
            ? bestUnblocked!
            : bestPassable

        let idx = tempNodes.count
        tempNodes.append(chosen.proj)
        tempAdj.append([])
        let wu = hypot(chosen.proj.x - tempNodes[chosen.edge.u].x, chosen.proj.y - tempNodes[chosen.edge.u].y)
        let wv = hypot(chosen.proj.x - tempNodes[chosen.edge.v].x, chosen.proj.y - tempNodes[chosen.edge.v].y)
        tempAdj[idx].append(TempAdjEntry(to: chosen.edge.u, edgeId: chosen.edge.edgeId, weight: wu))
        tempAdj[idx].append(TempAdjEntry(to: chosen.edge.v, edgeId: chosen.edge.edgeId, weight: wv))
        tempAdj[chosen.edge.u].append(TempAdjEntry(to: idx, edgeId: chosen.edge.edgeId, weight: wu))
        tempAdj[chosen.edge.v].append(TempAdjEntry(to: idx, edgeId: chosen.edge.edgeId, weight: wv))
        return idx
    }

    private static func dijkstraTemp(
        nodes: [MapXY],
        adj: [[TempAdjEntry]],
        edges: [StreetEdge],
        start: Int,
        goal: Int,
        mode: HazardRouteMode?
    ) -> (points: [MapXY], edgeIds: [Int])? {
        let n = nodes.count
        var dist = Array(repeating: Double.infinity, count: n)
        var prevNode = Array(repeating: -1, count: n)
        var prevEdge = Array(repeating: -1, count: n)
        dist[start] = 0
        var heap = MinHeap()
        heap.push(node: start, key: 0)

        while let top = heap.pop() {
            let u = top.node
            if u == goal { break }
            if top.key > dist[u] { continue }
            for entry in adj[u] {
                if !isEdgePassable(edges[entry.edgeId], mode: mode) { continue }
                let alt = top.key + entry.weight
                if alt < dist[entry.to] {
                    dist[entry.to] = alt
                    prevNode[entry.to] = u
                    prevEdge[entry.to] = entry.edgeId
                    heap.push(node: entry.to, key: alt)
                }
            }
        }

        guard dist[goal].isFinite else { return nil }
        var pts: [MapXY] = []
        var eids: [Int] = []
        var cur = goal
        while cur != -1 {
            pts.append(nodes[cur])
            if prevEdge[cur] != -1 { eids.append(prevEdge[cur]) }
            cur = prevNode[cur]
        }
        pts.reverse()
        eids.reverse()
        return (pts, eids)
    }

    private static func dedupePolyline(_ pts: [MapXY]) -> [MapXY] {
        var out: [MapXY] = []
        for pt in pts {
            if let last = out.last {
                if hypot(pt.x - last.x, pt.y - last.y) > 0.3 {
                    out.append(pt)
                }
            } else {
                out.append(pt)
            }
        }
        return out
    }

    static func computeHazardAwareRoute(
        from: MapPlacement,
        to: MapPlacement,
        map: DecodedNeighborhoodMap,
        graph: AttributedStreetGraph,
        mode: HazardRouteMode = .foot
    ) -> HazardAwareRoute? {
        guard let fromAnchor = getPlacementAnchor(from, map: map),
              let toAnchor = getPlacementAnchor(to, map: map) else {
            return nil
        }

        let straightFallback = [fromAnchor, toAnchor]
        guard !graph.nodes.isEmpty else {
            let straightM = polylineLength(straightFallback)
            let rounded = max(10, Int((straightM / 10.0).rounded()) * 10)
            return HazardAwareRoute(
                points: straightFallback,
                rawDistanceM: straightM,
                distanceM: rounded,
                label: mode == .foot ? "\(rounded) m walk" : "\(rounded) m drive",
                labelPos: pointAlongPolyline(straightFallback, distM: straightM * 0.5),
                reachable: false,
                isIsolatedIsland: true,
                detourDeltaM: 0,
                baselineDistanceM: nil,
                avoidedHazardCardIds: [],
                straightLineFallbackPoints: straightFallback
            )
        }

        var baseNodes = graph.nodes
        var baseAdj = graph.adj.map { $0.map { TempAdjEntry(to: $0.to, edgeId: $0.edgeId, weight: $0.weight) } }
        let baseStart = attachTemporaryAnchor(fromAnchor, tempNodes: &baseNodes, tempAdj: &baseAdj, edges: graph.edges, mode: nil)
        let baseGoal = attachTemporaryAnchor(toAnchor, tempNodes: &baseNodes, tempAdj: &baseAdj, edges: graph.edges, mode: nil)
        let baseline = (baseStart != nil && baseGoal != nil)
            ? dijkstraTemp(nodes: baseNodes, adj: baseAdj, edges: graph.edges, start: baseStart!, goal: baseGoal!, mode: nil)
            : nil

        let baselineDistM = baseline.map {
            polylineLength(dedupePolyline([fromAnchor] + $0.points + [toAnchor]))
        }

        var avoidedSet: Set<String> = []
        if let baseline {
            for eid in baseline.edgeIds {
                let edge = graph.edges[eid]
                if !isEdgePassable(edge, mode: mode) {
                    for hid in edge.hazardCardIds { avoidedSet.insert(hid) }
                }
            }
        }

        var filtNodes = graph.nodes
        var filtAdj = graph.adj.map { $0.map { TempAdjEntry(to: $0.to, edgeId: $0.edgeId, weight: $0.weight) } }
        let filtStart = attachTemporaryAnchor(fromAnchor, tempNodes: &filtNodes, tempAdj: &filtAdj, edges: graph.edges, mode: mode)
        let filtGoal = attachTemporaryAnchor(toAnchor, tempNodes: &filtNodes, tempAdj: &filtAdj, edges: graph.edges, mode: mode)
        let filtered = (filtStart != nil && filtGoal != nil)
            ? dijkstraTemp(nodes: filtNodes, adj: filtAdj, edges: graph.edges, start: filtStart!, goal: filtGoal!, mode: mode)
            : nil

        guard let filtered else {
            if avoidedSet.isEmpty {
                for edge in graph.edges where !isEdgePassable(edge, mode: mode) && !edge.hazardCardIds.isEmpty {
                    if distToEdge(toAnchor, edge: edge) <= houseHazardRadiusM ||
                        distToEdge(fromAnchor, edge: edge) <= houseHazardRadiusM {
                        for hid in edge.hazardCardIds { avoidedSet.insert(hid) }
                    }
                }
            }
            let straightM = polylineLength(straightFallback)
            let rounded = max(10, Int((straightM / 10.0).rounded()) * 10)
            return HazardAwareRoute(
                points: straightFallback,
                rawDistanceM: straightM,
                distanceM: rounded,
                label: "Passable detour unavailable",
                labelPos: pointAlongPolyline(straightFallback, distM: straightM * 0.5),
                reachable: false,
                isIsolatedIsland: true,
                detourDeltaM: 0,
                baselineDistanceM: baselineDistM,
                avoidedHazardCardIds: avoidedSet.sorted(),
                straightLineFallbackPoints: straightFallback
            )
        }

        let deduped = dedupePolyline([fromAnchor] + filtered.points + [toAnchor])
        let safePoints = deduped.count >= 2 ? deduped : straightFallback
        let rawDistM = polylineLength(safePoints)
        let distM = max(10, Int((rawDistM / 10.0).rounded()) * 10)
        let detourDeltaM = baselineDistM.map { max(0, rawDistM - $0) } ?? 0

        return HazardAwareRoute(
            points: safePoints,
            rawDistanceM: rawDistM,
            distanceM: distM,
            label: mode == .foot ? "\(distM) m walk" : "\(distM) m drive",
            labelPos: pointAlongPolyline(safePoints, distM: rawDistM * 0.5),
            reachable: true,
            isIsolatedIsland: false,
            detourDeltaM: detourDeltaM,
            baselineDistanceM: baselineDistM,
            avoidedHazardCardIds: avoidedSet.sorted(),
            straightLineFallbackPoints: straightFallback
        )
    }

    /// Places a card on a house building or street polyline in `map` from its normalized street and location hint.
    static func placeCard(_ card: CardDoc, map: DecodedNeighborhoodMap) -> MapPlacement {
        let namedStreets = map.streets.filter { !$0.unnamed && !$0.name.isEmpty }
        let pool = namedStreets.isEmpty ? map.streets : namedStreets

        var matchedStreet: DecodedStreet?
        if let rawStreet = card.street?.trimmingCharacters(in: .whitespacesAndNewlines), !rawStreet.isEmpty {
            let norm = Validator.normalizeStreetName(rawStreet)
            matchedStreet = pool.first { Validator.normalizeStreetName($0.name) == norm }
                ?? Validator.matchStreet(rawStreet, in: pool) { $0.normalizedKey.isEmpty ? $0.name : $0.normalizedKey }
        }
        if matchedStreet == nil, let rawHint = card.locationHint?.trimmingCharacters(in: .whitespacesAndNewlines), !rawHint.isEmpty {
            // Strip leading house number or prepositions before matching street phrase.
            let stripped = rawHint
                .replacingOccurrences(of: #"^(?:at|on|along)\s+(?:the\s+)?"#, with: "", options: [.regularExpression, .caseInsensitive])
                .replacingOccurrences(of: #"^\d{1,6}[A-Za-z]?\s+"#, with: "", options: .regularExpression)
            matchedStreet = Validator.matchStreet(stripped, in: pool) { $0.normalizedKey.isEmpty ? $0.name : $0.normalizedKey }
                ?? Validator.matchStreet(rawHint, in: pool) { $0.normalizedKey.isEmpty ? $0.name : $0.normalizedKey }
        }
        guard let street = matchedStreet else { return .unplaced }

        if let hint = card.locationHint {
            let leadingDigits = hint.trimmingCharacters(in: .whitespacesAndNewlines)
                .prefix(while: { $0.isNumber })
            if let num = Int(leadingDigits),
               let building = map.buildings.first(where: { $0.streetId == street.id && $0.houseNumber == num }) {
                return .house(buildingId: building.id, precision: .address)
            }
        }

        let spanLen = street.totalLengthM
        return .street(streetId: street.id, from: spanLen * 0.3, to: spanLen * 0.7)
    }
}
