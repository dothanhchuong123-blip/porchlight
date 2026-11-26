import SwiftUI
import UIKit

struct ComposeSheet: View {
    @Bindable var store: AppStore
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @ScaledMetric(relativeTo: .footnote) private var editButtonWidth = 105
    @FocusState private var editingNote: Bool

    private enum Step {
        case edit
        case sorting(routeTarget: RouteTarget, phoneOnly: Bool)
        case review(
            items: [StructuredCardDraft],
            aiSource: AiSource,
            routeCode: RouteCode,
            routeReason: String,
            fallbackReason: String?,
            latencyMs: Int,
            modelVersion: String
        )
        case queuedNotice(routeCode: RouteCode, routeReason: String, fallbackReason: String?)
    }

    @State private var noteText: String
    @State private var optionalName = ""
    @State private var conformalDeferred = false
    @State private var step: Step = .edit
    @State private var isPosting = false
    @State private var localError: String?
    @State private var sortingStarted = ContinuousClock.now
    @State private var reviewID = UUID()

    init(store: AppStore, initialDraft: String = "") {
        self.store = store
        _noteText = State(initialValue: initialDraft)
    }

    private var trimmedText: String {
        noteText.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            SheetHeading(title: "New note", actionTitle: "Cancel") { dismiss() }
                .padding(.horizontal, 24)
                .padding(.top, 16)
            if let engineLine {
                Text(engineLine)
                    .font(PorchlightFont.sans(13.5, relativeTo: .footnote))
                    .foregroundStyle(PorchlightColor.ink3)
                    .padding(.horizontal, 24)
            }

            ScrollView {
                VStack(alignment: .leading, spacing: 22) {
                    switch step {
                    case .edit:
                        noteBlock { editor }
                    case let .sorting(route, phoneOnly):
                        noteBlock { plainNote }
                        sortingReadout(route: route, phoneOnly: phoneOnly)
                    case let .review(items, source, routeCode, _, _, latency, _):
                        let effectiveAuthor = store.authService.displayName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                            ? (optionalName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "Neighbor" : optionalName.trimmingCharacters(in: .whitespacesAndNewlines))
                            : store.authService.displayName
                        ComposeReview(
                            note: trimmedText,
                            author: effectiveAuthor,
                            items: items,
                            source: source,
                            routeCode: routeCode,
                            isOffline: store.isEffectivelyOffline,
                            latency: latency,
                            isPosting: isPosting,
                            remove: removeDraft
                        )
                        .id(reviewID)
                    case .queuedNotice:
                        let queuedBanner = DisplayHelpers.formatSortResultBanner(
                            source: .pending,
                            offlineQueued: true
                        )
                        VStack(alignment: .leading, spacing: 4) {
                            Text(queuedBanner.kicker)
                                .font(PorchlightFont.sans(11, weight: .bold, relativeTo: .caption2))
                                .tracking(0.8)
                                .foregroundStyle(PorchlightColor.ink2)
                            Text(queuedBanner.headline)
                                .font(PorchlightFont.sans(16, weight: .bold, relativeTo: .body))
                                .foregroundStyle(PorchlightColor.ink)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                        .padding(.leading, 14)
                        .padding(.trailing, 12)
                        .padding(.vertical, 12)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(PorchlightColor.paperRaised)
                        .overlay(alignment: .leading) {
                            Rectangle()
                                .fill(PorchlightColor.ink3)
                                .frame(width: 4)
                                .accessibilityHidden(true)
                        }
                        noteBlock { plainNote }
                    }
                    if let localError {
                        Text(localError)
                            .font(PorchlightFont.sans(13, weight: .medium, relativeTo: .footnote))
                            .foregroundStyle(PorchlightColor.critical)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 24)
                .padding(.vertical, 22)
            }
            .scrollDismissesKeyboard(.interactively)
            .safeAreaInset(edge: .bottom, spacing: 0) { dock }
        }
        .foregroundStyle(PorchlightColor.ink)
        .background(PorchlightColor.paper.ignoresSafeArea())
    }

    private var engineLine: String? {
        switch step {
        case .edit:
            let route = Router.routeNote(RouteInput(
                text: trimmedText,
                onDeviceStatus: store.effectiveOnDeviceStatus,
                isOnline: store.networkMonitor.isOnline,
                simulatedOffline: store.simulatedOffline
            )).route
            switch route {
            case .cloud: return "The cloud will sort your note."
            case .onDevice:
                return store.isEffectivelyOffline
                    ? "No signal. This phone will sort your note."
                    : "This phone will try to sort your note."
            case .queue: return "No signal. You can save your note for later."
            }
        case .queuedNotice: return "No signal."
        case .sorting, .review: return nil
        }
    }

    private func noteBlock<Content: View>(@ViewBuilder content: () -> Content) -> some View {
        let hasStoredName = !store.authService.displayName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        return VStack(alignment: .leading, spacing: 8) {
            if case .edit = step, !hasStoredName {
                VStack(alignment: .leading, spacing: 4) {
                    Text("Your name (optional)")
                        .font(PorchlightFont.sans(12.5, weight: .semibold, relativeTo: .caption))
                        .foregroundStyle(PorchlightColor.ink2)
                    TextField("Neighbor", text: $optionalName)
                        .font(PorchlightFont.sans(15, relativeTo: .body))
                        .foregroundStyle(PorchlightColor.ink)
                        .padding(.vertical, 6)
                    HairlineDivider()
                }
                .padding(.bottom, 4)
            } else {
                let effectiveAuthor = hasStoredName
                    ? store.authService.displayName
                    : (optionalName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "Neighbor" : optionalName.trimmingCharacters(in: .whitespacesAndNewlines))
                ComposeAuthor(name: effectiveAuthor)
            }
            content()
        }
        .padding(.leading, 16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .overlay(alignment: .leading) {
            RoundedRectangle(cornerRadius: 2)
                .fill(PorchlightColor.rule)
                .frame(width: 3)
                .padding(.vertical, 4)
                .accessibilityHidden(true)
        }
    }

    private var editor: some View {
        TextEditor(text: $noteText)
            .accessibilityLabel("Your note")
            .accessibilityIdentifier("compose-editor")
            .focused($editingNote)
            .font(PorchlightFont.note)
            .lineSpacing(6)
            .foregroundStyle(PorchlightColor.ink)
            .scrollContentBackground(.hidden)
            .contentMargins(.zero, for: .scrollContent)
            .frame(minHeight: 186)
            .overlay(alignment: .topLeading) {
                if noteText.isEmpty && !editingNote {
                    Text("What do you need, or what can you share?")
                        .font(PorchlightFont.note)
                        .foregroundStyle(PorchlightColor.ink3)
                        .padding(.top, 7)
                        .padding(.leading, 5)
                        .allowsHitTesting(false)
                        .accessibilityHidden(true)
                }
            }
            .onChange(of: noteText) { _, value in
                if value.count > 2000 { noteText = String(value.prefix(2000)) }
            }
    }

    private var plainNote: some View {
        Text(trimmedText)
            .font(PorchlightFont.note)
            .lineSpacing(6)
            .frame(minHeight: 186, alignment: .topLeading)
            .fixedSize(horizontal: false, vertical: true)
    }

    private func sortingReadout(route: RouteTarget, phoneOnly: Bool) -> some View {
        let color = (route == .cloud || conformalDeferred) ? PorchlightColor.cloudInk : PorchlightColor.lampEdge
        let label = conformalDeferred
            ? "This phone wasn't sure — asking the cloud"
            : (phoneOnly ? "Sorting on this phone" : (route == .cloud ? "Sorting in the cloud" : "Sorting your note"))
        return VStack(alignment: .leading, spacing: 10) {
            Text(label)
                .font(PorchlightFont.sans(15, weight: .semibold))
                .foregroundStyle(color)
                .accessibilityAddTraits(.isHeader)
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                TimelineView(.periodic(from: .now, by: 0.1)) { _ in
                    let elapsed = sortingStarted.duration(to: .now).components
                    let seconds = Double(elapsed.seconds) + Double(elapsed.attoseconds) / 1e18
                    Text(seconds.formatted(.number.precision(.fractionLength(1))))
                        .font(PorchlightFont.timer)
                        .foregroundStyle(color)
                }
                Text("seconds")
                    .font(PorchlightFont.sans(14, relativeTo: .footnote))
                    .foregroundStyle(PorchlightColor.ink3)
            }
            .accessibilityHidden(true)
            ProgressRuleView(color: color)
            if phoneOnly && !conformalDeferred {
                Text("No signal needed. Your words stay on this phone while it sorts.")
                    .font(PorchlightFont.sans(13, relativeTo: .footnote))
                    .foregroundStyle(PorchlightColor.ink3)
            }
        }
        .animation(reduceMotion ? nil : .easeInOut(duration: 0.3), value: conformalDeferred)
        .padding(.top, 4)
    }

    private var dock: some View {
        Group {
            switch step {
            case .edit:
                Button("Sort it", action: startSorting)
                    .accessibilityIdentifier("compose-sort-button")
                    .buttonStyle(PorchlightButtonStyle())
                    .disabled(trimmedText.isEmpty)
            case .sorting:
                Button("Sorting…") {}
                    .buttonStyle(PorchlightButtonStyle())
                    .disabled(true)
            case let .review(items, source, code, reason, fallback, latency, model):
                dockPair {
                    Button(isPosting ? "Posting…" : (items.count == 1 ? "Post 1 note" : "Post \(items.count) notes")) {
                        postReviewedCards(
                            items: items, aiSource: source, routeCode: code, routeReason: reason,
                            fallbackReason: fallback, latencyMs: latency, modelVersion: model
                        )
                    }
                    .accessibilityIdentifier("compose-post-button")
                    .buttonStyle(PorchlightButtonStyle())
                }
            case let .queuedNotice(code, reason, fallback):
                dockPair {
                    Button(isPosting ? "Saving…" : "Save note for later") {
                        postPending(routeCode: code, routeReason: reason, fallbackReason: fallback)
                    }
                    .accessibilityIdentifier("compose-save-offline-button")
                    .buttonStyle(PorchlightButtonStyle())
                }
            }
        }
        .padding(.horizontal, 20)
        .padding(.top, 16)
        .padding(.bottom, 4)
        .background(alignment: .top) {
            VStack(spacing: 0) {
                HairlineDivider()
                PorchlightColor.paper.ignoresSafeArea(edges: .bottom)
            }
        }
    }

    private func dockPair<Primary: View>(@ViewBuilder primary: () -> Primary) -> some View {
        let layout = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(spacing: 10)) : AnyLayout(HStackLayout(spacing: 10))
        return layout {
            Button("Edit note") {
                localError = nil
                step = .edit
            }
            .buttonStyle(PorchlightButtonStyle(primary: false))
            .frame(width: typeSize.isAccessibilitySize ? nil : editButtonWidth)
            primary()
        }
        .disabled(isPosting)
    }

