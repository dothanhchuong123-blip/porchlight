import Foundation
import os
import FirebaseAILogic

final class NoteStructurer {
    private let logger = Logger(subsystem: "com.porchlight.app", category: "AI")
    private var ai: FirebaseAI { FirebaseAI.firebaseAI(backend: .googleAI()) }

    /// Reads on-device availability from Firebase AI Logic's wrapper around `FoundationModels.SystemLanguageModel.default`.
    func currentOnDeviceStatus() -> OnDeviceStatus {
        switch FirebaseAI.SystemLanguageModel.default.availability {
        case .available:
            return .available
        case .unavailable(.modelNotReady):
            return .downloading
        case .unavailable(.deviceNotEligible):
            return .unsupported
        case .unavailable(.appleIntelligenceNotEnabled):
            return .unavailable
        case .unavailable:
            return .unavailable
        }
    }

    func availabilityDescription() -> String {
        switch FirebaseAI.SystemLanguageModel.default.availability {
        case .available:
            return "available"
        case .unavailable(.deviceNotEligible):
            return "unavailable (deviceNotEligible)"
        case .unavailable(.appleIntelligenceNotEnabled):
            return "unavailable (appleIntelligenceNotEnabled)"
        case .unavailable(.modelNotReady):
            return "unavailable (modelNotReady)"
        case .unavailable:
            return "unavailable (unknown)"
        }
    }

    /// Always determines provenance from `rawResponse.modelVersion`, never from the requested mode.
    static func aiSource(fromModelVersion modelVersion: String) -> AiSource {
        let normalized = modelVersion.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if normalized.hasPrefix(StructurerSpec.onDeviceModelVersionPrefix) {
            return .onDevice
        }
        return .cloud
    }

    func structureNote(
        rawText: String,
        decision: RouteDecision,
        allowCloudFallback: Bool,
        knownStreets: [String] = []
    ) async -> StructureResult {
        if decision.route == .queue {
            return .queued(
                routeCode: decision.code,
                routeReason: decision.reason,
                fallbackReason: nil,
                latencyMs: nil,
                error: nil
            )
        }

        let cappedStreets = knownStreets
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
            .prefix(80)
        let streetList = Array(cappedStreets)
        let streetBlock = streetList.isEmpty ? "" : "\nKnown streets: \(streetList.joined(separator: ", "))"
        let prompt = "Message: \"\"\"\(String(rawText.prefix(2000)))\"\"\"\(streetBlock)"
        let startedAt = CFAbsoluteTimeGetCurrent()

        if decision.route == .cloud {
            return await runCloudStructuring(
                prompt: prompt,
                rawText: rawText,
                knownStreets: streetList,
                routeCode: decision.code,
                routeReason: decision.reason,
                fallbackReason: nil,
                startedAt: startedAt
            )
        }

        // On-device route: use HybridModel(primary: system, secondary: cloud) when online,
        // or SystemLanguageModel alone when offline/simulated offline so the cloud is never attempted.
        let session: GenerativeModelSession
        if allowCloudFallback {
            let cloudModel = ai.geminiModel(name: StructurerSpec.cloudModelName)
            let systemModel = FirebaseAI.SystemLanguageModel.default
            session = ai.generativeModelSession(
                model: HybridModel(primary: systemModel, secondary: cloudModel),
                instructions: StructurerSpec.systemPrompt
            )
        } else {
            let systemModel = FirebaseAI.SystemLanguageModel.default
            session = ai.generativeModelSession(
                model: systemModel,
                instructions: StructurerSpec.systemPrompt
            )
        }

        do {
            let response = try await session.respond(to: prompt, generating: MultiCardGenerationOutput.self)
            let rawModelVersion = String(response.rawResponse.modelVersion.prefix(80))
            let actualSource = Self.aiSource(fromModelVersion: rawModelVersion)
            let jsonText = response.rawContent.jsonString
            let validated = Validator.validateStructuredOutput(
                jsonText,
                rawText: rawText,
                knownStreets: streetList
            )
            let latencyMs = Self.elapsedMs(since: startedAt)

            logger.info(
                "Structuring response modelVersion=\(rawModelVersion, privacy: .public) aiSource=\(actualSource.rawValue, privacy: .public) latencyMs=\(latencyMs)"
            )

            switch validated {
            case let .success(items, warnings):
                let sdkFellBackToCloud = actualSource == .cloud
                return .structured(
                    items: items,
                    aiSource: actualSource,
                    routeCode: sdkFellBackToCloud ? .onDeviceUnavailable : decision.code,
                    routeReason: sdkFellBackToCloud ? "Fell back to cloud during inference" : decision.reason,
                    fallbackReason: sdkFellBackToCloud ? "SDK fell back from on-device to cloud" : nil,
                    latencyMs: latencyMs,
                    modelVersion: rawModelVersion,
                    warnings: warnings
                )

            case let .failure(reason):
                if actualSource == .onDevice && allowCloudFallback {
                    return await runCloudStructuring(
                        prompt: prompt,
                        rawText: rawText,
                        knownStreets: streetList,
                        routeCode: .cloudRetryInvalidOutput,
                        routeReason: "On-device output invalid — retried in cloud",
                        fallbackReason: "On-device output failed validation: \(reason)",
                        startedAt: startedAt
                    )
                }

                return .queued(
                    routeCode: .cloudErrorQueued,
                    routeReason: "AI output invalid — queued for reconnect",
                    fallbackReason: reason,
                    latencyMs: latencyMs,
                    error: reason
                )
            }
        } catch {
            let message = error.localizedDescription
            let fullError = String(reflecting: error)
            logger.error("On-device/hybrid structuring error: \(message, privacy: .public) | detail=\(fullError, privacy: .public)")

            if allowCloudFallback {
                return await runCloudStructuring(
                    prompt: prompt,
                    rawText: rawText,
                    knownStreets: streetList,
                    routeCode: .cloudRetryInvalidOutput,
                    routeReason: "On-device error — retried in cloud",
                    fallbackReason: "On-device inference error: \(message)",
                    startedAt: startedAt
                )
            }

            return .queued(
                routeCode: .cloudErrorQueued,
                routeReason: "On-device AI failed offline — queued for reconnect",
                fallbackReason: "On-device offline error: \(message)",
                latencyMs: Self.elapsedMs(since: startedAt),
                error: message
            )
        }
    }

