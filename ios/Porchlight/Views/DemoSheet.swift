import SwiftUI

struct DemoSheet: View {
    @Bindable var store: AppStore
    @Environment(\.dismiss) private var dismiss

    @State private var boardInput: String = ""
    @State private var nameInput: String = ""

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                HStack {
                    Text("DEMO & DIAGNOSTICS")
                        .font(PorchlightFont.mono(12, weight: .medium, relativeTo: .caption))
                        .tracking(1.0)
                        .foregroundStyle(PorchlightColor.ink3)

                    Spacer()

                    Button {
                        dismiss()
                    } label: {
                        Text("Close")
                            .font(PorchlightFont.mono(13, weight: .medium, relativeTo: .footnote))
                            .foregroundStyle(PorchlightColor.ink)
                            .underline()
                            .frame(minWidth: 44, minHeight: 44)
                    }
                    .accessibilityIdentifier("demo-close-button")
                    .buttonStyle(.plain)
                }

                HairlineDivider(color: PorchlightColor.ruleStrong)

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
                            Text("Disables Firestore network and forces on-device-only mode, matching airplane mode.")
                                .font(PorchlightFont.sans(13, relativeTo: .footnote))
                                .foregroundStyle(PorchlightColor.ink2)
                        }
                    }
                    .accessibilityIdentifier("demo-offline-toggle")
                    .tint(PorchlightColor.ink)
                    .frame(minHeight: 44)

                    HairlineDivider()

                    Toggle(isOn: $store.demoForceNoModel) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Simulate no on-device model")
                                .font(PorchlightFont.sans(16, weight: .semibold, relativeTo: .body))
                                .foregroundStyle(PorchlightColor.ink)
                            Text("For testing the offline pending-post queue when combined with Simulate offline.")
                                .font(PorchlightFont.sans(13, relativeTo: .footnote))
                                .foregroundStyle(PorchlightColor.ink2)
                        }
                    }
                    .accessibilityIdentifier("demo-nomodel-toggle")
                    .tint(PorchlightColor.ink)
                    .frame(minHeight: 44)
                }
                .padding(14)
                .background(PorchlightColor.paperRaised)
                .overlay(Rectangle().stroke(PorchlightColor.rule, lineWidth: 1))

                VStack(alignment: .leading, spacing: 6) {
                    Text("RUNTIME STATE")
                        .font(PorchlightFont.mono(11, weight: .medium, relativeTo: .caption2))
                        .tracking(0.8)
                        .foregroundStyle(PorchlightColor.ink3)

                    monoLine("Network", store.networkMonitor.isOnline ? "online" : "offline")
                    monoLine("Simulated offline", store.simulatedOffline ? "on" : "off")
                    monoLine("Apple Foundation Models", store.availabilityDetail)
                    monoLine("Board ID", store.authService.boardId)
                    monoLine("Author UID", store.authService.uid ?? "signing in…")
                }
                .padding(14)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(PorchlightColor.paperRaised)
                .overlay(Rectangle().stroke(PorchlightColor.rule, lineWidth: 1))

                VStack(alignment: .leading, spacing: 10) {
                    Text("BOARD & IDENTITY")
                        .font(PorchlightFont.mono(11, weight: .medium, relativeTo: .caption2))
                        .tracking(0.8)
                        .foregroundStyle(PorchlightColor.ink3)

                    TextField("Board ID", text: $boardInput)
                        .font(PorchlightFont.mono(14, relativeTo: .body))
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .padding(10)
                        .frame(minHeight: 44)
                        .background(PorchlightColor.paperRaised)
                        .overlay(Rectangle().stroke(PorchlightColor.rule, lineWidth: 1))

                    TextField("Display name", text: $nameInput)
                        .font(PorchlightFont.sans(15, relativeTo: .body))
                        .padding(10)
                        .frame(minHeight: 44)
                        .background(PorchlightColor.paperRaised)
                        .overlay(Rectangle().stroke(PorchlightColor.rule, lineWidth: 1))

                    Button {
                        Task {
                            let cleanName = AuthService.sanitizeDisplayName(nameInput)
                            let targetName = cleanName.isEmpty ? store.authService.displayName : cleanName
                            await store.completeFirstRun(displayName: targetName, boardId: boardInput)
                            dismiss()
                        }
                    } label: {
                        Text("Apply board and name")
                            .font(PorchlightFont.sans(15, weight: .semibold, relativeTo: .body))
                            .foregroundStyle(PorchlightColor.onInk)
                            .frame(maxWidth: .infinity, minHeight: 44)
                            .background(PorchlightColor.ink)
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(20)
        }
        .background(PorchlightColor.paper.ignoresSafeArea())
        .onAppear {
            boardInput = store.authService.boardId
            nameInput = store.authService.displayName
            store.refreshOnDeviceAvailability()
        }
    }

    private func monoLine(_ key: String, _ value: String) -> some View {
        HStack(alignment: .top, spacing: 8) {
            Text("\(key):")
                .foregroundStyle(PorchlightColor.ink3)
            Text(value)
                .foregroundStyle(PorchlightColor.ink)
                .textSelection(.enabled)
        }
        .font(PorchlightFont.mono(12, relativeTo: .caption))
    }
}
