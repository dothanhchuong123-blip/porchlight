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
import type { ValidationResult } from "../../web/src/lib/validator.ts";

const DEFAULT_LIVE_MODEL = "gemini-3.5-flash-lite";
const LIVE_CONCURRENCY = 3;

function buildBaseStructurerSystemPrompt(physicsPromptFragment: string): string {
  return `You split short messages from disaster-affected neighbors into 1 to 4 structured board cards inside { "items": [...] }.

Rules:
- Split distinct needs, offers, or updates into separate items (max 4). Never merge two different people or locations into one item.
- kind: "need" if someone needs help or items, "offer" if someone can give help or items, else "info".
- category: one of water, food, medical, power, shelter, transport, rescue, supplies, other.
- urgency: "critical" only for immediate danger to life (trapped, cannot breathe, insulin or oxygen running out today, medical emergency). "high" for urgent needs within a day. Otherwise "normal".
- summary: neutral, factual, max 80 characters. Do not add advice. Do not invent facts.
- locationHint: copy only the place relevant to that item; null if none.
- street: if Known streets are provided, pick the exact official street name from that list that matches the place (for example mapping "elm road" or "the road by the creek" to the official name, e.g. "Elm Rd" or "Bee Tree Road"); else null.
- peopleCount: integer only if stated or clearly implied for that item; else null.
- quote: copy the shortest exact words from the message that state this item (no rewording); null if none.

Examples:
Input: "Mrs. Lopez on Elm Rd needs her insulin kept cold, power out since Tuesday. I have a generator at 14 Oak St."
Output: {"items":[{"kind":"need","category":"medical","urgency":"critical","summary":"Needs insulin kept cold after power outage","peopleCount":1,"locationHint":"Elm Rd","street":null,"quote":"needs her insulin kept cold"},{"kind":"offer","category":"power","urgency":"normal","summary":"Generator available to share","peopleCount":null,"locationHint":"14 Oak St","street":null,"quote":"I have a generator"}]}

Input: "Bridge on the road by the creek is washed out, passable only on foot."
Known streets: Bee Tree Road, Park Street, Whitson Avenue
Output: {"items":[{"kind":"info","category":"transport","urgency":"high","summary":"Bridge on the road by the creek washed out, foot traffic only","peopleCount":null,"locationHint":"the road by the creek","street":"Bee Tree Road","quote":"Bridge on the road by the creek is washed out","hazard":{"blockage":"vehicle_only","quote":"washed out, passable only on foot"},"deadline":null,"supplyCapability":null}]}

${physicsPromptFragment}`;
}