    private func removeDraft(_ id: UUID) {
        guard case let .review(items, source, code, reason, fallback, latency, model) = step else { return }
        let remaining = items.filter { $0.id != id }
        guard !remaining.isEmpty else { return }
        step = .review(
            items: remaining, aiSource: source, routeCode: code, routeReason: reason,
            fallbackReason: fallback, latencyMs: latency, modelVersion: model
        )
    }

    private func startSorting() {
        let text = trimmedText
        guard !text.isEmpty else { return }
        localError = nil
        editingNote = false
        conformalDeferred = false

        if store.authService.displayName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            let cleanName = optionalName.trimmingCharacters(in: .whitespacesAndNewlines)
            if !cleanName.isEmpty {
                Task {
                    _ = await store.authService.saveIdentity(
                        rawName: cleanName,
                        rawBoardId: nil,
                        isOffline: store.isEffectivelyOffline
                    )
                }
            }
        }

        let decision = store.routeForNote(text)
        if decision.route == .queue {
            step = .queuedNotice(
                routeCode: decision.code,
                routeReason: decision.reason,
                fallbackReason: nil
            )
            return
        }

        sortingStarted = .now
        step = .sorting(
            routeTarget: decision.route,
            phoneOnly: decision.route == .onDevice && store.isEffectivelyOffline
        )
        Task {
            let result = await store.structureNote(text, decision: decision) { _ in
                withAnimation(reduceMotion ? nil : .easeInOut(duration: 0.3)) {
                    conformalDeferred = true
                }
                UIAccessibility.post(
                    notification: .announcement,
                    argument: "This phone wasn't sure — asking the cloud"
                )
            }
            switch result {
            case let .structured(items, aiSource, routeCode, routeReason, fallbackReason, latencyMs, modelVersion, _):
                reviewID = UUID()
                step = .review(
                    items: items,
                    aiSource: aiSource,
                    routeCode: routeCode,
                    routeReason: routeReason,
                    fallbackReason: fallbackReason,
                    latencyMs: latencyMs,
                    modelVersion: modelVersion
                )

            case let .queued(routeCode, routeReason, fallbackReason, _, _):
                if store.isEffectivelyOffline {
                    step = .queuedNotice(
                        routeCode: routeCode,
                        routeReason: routeReason,
                        fallbackReason: fallbackReason
                    )
                } else {
                    localError = "Couldn’t sort your note. Your words are still here. Try again."
                    step = .edit
                }
            }
        }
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

private struct ComposeAuthor: View {
    let name: String