    func structureNoteInCloud(rawText: String, knownStreets: [String] = []) async -> StructureResult {
        await structureNote(
            rawText: rawText,
            decision: RouteDecision(
                route: .cloud,
                code: .offlineQueued,
                reason: "Queued offline — structured in cloud on reconnect"
            ),
            allowCloudFallback: true,
            knownStreets: knownStreets
        )
    }

    private func runCloudStructuring(
        prompt: String,
        rawText: String,
        knownStreets: [String],
        routeCode: RouteCode,
        routeReason: String,
        fallbackReason: String?,
        startedAt: CFAbsoluteTime
    ) async -> StructureResult {
        let cloudModel = ai.geminiModel(name: StructurerSpec.cloudModelName)
        let session = ai.generativeModelSession(
            model: cloudModel,
            instructions: StructurerSpec.systemPrompt
        )

        do {
            let response = try await session.respond(to: prompt, generating: MultiCardGenerationOutput.self)
            let rawModelVersion = String(response.rawResponse.modelVersion.prefix(80))
            let actualSource = Self.aiSource(fromModelVersion: rawModelVersion)
            let jsonText = response.rawContent.jsonString
            let validated = Validator.validateStructuredOutput(
                jsonText,
                rawText: rawText,
                knownStreets: knownStreets
            )
            let latencyMs = Self.elapsedMs(since: startedAt)

            logger.info(
                "Cloud structuring response modelVersion=\(rawModelVersion, privacy: .public) aiSource=\(actualSource.rawValue, privacy: .public) latencyMs=\(latencyMs)"
            )

            switch validated {
            case let .success(items, warnings):
                return .structured(
                    items: items,
                    aiSource: actualSource,
                    routeCode: routeCode,
                    routeReason: routeReason,
                    fallbackReason: fallbackReason,
                    latencyMs: latencyMs,
                    modelVersion: rawModelVersion,
                    warnings: warnings
                )

            case let .failure(reason):
                return .queued(
                    routeCode: .cloudErrorQueued,
                    routeReason: "Cloud response invalid — queued to retry",
                    fallbackReason: fallbackReason ?? reason,
                    latencyMs: latencyMs,
                    error: reason
                )
            }
        } catch {
            let message = error.localizedDescription
            let fullError = String(reflecting: error)
            logger.error("Cloud structuring failed: \(message, privacy: .public) | detail=\(fullError, privacy: .public)")
            return .queued(
                routeCode: .cloudErrorQueued,
                routeReason: "Cloud unreachable — queued for reconnect",
                fallbackReason: fallbackReason,
                latencyMs: Self.elapsedMs(since: startedAt),
                error: message
            )
        }
    }

    private static func elapsedMs(since startedAt: CFAbsoluteTime) -> Int {
        max(1, Int(((CFAbsoluteTimeGetCurrent() - startedAt) * 1000.0).rounded()))
    }
}
