# Agent B Brief (Moonshot 12): Zero-Radio Semantic Sync (Semantic Bit-Packing + Walkie-Talkie Acoustic Modem + Optical LT-Fountain QR + Cross-Platform Compute Lending)

Read this whole brief, `prompts/00-moonshot-orchestration.md`, `design/porch/NOTES.md`, `ios/Porchlight/Domain/CardSigner.swift`, `ios/Porchlight/Domain/ComputeLending.swift`, `ios/Porchlight/Domain/RelayProtocol.swift`, and `web/src/lib/cardCrypto.ts` before writing code.
Do **NOT** edit shared files outside your Wave 1 ownership matrix (`App.tsx`, `CardSigner.swift`, `cardCrypto.ts`, `RelayProtocol.swift`, `RelayService.swift`, `AppStore.swift`) during Wave 1; implement standalone domain/DSP/codec modules + isolated UI + cross-language JSON test vectors so Wave 2 mounts them cleanly.

---

## 1. Systems Problem & Why Nobody Did This Before

1. **The Apple Walled Garden + 30 m Ceiling:** Porchlight's existing `RelayService` (`MultipeerConnectivity`) only talks **Apple ↔ Apple** within ~30 m. Look at `prompts/10-porch-relay.md` line 104: *"Read-only. Web can't relay."* Chrome laptops, Android phones, and mixed neighbor devices are completely isolated when cell towers fail.
2. **The Physical Disaster Reality:** After Hurricane Helene, residents separated by washed-out bridges coordinated across miles using cheap **\$25 FRS/GMRS walkie-talkies** and face-to-face checkpoints—neither of which speaks Bluetooth or Wi-Fi Direct. Standard JSON cards (~750 bytes each) cannot cross a 200 bps voice-band acoustic link, and ordinary static QR codes collapse the moment camera focus shakes or a frame drops.
3. **The Breakthrough:**
   - **On-Device AI as a ~20× Semantic Source Coder (`PorchCodec`):** Because both iPhone and Chrome already hold the exact same OSM `namedStreets` list (`map/v1`) and on-device models have already distilled unstructured panic into bounded enums + 80-char summaries, a signed neighborhood emergency card shrinks from ~750 B JSON down to **~35–58 bytes** on the wire—with Ed25519 signatures amortized across a packet batch!
   - **Pure-DSP Voice-Band Acoustic Modem (`AVAudioEngine` + Web `AudioWorklet`):** Transfers signed cards and `CalibrationProfileDoc` updates **with Airplane Mode ON, Wi-Fi OFF, and Bluetooth OFF**—over open air OR clipped next to a walkie-talkie mic/speaker—protected by **Reed-Solomon `RS(k+32, k)` over $\text{GF}(2^8)$**.
   - **Rateless Optical LT-Fountain QR Bridge:** Streams Luby Transform Robust Soliton droplets over animated QRs so `iOS ↔ Chrome ↔ Android` sync 50+ cards OR lend on-device **Chrome Gemini Nano** inference (`SORT_REQUEST` / `SORT_RESPONSE`) to an older offline phone with **zero backchannel** and up to **40–50% dropped frames**!

---

## 2. Hard Rules & File Ownership

### Universal Invariants (Break None)
- **Zero external DSP / FEC / Fountain packages:** Implement `PorchCodec`, `ReedSolomon`, `AcousticModem`, and `FountainCodec` in pure strict TypeScript (no `any`, passes `oxlint`) and pure Swift (`Sendable`, no external pods/SPM deps). For Web QR rendering/scanning, use native `BarcodeDetector` when available plus a tiny pure-TS QR matrix helper in `web/src/lib/qrBridge.ts`; on iOS use built-in `CoreImage` (`CIQRCodeGenerator`) + `Vision` (`VNDetectBarcodesRequest`) + `AVFoundation`.
- **Porch Design System (`design/porch/NOTES.md`):**
  - High-contrast ink (`#1a1814`) QR modules on warm paper (`#f6f2ea`)—never neon colors, zero icons, zero emoji, zero glow.
  - Font: `Atkinson Hyperlegible Next` only.
  - Honest verification telemetry: never add a decoded packet to the board until CRC-16, Ed25519 signature, `boardHash`, and `verifyQuote` (for `SORT_RESPONSE`) all pass.
