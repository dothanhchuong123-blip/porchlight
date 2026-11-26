import SwiftUI

struct DemoSheet: View {
    @Bindable var store: AppStore
    @Environment(\.dismiss) private var dismiss

    @State private var boardInput: String = ""
    @State private var nameInput: String = ""
    @State private var showingCalibration = false
    @State private var showTechDetails = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                HStack {
                    Text("Demo")
                        .font(PorchlightFont.title)
                        .accessibilityAddTraits(.isHeader)
                    Spacer()
                    Button("Close") { dismiss() }
                        .accessibilityIdentifier("demo-close-button")
                        .buttonStyle(PorchlightTextButtonStyle())
                }
                .foregroundStyle(PorchlightColor.ink)

                HairlineDivider(color: PorchlightColor.ink, height: 1.5)

                VStack(alignment: .leading, spacing: 10) {
                    Toggle(
                        isOn: Binding(
                            get: { store.simulatedOffline },
                            set: { newValue in
                                Task { await store.setSimulatedOffline(newValue) }
                            }
                        )
                    ) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Simulate offline")
                                .font(PorchlightFont.sans(16, weight: .semibold, relativeTo: .body))
                                .foregroundStyle(PorchlightColor.ink)
                            Text("Only this phone can sort while the demo is offline.")
                                .font(PorchlightFont.sans(13, relativeTo: .footnote))
                                .foregroundStyle(PorchlightColor.ink2)
                        }
                    }
                    .accessibilityIdentifier("demo-offline-toggle")
                    .tint(PorchlightColor.ink)
                    .frame(minHeight: 48)

                    HairlineDivider()

                    Toggle(isOn: $store.demoForceNoModel) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Simulate no model on this phone")
                                .font(PorchlightFont.sans(16, weight: .semibold, relativeTo: .body))
                                .foregroundStyle(PorchlightColor.ink)
                            Text("With no signal, notes wait to sort.")
                                .font(PorchlightFont.sans(13, relativeTo: .footnote))
                                .foregroundStyle(PorchlightColor.ink2)
                        }
                    }
                    .accessibilityIdentifier("demo-nomodel-toggle")
                    .tint(PorchlightColor.ink)
                    .frame(minHeight: 48)
                }


                VStack(alignment: .leading, spacing: 6) {
                    Text("Connection and sorting")
                        .font(PorchlightFont.sans(11, weight: .medium, relativeTo: .caption2))
                        .foregroundStyle(PorchlightColor.ink3)

                    diagnosticLine("Signal", store.networkMonitor.isOnline ? "online" : "no signal")
                    diagnosticLine("Simulated offline", store.simulatedOffline ? "on" : "off")
                    diagnosticLine("Offline sorting", store.effectiveAppleIntelligenceAvailability == .ready ? "ready on this iPhone" : "cloud sorting when online")

                    Button("Open Ledger") {
                        showingCalibration = true
                    }
                    .buttonStyle(PorchlightTextButtonStyle())

                    DisclosureGroup("Technical details", isExpanded: $showTechDetails) {
                        VStack(alignment: .leading, spacing: 6) {
                            diagnosticLine("Apple Foundation Models", store.availabilityDetail)
                            diagnosticLine("Cloud model (Remote Config)", store.remoteConfig.cloudModelName)
                            diagnosticLine("Force cloud (Remote Config)", store.remoteConfig.forceCloud ? "on" : "off")
                            diagnosticLine("Relay / Compute lending", "\(store.remoteConfig.relayEnabled ? "on" : "off") / \(store.remoteConfig.relayComputeLendingEnabled ? "on" : "off")")
                            diagnosticLine("Conformal check / Alpha", "\(store.remoteConfig.conformalEnabled ? "on" : "off") / \(String(format: "%.2f", store.remoteConfig.conformalTargetAlpha))")
                            diagnosticLine("Hazard routing", store.remoteConfig.hazardRoutingEnabled ? "on" : "off")
                            diagnosticLine("Board ID", store.authService.boardId)
                            diagnosticLine("Author UID", store.authService.uid ?? "signing in…")

                            Button("Refresh Remote Config") {
                                Task { await store.remoteConfig.refresh() }
                            }
                            .buttonStyle(PorchlightTextButtonStyle())
                        }
                        .padding(.top, 6)
                    }
                    .font(PorchlightFont.sans(13.5, weight: .semibold, relativeTo: .subheadline))
                    .foregroundStyle(PorchlightColor.ink2)
                }
                .padding(.vertical, 12)
                .frame(maxWidth: .infinity, alignment: .leading)

                VStack(alignment: .leading, spacing: 10) {
                    Text("Board and display name")
                        .font(PorchlightFont.sans(11, weight: .medium, relativeTo: .caption2))
                        .foregroundStyle(PorchlightColor.ink3)

                    TextField("Board ID", text: $boardInput)
                        .font(PorchlightFont.sans(14, relativeTo: .body))
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .padding(10)
                        .frame(minHeight: 48)
                        .background(PorchlightColor.paperRaised, in: .rect(cornerRadius: 12))
                        .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(PorchlightColor.rule, lineWidth: 1.5))

                    TextField("Display name", text: $nameInput)
                        .font(PorchlightFont.sans(15, relativeTo: .body))
                        .padding(10)
                        .frame(minHeight: 48)
                        .background(PorchlightColor.paperRaised, in: .rect(cornerRadius: 12))
                        .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(PorchlightColor.rule, lineWidth: 1.5))

                    Button {
                        Task {
                            let cleanName = AuthService.sanitizeDisplayName(nameInput)
                            let targetName = cleanName.isEmpty ? store.authService.displayName : cleanName
                            await store.completeFirstRun(displayName: targetName, boardId: boardInput)
                            dismiss()
                        }
                    } label: {
                        Text("Apply board and name")
                    }
                    .buttonStyle(PorchlightButtonStyle())
                }
            }
            .padding(.horizontal, 24)
            .padding(.vertical, 16)
        }
        .background(PorchlightColor.paper.ignoresSafeArea())
        .onAppear {
            boardInput = store.authService.boardId
            nameInput = store.authService.displayName
            store.refreshOnDeviceAvailability()
        }
        .sheet(isPresented: $showingCalibration) {
            CalibrationSheet(
                profiles: store.calibrationProfilesList,
                activeModelFamily: .appleFoundationModels,
                patchOriginByFamily: store.calibrationOriginByFamily,
                latestNotePreview: store.latestNoteSignalPreview
            )
            .presentationDetents([.large])
            .presentationCornerRadius(26)
        }
    }

    private func diagnosticLine(_ key: String, _ value: String) -> some View {
        HStack(alignment: .top, spacing: 8) {
            Text(key)
                .foregroundStyle(PorchlightColor.ink3)
            Text(value)
                .foregroundStyle(PorchlightColor.ink)
                .textSelection(.enabled)
        }
        .font(PorchlightFont.sans(12, relativeTo: .caption))
    }
}
