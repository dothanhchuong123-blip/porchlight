# Zero-Radio Semantic Sync — Empirical Benchmark Results

Executed: `node benchmarks/zero-radio/run-benchmark.ts` (24.76 s total runtime)

## 1. Semantic Source Compression (`PorchCodec` across 100 disaster notes)

| Metric | Mean Size (bytes) | Ratio vs. Raw Firestore JSON |
|---|---|---|
| Raw Firestore Card JSON | 852.1 B | 1.00x |
| Gzipped Firestore JSON | 466.9 B | 1.82x |
| `PorchCompactCard` payload | 59.0 B | **14.44x** |
| Batch-amortized 10-card `PorchWirePacket` (incl. CRC-16 + Ed25519) | 67.8 B/card | **12.64x** |
| `PORCH_DICT_V1` summary compression saving | — | **18.7%** reduction |

## 2. Walkie-Talkie Acoustic Modem Sweep (`radio_safe`, 250 B signed 3-card packet, 20 trials/SNR)

Channel: 4th-order Butterworth `300–2700 Hz` bandpass + 2-tap multipath (`+0.30 @ 12 ms`, `+0.15 @ 28 ms`) + `±0.5%` clock drift + AWGN.

| SNR (dB) | Verified PDR (%) | Mean RS Bytes Fixed | Est. Pre-RS Byte Error (%) | Audio Duration (s) |
|---|---|---|---|---|
| -12 dB | 0.0% | — | — | 13.46 s |
| -9 dB | 0.0% | — | — | 13.46 s |
| -8 dB | 30.0% | 0.33 | 0.10% | 13.46 s |
| -7 dB | 100.0% | 0.00 | 0.00% | 13.46 s |
| -6 dB | 100.0% | 0.00 | 0.00% | 13.46 s |
| -3 dB | 100.0% | 0.05 | 0.02% | 13.46 s |
| 0 dB | 100.0% | 0.00 | 0.00% | 13.46 s |
| 3 dB | 100.0% | 0.00 | 0.00% | 13.46 s |
| 6 dB | 100.0% | 0.00 | 0.00% | 13.46 s |
| 12 dB | 100.0% | 0.00 | 0.00% | 13.46 s |
| 20 dB | 100.0% | 0.00 | 0.00% | 13.46 s |

## 3. LT-Fountain Optical QR Drop Sweep (Hybrid BP Peeling + GF(2) Gauss-Jordan, 20 trials/cell)

| Source Blocks (K) | Frame Drop Rate | Lossless Decode (%) | Mean Rx Droplets / K | p95 Rx / K | Mean Tx Frames / K | GF(2) Assist (%) |
|---|---|---|---|---|---|---|
| 5 | 0% | 100.0% | 1.000x | 1.000x | 1.000x | 100.0% |
| 5 | 20% | 100.0% | 1.130x | 1.600x | 1.440x | 75.0% |
| 5 | 40% | 100.0% | 1.060x | 1.400x | 1.500x | 90.0% |
| 5 | 50% | 100.0% | 1.190x | 1.600x | 2.140x | 55.0% |
| 15 | 0% | 100.0% | 1.133x | 1.133x | 1.133x | 100.0% |
| 15 | 20% | 100.0% | 1.197x | 1.467x | 1.453x | 80.0% |
| 15 | 40% | 100.0% | 1.233x | 1.533x | 2.060x | 55.0% |
| 15 | 50% | 100.0% | 1.213x | 1.467x | 2.517x | 35.0% |
| 50 | 0% | 100.0% | 1.060x | 1.060x | 1.060x | 100.0% |
| 50 | 20% | 100.0% | 1.219x | 1.680x | 1.558x | 65.0% |
| 50 | 40% | 100.0% | 1.166x | 1.340x | 1.950x | 90.0% |
| 50 | 50% | 100.0% | 1.137x | 1.320x | 2.282x | 95.0% |
| 150 | 0% | 100.0% | 1.080x | 1.080x | 1.080x | 100.0% |
| 150 | 20% | 100.0% | 1.073x | 1.100x | 1.336x | 95.0% |
| 150 | 40% | 100.0% | 1.069x | 1.093x | 1.769x | 100.0% |
| 150 | 50% | 100.0% | 1.053x | 1.080x | 2.139x | 100.0% |
