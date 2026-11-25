import AVFoundation
import CoreImage
import CryptoKit
import SwiftUI
import UIKit
import Vision

enum ZeroRadioCarrierTab: String, CaseIterable, Sendable {
    case qr = "Optical QR"
    case sound = "Sound"
}

enum ZeroRadioDirection: String, CaseIterable, Sendable {
    case send = "Send"
    case receive = "Receive"
}

enum ZeroRadioQrCadence: String, CaseIterable, Sendable {
    case slow = "Steady"
    case standard = "Faster"
    case manual = "Step manually"
}

enum ZeroRadioQrPayloadKind: String, Sendable {
    case cards = "Board notices"
    case calibration = "Safety rules"
    case sortResponse = "Sort reply"
}

struct ZeroRadioShareSheet: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    let boardId: String
    let streetNames: [String]
    let cards: [CardDoc]
    var calibrationProfile: CalibrationProfileDoc? = nil
    var signingPrivateKey: Curve25519.Signing.PrivateKey? = nil
    var onImportedCards: (([CardDoc]) -> Void)? = nil
    var onImportedCalibration: ((CalibrationProfileDoc) -> Void)? = nil
    var onSortRequestReceived: ((RelaySortRequest) async -> RelaySortResponse?)? = nil
    var onSortResponseReceived: ((RelaySortResponse) -> Void)? = nil

    @StateObject private var acousticService = AcousticModemService()
    @State private var selectedTab: ZeroRadioCarrierTab = .qr
    @State private var direction: ZeroRadioDirection = .send
    @State private var includeCalibration = true
    @State private var qrCadence: ZeroRadioQrCadence = .standard
    @State private var qrSendPayloadKind: ZeroRadioQrPayloadKind = .cards
    @State private var acousticProfile: AcousticProfile = .radioSafe

    @State private var ephemeralKey = Curve25519.Signing.PrivateKey()
    @State private var cardsPacket: Data?
    @State private var calPacket: Data?
    @State private var sortResponsePacket: Data?
    @State private var qrEncoder: FountainEncoder?
    @State private var qrCurrentDroplet = ""
    @State private var qrFrameIndex = 0
    @State private var qrTimerTask: Task<Void, Never>?

    @State private var qrDecoder = FountainDecoder()
    @State private var qrSolvedCount = 0
    @State private var qrTotalParts = 0
    @State private var qrStatusText = "Point camera at a Porchlight optical QR stream"
    @State private var qrErrorText: String?
    @State private var cameraRunning = false
    @State private var manualDroplet = ""

    private var streetDict: StreetDictionary {
        PorchCodec.buildStreetDictionary(streetNames)
    }

    private var activePrivateKey: Curve25519.Signing.PrivateKey {
        signingPrivateKey ?? ephemeralKey
    }

    private var hasCalibration: Bool {
        guard let calibrationProfile else { return false }
        return !calibrationProfile.sig.isEmpty
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                SheetHeading(title: "Share without signal") {
                    stopAllActivity()
                    dismiss()
                }

                // Underlined carrier tabs
                HStack(spacing: 24) {
                    ForEach(ZeroRadioCarrierTab.allCases, id: \.self) { tab in
                        Button {
                            selectedTab = tab
                        } label: {
                            VStack(spacing: 6) {
                                Text(tab.rawValue)
                                    .font(PorchlightFont.sans(15, weight: selectedTab == tab ? .semibold : .medium))
                                    .foregroundStyle(selectedTab == tab ? PorchlightColor.ink : PorchlightColor.ink3)
                                Rectangle()
                                    .fill(selectedTab == tab ? PorchlightColor.ink : .clear)
                                    .frame(height: 2)
                            }
                            .frame(minHeight: 44)
                        }
                        .buttonStyle(.plain)
                    }
                    Spacer()
                }
                .overlay(alignment: .bottom) { HairlineDivider() }

                // Direction toggle + calibration inclusion
                HStack(spacing: 18) {
                    ForEach(ZeroRadioDirection.allCases, id: \.self) { dir in
                        Button {
                            direction = dir
                        } label: {
                            VStack(spacing: 4) {
                                Text(dir.rawValue)
                                    .font(PorchlightFont.sans(14, weight: direction == dir ? .semibold : .medium))
                                    .foregroundStyle(direction == dir ? PorchlightColor.ink : PorchlightColor.ink3)
                                Rectangle()
                                    .fill(direction == dir ? PorchlightColor.ink : .clear)
                                    .frame(height: 2)
                            }
                            .frame(minHeight: 44)
                        }
                        .buttonStyle(.plain)
                    }

                    Spacer()

                    if direction == .send && hasCalibration {
                        Toggle("Include safety rules", isOn: $includeCalibration)
                            .font(PorchlightFont.sans(14, weight: .medium))
                            .foregroundStyle(PorchlightColor.ink2)
                            .labelsHidden()
                        Text("Include safety rules")
                            .font(PorchlightFont.sans(14, weight: .medium))
                            .foregroundStyle(PorchlightColor.ink2)
                    }
                }

                // Byte summary metadata row
                VStack(spacing: 0) {
                    HairlineDivider()
                    HStack {
                        Text("\(min(cards.count, 60)) board notices packed")
                        Spacer()
                        Text("\((cardsPacket?.count ?? 0) + (calPacket?.count ?? 0)) bytes · signed by this phone")
                    }
                    .font(PorchlightFont.sans(13.5, relativeTo: .footnote).monospacedDigit())
                    .foregroundStyle(PorchlightColor.ink2)
                    .padding(.vertical, 10)
                    HairlineDivider()
                }

                if selectedTab == .qr && direction == .send {
                    qrSenderSection
                } else if selectedTab == .qr && direction == .receive {
                    qrReceiverSection
                } else if selectedTab == .sound && direction == .send {
                    soundSenderSection
                } else {
                    soundReceiverSection
                }
            }
            .padding(.horizontal, 24)
            .padding(.vertical, 16)
        }
        .background(PorchlightColor.paper.ignoresSafeArea())
        .onAppear {
            if reduceMotion {
                qrCadence = .manual
            }
            rebuildOutgoingPackets()
            restartQrStreamLoop()
        }
        .onChange(of: cards) { _, _ in
            rebuildOutgoingPackets()
        }
        .onChange(of: includeCalibration) { _, _ in
            rebuildOutgoingPackets()
        }
        .onChange(of: qrSendPayloadKind) { _, _ in
            rebuildQrEncoder()
        }
        .onChange(of: qrCadence) { _, _ in
            restartQrStreamLoop()
        }
        .onChange(of: selectedTab) { _, _ in
            restartQrStreamLoop()
            if selectedTab != .qr { cameraRunning = false }
            if selectedTab != .sound { acousticService.stopListening() }
        }
        .onChange(of: direction) { _, _ in
            restartQrStreamLoop()
            if direction != .receive {
                cameraRunning = false
                acousticService.stopListening()
            }
        }
        .onDisappear {
            stopAllActivity()
        }
    }

    @ViewBuilder
    private var qrSenderSection: some View {
        VStack(alignment: .leading, spacing: 14) {
            if let qrImage = generatePorchQrImage(for: qrCurrentDroplet) {
                Image(uiImage: qrImage)
                    .interpolation(.none)
                    .resizable()
                    .aspectRatio(1, contentMode: .fit)
                    .frame(maxWidth: 280)
                    .padding(16)
                    .background(Color(uiColor: UIColor(red: 0.965, green: 0.949, blue: 0.918, alpha: 1)))
                    .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(PorchlightColor.rule, lineWidth: 1.5))
                    .clipShape(.rect(cornerRadius: 16))
                    .frame(maxWidth: .infinity)
            }

            Text(qrStreamStatusLine)
                .font(PorchlightFont.sans(14.5, relativeTo: .subheadline).monospacedDigit())
                .foregroundStyle(PorchlightColor.ink2)

            if hasCalibration || sortResponsePacket != nil {
                HStack(spacing: 16) {
                    qrPayloadTab(.cards)
                    if hasCalibration && calPacket != nil {
                        qrPayloadTab(.calibration)
                    }
                    if sortResponsePacket != nil {
                        qrPayloadTab(.sortResponse)
                    }
                }
            }

            HStack(spacing: 16) {
                ForEach(ZeroRadioQrCadence.allCases, id: \.self) { cadence in
                    Button {
                        qrCadence = cadence
                    } label: {
                        VStack(spacing: 4) {
                            Text(cadence.rawValue)
                                .font(PorchlightFont.sans(14, weight: qrCadence == cadence ? .semibold : .medium))
                                .foregroundStyle(qrCadence == cadence ? PorchlightColor.ink : PorchlightColor.ink3)
                            Rectangle()
                                .fill(qrCadence == cadence ? PorchlightColor.ink : .clear)
                                .frame(height: 2)
                        }
                        .frame(minHeight: 44)
                    }
                    .buttonStyle(.plain)
                }
            }

            if qrCadence == .manual {
                Button("Next frame") {
                    stepNextQrFrame()
                }
                .buttonStyle(PorchlightButtonStyle(primary: false))
            }
        }
    }

    @ViewBuilder
    private var qrReceiverSection: some View {
        VStack(alignment: .leading, spacing: 14) {
            GeometryReader { proxy in
                let fraction = qrTotalParts > 0 ? min(1.0, Double(qrSolvedCount) / Double(qrTotalParts)) : 0.0
                Rectangle()
                    .fill(PorchlightColor.ink)
                    .frame(width: proxy.size.width * fraction)
            }
            .frame(height: 2)
            .background(PorchlightColor.rule)

            Text(qrErrorText ?? qrStatusText)
                .font(PorchlightFont.sans(14.5, weight: qrStatusText.hasPrefix("Verified") ? .semibold : .regular).monospacedDigit())
                .foregroundStyle(
                    qrErrorText != nil
                        ? PorchlightColor.critical
                        : (qrStatusText.hasPrefix("Verified") ? PorchlightColor.share : PorchlightColor.ink2)
                )

            if cameraRunning {
                QrCameraScannerView { code in
                    ingestQrDroplet(code)
                }
                .frame(height: 260)
                .clipShape(.rect(cornerRadius: 16))
                .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(PorchlightColor.rule, lineWidth: 1.5))
            }

            Button(cameraRunning ? "Stop camera" : "Start QR camera") {
                qrErrorText = nil
                cameraRunning.toggle()
            }
            .buttonStyle(PorchlightButtonStyle(primary: true))

            VStack(alignment: .leading, spacing: 6) {
                Text("Paste code text")
                    .font(PorchlightFont.sans(13.5, weight: .semibold))
                    .foregroundStyle(PorchlightColor.ink2)

                TextField("Paste code text…", text: $manualDroplet)
                    .font(PorchlightFont.sans(15))
                    .padding(12)
                    .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(PorchlightColor.rule, lineWidth: 1.5))
            }

            Button("Import code") {
                ingestQrDroplet(manualDroplet)
                manualDroplet = ""
            }
            .buttonStyle(PorchlightButtonStyle(primary: false))
            .disabled(manualDroplet.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)

            Button("Reset scan session") {
                qrDecoder = FountainDecoder()
                qrSolvedCount = 0
                qrTotalParts = 0
                qrErrorText = nil
                qrStatusText = "Point camera at a Porchlight optical QR stream"
            }
            .buttonStyle(PorchlightTextButtonStyle())
        }
    }

    @ViewBuilder
    private var soundSenderSection: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 16) {
                ForEach(AcousticProfile.allCases, id: \.self) { prof in
                    Button {
                        acousticProfile = prof
                    } label: {
                        VStack(spacing: 4) {
                            Text(prof.displayLabel)
                                .font(PorchlightFont.sans(14, weight: acousticProfile == prof ? .semibold : .medium))
                                .foregroundStyle(acousticProfile == prof ? PorchlightColor.ink : PorchlightColor.ink3)
                            Rectangle()
                                .fill(acousticProfile == prof ? PorchlightColor.ink : .clear)
                                .frame(height: 2)
                        }
                        .frame(minHeight: 44)
                    }
                    .buttonStyle(.plain)
                }
            }

            if acousticService.isPlaying {
                ProgressRuleView(color: PorchlightColor.ink)
            } else {
                HairlineDivider(height: 2)
            }

            let estDuration = cardsPacket.map {
                AcousticModemDSP.estimateDurationSec(packetLen: $0.count, profile: acousticProfile)
            } ?? 0.0
            Text(acousticService.lastError ?? String(format: "Sending %d notices by sound (%.1f s) — hold near walkie-talkie mic", min(cards.count, 60), estDuration))
                .font(PorchlightFont.sans(14.5).monospacedDigit())
                .foregroundStyle(acousticService.lastError != nil ? PorchlightColor.critical : PorchlightColor.ink2)

            Button(acousticService.isPlaying ? "Playing sound burst…" : "Send by sound") {
                guard let packet = cardsPacket else { return }
                Task {
                    await acousticService.sendPacket(packet, profile: acousticProfile)
                    if let calPacket {
                        await acousticService.sendPacket(calPacket, profile: acousticProfile)
                    }
                }
            }
            .buttonStyle(PorchlightButtonStyle(primary: true))
            .disabled(cardsPacket == nil || acousticService.isPlaying)
        }
    }

    @ViewBuilder
    private var soundReceiverSection: some View {
        VStack(alignment: .leading, spacing: 14) {
            if acousticService.isListening && acousticService.rxProgress.bytesExpected == 0 {
                ProgressRuleView(color: PorchlightColor.ink)
            } else {
                GeometryReader { proxy in
                    let exp = acousticService.rxProgress.bytesExpected
                    let rec = acousticService.rxProgress.bytesReceived
                    let frac = exp > 0 ? min(1.0, Double(rec) / Double(exp)) : 0.0
                    Rectangle()
                        .fill(PorchlightColor.ink)
                        .frame(width: proxy.size.width * frac)
                }
                .frame(height: 2)
                .background(PorchlightColor.rule)
            }

            Text(acousticService.lastError ?? acousticService.rxProgress.message)
                .font(PorchlightFont.sans(14.5, weight: acousticService.rxProgress.phase == .verified ? .semibold : .regular).monospacedDigit())
                .foregroundStyle(
                    acousticService.lastError != nil
                        ? PorchlightColor.critical
                        : (acousticService.rxProgress.phase == .verified ? PorchlightColor.share : PorchlightColor.ink2)
                )

            Button(acousticService.isListening ? "Stop listening" : "Listen with microphone") {
                if acousticService.isListening {
                    acousticService.stopListening()
                } else {
                    acousticService.startListening { decoded in
                        let fixed = decoded.headerErrorsFixed + decoded.payloadErrorsFixed
                        Task { @MainActor in
                            handleVerifiedWirePacket(decoded.packetData, carrier: .sound, errorsFixed: fixed)
                        }
                    }
                }
            }
            .buttonStyle(PorchlightButtonStyle(primary: true))

            Button("Check sound signal on this phone") {
                guard let packet = cardsPacket else { return }
                do {
                    let pcm = try AcousticModemDSP.encodePacketToAudio(packet, profile: acousticProfile)
                    switch AcousticModemDSP.decodeAudioToPacket(pcm) {
                    case let .success(decoded):
                        let fixed = decoded.headerErrorsFixed + decoded.payloadErrorsFixed
                        handleVerifiedWirePacket(decoded.packetData, carrier: .sound, errorsFixed: fixed)
                    case let .failure(reason):
                        acousticService.lastError = reason
                    }
                } catch {
                    acousticService.lastError = error.localizedDescription
                }
            }
            .buttonStyle(PorchlightButtonStyle(primary: false))
            .disabled(cardsPacket == nil)
        }
    }

    private var qrStreamStatusLine: String {
        switch qrSendPayloadKind {
        case .cards:
            return "Showing \(min(cards.count, 60)) notices\(includeCalibration && hasCalibration ? " + safety rules" : "") · \(qrEncoder?.k ?? 1) parts · frame \(qrFrameIndex) · keep screen steady"
        case .calibration:
            let v = calibrationProfile?.version ?? 0
            return "Sending second-look rules v\(v) · \(qrEncoder?.k ?? 1) parts · frame \(qrFrameIndex)"
        case .sortResponse:
            return "Sending signed neighbor sort reply · \(qrEncoder?.k ?? 1) parts · frame \(qrFrameIndex)"
        }
    }

    @ViewBuilder
    private func qrPayloadTab(_ kind: ZeroRadioQrPayloadKind) -> some View {
        Button {
            qrSendPayloadKind = kind
        } label: {
            VStack(spacing: 4) {
                Text(kind.rawValue)
                    .font(PorchlightFont.sans(13.5, weight: qrSendPayloadKind == kind ? .semibold : .medium))
                    .foregroundStyle(qrSendPayloadKind == kind ? PorchlightColor.ink : PorchlightColor.ink3)
                Rectangle()
                    .fill(qrSendPayloadKind == kind ? PorchlightColor.ink : .clear)
                    .frame(height: 2)
            }
            .frame(minHeight: 44)
        }
        .buttonStyle(.plain)
    }

    private func rebuildOutgoingPackets() {
        let compactInputs = cards.prefix(60).map { CompactCardInput(card: $0) }
        guard let encodedCards = try? PorchCodec.encodeWirePacket(
            boardId: boardId,
            streetDict: streetDict,
            privateKey: activePrivateKey,
            body: .compactCards(compactInputs)
        ) else {
            return
        }
        cardsPacket = encodedCards

        if includeCalibration, let calibrationProfile, !calibrationProfile.sig.isEmpty {
            calPacket = try? PorchCodec.encodeWirePacket(
                boardId: boardId,
                streetDict: streetDict,
                privateKey: activePrivateKey,
                body: .calibrationProfile(calibrationProfile)
            )
        } else {
            calPacket = nil
            if qrSendPayloadKind == .calibration {
                qrSendPayloadKind = .cards
            }
        }

        rebuildQrEncoder()
    }

    private func rebuildQrEncoder() {
        let targetPacket: Data?
        switch qrSendPayloadKind {
        case .cards:
            targetPacket = cardsPacket
        case .calibration:
            targetPacket = calPacket ?? cardsPacket
        case .sortResponse:
            targetPacket = sortResponsePacket ?? cardsPacket
        }
        guard let targetPacket,
              let encoder = try? FountainEncoder(data: targetPacket, sessionId: 0x1200) else {
            return
        }
        qrEncoder = encoder
        let first = encoder.nextDroplet()
        qrCurrentDroplet = first.base45
        qrFrameIndex = 1
    }

    private func stepNextQrFrame() {
        guard let qrEncoder else { return }
        let droplet = qrEncoder.nextDroplet()
        qrCurrentDroplet = droplet.base45
        qrFrameIndex += 1
    }

    private func restartQrStreamLoop() {
        qrTimerTask?.cancel()
        qrTimerTask = nil
        guard selectedTab == .qr, direction == .send, qrCadence != .manual else { return }
        let delayNs: UInt64 = qrCadence == .slow ? 250_000_000 : 167_000_000
        qrTimerTask = Task {
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: delayNs)
                guard !Task.isCancelled else { break }
                stepNextQrFrame()
            }
        }
    }

    private func ingestQrDroplet(_ raw: String) {
        do {
            let status = try qrDecoder.addBase45Droplet(raw)
            switch status {
            case let .inProgress(_, k, solved, received):
                qrSolvedCount = solved
                qrTotalParts = k
                let dropped = max(0, received - solved)
                qrStatusText = k > 0
                    ? "Scanned \(solved) of \(k) parts (\(dropped) drops auto-recovering)"
                    : "Reading optical QR frame…"
            case let .complete(_, k, _, data, _):
                qrSolvedCount = k
                qrTotalParts = k
                handleVerifiedWirePacket(data, carrier: .qr, errorsFixed: 0)
            }
        } catch {
            qrErrorText = error.localizedDescription
        }
    }

    private func handleVerifiedWirePacket(_ data: Data, carrier: ZeroRadioCarrier, errorsFixed: Int) {
        do {
            let decoded = try PorchCodec.decodeWirePacket(data, expectedBoardId: boardId, streetDict: streetDict)
            let nowMs = Int64(Date().timeIntervalSince1970 * 1000)

            switch decoded.body {
            case let .compactCards(compactList):
                let imported = compactList.map {
                    PorchCodec.compactCardToCardDoc(
                        $0,
                        carrier: carrier,
                        senderPubKeyBase64: decoded.senderPubKeyBase64,
                        signatureBase64: decoded.signatureBase64,
                        receivedAtMs: nowMs
                    )
                }
                onImportedCards?(imported)
                let msg = errorsFixed > 0
                    ? "Fixed errors · verified · added \(imported.count) notices"
                    : "Verified · added \(imported.count) notices"
                if carrier == .qr {
                    qrStatusText = msg
                    qrErrorText = nil
                    cameraRunning = false
                }
            case let .calibrationProfile(profile):
                onImportedCalibration?(profile)
                if carrier == .qr {
                    qrStatusText = "Verified coordinator · updated safety rules v\(profile.version)"
                    qrErrorText = nil
                }
            case let .sortRequest(request):
                if let handler = onSortRequestReceived {
                    Task { @MainActor in
                        if let reply = await handler(request),
                           let encodedReply = try? PorchCodec.encodeWirePacket(
                               boardId: boardId,
                               streetDict: streetDict,
                               privateKey: activePrivateKey,
                               body: .sortResponse(reply)
                           ) {
                            sortResponsePacket = encodedReply
                            qrSendPayloadKind = .sortResponse
                            rebuildQrEncoder()
                            if carrier == .qr {
                                qrStatusText = "Sorted neighbor note · reply ready to stream"
                            }
                        } else if carrier == .qr {
                            qrStatusText = "Verified neighbor compute request"
                        }
                    }
                } else if carrier == .qr {
                    qrStatusText = "Verified neighbor compute request"
                }
            case let .sortResponse(response):
                onSortResponseReceived?(response)
                if carrier == .qr { qrStatusText = "Verified neighbor on-device sort response" }
            case let .fullRelayBundle(cards):
                if carrier == .qr {
                    qrStatusText = "Verified full relay bundle (\(cards.count) notices)"
                }
            }
        } catch {
            if carrier == .qr {
                qrErrorText = error.localizedDescription
            } else {
                acousticService.lastError = error.localizedDescription
            }
        }
    }

    private func stopAllActivity() {
        qrTimerTask?.cancel()
        qrTimerTask = nil
        cameraRunning = false
        acousticService.stopListening()
    }

    /// Generates a crisp high-contrast `#1A1814` on `#F6F2EA` QR UIImage using CoreImage.
    private func generatePorchQrImage(for text: String) -> UIImage? {
        guard !text.isEmpty, let filter = CIFilter(name: "CIQRCodeGenerator") else { return nil }
        filter.setValue(Data(text.utf8), forKey: "inputMessage")
        filter.setValue("L", forKey: "inputCorrectionLevel")
        guard let output = filter.outputImage else { return nil }

        let colorFilter = CIFilter(name: "CIFalseColor")
        colorFilter?.setValue(output, forKey: kCIInputImageKey)
        colorFilter?.setValue(CIColor(red: 0x1A / 255.0, green: 0x18 / 255.0, blue: 0x14 / 255.0), forKey: "inputColor0")
        colorFilter?.setValue(CIColor(red: 0xF6 / 255.0, green: 0xF2 / 255.0, blue: 0xEA / 255.0), forKey: "inputColor1")
        guard let colored = colorFilter?.outputImage else { return nil }

        let scaled = colored.transformed(by: CGAffineTransform(scaleX: 8, y: 8))
        let context = CIContext()
        guard let cgImage = context.createCGImage(scaled, from: scaled.extent) else { return nil }
        return UIImage(cgImage: cgImage)
    }
}