    var body: some View {
        Text(name)
            .font(PorchlightFont.sans(13, weight: .semibold, relativeTo: .footnote))
            .foregroundStyle(PorchlightColor.ink2)
    }
}

private struct ComposeReview: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let note: String
    let author: String
    let items: [StructuredCardDraft]
    let source: AiSource
    let routeCode: RouteCode
    let isOffline: Bool
    let latency: Int
    let isPosting: Bool
    let remove: (UUID) -> Void

    @State private var animationStart = Date.now
    @State private var animationFinished = false

    private var engine: Color { PorchlightColor.engine(source) }

    private var sortBanner: DisplayHelpers.SortResultBanner {
        DisplayHelpers.formatSortResultBanner(
            source: source,
            latencyMs: latency,
            routeCode: routeCode
        )
    }

    var body: some View {
        let banner = sortBanner
        let bannerAccent: Color = banner.tone == .phone
            ? PorchlightColor.lampEdge
            : (banner.tone == .cloud ? PorchlightColor.cloudInk : PorchlightColor.ink3)
        let kickerColor: Color = banner.tone == .phone
            ? PorchlightColor.lampInk
            : (banner.tone == .cloud ? PorchlightColor.cloudInk : PorchlightColor.ink2)

        return VStack(alignment: .leading, spacing: 22) {
            VStack(alignment: .leading, spacing: 4) {
                Text(banner.kicker)
                    .font(PorchlightFont.sans(11, weight: .bold, relativeTo: .caption2))
                    .tracking(0.8)
                    .foregroundStyle(kickerColor)
                Text(banner.headline)
                    .font(PorchlightFont.sans(16, weight: .bold, relativeTo: .body).monospacedDigit())
                    .foregroundStyle(PorchlightColor.ink)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .padding(.leading, 14)
            .padding(.trailing, 12)
            .padding(.vertical, 12)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(PorchlightColor.paperRaised)
            .overlay(alignment: .leading) {
                Rectangle()
                    .fill(bannerAccent)
                    .frame(width: 4)
                    .accessibilityHidden(true)
            }
            .accessibilityElement(children: .combine)

            VStack(alignment: .leading, spacing: 8) {
                ComposeAuthor(name: author)
                markedNote
            }
            .padding(.leading, 16)
            .frame(maxWidth: .infinity, alignment: .leading)
            .overlay(alignment: .leading) {
                if source == .onDevice {
                    OnDeviceEdge().padding(.vertical, 4)
                } else if source == .cloud {
                    CloudEdge().padding(.vertical, 4)
                }
            }

            VStack(alignment: .leading, spacing: 0) {
                resultsHeading
                ForEach(Array(items.enumerated()), id: \.element.id) { index, draft in
                    draftRow(draft, index: index)
                }
                if items.contains(where: { $0.quote != nil }) {
                    Text("The marked words show where each note came from.")
                        .font(PorchlightFont.sans(13, relativeTo: .footnote))
                        .foregroundStyle(PorchlightColor.ink3)
                        .padding(.top, 18)
                }
            }
        }
        .task(id: reduceMotion) {
            if reduceMotion {
                animationFinished = true
            }
            guard !animationFinished else { return }
            animationStart = .now
            try? await Task.sleep(for: .seconds(2.5))
            if !Task.isCancelled { animationFinished = true }
        }
    }

    private var markedNote: some View {
        let marked = markedText()
            .font(PorchlightFont.note)
            .lineSpacing(6)
            .frame(minHeight: 186, alignment: .topLeading)
            .fixedSize(horizontal: false, vertical: true)
        return TimelineView(.animation(paused: reduceMotion || animationFinished)) { timeline in
            marked.textRenderer(QuoteHighlightRenderer(
                elapsed: reduceMotion || animationFinished ? .infinity : timeline.date.timeIntervalSince(animationStart),
                mark: source == .onDevice ? PorchlightColor.lampMark : PorchlightColor.cloudMark
            ))
        }
        .accessibilityLabel(note)
    }

    private var resultsHeading: some View {
        let title = items.count == 1 ? "1 note found" : "\(items.count) notes found"
        return VStack(alignment: .leading, spacing: 8) {
            Text(title)
                .font(PorchlightFont.sans(15, weight: .semibold, relativeTo: .subheadline))
                .accessibilityAddTraits(.isHeader)
                .frame(maxWidth: .infinity, alignment: .leading)
            HairlineDivider(color: PorchlightColor.ink, height: 1.5)
        }
    }

    private func draftRow(_ draft: StructuredCardDraft, index: Int) -> some View {
        let urgency = DisplayHelpers.getMarginBadge(kind: draft.kind, urgency: draft.urgency)
        let people = draft.peopleCount.map { "\($0) \($0 == 1 ? "person" : "people")" }
        let meta = [DisplayHelpers.formatPlace(locationHint: draft.locationHint, street: draft.street), people].compactMap { $0 }.joined(separator: " · ")
        let sourceTagLabel = source == .onDevice ? "ON THIS PHONE" : "CLOUD"
        return VStack(alignment: .leading, spacing: 0) {
            VStack(alignment: .leading, spacing: 6) {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text("\(index + 1)")
                        .font(PorchlightFont.sans(13, weight: .bold, relativeTo: .footnote))
                        .foregroundStyle(engine)
                        .accessibilityLabel("Note \(index + 1)")
                    Text(urgency.word)
                        .font(PorchlightFont.urgency)
                        .foregroundStyle(PorchlightColor.urgency(urgency.tone, kind: draft.kind))
                    Text(sourceTagLabel)
                        .font(PorchlightFont.sans(11, weight: .bold, relativeTo: .caption2))
                        .tracking(0.7)
                        .foregroundStyle(engine)
                    Spacer()
                    if items.count > 1 {
                        Button("Remove") { remove(draft.id) }
                            .accessibilityLabel("Remove note \(index + 1)")
                            .buttonStyle(PorchlightTextButtonStyle())
                            .disabled(isPosting)
                    }
                }
                Text(draft.quote.map { "“\($0)”" } ?? draft.summary)
                    .font(PorchlightFont.quote)
                    .lineSpacing(3)
                if !meta.isEmpty {
                    Text(meta)
                        .font(PorchlightFont.sans(13.5, relativeTo: .footnote))
                        .foregroundStyle(PorchlightColor.ink3)
                        .padding(.top, 2)
                }
                ForEach(Array(groundedLines(for: draft).prefix(2).enumerated()), id: \.offset) { _, line in
                    Text(line)
                        .font(PorchlightFont.sans(13, relativeTo: .footnote).monospacedDigit())
                        .foregroundStyle(PorchlightColor.ink2)
                }
                if draft.needsSecondCheck && source == .onDevice {
                    Text(
                        isOffline
                        ? "Posted from this phone. Marked for a second look."
                        : "Sorted on this phone · marked for a second look"
                    )
                    .font(PorchlightFont.sans(12.5, weight: .medium, relativeTo: .caption))
                    .foregroundStyle(PorchlightColor.lampInk)
                }
            }
            .padding(.leading, 16)
            .padding(.top, items.count > 1 ? 4 : 16)
            .padding(.bottom, 16)
            .overlay(alignment: .leading) {
                if source == .onDevice {
                    OnDeviceEdge().padding(.vertical, 18)
                } else if source == .cloud {
                    CloudEdge().padding(.vertical, 18)
                }
            }
            HairlineDivider()
        }
        .modifier(DraftArrival(index: index, reduceMotion: reduceMotion))
    }

