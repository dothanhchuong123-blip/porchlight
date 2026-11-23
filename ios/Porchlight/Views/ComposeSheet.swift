import SwiftUI

struct ComposeSheet: View {
    @Bindable var store: AppStore
    @Environment(\.dismiss) private var dismiss

    enum Step {
        case edit
        case sorting(routeTarget: RouteTarget)
        case review(
            items: [StructuredCardDraft],
            aiSource: AiSource,
            routeCode: RouteCode,
            routeReason: String,
            fallbackReason: String?,
            latencyMs: Int,
            modelVersion: String
        )
        case queuedNotice(
            routeCode: RouteCode,
            routeReason: String,
            fallbackReason: String?
        )
    }

    @State private var noteText: String = ""
    @State private var step: Step = .edit
    @State private var isPosting: Bool = false
    @State private var localError: String?

    private var trimmedText: String {
        noteText.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Text("POST A NOTE")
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
                .buttonStyle(.plain)
            }
            .padding(.horizontal, 20)
            .padding(.top, 12)
            .padding(.bottom, 8)

            HairlineDivider(color: PorchlightColor.ruleStrong)

            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    switch step {
                    case .edit:
                        editBody
                    case let .sorting(routeTarget):
                        sortingBody(routeTarget: routeTarget)
                    case let .review(items, aiSource, routeCode, routeReason, fallbackReason, latencyMs, modelVersion):
                        reviewBody(
                            items: items,
                            aiSource: aiSource,
                            routeCode: routeCode,
                            routeReason: routeReason,
                            fallbackReason: fallbackReason,
                            latencyMs: latencyMs,
                            modelVersion: modelVersion
                        )
                    case let .queuedNotice(routeCode, routeReason, fallbackReason):
                        queuedBody(
                            routeCode: routeCode,
                            routeReason: routeReason,
                            fallbackReason: fallbackReason
                        )
                    }
                }
                .padding(20)
            }
        }
        .background(PorchlightColor.paper.ignoresSafeArea())
    }

    private var editBody: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("What do you need, or what can you share?")
                .font(PorchlightFont.sans(22, weight: .bold, relativeTo: .title2))
                .foregroundStyle(PorchlightColor.ink)

            Text("Write naturally. Porches, streets, people counts, and medical or power needs get sorted into cards for the board. AI structures what you write without adding advice.")
                .font(PorchlightFont.sans(14, relativeTo: .subheadline))
                .foregroundStyle(PorchlightColor.ink2)

            TextEditor(text: $noteText)
                .accessibilityIdentifier("compose-editor")
                .font(PorchlightFont.sans(16, relativeTo: .body))
                .foregroundStyle(PorchlightColor.ink)
                .scrollContentBackground(.hidden)
                .padding(10)
                .frame(minHeight: 160)
                .background(PorchlightColor.paperRaised)
                .overlay(Rectangle().stroke(PorchlightColor.ruleStrong, lineWidth: 1))
                .onChange(of: noteText) { _, newValue in
                    if newValue.count > 2000 {
                        noteText = String(newValue.prefix(2000))
                    }
                }

            HStack {
                Text("\(trimmedText.count)/2000 chars")
                    .font(PorchlightFont.mono(11, relativeTo: .caption2))
                    .foregroundStyle(PorchlightColor.ink3)
                Spacer()
                Text(store.topStatusLine)
                    .font(PorchlightFont.mono(11, relativeTo: .caption2))
                    .foregroundStyle(PorchlightColor.ink3)
            }

            if let localError {
                Text(localError)
                    .font(PorchlightFont.sans(13, weight: .medium, relativeTo: .footnote))
                    .foregroundStyle(PorchlightColor.critical)
            }

            Button {
                startSorting()
            } label: {
                Text("Sort it")
                    .font(PorchlightFont.sans(16, weight: .semibold, relativeTo: .body))
                    .foregroundStyle(PorchlightColor.onInk)
                    .frame(maxWidth: .infinity, minHeight: 48)
                    .background(trimmedText.isEmpty ? PorchlightColor.ink3 : PorchlightColor.ink)
            }
            .accessibilityIdentifier("compose-sort-button")
            .buttonStyle(.plain)
            .disabled(trimmedText.isEmpty)
        }
    }

    private func sortingBody(routeTarget: RouteTarget) -> some View {
        let isOnDevice = routeTarget == .onDevice
        return VStack(alignment: .leading, spacing: 14) {
            Text(isOnDevice ? "Sorting on this phone…" : "Sorting in the cloud…")
                .font(PorchlightFont.sans(20, weight: .semibold, relativeTo: .title3))
                .foregroundStyle(isOnDevice ? PorchlightColor.lampInk : PorchlightColor.ink)

            ProgressRuleView(color: isOnDevice ? PorchlightColor.lamp : PorchlightColor.ink)

            Text(noteText)
                .font(PorchlightFont.sans(15, relativeTo: .body))
                .foregroundStyle(PorchlightColor.ink2)
                .padding(12)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(PorchlightColor.paperRaised)
                .overlay(Rectangle().stroke(PorchlightColor.rule, lineWidth: 1))
        }
    }

    private func reviewBody(
        items: [StructuredCardDraft],
        aiSource: AiSource,
        routeCode: RouteCode,
        routeReason: String,
        fallbackReason: String?,
        latencyMs: Int,
        modelVersion: String
    ) -> some View {
        let provenance = DisplayHelpers.getCardProvenance(
            aiSource: aiSource,
            routeCode: routeCode,
            latencyMs: latencyMs,
            authorUid: store.authService.uid ?? "local",
            viewerUid: store.authService.uid ?? "local"
        )

        return VStack(alignment: .leading, spacing: 16) {
            VStack(alignment: .leading, spacing: 4) {
                Text("Review drafted cards")
                    .font(PorchlightFont.sans(22, weight: .bold, relativeTo: .title2))
                    .foregroundStyle(PorchlightColor.ink)

                Text("\(provenance) · \(modelVersion)")
                    .font(PorchlightFont.mono(12, relativeTo: .caption))
                    .foregroundStyle(aiSource == .onDevice ? PorchlightColor.lampInk : PorchlightColor.ink3)
            }

            ForEach(items) { draft in
                let badge = DisplayHelpers.getMarginBadge(kind: draft.kind, urgency: draft.urgency)
                VStack(alignment: .leading, spacing: 8) {
                    HStack {
                        Text(badge.word)
                            .font(PorchlightFont.mono(11, weight: .medium, relativeTo: .caption2))
                            .foregroundStyle(badge.tone == .critical ? PorchlightColor.critical : (badge.tone == .go ? PorchlightColor.go : PorchlightColor.ink2))

                        Text("\(DisplayHelpers.kindVerb(draft.kind)) \(DisplayHelpers.categoryLabel(draft.category).lowercased())")
                            .font(PorchlightFont.sans(13, weight: .semibold, relativeTo: .footnote))
                            .foregroundStyle(PorchlightColor.ink2)

                        Spacer()

                        if items.count > 1 {
                            Button {
                                removeDraft(
                                    draft.id,
                                    items: items,
                                    aiSource: aiSource,
                                    routeCode: routeCode,
                                    routeReason: routeReason,
                                    fallbackReason: fallbackReason,
                                    latencyMs: latencyMs,
                                    modelVersion: modelVersion
                                )
                            } label: {
                                Text("Remove")
                                    .font(PorchlightFont.mono(12, weight: .medium, relativeTo: .caption))
                                    .foregroundStyle(PorchlightColor.ink2)
                                    .underline()
                                    .frame(minWidth: 44, minHeight: 44)
                            }
                            .buttonStyle(.plain)
                        }
                    }

                    Text(draft.summary)
                        .font(PorchlightFont.sans(17, weight: .medium, relativeTo: .headline))
                        .foregroundStyle(PorchlightColor.ink)

                    if draft.locationHint != nil || draft.street != nil || draft.peopleCount != nil {
                        HStack(spacing: 6) {
                            if let place = draft.street ?? draft.locationHint {
                                Text(place)
                            }
                            if (draft.street ?? draft.locationHint) != nil && draft.peopleCount != nil {
                                Text("·")
                            }
                            if let count = draft.peopleCount {
                                Text("\(count) \(count == 1 ? "person" : "people")")
                            }
                        }
                        .font(PorchlightFont.sans(13, relativeTo: .footnote))
                        .foregroundStyle(PorchlightColor.ink2)
                    }

                    if let quote = draft.quote {
                        Text("from “\(quote)”")
                            .font(PorchlightFont.sansItalic(13, relativeTo: .footnote))
                            .foregroundStyle(PorchlightColor.ink3)
                    }
                }
                .padding(14)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(aiSource == .onDevice ? PorchlightColor.lampWash : PorchlightColor.paperRaised)
                .overlay(Rectangle().stroke(aiSource == .onDevice ? PorchlightColor.lamp : PorchlightColor.rule, lineWidth: 1))
            }

            if let localError {
                Text(localError)
                    .font(PorchlightFont.sans(13, weight: .medium, relativeTo: .footnote))
                    .foregroundStyle(PorchlightColor.critical)
            }

            Button {
                postReviewedCards(
                    items: items,
                    aiSource: aiSource,
                    routeCode: routeCode,
                    routeReason: routeReason,
                    fallbackReason: fallbackReason,
                    latencyMs: latencyMs,
                    modelVersion: modelVersion
                )
            } label: {
                Text(isPosting ? "Posting…" : "Post")
                    .font(PorchlightFont.sans(16, weight: .semibold, relativeTo: .body))
                    .foregroundStyle(PorchlightColor.onInk)
                    .frame(maxWidth: .infinity, minHeight: 48)
                    .background(PorchlightColor.ink)
            }
            .accessibilityIdentifier("compose-post-button")
            .buttonStyle(.plain)
            .disabled(isPosting)

            Button {
                step = .edit
                localError = nil
            } label: {
                Text("Back to edit")
                    .font(PorchlightFont.mono(13, weight: .medium, relativeTo: .footnote))
                    .foregroundStyle(PorchlightColor.ink2)
                    .underline()
                    .frame(maxWidth: .infinity, minHeight: 44)
            }
            .buttonStyle(.plain)
            .disabled(isPosting)
        }
    }

    private func queuedBody(
        routeCode: RouteCode,
        routeReason: String,
        fallbackReason: String?
    ) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("No signal and no offline model")
                .font(PorchlightFont.sans(22, weight: .bold, relativeTo: .title2))
                .foregroundStyle(PorchlightColor.ink)

            Text("Save this raw note now. It will show on the board as waiting for a signal to sort, and get structured in the cloud once online.")
                .font(PorchlightFont.sans(15, relativeTo: .body))
                .foregroundStyle(PorchlightColor.ink2)

            Text(trimmedText)
                .font(PorchlightFont.sans(15, relativeTo: .body))
                .foregroundStyle(PorchlightColor.ink)
                .padding(14)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(PorchlightColor.paperRaised)
                .overlay(Rectangle().stroke(PorchlightColor.rule, lineWidth: 1))

            if let localError {
                Text(localError)
                    .font(PorchlightFont.sans(13, weight: .medium, relativeTo: .footnote))
                    .foregroundStyle(PorchlightColor.critical)
            }

            Button {
                postPending(routeCode: routeCode, routeReason: routeReason, fallbackReason: fallbackReason)
            } label: {
                Text(isPosting ? "Saving…" : "Save note for later")
                    .font(PorchlightFont.sans(16, weight: .semibold, relativeTo: .body))
                    .foregroundStyle(PorchlightColor.onInk)
                    .frame(maxWidth: .infinity, minHeight: 48)
                    .background(PorchlightColor.ink)
            }
            .accessibilityIdentifier("compose-save-offline-button")
            .buttonStyle(.plain)
            .disabled(isPosting)

            Button {
                step = .edit
            } label: {
                Text("Back to edit")
                    .font(PorchlightFont.mono(13, weight: .medium, relativeTo: .footnote))
                    .foregroundStyle(PorchlightColor.ink2)
                    .underline()
                    .frame(maxWidth: .infinity, minHeight: 44)
            }
            .buttonStyle(.plain)
        }
    }

    private func startSorting() {
        let text = trimmedText
        guard !text.isEmpty else { return }
        localError = nil

        let decision = store.routeForNote(text)
        if decision.route == .queue {
            step = .queuedNotice(
                routeCode: decision.code,
                routeReason: decision.reason,
                fallbackReason: nil
            )
            return
        }

        step = .sorting(routeTarget: decision.route)
        Task {
            let result = await store.structureNote(text, decision: decision)
            switch result {
            case let .structured(items, aiSource, routeCode, routeReason, fallbackReason, latencyMs, modelVersion, _):
                step = .review(
                    items: items,
                    aiSource: aiSource,
                    routeCode: routeCode,
                    routeReason: routeReason,
                    fallbackReason: fallbackReason,
                    latencyMs: latencyMs,
                    modelVersion: modelVersion
                )

            case let .queued(routeCode, routeReason, fallbackReason, _, error):
                if store.isEffectivelyOffline {
                    step = .queuedNotice(
                        routeCode: routeCode,
                        routeReason: routeReason,
                        fallbackReason: fallbackReason
                    )
                } else {
                    localError = error ?? "Could not sort note. Check connection and try again."
                    step = .edit
                }
            }
        }
    }

    private func removeDraft(
        _ id: UUID,
        items: [StructuredCardDraft],
        aiSource: AiSource,
        routeCode: RouteCode,
        routeReason: String,
        fallbackReason: String?,
        latencyMs: Int,
        modelVersion: String
    ) {
        let remaining = items.filter { $0.id != id }
        guard !remaining.isEmpty else { return }
        step = .review(
            items: remaining,
            aiSource: aiSource,
            routeCode: routeCode,
            routeReason: routeReason,
            fallbackReason: fallbackReason,
            latencyMs: latencyMs,
            modelVersion: modelVersion
        )
    }

    private func postReviewedCards(
        items: [StructuredCardDraft],
        aiSource: AiSource,
        routeCode: RouteCode,
        routeReason: String,
        fallbackReason: String?,
        latencyMs: Int,
        modelVersion: String
    ) {
        isPosting = true
        localError = nil
        Task {
            let ok = await store.publishStructuredNote(
                rawText: trimmedText,
                items: items,
                aiSource: aiSource,
                routeCode: routeCode,
                routeReason: routeReason,
                fallbackReason: fallbackReason,
                latencyMs: latencyMs,
                modelVersion: modelVersion
            )
            isPosting = false
            if ok {
                dismiss()
            } else {
                localError = store.errorMessage ?? "Failed to post note."
            }
        }
    }

    private func postPending(
        routeCode: RouteCode,
        routeReason: String,
        fallbackReason: String?
    ) {
        isPosting = true
        localError = nil
        Task {
            let ok = await store.publishPendingNote(
                rawText: trimmedText,
                routeCode: routeCode,
                routeReason: routeReason,
                fallbackReason: fallbackReason
            )
            isPosting = false
            if ok {
                dismiss()
            } else {
                localError = store.errorMessage ?? "Failed to save note offline."
            }
        }
    }
}