- **Canonical Crypto Backward Compatibility:**
  - NEVER alter existing `SignedCardPayload` / `SignedRawNotePayload` / `SignedCardSortAttestation` / `SignedSortReceiptPayload` formats. New packet envelopes use explicit prefix `"porchlight:wire:v1:"`.
  - When importing compact cards received via `0x01` (`COMPACT_CARDS`), preserve full `CardDoc` fields cleanly (`rawText` defaults to `"[Synced via zero-radio packet] " + summary` ONLY if `flags & FLAG_SUMMARY_ONLY`, and mark provenance explicitly as `"Carried via sound"` / `"Carried via optical QR"`—never claim full verbatim `rawText` if compacted). Also support `0x05` (`FULL_RELAY_BUNDLE`) over LT-QR when full `rawText` + per-card `authorKey`/`sig` are needed.

### Wave 1 Exclusive Ownership (Agent B)
- Shared Cross-Platform Test Vectors:
  - `shared-vectors/zero-radio-vectors.json`
- Web:
  - `web/src/lib/porchCodec.ts` & `web/src/lib/porchCodec.test.ts`
  - `web/src/lib/reedSolomon.ts` & `web/src/lib/reedSolomon.test.ts`
  - `web/src/lib/acousticModem.ts`, `web/src/lib/acousticWorklet.ts`, `web/src/lib/acousticChannelSim.ts` & `web/src/lib/acousticModem.test.ts`
  - `web/src/lib/fountain.ts` & `web/src/lib/fountain.test.ts`
  - `web/src/lib/qrBridge.ts` & `web/src/lib/qrBridge.test.ts`
  - `web/src/features/zeroradio/ZeroRadioModal.tsx` & `web/src/features/zeroradio/zeroradio.css`
- iOS:
  - `ios/Porchlight/Domain/PorchCodec.swift`
  - `ios/Porchlight/Domain/ReedSolomon.swift`
  - `ios/Porchlight/Domain/FountainCodec.swift`
  - `ios/Porchlight/Services/AcousticModemService.swift`
  - `ios/Porchlight/Views/ZeroRadioShareSheet.swift`
  - `ios/PorchlightTests/PorchCodecTests.swift`
  - `ios/PorchlightTests/ReedSolomonTests.swift`
  - `ios/PorchlightTests/FountainCodecTests.swift`
  - `ios/PorchlightTests/AcousticModemTests.swift`
- Benchmarks:
  - `benchmarks/zero-radio/run-benchmark.ts`
  - `benchmarks/zero-radio/README.md`

---

## 3. Layer 1 — Map-Dictionary Semantic Bit-Packing (`PorchCodec`)

Implement identically in `web/src/lib/porchCodec.ts` and `ios/Porchlight/Domain/PorchCodec.swift`, validated against `shared-vectors/zero-radio-vectors.json`.

### 3.1 Canonical Street Dictionary (Zero Wire Overhead for Map Streets)
- Given `streetNames: string[]` from `boards/{boardId}` (`BoardMeta.streetNames`):
  - Normalize each entry with `normalizeStreetName` (`web/src/lib/validator.ts` / `Validator.swift`), deduplicate preserving canonical first spelling, sort ascending by `normalizedKey` (ASCII lexicographic), cap at `254` entries (`index 0..253`).
  - `255` (`0xFF`) means `null` / unknown street; `254` (`0xFE`) means inline literal UTF-8 street string fallback follows (rare custom street not in OSM extract).