    private func groundedLines(for draft: StructuredCardDraft) -> [String] {
        var out: [String] = []
        if let hazard = draft.hazard {
            out.append("Road · “\(hazard.quote)”")
        }
        if let deadline = draft.deadline {
            let hStr = String(format: "%.1f", max(0.1, deadline.hoursRemaining)).replacingOccurrences(of: ".0", with: "")
            out.append("Clock · ~\(hStr)h left (\(deadline.resourceLabel)) · “\(deadline.quote)”")
        }
        if let supply = draft.supplyCapability, out.count < 2 {
            out.append("Can share · \(supply.capacityCount)× \(supply.item) · “\(supply.quote)”")
        }
        return out
    }

    private func markedText() -> Text {
        // Match the original spelling and whitespace for quotes the validator accepted.
        let matches: [(range: Range<String.Index>, index: Int)] = items.enumerated().compactMap { index, draft in
            guard let quote = draft.quote else { return nil }
            let pattern = quote.split(separator: " ")
                .map { NSRegularExpression.escapedPattern(for: String($0)) }.joined(separator: #"\s+"#)
            guard !pattern.isEmpty, let range = note.range(of: pattern, options: [.regularExpression, .caseInsensitive])
            else { return nil }
            return (range, index)
        }
        let boundaries = Set(matches.flatMap { [$0.range.lowerBound, $0.range.upperBound] }
            + [note.startIndex, note.endIndex]).sorted()
        var text = Text(verbatim: "")
        for (start, end) in zip(boundaries, boundaries.dropFirst()) {
            let fragment = Text(verbatim: String(note[start..<end]))
            if let match = matches.first(where: { $0.range.contains(start) }) {
                text = Text("\(text)\(fragment.customAttribute(QuoteMark(index: match.index)))")
            } else {
                text = Text("\(text)\(fragment)")
            }
            for match in matches where match.range.upperBound == end {
                let number = Text(verbatim: "\u{202F}\(match.index + 1)")
                    .font(PorchlightFont.sans(11, weight: .bold, relativeTo: .caption2))
                    .baselineOffset(7)
                    .foregroundColor(engine)
                    .customAttribute(QuoteNumber(index: match.index))
                text = Text("\(text)\(number)")
            }
        }
        return text
    }
}

private struct DraftArrival: ViewModifier {
    let index: Int
    let reduceMotion: Bool
    @State private var arrived = false

