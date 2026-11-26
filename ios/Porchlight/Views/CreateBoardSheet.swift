import SwiftUI

struct CreateBoardSheet: View {
    @Bindable var store: AppStore
    @Environment(\.dismiss) private var dismiss

    @State private var creator = BoardCreatorService()
    @State private var step: Step = .locate
    @State private var addressQuery: String = ""
    @State private var locating: Bool = false
    @State private var locateError: String? = nil

    @State private var center: MapLatLng? = nil
    @State private var placeLabel: String = ""
    @State private var boardName: String = ""
    @State private var boardSuffix: String = {
        let chars = Array("abcdefghijklmnopqrstuvwxyz0123456789")
        return String((0..<4).map { _ in chars.randomElement()! })
    }()

    @State private var creating: Bool = false
    @State private var progressText: String? = nil
    @State private var createError: String? = nil
    @State private var activeTask: Task<Void, Never>? = nil

    private enum Step {
        case locate
        case name
    }

    private var generatedBoardId: String {
        MapBuilder.buildBoardId(
            name: boardName.isEmpty ? "neighborhood" : boardName,
            randomSuffix: boardSuffix
        )
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                SheetHeading(title: "Start a board") {
                    activeTask?.cancel()
                    dismiss()
                }

                HairlineDivider(color: PorchlightColor.ink, height: 1.5)

                if store.isEffectivelyOffline {
                    Text("Creating a board needs signal once. After that the map works offline.")
                        .font(PorchlightFont.sans(13.5, weight: .medium, relativeTo: .footnote))
                        .foregroundStyle(PorchlightColor.critical)
                        .padding(12)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(PorchlightColor.paperRaised, in: .rect(cornerRadius: 12))
                }

                if step == .locate {
                    locateSection
                } else {
                    nameSection
                }
            }
            .padding(.horizontal, 24)
            .padding(.vertical, 20)
        }
        .background(PorchlightColor.paper.ignoresSafeArea())
        .onDisappear {
            activeTask?.cancel()
        }
    }

    private var locateSection: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("Where is your neighborhood?")
                .font(PorchlightFont.title)
                .foregroundStyle(PorchlightColor.ink)

            Text("We'll download the real streets and house footprints from OpenStreetMap so neighbors can see where help is needed even without cell signal.")
                .font(PorchlightFont.sans(14.5, relativeTo: .body))
                .foregroundStyle(PorchlightColor.ink2)

            Button(locating ? "Checking location…" : "Use my location") {
                locateWithGPS()
            }
            .buttonStyle(PorchlightButtonStyle())
            .disabled(locating)

            Text("or")
                .font(PorchlightFont.sans(13, relativeTo: .caption))
                .foregroundStyle(PorchlightColor.ink3)
                .frame(maxWidth: .infinity, alignment: .center)

            VStack(alignment: .leading, spacing: 8) {
                Text("Address or town")
                    .font(PorchlightFont.sans(11, weight: .medium, relativeTo: .caption2))
                    .foregroundStyle(PorchlightColor.ink3)

                TextField(
                    "Address or town",
                    text: $addressQuery,
                    prompt: Text("Black Mountain, NC or 100 Whitson Ave, Swannanoa").foregroundStyle(PorchlightColor.ink3)
                )
                .font(PorchlightFont.sans(15.5, relativeTo: .body))
                .foregroundStyle(PorchlightColor.ink)
                .padding(.horizontal, 12)
                .padding(.vertical, 12)
                .frame(minHeight: 48)
                .background(PorchlightColor.paperRaised, in: .rect(cornerRadius: 12))
                .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(PorchlightColor.rule, lineWidth: 1.5))
                .disabled(locating)
                .onChange(of: addressQuery) { _, _ in
                    if locateError != nil { locateError = nil }
                }
            }

            if let locateError {
                Text(locateError)
                    .font(PorchlightFont.sans(13.5, weight: .medium, relativeTo: .footnote))
                    .foregroundStyle(PorchlightColor.critical)
            }

            Button(locating ? "Looking up…" : "Find neighborhood") {
                locateByAddress()
            }
            .buttonStyle(PorchlightButtonStyle())
            .disabled(locating)
        }
    }

    private var nameSection: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("Name the board")
                .font(PorchlightFont.title)
                .foregroundStyle(PorchlightColor.ink)

            if !placeLabel.isEmpty {
                Text(placeLabel)
                    .font(PorchlightFont.sans(13, relativeTo: .caption))
                    .foregroundStyle(PorchlightColor.ink2)
            }

            VStack(alignment: .leading, spacing: 8) {
                Text("Board name")
                    .font(PorchlightFont.sans(11, weight: .medium, relativeTo: .caption2))
                    .foregroundStyle(PorchlightColor.ink3)

                TextField("Board name", text: $boardName)
                    .font(PorchlightFont.sans(16, relativeTo: .body))
                    .foregroundStyle(PorchlightColor.ink)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 12)
                    .frame(minHeight: 48)
                    .background(PorchlightColor.paperRaised, in: .rect(cornerRadius: 12))
                    .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(PorchlightColor.rule, lineWidth: 1.5))
                    .disabled(creating)
                    .onChange(of: boardName) { _, newValue in
                        if newValue.count > 80 {
                            boardName = String(newValue.prefix(80))
                        }
                        if createError != nil { createError = nil }
                    }

                Text("Board ID: \(generatedBoardId)")
                    .font(PorchlightFont.sans(12.5, relativeTo: .caption).monospacedDigit())
                    .foregroundStyle(PorchlightColor.ink2)

                Text("Streets and buildings within 600 m. Under 700 KB, saved once.")
                    .font(PorchlightFont.sans(12.5, relativeTo: .caption))
                    .foregroundStyle(PorchlightColor.ink3)
            }

            if let progressText {
                VStack(alignment: .leading, spacing: 8) {
                    Text(progressText)
                        .font(PorchlightFont.sans(13.5, relativeTo: .footnote))
                        .foregroundStyle(PorchlightColor.ink2)
                    ProgressRuleView(color: PorchlightColor.ink)
                }
            }

            if let createError {
                Text(createError)
                    .font(PorchlightFont.sans(13.5, weight: .medium, relativeTo: .footnote))
                    .foregroundStyle(PorchlightColor.critical)
            }

            Button(createError != nil ? "Try again" : (creating ? "Creating…" : "Create board")) {
                createBoard()
            }
            .buttonStyle(PorchlightButtonStyle())
            .disabled(creating)

            Button("Change location") {
                activeTask?.cancel()
                createError = nil
                progressText = nil
                step = .locate
            }
            .buttonStyle(PorchlightTextButtonStyle())
            .disabled(creating)
        }
    }

    private func locateWithGPS() {
        locateError = nil
        guard !store.isEffectivelyOffline else {
            locateError = "Creating a board needs signal once. After that the map works offline."
            return
        }
        locating = true
        activeTask?.cancel()
        activeTask = Task {
            do {
                let coords = try await creator.requestCurrentLocation()
                let suggested = await creator.reverseGeocodePlace(lat: coords.lat, lng: coords.lng)
                center = coords
                placeLabel = String(format: "%.4f, %.4f", coords.lat, coords.lng)
                boardName = suggested
                locating = false
                step = .name
            } catch is CancellationError {
                locating = false
            } catch {
                locateError = error.localizedDescription
                locating = false
            }
        }
    }

    private func locateByAddress() {
        locateError = nil
        guard !store.isEffectivelyOffline else {
            locateError = "Creating a board needs signal once. After that the map works offline."
            return
        }
        locating = true
        activeTask?.cancel()
        activeTask = Task {
            do {
                let found = try await creator.geocodeAddress(addressQuery)
                center = MapLatLng(lat: found.lat, lng: found.lng)
                placeLabel = found.displayName
                boardName = found.suggestedName
                locating = false
                step = .name
            } catch is CancellationError {
                locating = false
            } catch {
                locateError = error.localizedDescription
                locating = false
            }
        }
    }

    private func createBoard() {
        guard let center else { return }
        createError = nil
        let cleanName = boardName.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleanName.isEmpty else {
            createError = "Give this board a short name first."
            return
        }
        guard !store.isEffectivelyOffline else {
            createError = "Creating a board needs signal once. After that the map works offline."
            return
        }

        creating = true
        progressText = "Downloading streets and buildings…"
        activeTask?.cancel()
        activeTask = Task {
            do {
                var fetchRadius = MapBuilder.defaultRadiusM
                let osm: OverpassResponse
                do {
                    osm = try await creator.fetchOverpassMap(center: center, radiusM: fetchRadius) { msg in
                        progressText = msg
                    }
                } catch is CancellationError {
                    throw CancellationError()
                } catch {
                    fetchRadius = 400
                    progressText = "Dense area or busy server — trying a closer 400 m view…"
                    osm = try await creator.fetchOverpassMap(center: center, radiusM: fetchRadius) { msg in
                        progressText = msg
                    }
                }

                let buildingEstimate = osm.elements.filter { $0.type == "way" && $0.tags?["building"] != nil }.count
                progressText = buildingEstimate > 0 ? "Drawing \(buildingEstimate) buildings…" : "Drawing local streets…"

                let processed = MapBuilder.processOverpassData(osm, center: center, initialRadiusM: fetchRadius)
                progressText = "Saving the map to the board…"

                let newBoardId = generatedBoardId
                let ok = await store.createAndSwitchToBoard(
                    boardId: newBoardId,
                    name: String(cleanName.prefix(80)),
                    area: String(cleanName.prefix(80)),
                    center: center,
                    processed: processed
                )
                if ok {
                    creating = false
                    dismiss()
                } else {
                    createError = store.errorMessage ?? "Couldn't save the board right now. Check your signal and try again."
                    progressText = nil
                    creating = false
                }
            } catch is CancellationError {
                progressText = nil
                creating = false
            } catch {
                createError = error.localizedDescription
                progressText = nil
                creating = false
            }
        }
    }
}