### 3.2 Deterministic Disaster Text Compression (`PORCH_DICT_V1`)
To achieve deterministic cross-language compression on short summaries (`<= 80` bytes) *without* platform zlib header/level differences between Swift `libz` and browser JS:
- Define a shared **64-entry preset phrase table** (`PORCH_DICT_V1`, indices `0x80..0xBF`) covering high-frequency disaster terms (`"needs "`, `"water "`, `"drinking water"`, `"insulin"`, `"generator"`, `"power out"`, `"oxygen"`, `"washed out"`, `"bridge "`, `"live wire"`, `"downed line"`, `"trapped"`, `"elderly"`, `"battery"`, `"medication"`, `"shelter"`, `"formula"`, `"wheelchair"`, `"extension cord"`, `"available to share"`, `"hours left"`, `"road blocked"`, `"foot traffic only"`, `"people"`, `"family"`, etc.).
- Greedy longest-match tokenizer:
  - Emits `0x00..0x7E` as literal ASCII bytes (safe UTF-8 prefix); `0x80..0xBF` as 1-byte dictionary tokens; `0xFF <len> <utf8_bytes>` for any non-ASCII UTF-8 span.
  - Pure ~70 lines in TS and Swift; **100% deterministic byte-for-byte**; achieves ~40–55% extra compression on short disaster summaries!

### 3.3 Exact `PorchCompactCard` Binary Layout (~35–58 bytes)
All multi-byte integers are **Big-Endian (network byte order)**:

| Offset / Size | Field | Encoding |
|---|---|---|
| `1 B` | `headerByte` | bits `7..6`: `kind` (`0=need, 1=offer, 2=info`); bits `5..4`: `urgency` (`0=normal, 1=high, 2=critical`); bits `3..2`: `status` (`0=open, 1=matched, 2=resolved`); bit `1`: `aiSource` (`0=on_device, 1=cloud`); bit `0`: `hasHouseNum` (`0` or `1`) |
| `1 B` | `catHopsByte` | bits `7..4`: `category` (`0..8` matching `CATEGORIES` order); bits `3..0`: `relayHops` (`0..8`) |
| `1 B` | `streetIdx` | `0..253` OSM dictionary index, `254` = inline street follows, `255` = `null` |
| `0 or 2 B` | `houseNum` | `uint16 BE` (`1..65535`) only if `hasHouseNum == 1` (extracted from `locationHint` via `parseAddress`) |
| `0 or 1+S B` | `inlineStreet` | only if `streetIdx == 254`: `uint8 len` (`<= 48`) + UTF-8 bytes |
| `1 B` | `peopleCount` | `0` = `null`, `1..254` exact, `255` = `255+` |
| `4 B` | `createdDeltaMin` | `uint32 BE` = `clamp(floor((clientCreatedAt - EPOCH_2026_MS) / 60000), 0, 0xFFFFFFFF)` where `EPOCH_2026_MS = 1767225600000` (`2026-01-01T00:00:00Z`) |
| `8 B` | `cardIdHash8` | `SHA256(card.id)[0..7]` (deterministic collision-safe 64-bit sync ID) |
| `1 B + L` | `compSummary` | `uint8 len` (`1..120`) + `PORCH_DICT_V1` compressed `summary` |
| `1 B + M` | `authorName` | `uint8 len` (`1..24`) + UTF-8 truncated `authorName` |
| `1 B` | `optFlags` | bit `0`: `hasHazard`; bit `1`: `hasDeadlineHours`; bit `2`: `needsSecondCheck` |
| `0 or 1 B` | `hazardByte` | if `hasHazard`: `0=vehicle_only, 1=impassable_all, 2=live_wire_avoid` |
| `0 or 2 B` | `deadlineTenthHours` | if `hasDeadlineHours`: `uint16 BE` = `round(hoursRemaining * 10)` |

*Total typical single card:* `1+1+1+2+1+4+8+1+22+1+6+1 = ~49 bytes` (vs ~750 bytes raw Firestore JSON!).

