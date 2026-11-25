# Zero-Radio Semantic Sync Benchmarks (Moonshot 12)

Reproducible empirical evaluation suite for Porchlight's zero-radio stack:
1. **Semantic Compression Ratio** (`PorchCodec` + `PORCH_DICT_V1` + OSM street dictionary vs. raw Firestore JSON and gzip across the 100 crisis triage notes in `benchmarks/conformal-triage/dataset.json`).
2. **Acoustic Walkie-Talkie Simulation Sweep** (`encodePacketToAudio` -> `simulateAcousticChannel` with 300–2700 Hz 4th-order Butterworth bandpass, 2-tap room multipath, ±0.5% clock drift, and AWGN across -12 to +20 dB SNR -> `decodeAudioToPacket` + Ed25519 verification).
3. **Rateless LT-Fountain QR Drop Sweep** (Robust Soliton + Hybrid Belief-Propagation Peeling + Bit-Packed GF(2) Gaussian Elimination across block counts `K ∈ {5, 15, 50, 150}` and frame drop rates `0%–50%`).

## Run

Requires Node 24+ (native TypeScript execution):

```bash
cd "/Users/dochuong/Hybrid AI"
node benchmarks/zero-radio/run-benchmark.ts
```

Outputs are written to `benchmarks/zero-radio/results/`:
- `summary.md`
- `compression.csv`
- `acoustic-sweep.csv`
- `fountain-sweep.csv`
