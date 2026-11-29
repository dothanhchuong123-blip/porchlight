import SwiftUI

struct BoardMenuSheet: View {
    @Bindable var store: AppStore
    @Environment(\.dismiss) private var dismiss

    let onOpenBoards: () -> Void
    let onOpenCreateBoard: () -> Void
    let onOpenLedger: () -> Void
    let onOpenYourName: () -> Void
    let onOpenDemo: () -> Void

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                SheetHeading(title: store.boardMeta.name) {
                    dismiss()
                }
                .padding(.bottom, 12)

                HairlineDivider(color: PorchlightColor.ink, height: 1.5)

                menuRow(label: "Boards", value: store.boardMeta.name) {
                    dismiss()
                    onOpenBoards()
                }

                HairlineDivider()

                menuRow(label: "Home", value: "All boards & demo") {
                    dismiss()
                    store.goHome()
                }

                HairlineDivider()

                menuRow(label: "Start a board here", value: "New map") {
                    dismiss()
                    onOpenCreateBoard()
                }

                HairlineDivider()

                menuRow(label: "Ledger", value: "Summary & checks") {
                    dismiss()
                    onOpenLedger()
                }

                HairlineDivider()

                menuRow(
                    label: "Your name",
                    value: store.authService.displayName.isEmpty ? "Neighbor" : store.authService.displayName
                ) {
                    dismiss()
                    onOpenYourName()
                }

                HairlineDivider()

                Toggle(
                    isOn: Binding(
                        get: { store.simulatedOffline },
                        set: { newValue in
                            Task { await store.setSimulatedOffline(newValue) }
                        }
                    )
                ) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Simulate no signal")
                            .font(PorchlightFont.sans(15.5, weight: .semibold, relativeTo: .body))
                            .foregroundStyle(PorchlightColor.ink)
                        Text("Test offline sorting and saving on this phone")
                            .font(PorchlightFont.sans(13, relativeTo: .footnote))
                            .foregroundStyle(PorchlightColor.ink2)
                    }
                }
                .tint(PorchlightColor.ink)
                .frame(minHeight: 48)
                .padding(.vertical, 10)
                .accessibilityIdentifier("menu-offline-toggle")

                HairlineDivider()

                menuRow(label: "Demo settings", value: store.demoForceNoModel ? "No offline sorting" : "Options") {
                    dismiss()
                    onOpenDemo()
                }

                HairlineDivider()

                OfflineSortingStatusCard(availability: store.effectiveAppleIntelligenceAvailability)
                    .padding(.top, 16)
            }
            .padding(.horizontal, 24)
            .padding(.vertical, 16)
        }
        .background(PorchlightColor.paper.ignoresSafeArea())
    }

    private func menuRow(label: String, value: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 12) {
                Text(label)
                    .font(PorchlightFont.sans(15.5, weight: .semibold, relativeTo: .body))
                    .foregroundStyle(PorchlightColor.ink)
                Spacer(minLength: 8)
                Text(value)
                    .font(PorchlightFont.sans(14, relativeTo: .subheadline).monospacedDigit())
                    .foregroundStyle(PorchlightColor.ink2)
                    .lineLimit(1)
            }
            .frame(minWidth: 44, minHeight: 48)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}
