import CoreGraphics
import Foundation

enum MapLabelKind: Equatable, Sendable {
    case island
    case hazard
    case street
    case houseCount
}

struct MapLabelCandidate<Value> {
    let id: String
    let kind: MapLabelKind
    let priority: Int
    let rect: CGRect
    let offsets: [CGSize]
    let clampToViewport: Bool
    let value: Value

    init(
        id: String,
        kind: MapLabelKind,
        priority: Int,
        rect: CGRect,
        offsets: [CGSize] = [],
        clampToViewport: Bool = true,
        value: Value
    ) {
        self.id = id
        self.kind = kind
        self.priority = priority
        self.rect = rect
        self.offsets = offsets
        self.clampToViewport = clampToViewport
        self.value = value
    }
}

struct PlacedMapLabel<Value> {
    let id: String
    let kind: MapLabelKind
    let rect: CGRect
    let value: Value
}

struct MapLabelPlacementResult<Value> {
    let placed: [PlacedMapLabel<Value>]
    let hiddenCount: Int
}

enum MapLabelLayout {
    static func intersects(_ a: CGRect, _ b: CGRect, pad: CGFloat = 0) -> Bool {
        a.insetBy(dx: -pad, dy: -pad).intersects(b)
    }

    static func place<Value>(
        candidates: [MapLabelCandidate<Value>],
        obstacles: [CGRect],
        viewport: CGSize,
        margin: CGFloat = 6
    ) -> MapLabelPlacementResult<Value> {
        let sorted = candidates.sorted { $0.priority > $1.priority }
        var placed: [PlacedMapLabel<Value>] = []
        var placedRects: [CGRect] = []
        var hiddenCount = 0

        for cand in sorted {
            let tries = [CGSize.zero] + cand.offsets
            var chosen: CGRect?

            for offset in tries {
                let box = cand.rect.offsetBy(dx: offset.width, dy: offset.height)
                if cand.clampToViewport {
                    if box.minX < margin || box.minY < margin
                        || box.maxX > viewport.width - margin
                        || box.maxY > viewport.height - margin {
                        continue
                    }
                } else {
                    if box.maxX < margin || box.maxY < margin
                        || box.minX > viewport.width - margin
                        || box.minY > viewport.height - margin {
                        continue
                    }
                }
                if obstacles.contains(where: { intersects(box, $0, pad: 3) }) {
                    continue
                }
                if placedRects.contains(where: { intersects(box, $0, pad: 4) }) {
                    continue
                }
                chosen = box
                break
            }

            if let chosen {
                placed.append(PlacedMapLabel(id: cand.id, kind: cand.kind, rect: chosen, value: cand.value))
                placedRects.append(chosen)
            } else {
                hiddenCount += 1
            }
        }

        return MapLabelPlacementResult(placed: placed, hiddenCount: hiddenCount)
    }
}
