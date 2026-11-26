import Foundation
import os
import FirebaseAILogic

enum AppleIntelligenceAvailability: Equatable, Sendable {
    case ready
    case downloading
    case turnedOffInSettings
    case deviceUnsupported
}

final class NoteStructurer {
    private let logger = Logger(subsystem: "com.porchlight.app", category: "AI")
    private var ai: FirebaseAI { FirebaseAI.firebaseAI(backend: .googleAI()) }

    func appleIntelligenceAvailability() -> AppleIntelligenceAvailability {
        switch FirebaseAI.SystemLanguageModel.default.availability {
        case .available:
            return .ready
        case .unavailable(.modelNotReady):
            return .downloading
        case .unavailable(.appleIntelligenceNotEnabled):
            return .turnedOffInSettings
        case .unavailable(.deviceNotEligible):
            return .deviceUnsupported
        case .unavailable:
            return .turnedOffInSettings
        }
    }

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

    private static func effectiveSystemPrompt(for calibrationProfile: CalibrationProfileDoc?) -> String {
        guard let profile = calibrationProfile, !profile.patches.isEmpty else {
            return StructurerSpec.systemPrompt
        }
        if !profile.sig.isEmpty && !ConformalCalibrator.verifyCalibrationProfileSignature(profile) {
            return StructurerSpec.systemPrompt
        }
        let block = ConformalCalibrator.formatDistilledPromptBlock(profile.patches)
        guard !block.isEmpty else {
            return StructurerSpec.systemPrompt
        }
        return StructurerSpec.systemPrompt + "\n\n" + block
    }

