import fs from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Allow Node 24's built-in TypeScript runner to import Web extensionless `.ts` modules cleanly.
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

import type {
  CalibrationPair,
} from "../../web/src/lib/conformal.ts";
import type {
  Category,
  Kind,
  ReviewChange,
  StructuredCardDraft,
  Urgency,
} from "../../web/src/lib/types.ts";

interface GroundTruthItem {
  kind: Kind;
  category: Category;
  urgency: Urgency;
  street: string | null;
  locationHint: string | null;
  peopleCount: number | null;
}

interface DatasetEntry {
  id: string;
  slice:
    | "implicit_medical_power"
    | "compound_multi_household"
    | "road_hazard_infra"
    | "colloquial_messy"
    | "routine_offers_status";
  rawText: string;
  knownStreets: string[];
  groundTruth: {
    items: GroundTruthItem[];
  };
  replay: {
    preDistill: {
      items: StructuredCardDraft[];
      selfProbeItems?: StructuredCardDraft[];
    };
    postDistill: {
      items: StructuredCardDraft[];
      selfProbeItems?: StructuredCardDraft[];
    };
  };
}

interface DatasetFile {
  version: number;
  description: string;
  entries: DatasetEntry[];
}

interface EvaluatedSample {
  id: string;
  slice: DatasetEntry["slice"];
  length: number;
  score: number;
  fastScore: number;
  quoteDeficit: number;
  cueDeficit: number;
  complexityRisk: number;
  loss: number;
  isCriticalGroundTruth: boolean;
  predictedCritical: boolean;
}