private struct QrCameraScannerView: UIViewRepresentable {
    let onCode: (String) -> Void

    func makeCoordinator() -> Coordinator {
        Coordinator(onCode: onCode)
    }

    func makeUIView(context: Context) -> PreviewContainerView {
        let view = PreviewContainerView()
        context.coordinator.start(in: view)
        return view
    }

    func updateUIView(_ uiView: PreviewContainerView, context: Context) {}

    static func dismantleUIView(_ uiView: PreviewContainerView, coordinator: Coordinator) {
        coordinator.stop()
    }

    final class PreviewContainerView: UIView {
        override class var layerClass: AnyClass { AVCaptureVideoPreviewLayer.self }
        var previewLayer: AVCaptureVideoPreviewLayer { layer as! AVCaptureVideoPreviewLayer }
    }

    final class Coordinator: NSObject, AVCaptureVideoDataOutputSampleBufferDelegate, @unchecked Sendable {
        private let onCode: (String) -> Void
        private let session = AVCaptureSession()
        private let queue = DispatchQueue(label: "com.porchlight.qrscanner")
        private var lastScanTime: CFAbsoluteTime = 0

        init(onCode: @escaping (String) -> Void) {
            self.onCode = onCode
        }

        func start(in container: PreviewContainerView) {
            container.previewLayer.session = session
            container.previewLayer.videoGravity = .resizeAspectFill

            queue.async { [session, self] in
                guard let device = AVCaptureDevice.default(for: .video),
                      let input = try? AVCaptureDeviceInput(device: device),
                      session.canAddInput(input) else {
                    return
                }
                session.beginConfiguration()
                session.addInput(input)
                let output = AVCaptureVideoDataOutput()
                output.setSampleBufferDelegate(self, queue: queue)
                if session.canAddOutput(output) {
                    session.addOutput(output)
                }
                session.commitConfiguration()
                session.startRunning()
            }
        }

        func stop() {
            queue.async { [session] in
                if session.isRunning {
                    session.stopRunning()
                }
            }
        }

        func captureOutput(
            _ output: AVCaptureOutput,
            didOutput sampleBuffer: CMSampleBuffer,
            from connection: AVCaptureConnection
        ) {
            let now = CFAbsoluteTimeGetCurrent()
            guard now - lastScanTime >= 0.08,
                  let pixelBuffer = CMSampleBufferGetImageBuffer(sampleBuffer) else {
                return
            }
            lastScanTime = now

            let request = VNDetectBarcodesRequest()
            request.symbologies = [.qr]
            let handler = VNImageRequestHandler(cvPixelBuffer: pixelBuffer, options: [:])
            try? handler.perform([request])
            guard let observations = request.results else { return }
            for obs in observations {
                if let payload = obs.payloadStringValue, !payload.isEmpty {
                    let cb = onCode
                    Task { @MainActor in
                        cb(payload)
                    }
                }
            }
        }
    }
}
