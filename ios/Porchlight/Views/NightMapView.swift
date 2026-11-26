import SwiftUI

struct NightMapView: View {
    let map: DecodedNeighborhoodMap
    let placedCards: [PlacedHazardCard]
    let hazardGraph: AttributedStreetGraph?
    let topology: TopologyAnalysis?
    var walkingTour: OrienteeringResult? = nil
    var focusedIsland: IsolatedIsland? = nil
    var selectedCardId: String? = nil
    var hideKey: Bool = false
    var mapHeight: CGFloat = 240
    var onSelectCard: ((CardDoc) -> Void)? = nil

    @State private var keyOpen = false
    @State private var geometryCache: CachedMapGeometry?

    private struct LitHouseGroup {
        let building: DecodedBuilding
        let topCard: CardDoc
        let count: Int
    }

    private struct StreetPlacementMarker {
        let card: CardDoc
        let segmentPath: Path
        let anchor: MapXY
    }

    private struct HazardSegment {
        let edge: StreetEdge
        let blockage: CardHazardBlockage
        let card: CardDoc?
    }

    private struct IslandTag {
        let id: Int
        let text: String
        let worldPt: MapXY
    }

    private struct StreetLabelInfo {
        let streetId: String
        let name: String
        let worldPt: MapXY
        let angleRadians: CGFloat
        let priority: Int
    }

    private struct HazardLabelInfo {
        let key: String
        let text: String
        let worldPt: MapXY
        let isUrgent: Bool
        let priority: Int
    }

    private enum RenderedLabelKind {
        case island(String)
        case hazard(text: String, isUrgent: Bool)
        case street(name: String, angleRadians: CGFloat)
        case stackCount(String)
    }

    private struct CachedMapGeometry {
        let majorRoadsPath: Path
        let minorRoadsPath: Path
        let regularBuildingsPath: Path
        let islandBuildingsPath: Path
        let worldBounds: CGRect
        let litHouses: [LitHouseGroup]
        let streetMarkers: [StreetPlacementMarker]
        let hazardSegments: [HazardSegment]
        let islandTags: [IslandTag]
        let hazardLabels: [HazardLabelInfo]
        let streetLabels: [StreetLabelInfo]
        let cardById: [String: CardDoc]
    }

    private var cacheSignature: String {
        "\(map.streets.count)|\(map.buildings.count)|\(placedCards.count)|\(selectedCardId ?? "")|\(focusedIsland?.componentId ?? -1)"
    }

