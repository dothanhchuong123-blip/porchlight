import Foundation

enum SurvivalClockState: String, Equatable, Sendable {
    case none
    case ticking
    case imminent
    case overdue
}

struct SurvivalClockEvaluation: Equatable, Sendable {
    let state: SurvivalClockState
    let remainingMs: Int64?
    let label: String?
    let urgencyScore: Double
}

enum SurvivalClock {
    static let msPerMinute: Int64 = 60_000
    static let msPerHour: Int64 = 3_600_000
    static let imminentWindowMs: Int64 = 2 * 3_600_000
    static let secondCheckMultiplier = 1.15

    static func baseUrgencyScore(_ urgency: CardUrgency) -> Double {
        switch urgency {
        case .critical: return 10.0
        case .high: return 5.0
        case .normal: return 2.0
        }
    }

    static func formatDuration(absMs: Int64) -> String {
        guard absMs > 0 else { return "0m" }
        let totalMinutes: Int64
        if absMs < msPerMinute {
            totalMinutes = 1
        } else {
            totalMinutes = Int64(floor(Double(absMs) / Double(msPerMinute) + 0.5))
        }
        if totalMinutes < 60 {
            return "\(totalMinutes)m"
        }
        if totalMinutes < 24 * 60 {
            let hours = totalMinutes / 60
            let mins = totalMinutes % 60
            return mins == 0 ? "\(hours)h" : "\(hours)h \(mins)m"
        }
        let days = totalMinutes / (24 * 60)
        let remHours = (totalMinutes % (24 * 60)) / 60
        return remHours == 0 ? "\(days)d" : "\(days)d \(remHours)h"
    }

    static func computeSurvivalDecayScore(
        urgency: CardUrgency,
        deadlineAtMs: Int64?,
        nowMs: Int64,
        needsSecondCheck: Bool = false
    ) -> Double {
        let base = baseUrgencyScore(urgency)
        let boost = needsSecondCheck ? secondCheckMultiplier : 1.0
        guard let deadlineAtMs else {
            return base * boost
        }
        let deltaHours = max(-2.0, Double(deadlineAtMs - nowMs) / 3_600_000.0)
        let multiplier = 1.0 + 3.0 / (1.0 + max(0.0, deltaHours / 2.0))
        return base * multiplier * boost
    }

    static func evaluate(card: CardDoc, nowMs: Int64) -> SurvivalClockEvaluation {
        evaluate(
            urgency: card.urgency,
            deadline: card.deadline,
            needsSecondCheck: card.needsSecondCheck,
            nowMs: nowMs
        )
    }

    static func evaluate(
        urgency: CardUrgency,
        deadline: CardDeadline?,
        needsSecondCheck: Bool = false,
        nowMs: Int64
    ) -> SurvivalClockEvaluation {
        guard let deadline else {
            return SurvivalClockEvaluation(
                state: .none,
                remainingMs: nil,
                label: nil,
                urgencyScore: computeSurvivalDecayScore(
                    urgency: urgency,
                    deadlineAtMs: nil,
                    nowMs: nowMs,
                    needsSecondCheck: needsSecondCheck
                )
            )
        }

        let remainingMs = deadline.deadlineAtMs - nowMs
        let score = computeSurvivalDecayScore(
            urgency: urgency,
            deadlineAtMs: deadline.deadlineAtMs,
            nowMs: nowMs,
            needsSecondCheck: needsSecondCheck
        )

        if remainingMs <= 0 {
            return SurvivalClockEvaluation(
                state: .overdue,
                remainingMs: remainingMs,
                label: "Past stated \(deadline.resourceLabel) window by \(formatDuration(absMs: -remainingMs))",
                urgencyScore: score
            )
        }

        if remainingMs <= imminentWindowMs {
            return SurvivalClockEvaluation(
                state: .imminent,
                remainingMs: remainingMs,
                label: "~\(formatDuration(absMs: remainingMs)) left (\(deadline.resourceLabel))",
                urgencyScore: score
            )
        }

        return SurvivalClockEvaluation(
            state: .ticking,
            remainingMs: remainingMs,
            label: "~\(formatDuration(absMs: remainingMs)) window (\(deadline.resourceLabel))",
            urgencyScore: score
        )
    }
}
