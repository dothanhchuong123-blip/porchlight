import SwiftUI

struct FirstRunView: View {
    @Bindable var store: AppStore

    @State private var nameInput: String = ""
    @State private var boardInput: String = DisplayHelpers.defaultBoardId
    @State private var showNameError: Bool = false
    @State private var isSaving: Bool = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                VStack(alignment: .leading, spacing: 8) {
                    Text("PORCHLIGHT")
                        .font(PorchlightFont.mono(12, weight: .medium, relativeTo: .caption))
                        .tracking(1.2)
                        .foregroundStyle(PorchlightColor.ink3)

                    Text("Join a neighborhood board")
                        .font(PorchlightFont.sans(28, weight: .bold, relativeTo: .title))
                        .foregroundStyle(PorchlightColor.ink)

                    Text("Post needs, spare supplies, and local updates. Notes sort on-device when available and sync whenever signal returns.")
                        .font(PorchlightFont.sans(15, relativeTo: .body))
                        .foregroundStyle(PorchlightColor.ink2)
                }

                HairlineDivider(color: PorchlightColor.ruleStrong, height: 1)

                VStack(alignment: .leading, spacing: 8) {
                    Text("YOUR NAME ON THE BOARD")
                        .font(PorchlightFont.mono(11, weight: .medium, relativeTo: .caption2))
                        .tracking(0.8)
                        .foregroundStyle(PorchlightColor.ink3)

                    Text("First name, household, or street. Up to 60 characters.")
                        .font(PorchlightFont.sans(14, relativeTo: .subheadline))
                        .foregroundStyle(PorchlightColor.ink2)

                    TextField("Maya on Oak St", text: $nameInput)
                        .accessibilityIdentifier("firstrun-name-field")
                        .font(PorchlightFont.sans(16, relativeTo: .body))
                        .foregroundStyle(PorchlightColor.ink)
                        .textInputAutocapitalization(.words)
                        .padding(.horizontal, 12)
                        .padding(.vertical, 12)
                        .frame(minHeight: 44)
                        .background(PorchlightColor.paperRaised)
                        .overlay(
                            Rectangle()
                                .stroke(showNameError ? PorchlightColor.critical : PorchlightColor.ruleStrong, lineWidth: 1)
                        )
                        .onChange(of: nameInput) { _, newValue in
                            if newValue.count > AuthService.maxDisplayNameLength {
                                nameInput = String(newValue.prefix(AuthService.maxDisplayNameLength))
                            }
                            if showNameError && !AuthService.sanitizeDisplayName(newValue).isEmpty {
                                showNameError = false
                            }
                        }

                    if showNameError {
                        Text("Enter a display name (1–60 characters) so neighbors know who posted.")
                            .font(PorchlightFont.sans(13, weight: .medium, relativeTo: .footnote))
                            .foregroundStyle(PorchlightColor.critical)
                    }
                }

                VStack(alignment: .leading, spacing: 8) {
                    Text("BOARD ID")
                        .font(PorchlightFont.mono(11, weight: .medium, relativeTo: .caption2))
                        .tracking(0.8)
                        .foregroundStyle(PorchlightColor.ink3)

                    Text("Shared with neighbors and the web board.")
                        .font(PorchlightFont.sans(14, relativeTo: .subheadline))
                        .foregroundStyle(PorchlightColor.ink2)

                    TextField(DisplayHelpers.defaultBoardId, text: $boardInput)
                        .font(PorchlightFont.mono(15, relativeTo: .body))
                        .foregroundStyle(PorchlightColor.ink)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .padding(.horizontal, 12)
                        .padding(.vertical, 12)
                        .frame(minHeight: 44)
                        .background(PorchlightColor.paperRaised)
                        .overlay(
                            Rectangle()
                                .stroke(PorchlightColor.rule, lineWidth: 1)
                        )
                }

                VStack(alignment: .leading, spacing: 6) {
                    Text("DEVICE STATUS")
                        .font(PorchlightFont.mono(11, weight: .medium, relativeTo: .caption2))
                        .tracking(0.8)
                        .foregroundStyle(PorchlightColor.ink3)

                    Text(store.topStatusLine)
                        .font(PorchlightFont.mono(12, relativeTo: .caption))
                        .foregroundStyle(PorchlightColor.ink2)
                }
                .padding(12)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(PorchlightColor.paperRaised)
                .overlay(Rectangle().stroke(PorchlightColor.rule, lineWidth: 1))

                Button {
                    submit()
                } label: {
                    Text(isSaving ? "Joining board…" : "Go to the board")
                        .font(PorchlightFont.sans(16, weight: .semibold, relativeTo: .body))
                        .foregroundStyle(PorchlightColor.onInk)
                        .frame(maxWidth: .infinity, minHeight: 48)
                        .background(PorchlightColor.ink)
                }
                .accessibilityIdentifier("firstrun-submit-button")
                .buttonStyle(.plain)
                .disabled(isSaving)
            }
            .padding(20)
        }
        .background(PorchlightColor.paper.ignoresSafeArea())
        .onAppear {
            if nameInput.isEmpty && !store.authService.displayName.isEmpty {
                nameInput = store.authService.displayName
            }
            boardInput = store.authService.boardId
        }
    }

    private func submit() {
        let cleaned = AuthService.sanitizeDisplayName(nameInput)
        guard !cleaned.isEmpty else {
            showNameError = true
            return
        }
        isSaving = true
        Task {
            await store.completeFirstRun(displayName: cleaned, boardId: boardInput)
            isSaving = false
        }
    }
}
