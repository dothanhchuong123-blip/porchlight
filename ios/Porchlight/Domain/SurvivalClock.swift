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
    static let demoBoardId = "swannanoa-demo"
    static let demoSeededDeadlineOffsetsMs: [String: Int64] = [
        "seed-v2-insulin-past_0": -25 * msPerMinute,
        "seed-v2-oxygen-imminent_0": 90 * msPerMinute,
        "seed-v2-formula-window_0": 5 * msPerHour,
        "seed-v2-propane-far_0": 18 * msPerHour,
    ]

    static func rebaseDemoDeadlines(boardId: String, cards: [CardDoc], anchorNowMs: Int64, isDemoBoard: Bool = false) -> [CardDoc] {
        guard isDemoBoard || boardId == demoBoardId else { return cards }
        return cards.map { card in
            guard card.status != .resolved,
                  let deadline = card.deadline,
                  let offsetMs = demoSeededDeadlineOffsetsMs[card.id] else {
                return card
            }
            return CardDoc(
                id: card.id,
                postId: card.postId,
                rawText: card.rawText,
                kind: card.kind,
                category: card.category,
                urgency: card.urgency,
                summary: card.summary,
                peopleCount: card.peopleCount,
                locationHint: card.locationHint,
                street: card.street,
                duplicateOf: card.duplicateOf,
                geo: card.geo,
                status: card.status,
                aiSource: card.aiSource,
                routeCode: card.routeCode,
                routeReason: card.routeReason,
                fallbackReason: card.fallbackReason,
                latencyMs: card.latencyMs,
                modelVersion: card.modelVersion,
                authorUid: card.authorUid,
                authorName: card.authorName,
                clientCreatedAt: card.clientCreatedAt,
                createdAtMs: card.createdAtMs,
                hasPendingWrites: card.hasPendingWrites,
                authorKey: card.authorKey,
                sig: card.sig,
                relayedBy: card.relayedBy,
                relayedByName: card.relayedByName,
                relayHops: card.relayHops,
                statusUpdatedAt: card.statusUpdatedAt,
                sortedByName: card.sortedByName,
                sortedByKey: card.sortedByKey,
                sortedBySig: card.sortedBySig,
                conformalScore: card.conformalScore,
                conformalThreshold: card.conformalThreshold,
                needsSecondCheck: card.needsSecondCheck,
                deferredFromOnDevice: card.deferredFromOnDevice,
                calibrationProfileVersion: card.calibrationProfileVersion,
                hazard: card.hazard,
                deadline: CardDeadline(
                    hoursRemaining: deadline.hoursRemaining,
                    deadlineAtMs: anchorNowMs + offsetMs,
                    resourceLabel: deadline.resourceLabel,
                    quote: deadline.quote
                ),
                supplyCapability: card.supplyCapability
            )
        }
    }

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