    var body: some View {
        ZStack(alignment: .bottomLeading) {
            GeometryReader { proxy in
                Canvas { context, size in
                    guard let cache = geometryCache ?? buildGeometryCache() else { return }
                    let viewRect = computeViewRect(cache: cache)
                    let transform = computeTransform(from: viewRect, to: size)
                    let scale = max(0.001, min(size.width / viewRect.width, size.height / viewRect.height))

                    // 1. Roads (faded background roads so porches & hazards pop)
                    context.stroke(
                        cache.minorRoadsPath.applying(transform),
                        with: .color(PorchlightColor.mapRoad.opacity(0.45)),
                        style: StrokeStyle(lineWidth: 3.5, lineCap: .round, lineJoin: .round)
                    )
                    context.stroke(
                        cache.majorRoadsPath.applying(transform),
                        with: .color(PorchlightColor.mapRoad.opacity(0.72)),
                        style: StrokeStyle(lineWidth: 6.5, lineCap: .round, lineJoin: .round)
                    )

                    // 2. Unlit regular (faded) & cut-off island buildings
                    let regularScreen = cache.regularBuildingsPath.applying(transform)
                    context.fill(regularScreen, with: .color(PorchlightColor.mapHouse.opacity(0.42)))
                    context.stroke(regularScreen, with: .color(PorchlightColor.mapHouseEdge.opacity(0.35)), lineWidth: 0.75)

                    if !cache.islandBuildingsPath.isEmpty {
                        let islandScreen = cache.islandBuildingsPath.applying(transform)
                        context.fill(islandScreen, with: .color(PorchlightColor.mapHazard.opacity(0.35)))
                        context.stroke(islandScreen, with: .color(PorchlightColor.mapHazard.opacity(0.75)), lineWidth: 1.0)
                    }

                    // 3. Ordnance Survey hazard strokes
                    for haz in cache.hazardSegments where haz.edge.polyline.count >= 2 {
                        let p1 = CGPoint(x: haz.edge.polyline[0].x, y: haz.edge.polyline[0].y).applying(transform)
                        let p2 = CGPoint(x: haz.edge.polyline[1].x, y: haz.edge.polyline[1].y).applying(transform)
                        let dx = p2.x - p1.x
                        let dy = p2.y - p1.y
                        let segLen = max(1, hypot(dx, dy))
                        let nx = -dy / segLen
                        let ny = dx / segLen

                        switch haz.blockage {
                        case .impassableAll:
                            var dashPath = Path()
                            dashPath.move(to: p1)
                            dashPath.addLine(to: p2)
                            context.stroke(
                                dashPath,
                                with: .color(PorchlightColor.mapHazard),
                                style: StrokeStyle(lineWidth: 3.5, dash: [6, 5])
                            )
                            var cuts = Path()
                            cuts.move(to: CGPoint(x: p1.x - nx * 5, y: p1.y - ny * 5))
                            cuts.addLine(to: CGPoint(x: p1.x + nx * 5, y: p1.y + ny * 5))
                            cuts.move(to: CGPoint(x: p2.x - nx * 5, y: p2.y - ny * 5))
                            cuts.addLine(to: CGPoint(x: p2.x + nx * 5, y: p2.y + ny * 5))
                            context.stroke(cuts, with: .color(PorchlightColor.mapHazard), style: StrokeStyle(lineWidth: 2.2, lineCap: .round))

                        case .liveWireAvoid:
                            var band = Path()
                            band.move(to: CGPoint(x: p1.x + nx * 7, y: p1.y + ny * 7))
                            band.addLine(to: CGPoint(x: p2.x + nx * 7, y: p2.y + ny * 7))
                            band.addLine(to: CGPoint(x: p2.x - nx * 7, y: p2.y - ny * 7))
                            band.addLine(to: CGPoint(x: p1.x - nx * 7, y: p1.y - ny * 7))
                            band.closeSubpath()
                            context.fill(band, with: .color(PorchlightColor.mapHazard.opacity(0.28)))

                            var zig = Path()
                            zig.move(to: p1)
                            let steps = max(4, min(10, Int(segLen / 6)))
                            for k in 1..<steps {
                                let t = CGFloat(k) / CGFloat(steps)
                                let sign: CGFloat = k % 2 == 1 ? 1 : -1
                                zig.addLine(to: CGPoint(
                                    x: p1.x + dx * t + nx * 4.5 * sign,
                                    y: p1.y + dy * t + ny * 4.5 * sign
                                ))
                            }
                            zig.addLine(to: p2)
                            context.stroke(zig, with: .color(PorchlightColor.mapHazard), style: StrokeStyle(lineWidth: 1.8, lineJoin: .round))

                        case .vehicleOnly:
                            var footPath = Path()
                            footPath.move(to: p1)
                            footPath.addLine(to: p2)
                            context.stroke(
                                footPath,
                                with: .color(PorchlightColor.mapFoot),
                                style: StrokeStyle(lineWidth: 1.6, lineCap: .round, dash: [1, 4])
                            )
                        }
                    }

                    // 5. Lit houses (min 13pt flat footprint + critical double perimeter, zero glow)
                    var labelObstacles: [CGRect] = []
                    for group in cache.litHouses {
                        var worldPoly = Path()
                        if let first = group.building.ring.first {
                            worldPoly.move(to: CGPoint(x: first.x, y: first.y))
                            for pt in group.building.ring.dropFirst() {
                                worldPoly.addLine(to: CGPoint(x: pt.x, y: pt.y))
                            }
                            worldPoly.closeSubpath()
                        }
                        let screenPoly = worldPoly.applying(transform)
                        let polyRect = screenPoly.boundingRect
                        let card = group.topCard
                        let isCritical = card.status != .resolved && card.kind == .need && card.urgency == .critical
                        let isSelected = card.id == selectedCardId
                        let fillColor: Color = {
                            if card.status == .resolved { return PorchlightColor.mapHouse }
                            if card.kind == .offer || card.kind == .info { return PorchlightColor.night }
                            if card.urgency == .critical { return PorchlightColor.mapHazard }
                            return card.aiSource == .onDevice ? PorchlightColor.lampEdge : PorchlightColor.cloudInk
                        }()
                        let strokeColor: Color = {
                            if card.status == .resolved { return PorchlightColor.mapLabel }
                            if card.kind == .offer { return PorchlightColor.mapOffer }
                            if card.kind == .info { return PorchlightColor.mapText2 }
                            return PorchlightColor.night
                        }()

                        if isCritical || isSelected {
                            context.stroke(
                                screenPoly,
                                with: .color(PorchlightColor.mapText),
                                style: StrokeStyle(lineWidth: isSelected ? 4 : 3.2, lineJoin: .round)
                            )
                        }
                        context.fill(screenPoly, with: .color(fillColor))
                        context.stroke(
                            screenPoly,
                            with: .color(isCritical ? PorchlightColor.night : strokeColor),
                            style: StrokeStyle(lineWidth: 1.5, lineJoin: .round)
                        )

                        let centerPt = CGPoint(x: group.building.centroid.x, y: group.building.centroid.y).applying(transform)
                        let minSide: CGFloat = isSelected ? 15 : 13
                        if min(polyRect.width, polyRect.height) < 13 {
                            let sqRect = CGRect(x: centerPt.x - minSide * 0.5, y: centerPt.y - minSide * 0.5, width: minSide, height: minSide)
                            let sq = Path(roundedRect: sqRect, cornerRadius: 2)
                            if isCritical || isSelected {
                                context.stroke(
                                    Path(roundedRect: sqRect.insetBy(dx: -1.8, dy: -1.8), cornerRadius: 2.5),
                                    with: .color(PorchlightColor.mapText),
                                    lineWidth: isSelected ? 2 : 1.5
                                )
                            }
                            context.fill(sq, with: .color(fillColor))
                            context.stroke(sq, with: .color(isCritical ? PorchlightColor.night : strokeColor), lineWidth: 1.5)
                            labelObstacles.append(sqRect)
                        } else {
                            labelObstacles.append(polyRect)
                        }
                    }

                    // 5b. Street-only placements (flat solid porch marker + street line)
                    for marker in cache.streetMarkers {
                        let card = marker.card
                        let isCritical = card.status != .resolved && card.kind == .need && card.urgency == .critical
                        let isSelected = card.id == selectedCardId
                        let strokeAccent: Color = {
                            if card.status == .resolved { return PorchlightColor.mapLabel }
                            if card.kind == .offer { return PorchlightColor.mapOffer }
                            if card.kind == .info { return PorchlightColor.mapText2 }
                            if card.urgency == .critical { return PorchlightColor.mapHazard }
                            return card.aiSource == .onDevice ? PorchlightColor.lampEdge : PorchlightColor.cloudInk
                        }()
                        let fillColor: Color = {
                            if card.status == .resolved { return PorchlightColor.mapHouse }
                            if card.kind == .offer || card.kind == .info { return PorchlightColor.night }
                            return strokeAccent
                        }()
                        context.stroke(
                            marker.segmentPath.applying(transform),
                            with: .color(strokeAccent),
                            style: StrokeStyle(lineWidth: isSelected ? 3.5 : 2.5, lineCap: .round, lineJoin: .round)
                        )
                        let pt = CGPoint(x: marker.anchor.x, y: marker.anchor.y).applying(transform)
                        let side: CGFloat = isSelected ? 14 : 12
                        let sqRect = CGRect(x: pt.x - side * 0.5, y: pt.y - side * 0.5, width: side, height: side)
                        let sq = Path(roundedRect: sqRect, cornerRadius: 2)
                        if isCritical || isSelected {
                            let outerRect = sqRect.insetBy(dx: -1.8, dy: -1.8)
                            context.stroke(
                                Path(roundedRect: outerRect, cornerRadius: 2.5),
                                with: .color(PorchlightColor.mapText),
                                style: StrokeStyle(lineWidth: isSelected ? 2 : 1.5)
                            )
                        }
                        context.fill(sq, with: .color(fillColor))
                        context.stroke(
                            sq,
                            with: .color(isCritical ? PorchlightColor.night : (card.kind == .offer || card.kind == .info ? strokeAccent : PorchlightColor.night)),
                            lineWidth: 1.5
                        )
                        labelObstacles.append(sqRect)
                    }

                    // 5c. Unified screen-space collision-free labels (>= 12pt)
                    if !hideKey {
                        labelObstacles.append(CGRect(x: 0, y: max(0, size.height - 66), width: 196, height: 66))
                    }
                    var labelCandidates: [MapLabelCandidate<RenderedLabelKind>] = []

                    for tag in cache.islandTags {
                        if let focusedId = focusedIsland?.componentId, tag.id != focusedId { continue }
                        let screenPt = CGPoint(x: tag.worldPt.x, y: tag.worldPt.y).applying(transform)
                        let resolved = context.resolve(
                            Text(tag.text)
                                .font(PorchlightFont.sans(12.5, weight: .bold).monospacedDigit())
                                .foregroundStyle(PorchlightColor.mapHazard)
                        )
                        let textSize = resolved.measure(in: CGSize(width: 240, height: 36))
                        let boxW = textSize.width + 12
                        let boxH = textSize.height + 6
                        labelCandidates.append(MapLabelCandidate(
                            id: "isl-\(tag.id)",
                            kind: .island,
                            priority: 400,
                            rect: CGRect(x: screenPt.x - boxW * 0.5, y: screenPt.y - boxH, width: boxW, height: boxH),
                            offsets: [CGSize(width: 0, height: -20), CGSize(width: 0, height: 22), CGSize(width: 34, height: 0), CGSize(width: -34, height: 0)],
                            value: .island(tag.text)
                        ))
                    }

                    for haz in cache.hazardLabels {
                        let screenPt = CGPoint(x: haz.worldPt.x, y: haz.worldPt.y).applying(transform)
                        let resolved = context.resolve(
                            Text(haz.text)
                                .font(PorchlightFont.sans(12, weight: .bold))
                                .foregroundStyle(haz.isUrgent ? PorchlightColor.mapHazard : PorchlightColor.mapText)
                        )
                        let textSize = resolved.measure(in: CGSize(width: 200, height: 32))
                        let boxW = textSize.width + 10
                        let boxH = textSize.height + 4
                        labelCandidates.append(MapLabelCandidate(
                            id: "haz-\(haz.key)",
                            kind: .hazard,
                            priority: haz.priority,
                            rect: CGRect(x: screenPt.x - boxW * 0.5, y: screenPt.y - boxH - 6, width: boxW, height: boxH),
                            offsets: [CGSize(width: 0, height: 18), CGSize(width: 30, height: 0), CGSize(width: -30, height: 0)],
                            value: .hazard(text: haz.text, isUrgent: haz.isUrgent)
                        ))
                    }

                    for st in cache.streetLabels {
                        let screenPt = CGPoint(x: st.worldPt.x, y: st.worldPt.y).applying(transform)
                        let resolved = context.resolve(
                            Text(st.name)
                                .font(PorchlightFont.sans(12, weight: .semibold))
                                .foregroundStyle(PorchlightColor.mapText)
                        )
                        let textSize = resolved.measure(in: CGSize(width: 240, height: 32))
                        let c = abs(cos(st.angleRadians))
                        let s = abs(sin(st.angleRadians))
                        let bw = textSize.width * c + textSize.height * s + 6
                        let bh = textSize.width * s + textSize.height * c + 4
                        labelCandidates.append(MapLabelCandidate(
                            id: "st-\(st.streetId)",
                            kind: .street,
                            priority: st.priority,
                            rect: CGRect(x: screenPt.x - bw * 0.5, y: screenPt.y - bh * 0.5, width: bw, height: bh),
                            offsets: [CGSize(width: 0, height: -16), CGSize(width: 0, height: 16)],
                            value: .street(name: st.name, angleRadians: st.angleRadians)
                        ))
                    }

                    for group in cache.litHouses where group.count > 1 {
                        let countText = "×\(group.count)"
                        let pt = CGPoint(x: group.building.centroid.x, y: group.building.centroid.y).applying(transform)
                        let resolved = context.resolve(
                            Text(countText)
                                .font(PorchlightFont.sans(12, weight: .bold).monospacedDigit())
                                .foregroundStyle(PorchlightColor.mapText)
                        )
                        let sz = resolved.measure(in: CGSize(width: 60, height: 24))
                        labelCandidates.append(MapLabelCandidate(
                            id: "cnt-\(group.building.id)",
                            kind: .houseCount,
                            priority: 120,
                            rect: CGRect(x: pt.x + 10, y: pt.y - sz.height * 0.5, width: sz.width + 4, height: sz.height),
                            offsets: [CGSize(width: -sz.width - 22, height: 0), CGSize(width: 0, height: -16), CGSize(width: 0, height: 16)],
                            value: .stackCount(countText)
                        ))
                    }

                    let placement = MapLabelLayout.place(
                        candidates: labelCandidates,
                        obstacles: labelObstacles,
                        viewport: size,
                        margin: 6
                    )

                    for placed in placement.placed {
                        switch placed.value {
                        case let .island(textStr):
                            let resolved = context.resolve(
                                Text(textStr)
                                    .font(PorchlightFont.sans(12.5, weight: .bold).monospacedDigit())
                                    .foregroundStyle(PorchlightColor.mapHazard)
                            )
                            context.fill(Path(roundedRect: placed.rect, cornerRadius: 3), with: .color(PorchlightColor.night.opacity(0.94)))
                            context.draw(resolved, at: CGPoint(x: placed.rect.midX, y: placed.rect.midY), anchor: .center)

                        case let .hazard(textStr, isUrgent):
                            let resolved = context.resolve(
                                Text(textStr)
                                    .font(PorchlightFont.sans(12, weight: .bold))
                                    .foregroundStyle(isUrgent ? PorchlightColor.mapHazard : PorchlightColor.mapText)
                            )
                            context.fill(Path(roundedRect: placed.rect, cornerRadius: 3), with: .color(PorchlightColor.night.opacity(0.92)))
                            context.draw(resolved, at: CGPoint(x: placed.rect.midX, y: placed.rect.midY), anchor: .center)

                        case let .street(name, angleRad):
                            let resolved = context.resolve(
                                Text(name)
                                    .font(PorchlightFont.sans(12, weight: .semibold))
                                    .foregroundStyle(Color(red: 0.85, green: 0.88, blue: 0.91))
                            )
                            var ctx = context
                            ctx.translateBy(x: placed.rect.midX, y: placed.rect.midY)
                            ctx.rotate(by: Angle(radians: Double(angleRad)))
                            let sz = resolved.measure(in: CGSize(width: 240, height: 32))
                            let backRect = CGRect(x: -sz.width * 0.5 - 3, y: -sz.height * 0.5 - 1, width: sz.width + 6, height: sz.height + 2)
                            ctx.fill(Path(roundedRect: backRect, cornerRadius: 2), with: .color(PorchlightColor.night.opacity(0.72)))
                            ctx.draw(resolved, at: .zero, anchor: .center)

                        case let .stackCount(countStr):
                            let resolved = context.resolve(
                                Text(countStr)
                                    .font(PorchlightFont.sans(12, weight: .bold).monospacedDigit())
                                    .foregroundStyle(PorchlightColor.mapText)
                            )
                            context.fill(Path(roundedRect: placed.rect, cornerRadius: 2), with: .color(PorchlightColor.night.opacity(0.85)))
                            context.draw(resolved, at: CGPoint(x: placed.rect.midX, y: placed.rect.midY), anchor: .center)
                        }
                    }

                    // 6. Walking round Vignelli overlay (route polyline + 18x18 paper stop squares)
                    if let tour = walkingTour, tour.polylinePoints.count >= 2 {
                        var tourPath = Path()
                        tourPath.move(to: CGPoint(x: tour.polylinePoints[0].x, y: tour.polylinePoints[0].y))
                        for pt in tour.polylinePoints.dropFirst() {
                            tourPath.addLine(to: CGPoint(x: pt.x, y: pt.y))
                        }
                        context.stroke(
                            tourPath.applying(transform),
                            with: .color(PorchlightColor.mapRound),
                            style: StrokeStyle(lineWidth: 2, lineCap: .round, dash: [5, 4])
                        )
                        if let nodes = hazardGraph?.nodes {
                            for (idx, stop) in tour.stops.enumerated() where stop.nodeIdx < nodes.count {
                                let nodePt = nodes[stop.nodeIdx]
                                let center = CGPoint(x: nodePt.x, y: nodePt.y).applying(transform)
                                let rect = CGRect(x: center.x - 9, y: center.y - 9, width: 18, height: 18)
                                let sq = Path(roundedRect: rect, cornerRadius: 2.5)
                                context.fill(sq, with: .color(PorchlightColor.paper))
                                context.stroke(sq, with: .color(PorchlightColor.night), lineWidth: 1.5)
                                let label = Text("\(idx + 1)")
                                    .font(PorchlightFont.sans(10.5, weight: .bold).monospacedDigit())
                                    .foregroundStyle(PorchlightColor.ink)
                                context.draw(label, at: center, anchor: .center)
                            }
                        }
                    }
                    _ = scale
                }
                .contentShape(Rectangle())
                .gesture(
                    SpatialTapGesture()
                        .onEnded { value in
                            handleTap(at: value.location, canvasSize: proxy.size)
                        }
                )
            }
            .frame(height: mapHeight)
            .background(PorchlightColor.night)
            .clipped()
            .onAppear {
                geometryCache = buildGeometryCache()
            }
            .onChange(of: cacheSignature) { _, _ in
                geometryCache = buildGeometryCache()
            }

            if !hideKey {
                keyAndAttributionOverlay
                    .padding(.leading, 16)
                    .padding(.bottom, 8)
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Neighborhood night map showing lit homes, hazards, and streets")
    }

    private var keyAndAttributionOverlay: some View {
        VStack(alignment: .leading, spacing: 6) {
            if keyOpen {
                keyCard
            }
            Button {
                keyOpen.toggle()
            } label: {
                Text("Key")
                    .font(PorchlightFont.sans(13, weight: .semibold, relativeTo: .caption))
                    .foregroundStyle(PorchlightColor.mapText)
                    .padding(.horizontal, 14)
                    .frame(minWidth: 56, minHeight: 44)
                    .background(PorchlightColor.night, in: .rect(cornerRadius: 10))
                    .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(PorchlightColor.mapHouseEdge, lineWidth: 1))
            }
            .buttonStyle(.plain)
            .accessibilityLabel(keyOpen ? "Hide map key" : "Show map key")

            Text(map.attribution)
                .font(PorchlightFont.sans(9.5, relativeTo: .caption2))
                .foregroundStyle(PorchlightColor.mapText2)
                .padding(.horizontal, 4)
                .padding(.vertical, 1)
                .background(PorchlightColor.night.opacity(0.86))
        }
    }

    private var keyCard: some View {
        let rows: [(String, Color, Bool)] = [
            ("Asking for help", PorchlightColor.lampEdge, false),
            ("Needs help now", PorchlightColor.mapHazard, true),
            ("Can share", PorchlightColor.mapOffer, false),
            ("Road closed", PorchlightColor.mapHazard, false),
            ("Keep clear (wire)", PorchlightColor.mapHazard, false),
            ("Foot only", PorchlightColor.mapFoot, false),
            ("Cut off area", PorchlightColor.mapHazard, false),
            ("Walking stop", PorchlightColor.paper, false),
        ]
        return VStack(alignment: .leading, spacing: 6) {
            LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], alignment: .leading, spacing: 6) {
                ForEach(rows, id: \.0) { label, swatchColor, isDoubleBorder in
                    HStack(spacing: 6) {
                        RoundedRectangle(cornerRadius: 2)
                            .fill(label == "Can share" ? PorchlightColor.night : swatchColor)
                            .frame(width: 12, height: 10)
                            .overlay(
                                RoundedRectangle(cornerRadius: 2)
                                    .strokeBorder(isDoubleBorder ? PorchlightColor.mapText : swatchColor, lineWidth: isDoubleBorder ? 1.5 : 1)
                            )
                        Text(label)
                            .font(PorchlightFont.sans(11.5, relativeTo: .caption))
                            .foregroundStyle(PorchlightColor.mapText)
                            .lineLimit(1)
                    }
                }
            }
            if map.buildings.isEmpty {
                Text("Streets-only map (no building footprints here)")
                    .font(PorchlightFont.sans(11, relativeTo: .caption))
                    .foregroundStyle(PorchlightColor.mapText2)
            }
        }
        .padding(10)
        .frame(maxWidth: 320)
        .background(PorchlightColor.night, in: .rect(cornerRadius: 12))
        .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(PorchlightColor.mapHouseEdge, lineWidth: 1))
    }

    private func handleTap(at pt: CGPoint, canvasSize: CGSize) {
        guard let onSelectCard, let cache = geometryCache ?? buildGeometryCache() else { return }
        let viewRect = computeViewRect(cache: cache)
        let transform = computeTransform(from: viewRect, to: canvasSize)

        var bestCard: CardDoc?
        var bestDist: CGFloat = 44
        for group in cache.litHouses {
            let screenPt = CGPoint(x: group.building.centroid.x, y: group.building.centroid.y).applying(transform)
            let d = hypot(screenPt.x - pt.x, screenPt.y - pt.y)
            if d <= 28 && d < bestDist {
                bestDist = d
                bestCard = group.topCard
            }
        }
        for marker in cache.streetMarkers {
            let screenPt = CGPoint(x: marker.anchor.x, y: marker.anchor.y).applying(transform)
            let d = hypot(screenPt.x - pt.x, screenPt.y - pt.y)
            if d <= 28 && d < bestDist {
                bestDist = d
                bestCard = marker.card
            }
        }
        for haz in cache.hazardSegments {
            guard let hCard = haz.card else { continue }
            let screenPt = CGPoint(x: haz.edge.midpoint.x, y: haz.edge.midpoint.y).applying(transform)
            let d = hypot(screenPt.x - pt.x, screenPt.y - pt.y)
            if d <= 28 && d < bestDist {
                bestDist = d
                bestCard = hCard
            }
        }
        if let bestCard {
            onSelectCard(bestCard)
        }
    }

    private func buildGeometryCache() -> CachedMapGeometry? {
        var major = Path()
        var minor = Path()
        for street in map.streets {
            let isMajor = street.roadClass == "primary" || street.roadClass == "secondary"
            for line in street.polylines where line.count >= 2 {
                var target = Path()
                target.move(to: CGPoint(x: line[0].x, y: line[0].y))
                for pt in line.dropFirst() {
                    target.addLine(to: CGPoint(x: pt.x, y: pt.y))
                }
                if isMajor {
                    major.addPath(target)
                } else {
                    minor.addPath(target)
                }
            }
        }

        var cardsByBuilding: [String: [CardDoc]] = [:]
        var rawStreetItems: [(card: CardDoc, streetId: String, from: Double, to: Double)] = []
        var cardById: [String: CardDoc] = [:]
        for item in placedCards {
            cardById[item.card.id] = item.card
            switch item.placement {
            case let .house(buildingId, _):
                cardsByBuilding[buildingId, default: []].append(item.card)
            case let .street(streetId, from, to):
                rawStreetItems.append((item.card, streetId, from, to))
            case .unplaced:
                break
            }
        }

        let litBuildingIds = Set(cardsByBuilding.keys)
        var litHouses: [LitHouseGroup] = []
        var minX = Double.infinity
        var minY = Double.infinity
        var maxX = -Double.infinity
        var maxY = -Double.infinity

        let islandCompIds = Set(topology?.isolatedIslands.map(\.componentId) ?? [])
        let compByNode = topology?.componentByNode ?? []
        let nodes = hazardGraph?.nodes ?? []
        let canClassify = !islandCompIds.isEmpty && !nodes.isEmpty && compByNode.count == nodes.count

        var regularBuildings = Path()
        var islandBuildings = Path()
        var boundsByComp: [Int: CGRect] = [:]

        for b in map.buildings {
            var bPath = Path()
            if let first = b.ring.first {
                bPath.move(to: CGPoint(x: first.x, y: first.y))
                for pt in b.ring.dropFirst() {
                    bPath.addLine(to: CGPoint(x: pt.x, y: pt.y))
                }
                bPath.closeSubpath()
            }

            var compId = -1
            if canClassify, let snapped = HazardGraph.findNearestGraphNode(b.centroid, nodes: nodes, maxDistM: 60) {
                compId = compByNode[snapped]
            }
            let inIsland = compId >= 0 && islandCompIds.contains(compId)
            if inIsland {
                let existing = boundsByComp[compId] ?? CGRect(x: b.centroid.x, y: b.centroid.y, width: 1, height: 1)
                boundsByComp[compId] = existing.union(CGRect(x: b.centroid.x, y: b.centroid.y, width: 1, height: 1))
            }

            if let groupCards = cardsByBuilding[b.id], let top = DisplayHelpers.sortCards(groupCards).first {
                litHouses.append(LitHouseGroup(building: b, topCard: top, count: groupCards.count))
                minX = min(minX, b.centroid.x)
                minY = min(minY, b.centroid.y)
                maxX = max(maxX, b.centroid.x)
                maxY = max(maxY, b.centroid.y)
            } else if inIsland {
                islandBuildings.addPath(bPath)
            } else {
                regularBuildings.addPath(bPath)
            }
        }

        let hasBuildings = !map.buildings.isEmpty
        let islandTags: [IslandTag] = (topology?.isolatedIslands ?? [])
            .filter { !hasBuildings || $0.buildingCount > 0 }
            .compactMap { isl in
            if let box = boundsByComp[isl.componentId] {
                return IslandTag(
                    id: isl.componentId,
                    text: "Cut off · \(isl.buildingCount) \(isl.buildingCount == 1 ? "home" : "homes")",
                    worldPt: MapXY(x: Double(box.midX), y: Double(box.minY - 6))
                )
            } else if let mid = isl.nearestSeveredEdgeMidpoint {
                return IslandTag(
                    id: isl.componentId,
                    text: "Cut off · \(isl.buildingCount) \(isl.buildingCount == 1 ? "home" : "homes")",
                    worldPt: mid
                )
            }
            return nil
        }

        var hazardSegments: [HazardSegment] = []
        var hazardLabels: [HazardLabelInfo] = []
        var seenHazLabelKeys = Set<String>()
        if let graph = hazardGraph {
            for edge in graph.edges where !edge.passableFoot || !edge.passableVehicle {
                var blockage: CardHazardBlockage = edge.passableFoot ? .vehicleOnly : .impassableAll
                var primaryCard: CardDoc?
                for cid in edge.hazardCardIds {
                    guard let c = cardById[cid] else { continue }
                    if primaryCard == nil { primaryCard = c }
                    if c.hazard?.blockage == .liveWireAvoid {
                        blockage = .liveWireAvoid
                        primaryCard = c
                        break
                    } else if c.hazard?.blockage == .impassableAll {
                        blockage = .impassableAll
                        primaryCard = c
                    }
                }
                hazardSegments.append(HazardSegment(edge: edge, blockage: blockage, card: primaryCard))
                minX = min(minX, edge.midpoint.x)
                minY = min(minY, edge.midpoint.y)
                maxX = max(maxX, edge.midpoint.x)
                maxY = max(maxY, edge.midpoint.y)

                let dedupeKey = primaryCard.map { "card:\($0.id)" } ?? "\(edge.streetName):\(blockage.rawValue)"
                if seenHazLabelKeys.insert(dedupeKey).inserted {
                    let text: String = switch blockage {
                    case .liveWireAvoid: "Keep clear"
                    case .impassableAll: "Road closed"
                    case .vehicleOnly: "Foot only"
                    }
                    hazardLabels.append(HazardLabelInfo(
                        key: dedupeKey,
                        text: text,
                        worldPt: edge.midpoint,
                        isUrgent: blockage != .vehicleOnly,
                        priority: blockage == .vehicleOnly ? 280 : 320
                    ))
                }
            }
        }

        var countByStreet: [String: Int] = [:]
        for item in rawStreetItems {
            countByStreet[item.streetId, default: 0] += 1
        }
        var seenByStreet: [String: Int] = [:]
        var streetMarkers: [StreetPlacementMarker] = []
        var activeStreetIds = Set<String>()
        for item in rawStreetItems {
            activeStreetIds.insert(item.streetId)
            guard let street = map.streetById[item.streetId] else { continue }
            var segPath = Path()
            for line in street.polylines where line.count >= 2 {
                segPath.move(to: CGPoint(x: line[0].x, y: line[0].y))
                for pt in line.dropFirst() {
                    segPath.addLine(to: CGPoint(x: pt.x, y: pt.y))
                }
            }
            let totalOnStreet = countByStreet[item.streetId] ?? 1
            let idxOnStreet = seenByStreet[item.streetId, default: 0]
            seenByStreet[item.streetId] = idxOnStreet + 1
            let frac = totalOnStreet <= 1 ? 0.5 : Double(idxOnStreet + 1) / Double(totalOnStreet + 1)
            let posM = item.from + (item.to - item.from) * frac
            let anchor = HazardGraph.pointAlongStreet(street, posM: posM)
            streetMarkers.append(StreetPlacementMarker(card: item.card, segmentPath: segPath, anchor: anchor))
            minX = min(minX, anchor.x)
            minY = min(minY, anchor.y)
            maxX = max(maxX, anchor.x)
            maxY = max(maxY, anchor.y)
        }

        for isl in islandTags {
            minX = min(minX, isl.worldPt.x)
            minY = min(minY, isl.worldPt.y)
            maxX = max(maxX, isl.worldPt.x)
            maxY = max(maxY, isl.worldPt.y)
        }

        if !minX.isFinite || !maxX.isFinite {
            minX = max(-750, map.bounds.minX)
            minY = max(-750, map.bounds.minY)
            maxX = min(750, map.bounds.maxX)
            maxY = min(750, map.bounds.maxY)
        }
        let span = max(maxX - minX, maxY - minY, 60)
        let pad = max(24.0, min(42.0, span * 0.12))
        let worldBounds = CGRect(
            x: minX - pad,
            y: minY - pad,
            width: max(140, (maxX - minX) + pad * 2),
            height: max(140, (maxY - minY) + pad * 2)
        )

        var streetLabels: [StreetLabelInfo] = []
        for street in map.streets {
            let trimmedName = street.name.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !trimmedName.isEmpty else { continue }
            var bestPoly: [MapXY] = []
            var bestLen: Double = 0
            for poly in street.polylines where poly.count >= 2 {
                var len: Double = 0
                for idx in 1..<poly.count {
                    len += hypot(poly[idx].x - poly[idx - 1].x, poly[idx].y - poly[idx - 1].y)
                }
                if len > bestLen {
                    bestLen = len
                    bestPoly = poly
                }
            }
            guard bestLen >= 45, bestPoly.count >= 2 else { continue }
            let midIdx = bestPoly.count / 2
            let p1 = bestPoly[max(0, midIdx - 1)]
            let p2 = bestPoly[min(bestPoly.count - 1, midIdx)]
            let mid = MapXY(x: (p1.x + p2.x) * 0.5, y: (p1.y + p2.y) * 0.5)
            var angle = CGFloat(atan2(p2.y - p1.y, p2.x - p1.x))
            if angle > .pi * 0.5 { angle -= .pi }
            if angle < -.pi * 0.5 { angle += .pi }
            let isMajor = street.roadClass == "primary" || street.roadClass == "secondary"
            let priority = activeStreetIds.contains(street.id) ? 220 : (isMajor ? 200 : 185)
            streetLabels.append(StreetLabelInfo(
                streetId: street.id,
                name: trimmedName,
                worldPt: mid,
                angleRadians: angle,
                priority: priority
            ))
        }

        return CachedMapGeometry(
            majorRoadsPath: major,
            minorRoadsPath: minor,
            regularBuildingsPath: regularBuildings,
            islandBuildingsPath: islandBuildings,
            worldBounds: worldBounds,
            litHouses: litHouses,
            streetMarkers: streetMarkers,
            hazardSegments: hazardSegments,
            islandTags: islandTags,
            hazardLabels: hazardLabels,
            streetLabels: streetLabels,
            cardById: cardById
        )
    }

    private func computeViewRect(cache: CachedMapGeometry) -> CGRect {
        if let focused = focusedIsland,
           let nodes = hazardGraph?.nodes,
           let compByNode = topology?.componentByNode {
            var minX = Double.infinity
            var minY = Double.infinity
            var maxX = -Double.infinity
            var maxY = -Double.infinity
            for (idx, pt) in nodes.enumerated() where compByNode.indices.contains(idx) && compByNode[idx] == focused.componentId {
                minX = min(minX, pt.x)
                minY = min(minY, pt.y)
                maxX = max(maxX, pt.x)
                maxY = max(maxY, pt.y)
            }
            if let mid = focused.nearestSeveredEdgeMidpoint {
                minX = min(minX, mid.x)
                minY = min(minY, mid.y)
                maxX = max(maxX, mid.x)
                maxY = max(maxY, mid.y)
            }
            if minX.isFinite {
                return CGRect(x: minX - 60, y: minY - 60, width: max(140, (maxX - minX) + 120), height: max(140, (maxY - minY) + 120))
            }
        }
        return cache.worldBounds
    }

    private func computeTransform(from world: CGRect, to size: CGSize) -> CGAffineTransform {
        let scaleX = size.width / max(1, world.width)
        let scaleY = size.height / max(1, world.height)
        let scale = min(scaleX, scaleY)
        let tx = (size.width - world.width * scale) * 0.5 - world.minX * scale
        let ty = (size.height - world.height * scale) * 0.5 - world.minY * scale
        return CGAffineTransform(translationX: tx, y: ty).scaledBy(x: scale, y: scale)
    }
}
