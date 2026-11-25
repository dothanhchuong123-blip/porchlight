import fs from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import zlib from "node:zlib";

// Allow Node 24's built-in TypeScript runner to resolve extensionless `.ts` imports in `web/src/lib/`.
registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      if (
        (specifier.startsWith("./") || specifier.startsWith("../")) &&
        !path.extname(specifier) &&
        context.parentURL
      ) {
        const candidate = path.resolve(
          path.dirname(fileURLToPath(context.parentURL)),
          `${specifier}.ts`,
        );
        if (fs.existsSync(candidate)) {
          return { url: pathToFileURL(candidate).href, shortCircuit: true };
        }
      }
      throw err;
    }
  },
});

import type { CompactCardInput } from "../../web/src/lib/porchCodec.ts";
import type { Category, Kind, Urgency } from "../../web/src/lib/types.ts";

const { simulateAcousticChannel } = await import("../../web/src/lib/acousticChannelSim.ts");
const {
  decodeAudioToPacket,
  encodePacketToAudio,
  estimateAcousticDurationSec,
} = await import("../../web/src/lib/acousticModem.ts");
const { FountainDecoder, FountainEncoder, Mulberry32 } = await import(
  "../../web/src/lib/fountain.ts"
);
const {
  PACKET_TYPE_COMPACT_CARDS,
  buildStreetDictionary,
  compressDisasterText,
  decodeWirePacket,
  encodeCompactCard,
  encodeWirePacket,
} = await import("../../web/src/lib/porchCodec.ts");
const { RS_DEFAULT_PARITY_LEN, rsEncodedLength } = await import(
  "../../web/src/lib/reedSolomon.ts"
);
const { hexToBytes, importEd25519Seed } = await import(
  "../../web/src/lib/zeroRadioLending.ts"
);

interface DatasetEntry {
  id: string;
  slice: string;
  rawText: string;
  knownStreets: string[];
  replay: {
    postDistill: {
      items: Array<{
        kind: Kind;
        category: Category;
        urgency: Urgency;
        summary: string;
        peopleCount: number | null;
        locationHint: string | null;
        street: string | null;
      }>;
    };
  };
}

interface DatasetFile {
  entries: DatasetEntry[];
}

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, "../..");
const RESULTS_DIR = path.join(SCRIPT_DIR, "results");

function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p));
  return sorted[idx];
}