    func structureNote(
        rawText: String,
        decision: RouteDecision,
        allowCloudFallback: Bool,
        knownStreets: [String] = [],
        cloudModelName: String = StructurerSpec.cloudModelName,
        calibrationProfile: CalibrationProfileDoc? = nil,
        conformalEnabled: Bool = true,
        enableSelfProbe: Bool = false,
        onNonConformity: (@MainActor (NonConformityResult) -> Void)? = nil,
        onConformalDeferral: (@MainActor (NonConformityResult) -> Void)? = nil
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
        let instructions = Self.effectiveSystemPrompt(for: calibrationProfile)

        if decision.route == .cloud {
            return await runCloudStructuring(
                prompt: prompt,
                rawText: rawText,
                knownStreets: streetList,
                routeCode: decision.code,
                routeReason: decision.reason,
                fallbackReason: nil,
                startedAt: startedAt,
                cloudModelName: cloudModelName,
                instructions: instructions
            )
        }

        // On-device route: use HybridModel(primary: system, secondary: cloud) when online,
        // or SystemLanguageModel alone when offline/simulated offline so the cloud is never attempted.
        let session: GenerativeModelSession
        if allowCloudFallback {
            let cloudModel = ai.geminiModel(name: cloudModelName)
            let systemModel = FirebaseAI.SystemLanguageModel.default
            session = ai.generativeModelSession(
                model: HybridModel(primary: systemModel, secondary: cloudModel),
                instructions: instructions
            )
        } else {
            let systemModel = FirebaseAI.SystemLanguageModel.default
            session = ai.generativeModelSession(
                model: systemModel,
                instructions: instructions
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
                if !sdkFellBackToCloud && conformalEnabled {
                    let threshold = calibrationProfile?.threshold ?? ConformalCalibrator.defaultPriorThreshold
                    let profileVersion: Int? = (calibrationProfile?.version ?? 0) > 0 ? calibrationProfile?.version : nil
                    var nc = ConformalCalibrator.computeNonConformityScore(
                        rawText: rawText,
                        drafts: items,
                        knownStreets: streetList,
                        threshold: threshold
                    )

                    if enableSelfProbe && ConformalCalibrator.shouldRunSelfProbe(
                        fastScore: nc.score,
                        knownStreetsCount: streetList.count
                    ) {
                        let reversedStreets = Array(streetList.reversed())
                        let probePrompt = "Message: \"\"\"\(String(rawText.prefix(2000)))\"\"\"\nKnown streets: \(reversedStreets.joined(separator: ", "))"
                        let probeSession = ai.generativeModelSession(
                            model: FirebaseAI.SystemLanguageModel.default,
                            instructions: instructions
                        )
                        if let probeResp = try? await probeSession.respond(to: probePrompt, generating: MultiCardGenerationOutput.self),
                           case let .success(probeItems, _) = Validator.validateStructuredOutput(
                               probeResp.rawContent.jsonString,
                               rawText: rawText,
                               knownStreets: streetList
                           ) {
                            nc = ConformalCalibrator.computeNonConformityScore(
                                rawText: rawText,
                                drafts: items,
                                knownStreets: streetList,
                                threshold: threshold,
                                selfProbeDrafts: probeItems
                            )
                        }
                    }

                    if let onNonConformity {
                        await onNonConformity(nc)
                    }

                    if nc.exceeded && allowCloudFallback {
                        await onConformalDeferral?(nc)
                        let deferred = await runCloudStructuring(
                            prompt: prompt,
                            rawText: rawText,
                            knownStreets: streetList,
                            routeCode: .conformalDeferral,
                            routeReason: "On-device confidence below safety bar — checked in cloud",
                            fallbackReason: String(
                                format: "Conformal score %.2f exceeded threshold %.2f",
                                nc.score,
                                nc.threshold
                            ),
                            startedAt: startedAt,
                            cloudModelName: cloudModelName,
                            instructions: instructions
                        )
                        if case let .structured(cloudItems, cloudSource, cCode, cReason, cFallback, cLatency, cModel, cWarnings) = deferred {
                            let stampedCloud = cloudItems.map { draft in
                                var copy = draft
                                copy.conformalScore = nc.score
                                copy.conformalThreshold = nc.threshold
                                copy.needsSecondCheck = false
                                copy.deferredFromOnDevice = true
                                copy.calibrationProfileVersion = profileVersion
                                return copy
                            }
                            return .structured(
                                items: stampedCloud,
                                aiSource: cloudSource,
                                routeCode: cCode,
                                routeReason: cReason,
                                fallbackReason: cFallback,
                                latencyMs: cLatency,
                                modelVersion: cModel,
                                warnings: cWarnings
                            )
                        }
                    }

                    let stampedLocal = items.map { draft in
                        var copy = draft
                        copy.conformalScore = nc.score
                        copy.conformalThreshold = nc.threshold
                        copy.needsSecondCheck = nc.exceeded
                        copy.deferredFromOnDevice = false
                        copy.calibrationProfileVersion = profileVersion
                        return copy
                    }
                    return .structured(
                        items: stampedLocal,
                        aiSource: actualSource,
                        routeCode: decision.code,
                        routeReason: decision.reason,
                        fallbackReason: nil,
                        latencyMs: latencyMs,
                        modelVersion: rawModelVersion,
                        warnings: warnings
                    )
                }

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
                        startedAt: startedAt,
                        cloudModelName: cloudModelName,
                        instructions: instructions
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
                    startedAt: startedAt,
                    cloudModelName: cloudModelName,
                    instructions: instructions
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

    /// Strictly on-device structuring for Neighbor Compute Lending. Never calls the cloud.
    func structureNoteOnDeviceOnly(
        rawText: String,
        knownStreets: [String] = [],
        calibrationProfile: CalibrationProfileDoc? = nil
    ) async -> StructureResult {
        guard currentOnDeviceStatus() == .available else {
            return .queued(
                routeCode: .onDeviceUnavailable,
                routeReason: "On-device model is not available for lending",
                fallbackReason: nil,
                latencyMs: nil,
                error: "On-device model is unavailable"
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

        let systemModel = FirebaseAI.SystemLanguageModel.default
        let session = ai.generativeModelSession(
            model: systemModel,
            instructions: Self.effectiveSystemPrompt(for: calibrationProfile)
        )

        do {
            let response = try await session.respond(to: prompt, generating: MultiCardGenerationOutput.self)
            let rawModelVersion = String(response.rawResponse.modelVersion.prefix(80))
            let actualSource = Self.aiSource(fromModelVersion: rawModelVersion)
            let latencyMs = Self.elapsedMs(since: startedAt)

            guard actualSource == .onDevice else {
                return .queued(
                    routeCode: .onDeviceUnavailable,
                    routeReason: "Lender model response did not come from on-device engine",
                    fallbackReason: nil,
                    latencyMs: latencyMs,
                    error: "Non-on-device modelVersion returned"
                )
            }

            let validated = Validator.validateStructuredOutput(
                response.rawContent.jsonString,
                rawText: rawText,
                knownStreets: streetList
            )

            switch validated {
            case let .success(items, warnings):
                return .structured(
                    items: items,
                    aiSource: .onDevice,
                    routeCode: .neighborDevice,
                    routeReason: "Sorted on nearby device",
                    fallbackReason: nil,
                    latencyMs: latencyMs,
                    modelVersion: rawModelVersion,
                    warnings: warnings
                )

            case let .failure(reason):
                return .queued(
                    routeCode: .cloudErrorQueued,
                    routeReason: "On-device output failed validation",
                    fallbackReason: reason,
                    latencyMs: latencyMs,
                    error: reason
                )
            }
        } catch {
            let message = error.localizedDescription
            return .queued(
                routeCode: .cloudErrorQueued,
                routeReason: "On-device lending error",
                fallbackReason: message,
                latencyMs: Self.elapsedMs(since: startedAt),
                error: message
            )
        }
    }

    func structureNoteInCloud(
        rawText: String,
        knownStreets: [String] = [],
        cloudModelName: String = StructurerSpec.cloudModelName
    ) async -> StructureResult {
        await structureNote(
            rawText: rawText,
            decision: RouteDecision(
                route: .cloud,
                code: .offlineQueued,
                reason: "Queued offline — structured in cloud on reconnect"
            ),
            allowCloudFallback: true,
            knownStreets: knownStreets,
            cloudModelName: cloudModelName
        )
    }

    private func runCloudStructuring(
        prompt: String,
        rawText: String,
        knownStreets: [String],
        routeCode: RouteCode,
        routeReason: String,
        fallbackReason: String?,
        startedAt: CFAbsoluteTime,
        cloudModelName: String = StructurerSpec.cloudModelName,
        instructions: String = StructurerSpec.systemPrompt
    ) async -> StructureResult {
        let resolvedModelName = cloudModelName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            ? StructurerSpec.cloudModelName
            : cloudModelName
        let cloudModel = ai.geminiModel(name: resolvedModelName)
        let session = ai.generativeModelSession(
            model: cloudModel,
            instructions: instructions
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
