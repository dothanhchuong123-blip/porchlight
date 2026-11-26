import SwiftUI

struct FirstRunView: View {
    @Bindable var store: AppStore
    var onDone: (() -> Void)? = nil
    var onStartNewBoard: (() -> Void)? = nil

    @State private var nameInput: String = ""
    @State private var boardInput: String = DisplayHelpers.defaultBoardId
    @State private var showNameError: Bool = false
    @State private var isSaving: Bool = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                VStack(alignment: .leading, spacing: 8) {
                    Text("Porchlight")
                        .font(PorchlightFont.sans(12, weight: .medium, relativeTo: .caption))
                        .foregroundStyle(PorchlightColor.ink3)

                    Text("Join a neighborhood board")
                        .font(PorchlightFont.headline)
                        .foregroundStyle(PorchlightColor.ink)

                    Text("Ask for help, offer what you can share, or leave an update for neighbors.")
                        .font(PorchlightFont.sans(15, relativeTo: .body))
                        .foregroundStyle(PorchlightColor.ink2)
                }

                HairlineDivider(color: PorchlightColor.ink, height: 1)

                VStack(alignment: .leading, spacing: 8) {
                    Text("Your name on the board")
                        .font(PorchlightFont.sans(11, weight: .medium, relativeTo: .caption2))
                        .foregroundStyle(PorchlightColor.ink3)

                    Text("First name, household, or street. Up to 60 characters.")
                        .font(PorchlightFont.sans(14, relativeTo: .subheadline))
                        .foregroundStyle(PorchlightColor.ink2)

                    TextField(
                        "Your name on the board",
                        text: $nameInput,
                        prompt: Text("Maya on Oak St").foregroundStyle(PorchlightColor.ink3)
                    )
                        .accessibilityIdentifier("firstrun-name-field")
                        .font(PorchlightFont.sans(16, relativeTo: .body))
                        .foregroundStyle(PorchlightColor.ink)
                        .textInputAutocapitalization(.words)
                        .padding(.horizontal, 12)
                        .padding(.vertical, 12)
                        .frame(minHeight: 48)
                        .background(PorchlightColor.paperRaised, in: .rect(cornerRadius: 12))
                        .overlay(
                            RoundedRectangle(cornerRadius: 12)
                                .strokeBorder(showNameError ? PorchlightColor.critical : PorchlightColor.rule, lineWidth: 1.5)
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
                    Text("Board ID")
                        .font(PorchlightFont.sans(11, weight: .medium, relativeTo: .caption2))
                        .foregroundStyle(PorchlightColor.ink3)

                    Text("Shared with neighbors and the web board.")
                        .font(PorchlightFont.sans(14, relativeTo: .subheadline))
                        .foregroundStyle(PorchlightColor.ink2)

                    TextField(DisplayHelpers.defaultBoardId, text: $boardInput)
                        .font(PorchlightFont.sans(15, relativeTo: .body))
                        .foregroundStyle(PorchlightColor.ink)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .padding(.horizontal, 12)
                        .padding(.vertical, 12)
                        .frame(minHeight: 48)
                        .background(PorchlightColor.paperRaised, in: .rect(cornerRadius: 12))
                        .overlay(
                            RoundedRectangle(cornerRadius: 12)
                                .strokeBorder(PorchlightColor.rule, lineWidth: 1.5)
                        )
                }

                VStack(alignment: .leading, spacing: 6) {
                    Text("Sorting")
                        .font(PorchlightFont.sans(11, weight: .medium, relativeTo: .caption2))
                        .foregroundStyle(PorchlightColor.ink3)

                    Text(sortingStatus)
                        .font(PorchlightFont.sans(12, relativeTo: .caption))
                        .foregroundStyle(PorchlightColor.ink2)
                }
                .padding(12)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(PorchlightColor.paperRaised, in: .rect(cornerRadius: 12))
                .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(PorchlightColor.rule, lineWidth: 1.5))

                Button(isSaving ? "Joining board…" : "Go to the board", action: submit)
                    .accessibilityIdentifier("firstrun-submit-button")
                    .buttonStyle(PorchlightButtonStyle())
                    .disabled(isSaving)

                if let onStartNewBoard {
                    Button("Start a board here") {
                        onStartNewBoard()
                    }
                    .buttonStyle(PorchlightButtonStyle(primary: false))
                } else {
                    Text("You can also start a board for your own street from Menu → Start a board here.")
                        .font(PorchlightFont.sans(12.5, relativeTo: .caption))
                        .foregroundStyle(PorchlightColor.ink3)
                }
            }
            .padding(.horizontal, 24)
            .padding(.vertical, 24)
        }
        .background(PorchlightColor.paper.ignoresSafeArea())
        .onAppear {
            if nameInput.isEmpty && !store.authService.displayName.isEmpty {
                nameInput = store.authService.displayName
            }
            boardInput = store.authService.boardId
        }
    }

    private var sortingStatus: String {
        if store.effectiveOnDeviceStatus == .available { return "This phone is ready to sort notes." }
        return store.isEffectivelyOffline ? "Notes will wait for a signal to sort." : "The cloud can sort notes."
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
            onDone?()
        }
    }
}