interface AggregatedMetrics {
  strategy: string;
  alpha: number | null;
  meanThreshold: number;
  meanRisk: number;
  crcBoundMean: number;
  meanCoverage: number;
  meanCriticalRecall: number;
  deferRate: number;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffledIndices(n: number, rng: () => number): number[] {
  const arr = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function evaluateDraftVsGroundTruth(
  entry: DatasetEntry,
  predictedItems: readonly StructuredCardDraft[],
  computeTriageLossFn: typeof import("../../web/src/lib/conformal.ts").computeTriageLoss,
): { loss: number; isCriticalGroundTruth: boolean; predictedCritical: boolean } {
  const gtItems = entry.groundTruth.items;
  const isCriticalGroundTruth = gtItems.some((item) => item.urgency === "critical");
  const predictedCritical = predictedItems.some((item) => item.urgency === "critical");

  if (predictedItems.length === 0) {
    return {
      loss: isCriticalGroundTruth ? 1.0 : 0.6,
      isCriticalGroundTruth,
      predictedCritical: false,
    };
  }

  let maxLoss = 0;
  const maxPairs = Math.max(gtItems.length, predictedItems.length);
  for (let i = 0; i < maxPairs; i += 1) {
    const gt = gtItems[Math.min(i, gtItems.length - 1)];
    const pred = predictedItems[Math.min(i, predictedItems.length - 1)];
    if (!gt || !pred) continue;

    // Under-splitting a multi-household note where a distinct need/critical item was omitted carries high triage loss.
    if (i >= predictedItems.length) {
      const missingItemLoss = gt.urgency === "critical" ? 1.0 : gt.kind === "need" ? 0.6 : 0.35;
      maxLoss = Math.max(maxLoss, missingItemLoss);
      continue;
    }

    const changes: ReviewChange[] = [];
    if (pred.urgency !== gt.urgency) {
      changes.push({ field: "urgency", phone: pred.urgency, cloud: gt.urgency, quote: entry.rawText.slice(0, 24) });
    }
    if (pred.kind !== gt.kind) {
      changes.push({ field: "kind", phone: pred.kind, cloud: gt.kind, quote: entry.rawText.slice(0, 24) });
    }
    if (pred.category !== gt.category) {
      changes.push({ field: "category", phone: pred.category, cloud: gt.category, quote: entry.rawText.slice(0, 24) });
    }
    if ((pred.street ?? null) !== (gt.street ?? null)) {
      changes.push({ field: "street", phone: pred.street ?? null, cloud: gt.street ?? null, quote: entry.rawText.slice(0, 24) });
    }
    if (
      pred.peopleCount !== null &&
      gt.peopleCount !== null &&
      Math.abs(pred.peopleCount - gt.peopleCount) > 1
    ) {
      changes.push({ field: "peopleCount", phone: pred.peopleCount, cloud: gt.peopleCount, quote: entry.rawText.slice(0, 24) });
    }

    const itemLoss =
      computeTriageLossFn(
        { kind: pred.kind, category: pred.category, urgency: pred.urgency },
        { state: "done", outcome: changes.length > 0 ? "accepted" : null, changes },
      ) ?? 0;
    maxLoss = Math.max(maxLoss, itemLoss);
  }

  return { loss: maxLoss, isCriticalGroundTruth, predictedCritical };
}

async function main(): Promise<void> {
  const modeArg = process.argv.find((arg) => arg.startsWith("--mode="));
  const mode = modeArg ? modeArg.split("=")[1] : "replay";
  if (mode !== "replay" && mode !== "live") {
    throw new Error(`Unsupported mode "${mode}". Use --mode=replay or --mode=live.`);
  }

  const conformal = await import("../../web/src/lib/conformal.ts");
  const distiller = await import("../../web/src/lib/distiller.ts");

  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const datasetPath = path.join(scriptDir, "dataset.json");
  const dataset = JSON.parse(fs.readFileSync(datasetPath, "utf8")) as DatasetFile;

  if (dataset.entries.length !== 100) {
    throw new Error(`Expected 100 dataset entries, found ${dataset.entries.length}`);
  }

  if (mode === "live") {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      throw new Error(
        "GEMINI_API_KEY is required for --mode=live. Run with --mode=replay for deterministic offline CI evaluation.",
      );
    }
    const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`;
    const sample = dataset.entries[0];
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        contents: [
          {
            role: "user",
            parts: [
              {
                text: `Classify disaster note into JSON { "items": [{ "kind", "category", "urgency", "summary", "peopleCount", "locationHint", "street", "quote" }] }.\nKnown streets: ${sample.knownStreets.join(", ")}\nNote: ${sample.rawText}`,
              },
            ],
          },
        ],
      }),
    });
    if (!res.ok) {
      throw new Error(`Live Gemini API probe returned HTTP ${res.status}`);
    }
    console.info(`Live Gemini probe succeeded (${res.status}) on ${sample.id}; continuing evaluation.`);
  }

  function evaluateVariant(variant: "preDistill" | "postDistill"): EvaluatedSample[] {
    return dataset.entries.map((entry) => {
      const pred = entry.replay[variant];
      const fast = conformal.computeNonConformityScore(entry.rawText, pred.items, {
        knownStreets: entry.knownStreets,
      });
      const useSelfProbe =
        pred.selfProbeItems !== undefined &&
        conformal.shouldRunSelfProbe(fast.score, entry.knownStreets.length);
      const full = conformal.computeNonConformityScore(entry.rawText, pred.items, {
        knownStreets: entry.knownStreets,
        selfProbeDrafts: useSelfProbe ? pred.selfProbeItems : undefined,
      });
      const truth = evaluateDraftVsGroundTruth(entry, pred.items, conformal.computeTriageLoss);
      return {
        id: entry.id,
        slice: entry.slice,
        length: entry.rawText.trim().length,
        score: full.score,
        fastScore: fast.score,
        quoteDeficit: full.breakdown.quoteDeficit,
        cueDeficit: full.breakdown.cueDeficit,
        complexityRisk: full.breakdown.complexityRisk,
        loss: truth.loss,
        isCriticalGroundTruth: truth.isCriticalGroundTruth,
        predictedCritical: truth.predictedCritical,
      };
    });
  }

  const preSamples = evaluateVariant("preDistill");
  const postSamples = evaluateVariant("postDistill");

  const distilledPromptBlock = distiller.formatDistilledPromptBlock(
    distiller.scrubAndValidatePatches(
      [
        {
          patternLabel: "Medical devices without power are critical",
          syntheticExampleInput: "Neighbor on Cedar Ln needs CPAP battery backup tonight.",
          expectedKind: "need",
          expectedCategory: "medical",
          expectedUrgency: "critical",
          rationale: "Powered medical gear in an outage is life-critical.",
        },
        {
          patternLabel: "Split compound households cleanly",
          syntheticExampleInput: "Need baby formula on Birch St and offer water on Oak.",
          expectedKind: "need",
          expectedCategory: "food",
          expectedUrgency: "high",
          rationale: "Separate distinct people and streets into individual cards.",
        },
        {
          patternLabel: "Downed wires and washed roads are urgent",
          syntheticExampleInput: "Live wire sparking across River Rd blocking emergency vehicles.",
          expectedKind: "info",
          expectedCategory: "power",
          expectedUrgency: "high",
          rationale: "Road blockages and downed wires impede emergency access.",
        },
      ],
      [],
      dataset.entries.map((e) => e.rawText),
    ),
  );

  const alphas = [0.02, 0.05, 0.1, 0.15];
  const splits: number[][] = [
    Array.from({ length: 100 }, (_, i) => i), // canonical first-50 / last-50 split
    ...Array.from({ length: 9 }, (_, seedIdx) =>
      shuffledIndices(100, mulberry32(4200 + seedIdx)),
    ),
  ];

  function evalSplitStrategy(
    samples: readonly EvaluatedSample[],
    strategyName: string,
    alpha: number | null,
    modeKind: "static_1200" | "crc",
  ): AggregatedMetrics {
    let threshSum = 0;
    let riskSum = 0;
    let boundSum = 0;
    let covSum = 0;
    let critRecallSum = 0;

    for (const order of splits) {
      const calIdx = order.slice(0, 50);
      const testIdx = order.slice(50, 100);
      const calPairs: CalibrationPair[] = calIdx.map((idx) => ({
        score: samples[idx].score,
        loss: samples[idx].loss,
        isCriticalGroundTruth: samples[idx].isCriticalGroundTruth,
        predictedCritical: samples[idx].predictedCritical,
      }));
      const testItems = testIdx.map((idx) => samples[idx]);

      let threshold = 1.0;
      let crcBound = 0;
      if (modeKind === "crc" && alpha !== null) {
        const cal = conformal.calibrateConformalThreshold(calPairs, { targetAlpha: alpha });
        threshold = cal.threshold;
        crcBound = cal.crcUpperBound;
      }

      let acceptedCount = 0;
      let acceptedLossSum = 0;
      let critTotal = 0;
      let critCaught = 0;

      for (const item of testItems) {
        const accepted =
          modeKind === "static_1200" ? item.length <= 1200 : item.score <= threshold;
        if (accepted) {
          acceptedCount += 1;
          acceptedLossSum += item.loss;
        }
        if (item.isCriticalGroundTruth) {
          critTotal += 1;
          if (item.predictedCritical || !accepted) {
            critCaught += 1;
          }
        }
      }

      threshSum += threshold;
      riskSum += acceptedLossSum / testItems.length;
      boundSum += crcBound;
      covSum += acceptedCount / testItems.length;
      critRecallSum += critTotal > 0 ? critCaught / critTotal : 1;
    }

    const k = splits.length;
    const meanCoverage = covSum / k;
    return {
      strategy: strategyName,
      alpha,
      meanThreshold: threshSum / k,
      meanRisk: riskSum / k,
      crcBoundMean: boundSum / k,
      meanCoverage,
      meanCriticalRecall: critRecallSum / k,
      deferRate: 1 - meanCoverage,
    };
  }

  const rows: AggregatedMetrics[] = [
    evalSplitStrategy(preSamples, "static_heuristic_1200", null, "static_1200"),
    ...alphas.map((alpha) => evalSplitStrategy(preSamples, "conformal_crc_pre_distill", alpha, "crc")),
    ...alphas.map((alpha) => evalSplitStrategy(postSamples, "conformal_crc_post_distill", alpha, "crc")),
  ];

  // Signal ablation at alpha = 0.05 on pre-distill outputs
  const ablatedNoCue = preSamples.map((s) => ({
    ...s,
    score:
      (conformal.CONFORMAL_WEIGHTS.quote * s.quoteDeficit +
        conformal.CONFORMAL_WEIGHTS.complex * s.complexityRisk) /
      (conformal.CONFORMAL_WEIGHTS.quote + conformal.CONFORMAL_WEIGHTS.complex),
  }));
  const ablatedNoQuote = preSamples.map((s) => ({
    ...s,
    score:
      (conformal.CONFORMAL_WEIGHTS.cue * s.cueDeficit +
        conformal.CONFORMAL_WEIGHTS.complex * s.complexityRisk) /
      (conformal.CONFORMAL_WEIGHTS.cue + conformal.CONFORMAL_WEIGHTS.complex),
  }));
  rows.push(
    evalSplitStrategy(ablatedNoCue, "ablation_no_cue", 0.05, "crc"),
    evalSplitStrategy(ablatedNoQuote, "ablation_no_quote", 0.05, "crc"),
  );

  const resultsDir = path.join(scriptDir, "results");
  fs.mkdirSync(resultsDir, { recursive: true });

  const csvHeader = [
    "strategy",
    "target_alpha",
    "mean_threshold",
    "heldout_marginal_risk",
    "cal_crc_bound",
    "on_device_coverage",
    "cloud_defer_rate",
    "critical_recall",
  ].join(",");

  const csvLines = rows.map((r) =>
    [
      r.strategy,
      r.alpha === null ? "NA" : r.alpha.toFixed(2),
      r.meanThreshold.toFixed(4),
      r.meanRisk.toFixed(4),
      r.crcBoundMean.toFixed(4),
      r.meanCoverage.toFixed(4),
      r.deferRate.toFixed(4),
      r.meanCriticalRecall.toFixed(4),
    ].join(","),
  );

  const csvPath = path.join(resultsDir, "risk_coverage.csv");
  fs.writeFileSync(csvPath, `${csvHeader}\n${csvLines.join("\n")}\n`, "utf8");

  const sliceCounts = dataset.entries.reduce<Record<string, number>>((acc, e) => {
    acc[e.slice] = (acc[e.slice] ?? 0) + 1;
    return acc;
  }, {});

  const tableRows = rows
    .map(
      (r) =>
        `| ${r.strategy} | ${r.alpha === null ? "—" : r.alpha.toFixed(2)} | ${r.meanThreshold.toFixed(3)} | ${(r.meanRisk * 100).toFixed(2)}% | ${(r.meanCoverage * 100).toFixed(1)}% | ${(r.deferRate * 100).toFixed(1)}% | ${(r.meanCriticalRecall * 100).toFixed(1)}% |`,
    )
    .join("\n");

  const summaryMd = `# Conformal Triage Benchmark Summary (\`--mode=${mode}\`)

- **Dataset:** 100 annotated crisis notes across 5 slices (${Object.entries(sliceCounts)
    .map(([k, v]) => `${k}=${v}`)
    .join(", ")})
- **Evaluation Protocol:** 10 splits (first-50/last-50 canonical split + 9 deterministic random 50/50 splits)
- **Distilled Prompt Block Length:** ${distilledPromptBlock.length} / ${distiller.DISTILLED_PROMPT_MAX_CHARS} chars

| Strategy | Target α | Mean λ | Held-out Risk | On-Device Coverage | Cloud Deferral | Critical Recall |
|---|---:|---:|---:|---:|---:|---:|
${tableRows}
`;

  const summaryPath = path.join(resultsDir, "summary.md");
  fs.writeFileSync(summaryPath, summaryMd, "utf8");

  console.info(
    `[conformal-triage] mode=${mode} entries=${dataset.entries.length} splits=${splits.length} wrote ${csvPath} & ${summaryPath}`,
  );
}

await main();
