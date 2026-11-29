import SwiftUI

/// First screen: start a board for your street, join a neighbor's board, or open the Swannanoa demo.
struct HomeView: View {
    @Bindable var store: AppStore

    @State private var codeInput = ""
    @State private var joinError: String?
    @State private var checking = false
    @State private var showingCreateBoard = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 28) {
                HStack(spacing: 12) {
                    PorchlightMark()
                        .frame(width: 40, height: 28)
                        .accessibilityHidden(true)
                    Text("Porchlight")
                        .font(PorchlightFont.sans(22, weight: .bold, relativeTo: .title3))
                        .foregroundStyle(PorchlightColor.ink)
                }
                .accessibilityElement(children: .combine)
                .accessibilityAddTraits(.isHeader)

                VStack(alignment: .leading, spacing: 12) {
                    Text("A neighborhood board that keeps working when the network doesn't.")
                        .font(PorchlightFont.headline)
                        .foregroundStyle(PorchlightColor.ink)
                        .fixedSize(horizontal: false, vertical: true)
                    Text("Neighbors post what they need or can share, in their own words. Each phone sorts notes on its own, passes them phone to phone when there is no signal, and syncs when the signal comes back.")
                        .font(PorchlightFont.sans(16, relativeTo: .body))
                        .foregroundStyle(PorchlightColor.ink2)
                        .fixedSize(horizontal: false, vertical: true)
                }

                if store.isEffectivelyOffline {
                    Text("No signal right now. Starting or joining a new board needs a connection once.")
                        .font(PorchlightFont.sans(14, relativeTo: .subheadline))
                        .foregroundStyle(PorchlightColor.ink2)
                        .padding(12)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(PorchlightColor.rule, lineWidth: 1.5))
                }

                section(title: "Start a board for your street") {
                    Text("Find your street on the map. Porchlight saves the streets and buildings around it to this phone, so the board works with no signal. Then share the link with neighbors.")
                        .font(PorchlightFont.sans(15, relativeTo: .body))
                        .foregroundStyle(PorchlightColor.ink2)
                        .fixedSize(horizontal: false, vertical: true)
                    Button("Start a board") { showingCreateBoard = true }
                        .accessibilityIdentifier("home-start-board")
                        .buttonStyle(PorchlightButtonStyle())
                }

                section(title: "Join a neighbor's board") {
                    Text("Board link or code")
                        .font(PorchlightFont.sans(12, weight: .medium, relativeTo: .caption))
                        .foregroundStyle(PorchlightColor.ink3)
                    TextField("Board link or code", text: $codeInput,
                              prompt: Text("oak-street-4f2a").foregroundStyle(PorchlightColor.ink3))
                        .accessibilityIdentifier("home-join-field")
                        .font(PorchlightFont.sans(16, relativeTo: .body))
                        .foregroundStyle(PorchlightColor.ink)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .submitLabel(.go)
                        .onSubmit(join)
                        .padding(.horizontal, 12)
                        .frame(minHeight: 52)
                        .background(PorchlightColor.paperRaised, in: .rect(cornerRadius: 12))
                        .overlay(RoundedRectangle(cornerRadius: 12)
                            .strokeBorder(joinError == nil ? PorchlightColor.rule : PorchlightColor.critical, lineWidth: 1.5))
                        .onChange(of: codeInput) { _, _ in joinError = nil }
                    if let joinError {
                        Text(joinError)
                            .font(PorchlightFont.sans(14, weight: .medium, relativeTo: .footnote))
                            .foregroundStyle(PorchlightColor.critical)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    Button(checking ? "Checking…" : "Open board", action: join)
                        .accessibilityIdentifier("home-join-button")
                        .buttonStyle(PorchlightButtonStyle(primary: false))
                        .disabled(checking)
                }

                VStack(alignment: .leading, spacing: 10) {
                    Text("DEMO")
                        .font(PorchlightFont.sans(12, weight: .bold, relativeTo: .caption))
                        .tracking(0.8)
                        .foregroundStyle(PorchlightColor.lampInk)
                    Text("See it on a sample board first")
                        .font(PorchlightFont.sans(19, weight: .bold, relativeTo: .title3))
                        .foregroundStyle(PorchlightColor.ink)
                    Text("Swannanoa, North Carolina, after flooding cut off roads. The board is filled with sample notes from made-up neighbors, so you can try sorting, carrying notes phone to phone, and the walking round without touching a real neighborhood.")
                        .font(PorchlightFont.sans(15, relativeTo: .body))
                        .foregroundStyle(PorchlightColor.ink2)
                        .fixedSize(horizontal: false, vertical: true)
                    Button("Open the Swannanoa demo") {
                        store.openBoardFromHome(DisplayHelpers.defaultBoardId)
                    }
                    .accessibilityIdentifier("home-open-demo")
                    .buttonStyle(PorchlightButtonStyle(primary: false))
                }
                .padding(20)
                .background(PorchlightColor.paperRaised, in: .rect(cornerRadius: 16))
                .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(PorchlightColor.rule, lineWidth: 1.5))

                Text("Works on iPhone and in Chrome. Open source, Apache-2.0.")
                    .font(PorchlightFont.sans(13, relativeTo: .footnote))
                    .foregroundStyle(PorchlightColor.ink3)
            }
            .padding(.horizontal, 24)
            .padding(.vertical, 28)
        }
        .background(PorchlightColor.paper.ignoresSafeArea())
        .sheet(isPresented: $showingCreateBoard) {
            CreateBoardSheet(store: store)
                .presentationCornerRadius(26)
        }
    }

    @ViewBuilder
    private func section<Content: View>(title: String, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            HairlineDivider(color: PorchlightColor.ink, height: 1.5)
                .padding(.bottom, 12)
            Text(title)
                .font(PorchlightFont.sans(19, weight: .bold, relativeTo: .title3))
                .foregroundStyle(PorchlightColor.ink)
                .accessibilityAddTraits(.isHeader)
            content()
        }
    }

    private func join() {
        guard let boardId = BoardLinkParser.parse(codeInput) else {
            joinError = "Paste the board link a neighbor sent you, or type its code."
            return
        }
        checking = true
        joinError = nil
        Task {
            let exists = await store.boardExists(boardId)
            checking = false
            if exists == false {
                joinError = "No board with the code \"\(boardId)\". Check the link, or start a board for your street."
                return
            }
            store.openBoardFromHome(boardId)
        }
    }
}

/// The Porchlight mark (brand/make_logo.py): a roofline over a lit porch light, flat shapes.
struct PorchlightMark: View {
    var body: some View {
        Canvas { ctx, size in
            // Source geometry spans x 176…848, y 276…748 (672 × 472) on a 1024 grid.
            let sx = size.width / 672, sy = size.height / 472
            func p(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: (x - 176) * sx, y: (y - 276) * sy) }
            var roof = Path()
            roof.move(to: p(176, 588)); roof.addLine(to: p(512, 276)); roof.addLine(to: p(848, 588))
            roof.addLine(to: p(848, 678)); roof.addLine(to: p(512, 366)); roof.addLine(to: p(176, 678)); roof.closeSubpath()
            ctx.fill(roof, with: .color(PorchlightColor.ink))
            ctx.fill(Path(CGRect(origin: p(412, 548), size: CGSize(width: 200 * sx, height: 200 * sy))),
                     with: .color(Color(red: 240 / 255, green: 173 / 255, blue: 72 / 255)))
        }
    }
}