    func body(content: Content) -> some View {
        content
            .opacity(arrived || reduceMotion ? 1 : 0)
            .offset(y: arrived || reduceMotion ? 0 : 14)
            .accessibilityHidden(!arrived && !reduceMotion)
            .allowsHitTesting(arrived || reduceMotion)
            .task(id: reduceMotion) {
                if reduceMotion {
                    arrived = true
                }
                guard !arrived else { return }
                try? await Task.sleep(for: .milliseconds(380 + index * 520))
                guard !Task.isCancelled else { return }
                withAnimation(.timingCurve(0.2, 0.8, 0.2, 1, duration: 0.45)) {
                    arrived = true
                }
            }
    }
}

private struct QuoteMark: TextAttribute { let index: Int }
private struct QuoteNumber: TextAttribute { let index: Int }

private struct QuoteHighlightRenderer: TextRenderer {
    let elapsed: TimeInterval
    let mark: Color
    private static let ease = UnitCurve.bezier(startControlPoint: .init(x: 0.2, y: 0.8),
                                               endControlPoint: .init(x: 0.2, y: 1))

    func draw(layout: Text.Layout, in context: inout GraphicsContext) {
        let runs = layout.flatMap { $0 }
        var widths: [Int: CGFloat] = [:]
        for run in runs {
            if let quote = run[QuoteMark.self] {
                widths[quote.index, default: 0] += run.typographicBounds.rect.width
            }
        }

        var drawn: [Int: CGFloat] = [:]
        for run in runs {
            if let quote = run[QuoteMark.self] {
                let rect = run.typographicBounds.rect
                let offset = drawn[quote.index, default: 0]
                let time = elapsed - 0.12 - Double(quote.index) * 0.52
                let progress = Self.ease.value(at: min(1, max(0, time / 0.7)))
                let width = min(rect.width, (widths[quote.index] ?? 0) * progress - offset)
                if width > 0 {
                    let band = CGRect(x: rect.minX, y: rect.minY + rect.height * 0.43,
                                      width: width, height: rect.height * 0.48)
                    context.fill(Path(roundedRect: band, cornerRadius: 2), with: .color(mark))
                }
                drawn[quote.index] = offset + rect.width
            }
        }

        for run in runs {
            var text = context
            if let number = run[QuoteNumber.self] {
                let time = elapsed - 0.62 - Double(number.index) * 0.52
                text.opacity = min(1, max(0, time / 0.3))
            }
            text.draw(run)
        }
    }
}