### 3.4 Exact `PorchWirePacket` Envelope (Batch-Amortized Ed25519)

| Section | Size | Fields |
|---|---|---|
| **Header** | `14 B` | `magic: 0x50 0x4C ("PL")` (2B) · `version: 0x01` (1B) · `packetType` (1B) · `boardHash4: SHA256(normalizedBoardId)[0..3]` (4B) · `payloadLen: uint16 BE` (2B) · `flags: uint16 BE` (2B) · `crc16: uint16 BE` (2B, CRC-16/CCITT-FALSE `poly=0x1021, init=0xFFFF` over `header[0..11] || payload`) |
| **Payload** | `payloadLen B` | Type-specific binary body (`<= 64 KB`) |
| **Trailer** | `96 B` | `senderPubKey: 32 B` (raw Ed25519 pubkey) · `ed25519Sig: 64 B` over exact bytes `UTF8("porchlight:wire:v1:") || header[0..13] || payload` |

**Defined `packetType` values:**
- `0x01` (`COMPACT_CARDS`): `uint8 count` + `count` serialized `PorchCompactCard` records.
- `0x02` (`CALIBRATION_PROFILE`): UTF-8 JSON bytes of `CanonicalCalibrationWire` (`CalibrationProfileDoc`, < 2 KB; receiver verifies the **coordinator's own `"porchlight:cal:v1:"` Ed25519 signature** inside the profile too!).
- `0x03` (`SORT_REQUEST`): Binary-packed `RelaySortRequest` (`boardId`, `postId`, `authorUid`, `authorName`, `clientCreatedAt`, `rawText`, `authorKey`, `rawNoteSig`).
- `0x04` (`SORT_RESPONSE`): Binary-packed `RelaySortResponse` (`boardId`, `postId`, `rawTextHash`, `modelVersion`, `latencyMs`, `sorterUid`, `sorterName`, `sorterKey`, `receiptSig`, `items[]` with `cardSortSig`).
- `0x05` (`FULL_RELAY_BUNDLE`): `PORCH_DICT_V1` + gzipped array of `RelayCard` JSON objects (used on high-bandwidth LT-QR links when full verbatim `rawText` and per-card `authorKey`/`sig` are desired).

---

## 4. Layer 2 — Pure Reed-Solomon Forward Error Correction over $\text{GF}(2^8)$

Files: `web/src/lib/reedSolomon.ts` and `ios/Porchlight/Domain/ReedSolomon.swift`.

1. **Galois Field Arithmetic ($\text{GF}(2^8)$):**
   - Primitive polynomial: $p(x) = x^8 + x^4 + x^3 + x^2 + 1$ (`0x11D`, standard QR/DVB/CCSDS field), primitive element $\alpha = 2$.
   - Precompute `EXP[512]` and `LOG[256]` lookup tables at module init.
2. **Systematic Encoder (`encodeBlock(data, parityLen)`):**
   - Block constraint: `data.length + parityLen <= 255`.
   - Default `parityLen = 32` (`RS(k+32, k)`, corrects up to **16 arbitrary byte errors** per block! Use `parityLen = 12` for the fixed 4-byte Acoustic Mini-Header `RS(16, 4)`, correcting up to 6 corrupted bytes in the 16-byte header!).
   - Generator polynomial: $g(x) = \prod_{i=0}^{2t-1}(x - \alpha^i)$.
   - Output: `data || remainder` (systematic so original bytes sit first).
   - Multi-block wrapper `rsEncode(bytes, parityLen = 32)` splits payloads $> 223$ bytes into `ceil(N / 223)` chunks cleanly.
3. **Full Algebraic Decoder (`decodeBlock(received, parityLen)`):**
   - Evaluate `2t` syndromes $S_j = r(\alpha^j)$ for $j = 0 \dots 2t-1$. If all $S_j == 0$, return `data` immediately (`errorsCorrected = 0`).
   - Run **Berlekamp-Massey** to find the error locator polynomial $\Lambda(x)$ (fail fast if $\deg(\Lambda) > t$).
   - **Shortened-Code Chien Search Convention (CRITICAL):** For a codeword of length $n = k + 2t \le 255$ stored big-degree-first (`received[0]` is coefficient of $x^{n-1}$, `received[n-1]` is coefficient of $x^0$), byte index `idx` corresponds to power $p = n - 1 - \text{idx}$, so error locator root is $X_m^{-1} = \alpha^{-p}$. Verify root count equals $\deg(\Lambda)$.
   - Run **Forney's Algorithm** using error evaluator $\Omega(x) = S(x)\Lambda(x) \bmod x^{2t}$ and formal derivative $\Lambda'(x)$ to compute exact error magnitudes, apply XOR corrections, and **re-verify all syndromes are 0** before returning `{ data, errorsCorrected }`!

---

## 5. Layer 3 — Pure-DSP Voice-Band Acoustic Radio Modem

Files: `web/src/lib/acousticModem.ts`, `web/src/lib/acousticWorklet.ts`, `web/src/lib/acousticChannelSim.ts`, `ios/Porchlight/Services/AcousticModemService.swift`.

### 5.1 Harmonic-Free Modulation Profiles (`fs = 48,000 Hz`)
Every tone is placed strictly inside the voice radio passband with **zero 2nd-harmonic collisions** ($2 f_{\min} > f_{\max}$):

- **Core Goertzel Window:** `N = 768` samples (`16.0 ms` exact → bin width $\Delta f = 48000 / 768 = 62.5\text{ Hz}$).
- **Guard / Cyclic Prefix:** `192` samples (`4.0 ms`) with `64`-sample raised-cosine fade at edges, copying the tail of the `768`-sample core so room multipath up to `4 ms` preserves integer-bin orthogonality!
- **Total Symbol Duration:** `960` samples (`20.0 ms` exact = `50 symbols/sec`).

| Profile | Tones (`k` bins at `df = 62.5 Hz`) | Frequency Span | Bits/Symbol | Gross Rate | Use Case |
|---|---|---|---|---|---|
| `radio_safe` *(default)* | `16-FSK`: `k = 19..34` | `1187.5 Hz – 2125.0 Hz` ($2f_{\min} = 2375 > 2125$) | `4` | `200 bps` | FRS/GMRS walkie-talkies, noisy shelters, cross-room echo |
| `room_fast` | `Dual 8-FSK`: Bank A `k = 19..26` (`1187.5–1625.0 Hz`) + Bank B `k = 29..36` (`1812.5–2250.0 Hz`) | `1187.5 Hz – 2250.0 Hz` ($2f_{\min} = 2375 > 2250$) | `6` (`3 + 3`) | `300 bps` | Direct phone ↔ laptop over air across a table |

### 5.2 Frame Structure & Synchronization
1. **Chirp Preamble (`160 ms`, `7,680` samples):** Linear FM up-chirp from `900 Hz` to `2400 Hz` (amplitude `0.45`, Tukey window `10 ms`). Receiver detects via sliding normalized cross-correlation (threshold `> 0.38` above noise floor).
2. **13-Chip Barker Timing Lock (`130 ms` or `13` short `240`-sample BPSK/FSK chips between `1375 Hz` (`+1`) and `1875 Hz` (`-1`)):** Refines sample alignment to within `<= 2 ms` (`±96 samples`) before symbol 0!
3. **RS-Protected Mini-Header (`16` bytes = `32` nibbles on `radio_safe`):**
   - `4` payload bytes: `[magic: 0x5A][profileId: 0x00|0x01][packetBytesLen: uint16 BE]`
   - `12` parity bytes via `RS(16, 4)` (survives up to **6 corrupted bytes** in the header!).
4. **Payload Symbols:**
   - Encode `PorchWirePacket` bytes with `RS(k+32, k)`, convert to nibbles (`4-bit` for `radio_safe`) or `6-bit` tuples (`room_fast`), apply a deterministic `XOR` whitener (`LFSR` seed `0xA55A`) so runs of `0x00` bytes never stick on a single constant tone!
5. **Postamble Silence:** `40 ms` zero pad so OS audio buffers flush cleanly.

### 5.3 Receiver State Machine & Live Telemetry
- Real-time ring buffer running inside `AudioWorkletProcessor` (Web) and `AVAudioEngine` input tap (iOS, configuring `AVAudioSession.Category.playAndRecord` with `.measurement` mode to disable aggressive voice echo-cancellation/noise suppression that clips FSK tones!).
- Sliding Goertzel filter bank computes magnitudes for bins `k = 19..36` (and small `±0.5` bin fine-offset checks if drift detected).
- Streams progress state cleanly to UI:
  - `Listening for radio/sound signal…`
  - `Chirp locked · reading header`
  - `Receiving 48 / 164 bytes…`
  - `Reed-Solomon fixed 5 byte errors · Signature verified`

### 5.4 Pure-Math Acoustic Channel Simulator (`web/src/lib/acousticChannelSim.ts`)
Must simulate:
1. Additive White Gaussian Noise (AWGN) parameterized by exact SNR (`0 dB` to `25 dB`).
2. 4th-order Butterworth/biquad voice-band bandpass filter (`300 Hz – 2700 Hz`, simulating walkie-talkie analog codec).
3. 2-tap room multipath reflection (`+0.30` gain at `+12 ms`, `+0.15` gain at `+28 ms`).
4. Sample-rate clock drift (`±0.5%` linear resampling) + random sample-start offset!

---

## 6. Layer 4 — Rateless Luby Transform (LT) Optical Fountain QR Bridge

Files: `web/src/lib/fountain.ts`, `web/src/lib/qrBridge.ts`, `ios/Porchlight/Domain/FountainCodec.swift`.

### 6.1 Block Splitting & Robust Soliton Distribution
- Input: any `PorchWirePacket` (`<= 64 KB`), split into $K = \max(1, \lceil N / B \rceil)$ equal source blocks of size `B = 180` bytes (last block zero-padded; `totalBytes` stored in header).
- **Robust Soliton Distribution $\mu(d)$** over degree $d \in \{1, \dots, K\}$ with $c = 0.05$, $\delta = 0.05$:
  - Ideal Soliton $\rho(1) = 1/K$, $\rho(d) = \frac{1}{d(d-1)}$ for $2 \le d \le K$.
  - Spike parameter $R = c \cdot \ln(K / \delta) \cdot \sqrt{K}$ (clamp $S_{\max} = \max(1, \lfloor K / R \rfloor)$):
    $$\tau(d) = \begin{cases} \frac{R}{d \cdot K} & 1 \le d \le \lfloor K/R \rfloor - 1 \\ \frac{R \ln(R/\delta)}{K} & d = \lfloor K/R \rfloor \\ 0 & d > \lfloor K/R \rfloor \end{cases}$$
  - Normalize $\mu(d) = \frac{\rho(d) + \tau(d)}{\sum_{j=1}^K (\rho(j) + \tau(j))}$ and compute exact CDF.
- **Cross-Platform Deterministic PRNG:** Use **Mulberry32** (`uint32` exact arithmetic) seeded by `dropletSeed: uint32` (`seed != 0`) identically in Swift (`UInt32` wrapping ops `&+`, `&*`) and TS (`Math.imul`, `>>> 0`) so both decoder and encoder reproduce identical neighbor block sets `indices(seed, K)` from `seed` alone (zero index-list overhead in the QR)!
  - Guarantee at least `1` degree-1 block every 8 droplets (`if (dropletSeq % 8 === 0) forceDegree1`) to prime peeling on tiny packets!

### 6.2 Droplet Wire Packet & Base45 QR Encoding
- **Droplet Header (`14` bytes) + `180` XOR payload bytes = `194` bytes:**
  - `magic: "PF"` (`0x50 0x46`, 2B)
  - `sessionId: uint16 BE` (2B)
  - `K: uint16 BE` (2B)
  - `totalBytes: uint32 BE` (4B)
  - `seed: uint32 BE` (4B)
  - `xorBlock: 180 B`
- Encode `194` bytes using **Base45** (alphanumeric QR mode: `291` characters → fits comfortably inside **QR Version 11** (`61×61` modules, ECC `L` max 370 alphanum chars), crisp and easy for shaky phone cameras to lock onto at `6 fps`!).

### 6.3 Hybrid Peeling + $\text{GF}(2)$ Gaussian Elimination Decoder
Pure LT peeling alone stalls slightly above $K$ when $K \in [4, 40]$. Solve that cleanly:
1. Maintain `solvedBlocks: Map<number, Uint8Array>` and active equations `{ remainingIndices: Set<number>, data: Uint8Array }`.
2. **Stage 1 — Belief Propagation Peeling ($O(K \log K)$):** On every incoming droplet, XOR out any already-solved blocks in `remainingIndices`; whenever a droplet reaches degree 1, solve that block and cascade queue.
3. **Stage 2 — Bit-Packed $\text{GF}(2)$ Gaussian Elimination fallback:** Once total received unique-seed droplets $\ge K$ (and on every subsequent droplet until solved, provided $K \le 256$), clone residual equations into bit-packed `Uint32Array` / `[UInt64]` augmented rows `[rowMaskBits | payloadBytes]` and perform row-echelon elimination over $\text{GF}(2)$. If rank $= K$, recover all $K$ blocks at **~1.05×–1.10× minimal theoretical overhead**, assemble `totalBytes`, and verify `PorchWirePacket` CRC-16 + Ed25519!

---

## 7. Layer 5 — Cross-Platform Offline Compute Lending (`iPhone ↔ Chrome Gemini Nano`)

Port missing sorter attestation functions into Web (`web/src/lib/cardCrypto.ts` in Wave 2, or pure helper module `web/src/lib/zeroRadioLending.ts` in Wave 1) matching `ios/Porchlight/Domain/ComputeLending.swift` and `CardSigner.swift` byte-for-byte:
1. Older offline iPhone (or offline Android browser without Nano) emits `packetType = 0x03` (`SORT_REQUEST` containing `SignedRawNotePayload` signed by `authorKey`).
2. Offline Mac/Chromebook running **Chrome Gemini Nano (`ONLY_ON_DEVICE`)** receives the packet via Optical QR or Acoustic Chirp, verifies `rawNoteSig`, structures `1..4` cards strictly on-device (`modelVersion = "gemini-nano"`), verifies verbatim `quote` via `verifyQuote`, signs each `SignedCardSortAttestation` + `SignedSortReceiptPayload` with its IndexedDB Ed25519 key, and sends back `packetType = 0x04` (`SORT_RESPONSE`).
3. Older offline phone deterministically verifies `receiptSig`, `cardSortSig`, `rawTextHash`, `knownStreets`, and `verifyQuote`, then stores the cards with honest provenance: `"Sorted on Chrome · via QR"` or `"Sorted on neighbor's laptop · via sound"`!

---

## 8. Porch-Style Zero-Radio UI

Files: `web/src/features/zeroradio/ZeroRadioModal.tsx` and `ios/Porchlight/Views/ZeroRadioShareSheet.swift`.

- Warm paper sheet (`#f6f2ea` / `#1c1a17`), `Atkinson Hyperlegible Next`, two plain underlined tabs: `Optical QR` · `Sound`.
- **No animations/blobs/waveforms with glow.** Use a crisp 2px indeterminate progress rule (`--lamp-edge` when sorting, `--ink` when sending/listening) and plain tabular numbers:
  - QR Sender: large sharp `#1a1814` on `#f6f2ea` QR canvas, speed toggle (`Slow 4 fps` / `Standard 6 fps`), `"Showing 14 notices + safety rules · frame 18 · keep screen steady"`.
  - QR Scanner: live camera preview inside clean 16px-radius border, `"Scanned 11 of 14 parts (3 frames dropped, auto-recovering)"` → `"Verified Ed25519 · added 6 notices"`.
  - Sound Sender/Receiver: radio-safe mode selector (`Walkie-talkie safe (200 bps)` / `Room fast (300 bps)`), `"Sending 3 urgent notices by sound (4.8 s) — hold near walkie-talkie mic"` / `"Listening · chirp locked · 42/64 bytes · Reed-Solomon fixed 3 errors"`.
- Must respect `prefers-reduced-motion` (e.g., manual Next Frame / slower 2 fps option if motion reduced).

---

## 9. Reproducible Research Benchmark (`benchmarks/zero-radio/`)

`benchmarks/zero-radio/run-benchmark.ts` measures and writes `benchmarks/zero-radio/results/summary.md` & `.csv`:
1. **Semantic Compression Ratio:** Compare raw Firestore JSON bytes vs. gzip vs. `PorchCodec` (`PORCH_DICT_V1` + street dict) across the 100 disaster notes in `benchmarks/conformal-triage/dataset.json`.
2. **Acoustic Walkie-Talkie Simulation Sweep:** Run `encodePacketToAudio` → `acousticChannelSim` (voice bandpass 300–2700 Hz + 2-tap room echo + ±0.5% clock drift) → `decodeAudioToPacket` across SNRs `{0, 3, 6, 9, 12, 15, 20} dB` (20 trials each), reporting raw bit-error rate, RS-corrected packet delivery ratio (PDR), and duration.
3. **LT-Fountain Drop Sweep:** For packet block counts $K \in \{5, 15, 50, 150\}$ and random frame drop rates $\{0\%, 20\%, 40\%, 50\%\}$, report exact droplets needed ($/ K$) to achieve 100% decode with hybrid Peeling + $\text{GF}(2)$ elimination.

---

## 10. Verification & Test Matrix

1. **Cross-Language Golden Parity (`shared-vectors/zero-radio-vectors.json`):**
   Both Vitest (`porchCodec.test.ts`, `reedSolomon.test.ts`, `fountain.test.ts`) and XCTest (`PorchCodecTests.swift`, `ReedSolomonTests.swift`, `FountainCodecTests.swift`) load the exact same JSON fixture and assert **byte-for-byte identical**:
   - `PORCH_DICT_V1` compressed bytes,
   - `PorchCompactCard` + `PorchWirePacket` CRC-16 + Ed25519 signature bytes,
   - `RS(k+32, k)` encoded parity bytes,
   - `FountainCodec` `(seed, K) -> blockIndices` sets and XOR droplet bytes!
2. **Reed-Solomon Stress:** Corrupt up to 16 random byte positions per block across 200 fuzz iterations; assert 100% exact recovery; corrupt 17+ bytes and assert clean failure (never silently returns garbage!).
3. **Acoustic Loopback:** Encode a real signed 3-card `PorchWirePacket` + `CalibrationProfileDoc` through `acousticChannelSim` (walkie-talkie bandpass + 8 dB AWGN + multipath + 0.3% clock drift) and assert bit-exact recovery + valid Ed25519 verification on both Web (`acousticModem.test.ts`) and iOS (`AcousticModemTests.swift`).
4. **LT-Fountain 45% Drop Recovery:** Drop 45% of droplets randomly + reorder remaining droplets; assert 100% lossless packet reconstruction across `K = 1, 5, 18, 60`.
5. **Cross-Platform Compute Lending Round-Trip:** Verify `SORT_REQUEST` (`0x03`) packed in Swift decodes cleanly in TS, gets signed with WebCrypto Ed25519 `SORT_RESPONSE` (`0x04`), packs back into binary, and passes Swift `ComputeLending.verifyResponse` + `Validator.verifyQuote`!
