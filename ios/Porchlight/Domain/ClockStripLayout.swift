import CoreGraphics
import Foundation

struct ClockStripCluster: Identifiable {
    let id: String
    var centerX: CGFloat
    var row: Int
    var cards: [CardDoc]
    var baseTitle: String
    var isCritical: Bool
    var label: String
}

struct ClockStripTimelineLayout {
    let axisLeft: CGFloat
    let axisRightPad: CGFloat
    let axisRight: CGFloat
    let axisSpan: CGFloat
    let clusters: [ClockStripCluster]
}

enum ClockStripLayout {
    static let twelveHoursMs: Int64 = 12 * 3_600_000

    struct DeadlineEntry {
        let card: CardDoc
        let remainingMs: Int64
    }

    static func sortDeadlineCards(_ cards: [CardDoc], nowMs: Int64) -> [DeadlineEntry] {
        cards.compactMap { card in
            guard card.status != .resolved, let deadline = card.deadline else { return nil }
            return DeadlineEntry(card: card, remainingMs: deadline.deadlineAtMs - nowMs)
        }
        .sorted { lhs, rhs in
            let lPast = lhs.remainingMs <= 0 ? 0 : 1
            let rPast = rhs.remainingMs <= 0 ? 0 : 1
            if lPast != rPast { return lPast < rPast }
            if lhs.remainingMs != rhs.remainingMs { return lhs.remainingMs < rhs.remainingMs }
            let lCrit = lhs.card.urgency == .critical ? 0 : 1
            let rCrit = rhs.card.urgency == .critical ? 0 : 1
            return lCrit < rCrit
        }
    }

    static func shortResource(_ raw: String) -> String {
        let words = raw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased().split(separator: " ")
        guard let first = words.first else { return "deadline" }
        return String(first.prefix(10))
    }

    static func shortStreet(_ card: CardDoc) -> String {
        let base = card.street?.trimmingCharacters(in: .whitespacesAndNewlines)
            ?? card.locationHint?.trimmingCharacters(in: .whitespacesAndNewlines)
            ?? "area"
        return String(base.split(separator: " ").first ?? "area")
    }

    static func formatItemTitle(_ card: CardDoc) -> String {
        "\(shortResource(card.deadline?.resourceLabel ?? "")) · \(shortStreet(card))"
    }

    static func estimateLabelWidth(_ label: String) -> CGFloat {
        max(48, ceil(CGFloat(label.count) * 7.2) + 12)
    }

    static func computeTimeline(
        stripWidth: CGFloat,
        hasOverdue: Bool,
        hasFuture: Bool,
        inWindow: [DeadlineEntry]
    ) -> ClockStripTimelineLayout {
        let axisLeft: CGFloat = hasOverdue
            ? min(132, max(116, round(stripWidth * 0.2)))
            : 46
        let axisRightPad: CGFloat = hasFuture
            ? min(136, max(118, round(stripWidth * 0.2)))
            : 44
        let axisRight = max(axisLeft + 96, stripWidth - axisRightPad)
        let axisSpan = max(96, axisRight - axisLeft)

        var row1EndX = axisLeft + 6
        var row2EndX = axisLeft + 6
        let maxLabelRightX = hasFuture ? axisRight - 4 : stripWidth - 6
        let maxStemX = max(axisLeft + 16, axisRight - 14)

        var clusters: [ClockStripCluster] = []

        for entry in inWindow {
            let frac = max(0.0, min(1.0, Double(entry.remainingMs) / Double(twelveHoursMs)))
            let rawX = axisLeft + CGFloat(frac) * axisSpan
            let baseTitle = formatItemTitle(entry.card)
            let width = estimateLabelWidth(baseTitle)
            let clampedStem = max(axisLeft + 10, min(maxStemX, rawX))
            let preferredRow = (clusters.count + (hasOverdue ? 1 : 0)) % 2 == 0 ? 1 : 2
            let altRow = preferredRow == 1 ? 2 : 1

            func rowEnd(_ r: Int) -> CGFloat { r == 1 ? row1EndX : row2EndX }
            func setRowEnd(_ r: Int, _ val: CGFloat) {
                if r == 1 { row1EndX = val } else { row2EndX = val }
            }
            func fits(_ row: Int, _ stemX: CGFloat) -> Bool {
                let left = stemX + 4
                return left >= rowEnd(row) + 6 && left + width <= maxLabelRightX
            }

            var chosenRow: Int? = nil
            var finalStem = clampedStem

            if fits(preferredRow, finalStem) {
                chosenRow = preferredRow
            } else if fits(altRow, finalStem) {
                chosenRow = altRow
            } else if finalStem + 4 + width > maxLabelRightX {
                let pulled = max(axisLeft + 10, maxLabelRightX - 4 - width)
                if fits(preferredRow, pulled) {
                    chosenRow = preferredRow
                    finalStem = pulled
                } else if fits(altRow, pulled) {
                    chosenRow = altRow
                    finalStem = pulled
                }
            }

            if chosenRow == nil, let lastIdx = clusters.indices.last {
                clusters[lastIdx].cards.append(entry.card)
                if entry.card.urgency == .critical || entry.remainingMs <= 2 * 3_600_000 {
                    clusters[lastIdx].isCritical = true
                }
                clusters[lastIdx].label = "\(clusters[lastIdx].baseTitle) +\(clusters[lastIdx].cards.count - 1)"
                let end = clusters[lastIdx].centerX + 4 + estimateLabelWidth(clusters[lastIdx].label)
                setRowEnd(clusters[lastIdx].row, max(rowEnd(clusters[lastIdx].row), end))
                continue
            }

            let row = chosenRow ?? preferredRow
            if chosenRow == nil {
                finalStem = max(axisLeft + 10, min(clampedStem, maxLabelRightX - 4 - width))
            }
            let crit = entry.card.urgency == .critical || entry.remainingMs <= 2 * 3_600_000
            clusters.append(
                ClockStripCluster(
                    id: entry.card.id,
                    centerX: finalStem,
                    row: row,
                    cards: [entry.card],
                    baseTitle: baseTitle,
                    isCritical: crit,
                    label: baseTitle
                )
            )
            setRowEnd(row, max(rowEnd(row), finalStem + 4 + width))
        }

        return ClockStripTimelineLayout(
            axisLeft: axisLeft,
            axisRightPad: axisRightPad,
            axisRight: axisRight,
            axisSpan: axisSpan,
            clusters: clusters
        )
    }
}