function mean(values: readonly number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

async function runCompressionBenchmark() {
  const datasetPath = path.join(REPO_ROOT, "benchmarks/conformal-triage/dataset.json");
  const dataset = JSON.parse(fs.readFileSync(datasetPath, "utf8")) as DatasetFile;

  const seed = new Uint8Array(32);
  for (let i = 0; i < 32; i += 1) seed[i] = i + 1;
  const identity = await importEd25519Seed(seed);
  const dummySig = Buffer.alloc(64, 0xab).toString("base64");

  const allStreets = Array.from(new Set(dataset.entries.flatMap((e) => e.knownStreets)));
  const streetDict = buildStreetDictionary(allStreets);

  const csvRows: string[] = [
    "id,slice,raw_json_bytes,gzip_json_bytes,porch_compact_bytes,summary_raw_bytes,summary_dict_bytes,ratio_vs_json",
  ];

  const rawJsonSizes: number[] = [];
  const gzipJsonSizes: number[] = [];
  const compactSizes: number[] = [];
  const summaryRawSizes: number[] = [];
  const summaryDictSizes: number[] = [];
  const batchInputs: CompactCardInput[] = [];

  for (let i = 0; i < dataset.entries.length; i += 1) {
    const entry = dataset.entries[i];
    const item = entry.replay.postDistill.items[0];
    const createdAt = 1_767_225_600_000 + i * 180_000;

    const fullFirestoreJson = JSON.stringify({
      id: `${entry.id}_0`,
      postId: entry.id,
      rawText: entry.rawText,
      kind: item.kind,
      category: item.category,
      urgency: item.urgency,
      summary: item.summary,
      peopleCount: item.peopleCount,
      locationHint: item.locationHint,
      street: item.street,
      duplicateOf: null,
      geo: null,
      status: "open",
      statusUpdatedAt: createdAt,
      aiSource: "on_device",
      routeCode: "on_device_ready",
      routeReason: "On-device model ready",
      fallbackReason: null,
      latencyMs: 920,
      modelVersion: "apple-foundation-models-system-language-model",
      authorUid: "u-neighbor",
      authorName: "Neighbor",
      clientCreatedAt: createdAt,
      createdAtMs: createdAt,
      authorKey: identity.publicKeyBase64,
      sig: dummySig,
      relayHops: 0,
    });

    const rawBytes = Buffer.byteLength(fullFirestoreJson, "utf8");
    const gzipBytes = zlib.gzipSync(fullFirestoreJson).length;

    const compactInput: CompactCardInput = {
      id: `${entry.id}_0`,
      kind: item.kind,
      category: item.category,
      urgency: item.urgency,
      status: "open",
      aiSource: "on_device",
      relayHops: 0,
      street: item.street,
      locationHint: item.locationHint,
      peopleCount: item.peopleCount,
      clientCreatedAt: createdAt,
      summary: item.summary,
      authorName: "Neighbor",
      needsSecondCheck: false,
    };
    batchInputs.push(compactInput);

    const compactBytes = (await encodeCompactCard(compactInput, streetDict)).length;
    const sumRaw = Buffer.byteLength(item.summary, "utf8");
    const sumDict = compressDisasterText(item.summary).length;

    rawJsonSizes.push(rawBytes);
    gzipJsonSizes.push(gzipBytes);
    compactSizes.push(compactBytes);
    summaryRawSizes.push(sumRaw);
    summaryDictSizes.push(sumDict);

    csvRows.push(
      `${entry.id},${entry.slice},${rawBytes},${gzipBytes},${compactBytes},${sumRaw},${sumDict},${(rawBytes / compactBytes).toFixed(2)}`,
    );
  }

  // Amortized 10-card wire packet
  const batchPacket10 = await encodeWirePacket({
    boardId: "swannanoa-demo",
    streetDict,
    identity,
    body: { packetType: PACKET_TYPE_COMPACT_CARDS, cards: batchInputs.slice(0, 10) },
  });

  fs.writeFileSync(path.join(RESULTS_DIR, "compression.csv"), `${csvRows.join("\n")}\n`, "utf8");

  return {
    count: dataset.entries.length,
    meanRawJsonBytes: mean(rawJsonSizes),
    meanGzipJsonBytes: mean(gzipJsonSizes),
    meanCompactBytes: mean(compactSizes),
    meanAmortized10CardWireBytes: batchPacket10.length / 10,
    compressionRatioVsRaw: mean(rawJsonSizes) / mean(compactSizes),
    wireRatio10CardBatch: mean(rawJsonSizes.slice(0, 10)) / (batchPacket10.length / 10),
    summaryDictSavingsPct: (1 - mean(summaryDictSizes) / mean(summaryRawSizes)) * 100,
  };
}

async function runAcousticSweep() {
  const vectorsPath = path.join(REPO_ROOT, "shared-vectors/zero-radio-vectors.json");
  const vectors = JSON.parse(fs.readFileSync(vectorsPath, "utf8")) as {
    wirePackets: {
      boardId: string;
      knownStreets: string[];
      compactCardsPacket: { packetHex: string };
    };
  };

  const packetBytes = hexToBytes(vectors.wirePackets.compactCardsPacket.packetHex)!;
  const streetDict = buildStreetDictionary(vectors.wirePackets.knownStreets);
  const cleanPcm = encodePacketToAudio(packetBytes, "radio_safe");
  const durationSec = estimateAcousticDurationSec(packetBytes.length, "radio_safe");
  const rsTotalBytes =
    16 + rsEncodedLength(packetBytes.length, RS_DEFAULT_PARITY_LEN);

  const snrs = [-12, -9, -8, -7, -6, -3, 0, 3, 6, 12, 20];
  const drifts = [-0.005, -0.003, 0, 0.003, 0.005];
  const trialsPerSnr = 20;

  const csvRows: string[] = [
    "snr_db,trials,pdr_pct,mean_rs_bytes_fixed,est_raw_byte_error_pct,duration_sec",
  ];
  const summaryRows: Array<{
    snrDb: number;
    pdrPct: number;
    meanRsFixed: number | null;
    estRawByteErrPct: number | null;
    durationSec: number;
  }> = [];

  for (const snrDb of snrs) {
    let delivered = 0;
    const fixedCounts: number[] = [];

    for (let t = 0; t < trialsPerSnr; t += 1) {
      const drift = drifts[t % drifts.length];
      const degraded = simulateAcousticChannel(cleanPcm, {
        snrDb,
        bandpass: true,
        multipath: true,
        clockDriftFraction: drift,
        leadingSilenceMs: 90 + (t % 5) * 30,
        trailingSilenceMs: 80,
        seed: 10_000 + (snrDb + 40) * 100 + t,
      });

      const rx = decodeAudioToPacket(degraded);
      if (rx.ok) {
        const wire = await decodeWirePacket({
          packetBytes: rx.packetBytes,
          expectedBoardId: vectors.wirePackets.boardId,
          streetDict,
        });
        if (wire.ok) {
          delivered += 1;
          fixedCounts.push(rx.headerErrorsFixed + rx.payloadErrorsFixed);
        }
      }
    }

    const pdrPct = (delivered / trialsPerSnr) * 100;
    const meanFixed = fixedCounts.length > 0 ? mean(fixedCounts) : null;
    const estRawByteErrPct =
      meanFixed !== null ? (meanFixed / rsTotalBytes) * 100 : null;

    csvRows.push(
      `${snrDb},${trialsPerSnr},${pdrPct.toFixed(1)},${meanFixed !== null ? meanFixed.toFixed(2) : ""},${estRawByteErrPct !== null ? estRawByteErrPct.toFixed(2) : ""},${durationSec.toFixed(2)}`,
    );
    summaryRows.push({
      snrDb,
      pdrPct,
      meanRsFixed: meanFixed,
      estRawByteErrPct,
      durationSec,
    });
  }

  fs.writeFileSync(path.join(RESULTS_DIR, "acoustic-sweep.csv"), `${csvRows.join("\n")}\n`, "utf8");
  return { packetBytesLen: packetBytes.length, durationSec, rows: summaryRows };
}

function runFountainSweep() {
  const kList = [5, 15, 50, 150];
  const dropRates = [0, 0.2, 0.4, 0.5];
  const trials = 20;

  const csvRows: string[] = [
    "k,drop_rate_pct,trials,decode_success_pct,mean_rx_over_k,p95_rx_over_k,mean_tx_over_k,gauss_fallback_pct",
  ];
  const summaryRows: Array<{
    k: number;
    dropPct: number;
    decodePct: number;
    meanRxOverK: number;
    p95RxOverK: number;
    meanTxOverK: number;
    gaussPct: number;
  }> = [];

  for (const k of kList) {
    const payload = new Uint8Array(k * 180 - 24);
    for (let i = 0; i < payload.length; i += 1) {
      payload[i] = (i * 31 + k) & 0xff;
    }

    for (const dropRate of dropRates) {
      let successes = 0;
      let gaussUsed = 0;
      const rxRatios: number[] = [];
      const txRatios: number[] = [];

      for (let t = 0; t < trials; t += 1) {
        const rng = new Mulberry32(50_000 + k * 1000 + Math.round(dropRate * 100) * 50 + t);
        const enc = new FountainEncoder(payload, 0x4000 + k + t);
        const dec = new FountainDecoder();

        let txCount = 0;
        const maxTx = Math.ceil(k * 4.5) + 40;
        while (!dec.isComplete && txCount < maxTx) {
          const d = enc.nextDroplet();
          txCount += 1;
          if (rng.nextFloat() < dropRate) {
            continue;
          }
          dec.addDroplet(d.bytes);
        }

        const st = dec.currentStatus();
        if (st.complete) {
          successes += 1;
          rxRatios.push(st.receivedDroplets / k);
          txRatios.push(txCount / k);
          if (st.usedGaussianElimination) gaussUsed += 1;
        }
      }

      const decodePct = (successes / trials) * 100;
      const meanRx = mean(rxRatios);
      const p95Rx = percentile(rxRatios, 0.95);
      const meanTx = mean(txRatios);
      const gaussPct = (gaussUsed / trials) * 100;

      csvRows.push(
        `${k},${Math.round(dropRate * 100)},${trials},${decodePct.toFixed(1)},${meanRx.toFixed(3)},${p95Rx.toFixed(3)},${meanTx.toFixed(3)},${gaussPct.toFixed(1)}`,
      );
      summaryRows.push({
        k,
        dropPct: Math.round(dropRate * 100),
        decodePct,
        meanRxOverK: meanRx,
        p95RxOverK: p95Rx,
        meanTxOverK: meanTx,
        gaussPct,
      });
    }
  }

  fs.writeFileSync(path.join(RESULTS_DIR, "fountain-sweep.csv"), `${csvRows.join("\n")}\n`, "utf8");
  return summaryRows;
}

async function main() {
  fs.mkdirSync(RESULTS_DIR, { recursive: true });
  const t0 = performance.now();
  const comp = await runCompressionBenchmark();
  const acoustic = await runAcousticSweep();
  const fountain = runFountainSweep();
  const elapsedSec = ((performance.now() - t0) / 1000).toFixed(2);

  const md = [
    "# Zero-Radio Semantic Sync — Empirical Benchmark Results",
    "",
    `Executed: \`node benchmarks/zero-radio/run-benchmark.ts\` (${elapsedSec} s total runtime)`,
    "",
    "## 1. Semantic Source Compression (`PorchCodec` across 100 disaster notes)",
    "",
    "| Metric | Mean Size (bytes) | Ratio vs. Raw Firestore JSON |",
    "|---|---|---|",
    `| Raw Firestore Card JSON | ${comp.meanRawJsonBytes.toFixed(1)} B | 1.00x |`,
    `| Gzipped Firestore JSON | ${comp.meanGzipJsonBytes.toFixed(1)} B | ${(comp.meanRawJsonBytes / comp.meanGzipJsonBytes).toFixed(2)}x |`,
    `| \`PorchCompactCard\` payload | ${comp.meanCompactBytes.toFixed(1)} B | **${comp.compressionRatioVsRaw.toFixed(2)}x** |`,
    `| Batch-amortized 10-card \`PorchWirePacket\` (incl. CRC-16 + Ed25519) | ${comp.meanAmortized10CardWireBytes.toFixed(1)} B/card | **${comp.wireRatio10CardBatch.toFixed(2)}x** |`,
    `| \`PORCH_DICT_V1\` summary compression saving | — | **${comp.summaryDictSavingsPct.toFixed(1)}%** reduction |`,
    "",
    "## 2. Walkie-Talkie Acoustic Modem Sweep (`radio_safe`, 250 B signed 3-card packet, 20 trials/SNR)",
    "",
    "Channel: 4th-order Butterworth `300–2700 Hz` bandpass + 2-tap multipath (`+0.30 @ 12 ms`, `+0.15 @ 28 ms`) + `±0.5%` clock drift + AWGN.",
    "",
    "| SNR (dB) | Verified PDR (%) | Mean RS Bytes Fixed | Est. Pre-RS Byte Error (%) | Audio Duration (s) |",
    "|---|---|---|---|---|",
    ...acoustic.rows.map(
      (r) =>
        `| ${r.snrDb} dB | ${r.pdrPct.toFixed(1)}% | ${r.meanRsFixed !== null ? r.meanRsFixed.toFixed(2) : "—"} | ${r.estRawByteErrPct !== null ? `${r.estRawByteErrPct.toFixed(2)}%` : "—"} | ${r.durationSec.toFixed(2)} s |`,
    ),
    "",
    "## 3. LT-Fountain Optical QR Drop Sweep (Hybrid BP Peeling + GF(2) Gauss-Jordan, 20 trials/cell)",
    "",
    "| Source Blocks (K) | Frame Drop Rate | Lossless Decode (%) | Mean Rx Droplets / K | p95 Rx / K | Mean Tx Frames / K | GF(2) Assist (%) |",
    "|---|---|---|---|---|---|---|",
    ...fountain.map(
      (r) =>
        `| ${r.k} | ${r.dropPct}% | ${r.decodePct.toFixed(1)}% | ${r.meanRxOverK.toFixed(3)}x | ${r.p95RxOverK.toFixed(3)}x | ${r.meanTxOverK.toFixed(3)}x | ${r.gaussPct.toFixed(1)}% |`,
    ),
    "",
  ].join("\n");

  fs.writeFileSync(path.join(RESULTS_DIR, "summary.md"), md, "utf8");
  console.log(md);
}

void main();
