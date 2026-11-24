import Foundation
import Observation
import os
import FirebaseRemoteConfig

@MainActor
@Observable
final class RemoteConfigService {
    private let logger = Logger(subsystem: "com.porchlight.app", category: "RemoteConfig")

    private(set) var cloudModelName: String = StructurerSpec.cloudModelName
    private(set) var forceCloud: Bool = false
    private(set) var relayEnabled: Bool = true
    private(set) var relayComputeLendingEnabled: Bool = true
    private(set) var briefPromptOverride: String = ""
    private(set) var lastActivatedAt: Date?

    private var started = false

    func start() {
        guard !started else { return }
        started = true

        let rc = RemoteConfig.remoteConfig()
        let settings = RemoteConfigSettings()
        #if DEBUG
        settings.minimumFetchInterval = 60
        #else
        settings.minimumFetchInterval = 900
        #endif
        rc.configSettings = settings
        rc.setDefaults([
            "cloud_model_name": StructurerSpec.cloudModelName as NSObject,
            "force_cloud": false as NSObject,
            "relay_enabled": true as NSObject,
            "relay_compute_lending_enabled": true as NSObject,
            "brief_prompt_override": "" as NSObject,
        ])
        applyValues(from: rc)

        Task {
            await refresh()
        }
    }

    func refresh() async {
        let rc = RemoteConfig.remoteConfig()
        do {
            _ = try await rc.fetchAndActivate()
            applyValues(from: rc)
            lastActivatedAt = Date()
            logger.info(
                "Remote Config activated model=\(self.cloudModelName, privacy: .public) forceCloud=\(self.forceCloud) relayEnabled=\(self.relayEnabled) lendingEnabled=\(self.relayComputeLendingEnabled)"
            )
        } catch {
            applyValues(from: rc)
            logger.debug("Remote Config fetch skipped: \(error.localizedDescription, privacy: .public)")
        }
    }

    private func applyValues(from rc: RemoteConfig) {
        let model = rc.configValue(forKey: "cloud_model_name").stringValue
            .trimmingCharacters(in: .whitespacesAndNewlines)
        cloudModelName = model.isEmpty ? StructurerSpec.cloudModelName : String(model.prefix(80))
        forceCloud = rc.configValue(forKey: "force_cloud").boolValue
        relayEnabled = rc.configValue(forKey: "relay_enabled").boolValue
        relayComputeLendingEnabled = rc.configValue(forKey: "relay_compute_lending_enabled").boolValue
        briefPromptOverride = rc.configValue(forKey: "brief_prompt_override").stringValue
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }
}