function buildLiveResponseSchema(typesMod: typeof import("../../web/src/lib/types.ts")) {
  return {
    type: "OBJECT",
    properties: {
      items: {
        type: "ARRAY",
        minItems: 1,
        maxItems: 4,
        items: {
          type: "OBJECT",
          properties: {
            kind: { type: "STRING", enum: [...typesMod.KINDS] },
            category: { type: "STRING", enum: [...typesMod.CATEGORIES] },
            urgency: { type: "STRING", enum: [...typesMod.URGENCIES] },
            summary: { type: "STRING" },
            peopleCount: { type: "INTEGER", nullable: true },
            locationHint: { type: "STRING", nullable: true },
            street: { type: "STRING", nullable: true },
            quote: { type: "STRING", nullable: true },
            hazard: {
              type: "OBJECT",
              nullable: true,
              properties: {
                blockage: { type: "STRING", enum: [...typesMod.CARD_HAZARD_BLOCKAGES] },
                quote: { type: "STRING" },
              },
            },
            deadline: {
              type: "OBJECT",
              nullable: true,
              properties: {
                hoursRemaining: { type: "NUMBER" },
                resourceLabel: { type: "STRING" },
                quote: { type: "STRING" },
              },
            },
            supplyCapability: {
              type: "OBJECT",
              nullable: true,
              properties: {
                item: { type: "STRING" },
                capacityCount: { type: "INTEGER" },
                quote: { type: "STRING" },
              },
            },
          },
          required: ["kind", "category", "urgency", "summary"],
        },
      },
    },
    required: ["items"],
  };
}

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

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function callLiveGeminiStructurer(
  entry: DatasetEntry,
  knownStreets: readonly string[],
  systemPrompt: string,
  responseSchema: object,
  validateOutput: (rawJsonText: string, rawText?: string, knownStreets?: readonly string[]) => ValidationResult,
  apiKey: string,
  modelName: string,
): Promise<{ items: StructuredCardDraft[]; rawTextResponse: string; warnings: string[] }> {
  const cappedStreets = knownStreets.map((s) => s.trim()).filter(Boolean).slice(0, 80);
  const streetBlock = cappedStreets.length > 0 ? `\nKnown streets: ${cappedStreets.join(", ")}` : "";
  const userPrompt = `Message: """${entry.rawText.slice(0, 2000)}"""${streetBlock}`;
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelName)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  let lastErr: unknown = null;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: "user", parts: [{ text: userPrompt }] }],
          generationConfig: {
            responseMimeType: "application/json",
            responseSchema,
          },
        }),
      });
      if (res.status === 429 || res.status >= 500) {
        const body = await res.text().catch(() => "");
        lastErr = new Error(`HTTP ${res.status}: ${body.slice(0, 200)}`);
        if (attempt < 3) {
          await sleep(600 * 2 ** attempt);
          continue;
        }
        throw lastErr;
      }
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        throw new Error(`Live Gemini API returned HTTP ${res.status}: ${body.slice(0, 300)}`);
      }
      const json = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const text = json.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
      const validated = validateOutput(text, entry.rawText, cappedStreets);
      if (!validated.ok) {
        return { items: [], rawTextResponse: text, warnings: [validated.reason] };
      }
      return { items: validated.items, rawTextResponse: text, warnings: validated.warnings };
    } catch (err) {
      lastErr = err;
      if (attempt < 3) {
        await sleep(600 * 2 ** attempt);
        continue;
      }
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIdx = 0;
  async function worker(): Promise<void> {
    while (true) {
      const idx = nextIdx;
      nextIdx += 1;
      if (idx >= items.length) return;
      results[idx] = await fn(items[idx], idx);
    }
  }
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

async function main(): Promise<void> {
  const modeArg = process.argv.find((arg) => arg.startsWith("--mode="));
  const mode = modeArg ? modeArg.split("=")[1] : "replay";
  if (mode !== "replay" && mode !== "live") {
    throw new Error(`Unsupported mode "${mode}". Use --mode=replay or --mode=live.`);
  }
  const modelArg = process.argv.find((arg) => arg.startsWith("--model="));
  const modelName = modelArg?.split("=")[1]?.trim() || DEFAULT_LIVE_MODEL;
  const limitArg = process.argv.find((arg) => arg.startsWith("--limit="));
  const rawLimit = limitArg ? Number(limitArg.split("=")[1]) : NaN;

  const conformal = await import("../../web/src/lib/conformal.ts");
  const distiller = await import("../../web/src/lib/distiller.ts");
  const physicsExtractor = await import("../../web/src/lib/physicsExtractor.ts");
  const typesMod = await import("../../web/src/lib/types.ts");
  const validator = await import("../../web/src/lib/validator.ts");

  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const datasetPath = path.join(scriptDir, "dataset.json");
  const dataset = JSON.parse(fs.readFileSync(datasetPath, "utf8")) as DatasetFile;

  if (dataset.entries.length !== 100) {
    throw new Error(`Expected 100 dataset entries, found ${dataset.entries.length}`);
  }

  const entryLimit =
    Number.isFinite(rawLimit) && rawLimit >= 2
      ? Math.min(dataset.entries.length, Math.floor(rawLimit))
      : dataset.entries.length;
  const activeEntries = dataset.entries.slice(0, entryLimit);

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

  interface LiveVariantRecord {
    id: string;
    preDistill: {
      items: StructuredCardDraft[];
      selfProbeItems?: StructuredCardDraft[];
      warnings: string[];
    };
    postDistill: {
      items: StructuredCardDraft[];
      selfProbeItems?: StructuredCardDraft[];
      warnings: string[];
    };
  }

  let preSamples: EvaluatedSample[];
  let postSamples: EvaluatedSample[];

  if (mode === "live") {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      throw new Error(
        "GEMINI_API_KEY is required for --mode=live. Run with --mode=replay for deterministic offline CI evaluation.",
      );
    }
    const basePrompt = buildBaseStructurerSystemPrompt(physicsExtractor.PHYSICS_PROMPT_FRAGMENT);
    const postDistillPrompt = `${basePrompt}\n\n${distilledPromptBlock}`;
    const responseSchema = buildLiveResponseSchema(typesMod);
    console.info(
      `[conformal-triage] running live evaluation across ${activeEntries.length} entries using ${modelName} (concurrency=${LIVE_CONCURRENCY})...`,
    );

    const liveRecords = await mapWithConcurrency(
      activeEntries,
      LIVE_CONCURRENCY,
      async (entry, idx): Promise<LiveVariantRecord> => {
        const pre = await callLiveGeminiStructurer(
          entry,
          entry.knownStreets,
          basePrompt,
          responseSchema,
          validator.validateStructuredOutput,
          apiKey,
          modelName,
        );
        const preFast = conformal.computeNonConformityScore(entry.rawText, pre.items, {
          knownStreets: entry.knownStreets,
        });
        let preSelfProbe: StructuredCardDraft[] | undefined;
        if (conformal.shouldRunSelfProbe(preFast.score, entry.knownStreets.length)) {
          const probeRes = await callLiveGeminiStructurer(
            entry,
            [...entry.knownStreets].reverse(),
            basePrompt,
            responseSchema,
            validator.validateStructuredOutput,
            apiKey,
            modelName,
          );
          preSelfProbe = probeRes.items;
        }

        const post = await callLiveGeminiStructurer(
          entry,
          entry.knownStreets,
          postDistillPrompt,
          responseSchema,
          validator.validateStructuredOutput,
          apiKey,
          modelName,
        );
        const postFast = conformal.computeNonConformityScore(entry.rawText, post.items, {
          knownStreets: entry.knownStreets,
        });
        let postSelfProbe: StructuredCardDraft[] | undefined;
        if (conformal.shouldRunSelfProbe(postFast.score, entry.knownStreets.length)) {
          const probeRes = await callLiveGeminiStructurer(
            entry,
            [...entry.knownStreets].reverse(),
            postDistillPrompt,
            responseSchema,
            validator.validateStructuredOutput,
            apiKey,
            modelName,
          );
          postSelfProbe = probeRes.items;
        }

        if ((idx + 1) % 10 === 0 || idx + 1 === activeEntries.length) {
          console.info(`[conformal-triage] live progress: ${idx + 1}/${activeEntries.length}`);
        }
        return {
          id: entry.id,
          preDistill: {
            items: pre.items,
            ...(preSelfProbe ? { selfProbeItems: preSelfProbe } : {}),
            warnings: pre.warnings,
          },
          postDistill: {
            items: post.items,
            ...(postSelfProbe ? { selfProbeItems: postSelfProbe } : {}),
            warnings: post.warnings,
          },
        };
      },
    );

    const resultsDir = path.join(scriptDir, "results");
    fs.mkdirSync(resultsDir, { recursive: true });
    fs.writeFileSync(
      path.join(resultsDir, "live_outputs.json"),
      JSON.stringify(
        {
          model: modelName,
          timestamp: new Date().toISOString(),
          entryCount: activeEntries.length,
          records: liveRecords,
        },
        null,
        2,
      ),
      "utf8",
    );

    const scoreLive = (variant: "preDistill" | "postDistill"): EvaluatedSample[] =>
      activeEntries.map((entry, idx) => {
        const pred = liveRecords[idx][variant];
        const fast = conformal.computeNonConformityScore(entry.rawText, pred.items, {
          knownStreets: entry.knownStreets,
        });
        const full = conformal.computeNonConformityScore(entry.rawText, pred.items, {
          knownStreets: entry.knownStreets,
          selfProbeDrafts: pred.selfProbeItems,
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

    preSamples = scoreLive("preDistill");
    postSamples = scoreLive("postDistill");
  } else {
    const evaluateVariant = (variant: "preDistill" | "postDistill"): EvaluatedSample[] =>
      activeEntries.map((entry) => {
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

    preSamples = evaluateVariant("preDistill");
    postSamples = evaluateVariant("postDistill");
  }

  const alphas = [0.02, 0.05, 0.1, 0.15];
  const nEntries = activeEntries.length;
  const calCount = Math.floor(nEntries / 2);
  const splits: number[][] = [
    Array.from({ length: nEntries }, (_, i) => i), // canonical first-half / second-half split
    ...Array.from({ length: 9 }, (_, seedIdx) =>
      shuffledIndices(nEntries, mulberry32(4200 + seedIdx)),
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
      const calIdx = order.slice(0, calCount);
      const testIdx = order.slice(calCount, nEntries);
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

  const csvFilename = mode === "live" ? "live_risk_coverage.csv" : "risk_coverage.csv";
  const summaryFilename = mode === "live" ? "live_summary.md" : "summary.md";

  const csvPath = path.join(resultsDir, csvFilename);
  fs.writeFileSync(csvPath, `${csvHeader}\n${csvLines.join("\n")}\n`, "utf8");

  const sliceCounts = activeEntries.reduce<Record<string, number>>((acc, e) => {
    acc[e.slice] = (acc[e.slice] ?? 0) + 1;
    return acc;
  }, {});

  const tableRows = rows
    .map(
      (r) =>
        `| ${r.strategy} | ${r.alpha === null ? "—" : r.alpha.toFixed(2)} | ${r.meanThreshold.toFixed(3)} | ${(r.meanRisk * 100).toFixed(2)}% | ${(r.meanCoverage * 100).toFixed(1)}% | ${(r.deferRate * 100).toFixed(1)}% | ${(r.meanCriticalRecall * 100).toFixed(1)}% |`,
    )
    .join("\n");

  const modeNote =
    mode === "live"
      ? `Live Gemini evaluation (\`${modelName}\`, \`${activeEntries.length}\` notes × pre/post-distillation + self-probe)`
      : `Offline deterministic CI snapshot over pre-recorded outputs (\`${activeEntries.length}\` notes)`;

  const summaryMd = `# Conformal Triage Benchmark Summary (\`--mode=${mode}\`)

- **Protocol:** ${modeNote}
- **Dataset:** ${activeEntries.length} annotated crisis notes across 5 slices (${Object.entries(sliceCounts)
    .map(([k, v]) => `${k}=${v}`)
    .join(", ")})
- **Evaluation Protocol:** 10 splits (first-half/second-half canonical split + 9 deterministic random 50/50 splits)
- **Distilled Prompt Block Length:** ${distilledPromptBlock.length} / ${distiller.DISTILLED_PROMPT_MAX_CHARS} chars

| Strategy | Target α | Mean λ | Held-out Risk | On-Device Coverage | Cloud Deferral | Critical Recall |
|---|---:|---:|---:|---:|---:|---:|
${tableRows}
`;

  const summaryPath = path.join(resultsDir, summaryFilename);
  fs.writeFileSync(summaryPath, summaryMd, "utf8");

  console.info(
    `[conformal-triage] mode=${mode} entries=${activeEntries.length} splits=${splits.length} wrote ${csvPath} & ${summaryPath}`,
  );
}

await main();
