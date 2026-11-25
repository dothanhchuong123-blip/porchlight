import {
  getGenerativeModel,
  InferenceMode,
  Schema,
  type GenerativeModel,
  type Part,
} from "firebase/ai";
import {
  computeNonConformityScore,
  DEFAULT_PRIOR_THRESHOLD,
  shouldRunSelfProbe,
  type NonConformityResult,
} from "./conformal";
import {
  DISTILLATION_SYSTEM_PROMPT,
  formatDistilledPromptBlock,
} from "./distiller";
import { ai } from "./firebase";
import { PHOTO_READ_TIMEOUT_MS } from "./photo";
import { PHYSICS_PROMPT_FRAGMENT } from "./physicsExtractor";
import { getRuntimeConfig } from "./remoteConfig";
import type {
  CalibrationProfileDoc,
  OnDeviceStatus,
  RouteCode,
  RouteDecision,
  StructuredCardDraft,
} from "./types";
import {
  CARD_HAZARD_BLOCKAGES,
  CATEGORIES,
  KINDS,
  REVIEW_FIELDS,
  URGENCIES,
} from "./types";
import { validateStructuredOutput } from "./validator";

export const CLOUD_MODEL_NAME = "gemini-3.5-flash-lite";
export const ON_DEVICE_MODEL_NAME = "gemini-nano";

const cardItemSchema = Schema.object({
  properties: {
    kind: Schema.enumString({ enum: [...KINDS] }),
    category: Schema.enumString({ enum: [...CATEGORIES] }),
    urgency: Schema.enumString({ enum: [...URGENCIES] }),
    summary: Schema.string({ description: "Neutral one-line summary, max 80 characters" }),
    peopleCount: Schema.integer({ nullable: true, description: "Number of people affected if stated, else null" }),
    locationHint: Schema.string({ nullable: true, description: "Place mentioned in the note verbatim for this item, else null" }),
    street: Schema.string({ nullable: true, description: "The official street name from the Known streets list that this item is on, else null" }),
    quote: Schema.string({ nullable: true, description: "Shortest exact phrase copied from the message that states this item, max 60 characters" }),
    hazard: Schema.object({
      nullable: true,
      description: "Optional physical road/bridge/wire blockage if explicitly stated, else null",
      properties: {
        blockage: Schema.enumString({ enum: [...CARD_HAZARD_BLOCKAGES] }),
        quote: Schema.string({ description: "Exact verbatim phrase describing the blockage" }),
      },
    }),
    deadline: Schema.object({
      nullable: true,
      description: "Optional explicit remaining duration stated in the message, else null",
      properties: {
        hoursRemaining: Schema.number({ description: "Numeric hours remaining stated in the message" }),
        resourceLabel: Schema.string({ description: "Short resource label, max 40 chars" }),
        quote: Schema.string({ description: "Exact verbatim phrase stating the duration" }),
      },
    }),
    supplyCapability: Schema.object({
      nullable: true,
      description: "Optional offer capacity or bridge equipment if explicitly stated, else null",
      properties: {
        item: Schema.string({ description: "Short supply item label, max 40 chars" }),
        capacityCount: Schema.integer({ description: "Integer capacity count >= 1" }),
        quote: Schema.string({ description: "Exact verbatim phrase stating the capacity" }),
      },
    }),
  },
  optionalProperties: ["hazard", "deadline", "supplyCapability"],
});

const multiCardSchema = Schema.object({
  properties: {
    items: Schema.array({
      items: cardItemSchema,
      minItems: 1,
      maxItems: 4,
    }),
  },
});

const SYSTEM_PROMPT = `You split short messages from disaster-affected neighbors into 1 to 4 structured board cards inside { "items": [...] }.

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

${PHYSICS_PROMPT_FRAGMENT}`;

const sharedOnDeviceParams = {
  createOptions: {
    expectedInputs: [{ type: "text" as const, languages: ["en"] }],
    expectedOutputs: [{ type: "text" as const, languages: ["en"] }],
    initialPrompts: [{ role: "system" as const, content: [{ type: "text" as const, value: SYSTEM_PROMPT }] }],
  },
  promptOptions: { responseConstraint: multiCardSchema },
};

const sharedInCloudParams = {
  model: CLOUD_MODEL_NAME,
  systemInstruction: SYSTEM_PROMPT,
  generationConfig: {
    responseMimeType: "application/json",
    responseSchema: multiCardSchema,
  },
};

const preferOnDeviceModel = getGenerativeModel(ai, {
  mode: InferenceMode.PREFER_ON_DEVICE,
  inCloudParams: sharedInCloudParams,
  onDeviceParams: sharedOnDeviceParams,
});

const onlyOnDeviceModel = getGenerativeModel(ai, {
  mode: InferenceMode.ONLY_ON_DEVICE,
  inCloudParams: sharedInCloudParams,
  onDeviceParams: sharedOnDeviceParams,
});

const onlyInCloudModel = getGenerativeModel(ai, {
  mode: InferenceMode.ONLY_IN_CLOUD,
  inCloudParams: sharedInCloudParams,
  onDeviceParams: sharedOnDeviceParams,
});

const dynamicModelCache = new Map<string, GenerativeModel>();

function resolveCloudModelName(): string {
  const configured = getRuntimeConfig().cloudModelName.trim();
  return configured || CLOUD_MODEL_NAME;
}

function getCachedModel(
  cacheKey: string,
  factory: () => GenerativeModel,
): GenerativeModel {
  let cached = dynamicModelCache.get(cacheKey);
  if (!cached) {
    cached = factory();
    dynamicModelCache.set(cacheKey, cached);
  }
  return cached;
}

function buildEffectiveSystemPrompt(calibrationProfile?: CalibrationProfileDoc | null): {
  prompt: string;
  patchKey: string;
} {
  if (!calibrationProfile || calibrationProfile.patches.length === 0) {
    return { prompt: SYSTEM_PROMPT, patchKey: "" };
  }
  const block = formatDistilledPromptBlock(calibrationProfile.patches);
  if (!block) {
    return { prompt: SYSTEM_PROMPT, patchKey: "" };
  }
  const patchKey = `${calibrationProfile.version}:${calibrationProfile.patches.map((p) => p.patternLabel).join("|")}`;
  return {
    prompt: `${SYSTEM_PROMPT}\n\n${block}`,
    patchKey,
  };
}

function getMainModel(
  mode: "prefer_on_device" | "only_on_device" | "only_in_cloud",
  calibrationProfile?: CalibrationProfileDoc | null,
): GenerativeModel {
  const modelName = resolveCloudModelName();
  const { prompt: effectivePrompt, patchKey } = buildEffectiveSystemPrompt(calibrationProfile);

  if (!patchKey) {
    if (mode === "only_on_device") return onlyOnDeviceModel;
    if (modelName === CLOUD_MODEL_NAME) {
      return mode === "prefer_on_device" ? preferOnDeviceModel : onlyInCloudModel;
    }
  }

  return getCachedModel(`main:${mode}:${modelName}:${patchKey}`, () =>
    getGenerativeModel(ai, {
      mode:
        mode === "only_on_device"
          ? InferenceMode.ONLY_ON_DEVICE
          : mode === "prefer_on_device"
            ? InferenceMode.PREFER_ON_DEVICE
            : InferenceMode.ONLY_IN_CLOUD,
      inCloudParams: {
        ...sharedInCloudParams,
        model: modelName,
        systemInstruction: effectivePrompt,
      },
      onDeviceParams: {
        ...sharedOnDeviceParams,
        createOptions: {
          ...sharedOnDeviceParams.createOptions,
          initialPrompts: [
            { role: "system" as const, content: [{ type: "text" as const, value: effectivePrompt }] },
          ],
        },
      },
    }),
  );
}

const duplicateCheckSchema = Schema.object({
  properties: {
    sameAs: Schema.string({
      nullable: true,
      description:
        "The candidate id that represents the same request or offer from the same household or place, else null",
    }),
    quote: Schema.string({
      nullable: true,
      description:
        "Shortest exact words copied verbatim from the new note that show it is the same request, else null",
    }),
  },
});

const DUPLICATE_SYSTEM_PROMPT = `You check whether a new neighbor note is reporting the same need, offer, or update as an existing candidate notice on the board.
Return JSON matching { "sameAs": string | null, "quote": string | null }.

Rules:
- Same need from the same household or place counts as the same.
- Same category on a different street does not.
- When unsure, return { "sameAs": null, "quote": null }.
- sameAs must be one of the candidate ids given, or null.
- quote must be the shortest exact words copied verbatim from the new note that show it is the same request (3 to 120 characters, no rewording).`;

const duplicateOnDeviceParams = {
  createOptions: {
    expectedInputs: [{ type: "text" as const, languages: ["en"] }],
    expectedOutputs: [{ type: "text" as const, languages: ["en"] }],
    initialPrompts: [
      {
        role: "system" as const,
        content: [{ type: "text" as const, value: DUPLICATE_SYSTEM_PROMPT }],
      },
    ],
  },
  promptOptions: { responseConstraint: duplicateCheckSchema },
};

const duplicateInCloudParams = {
  model: CLOUD_MODEL_NAME,
  systemInstruction: DUPLICATE_SYSTEM_PROMPT,
  generationConfig: {
    responseMimeType: "application/json",
    responseSchema: duplicateCheckSchema,
  },
};

const duplicatePreferOnDeviceModel = getGenerativeModel(ai, {
  mode: InferenceMode.PREFER_ON_DEVICE,
  inCloudParams: duplicateInCloudParams,
  onDeviceParams: duplicateOnDeviceParams,
});

const duplicateOnlyOnDeviceModel = getGenerativeModel(ai, {
  mode: InferenceMode.ONLY_ON_DEVICE,
  inCloudParams: duplicateInCloudParams,
  onDeviceParams: duplicateOnDeviceParams,
});

export async function runDuplicateInference(
  prompt: string,
  allowCloudFallback: boolean,
): Promise<{ text: string; aiSource: "on_device" | "cloud" }> {
  const modelName = resolveCloudModelName();
  const model = !allowCloudFallback
    ? duplicateOnlyOnDeviceModel
    : modelName === CLOUD_MODEL_NAME
      ? duplicatePreferOnDeviceModel
      : getCachedModel(`dup:${modelName}`, () =>
          getGenerativeModel(ai, {
            mode: InferenceMode.PREFER_ON_DEVICE,
            inCloudParams: { ...duplicateInCloudParams, model: modelName },
            onDeviceParams: duplicateOnDeviceParams,
          }),
        );
  const result = await model.generateContent(prompt);
  const aiSource: "on_device" | "cloud" =
    result.response.inferenceSource === "on_device" ? "on_device" : "cloud";
  return {
    text: result.response.text(),
    aiSource,
  };
}

const reviewReasonSchema = Schema.object({
  properties: {
    field: Schema.enumString({ enum: [...REVIEW_FIELDS] }),
    quote: Schema.string({
      description:
        "Shortest exact words copied verbatim from that note (3 to 120 characters, no paraphrasing) that justify this field value",
    }),
  },
});

const reviewCardItemSchema = Schema.object({
  properties: {
    id: Schema.string({ description: "The exact card id given in the input" }),
    kind: Schema.enumString({ enum: [...KINDS] }),
    category: Schema.enumString({ enum: [...CATEGORIES] }),
    urgency: Schema.enumString({ enum: [...URGENCIES] }),
    peopleCount: Schema.integer({
      nullable: true,
      description: "Number of people affected if stated or clearly implied, else null",
    }),
    street: Schema.string({
      nullable: true,
      description: "Exact official street name from Known streets if matched, else null",
    }),
    reasons: Schema.array({
      items: reviewReasonSchema,
      description:
        "Verbatim quotes from the note explaining urgency and any other field values",
    }),
  },
});

const reviewBatchSchema = Schema.object({
  properties: {
    items: Schema.array({
      items: reviewCardItemSchema,
      minItems: 1,
      maxItems: 10,
    }),
  },
});

const REVIEW_SYSTEM_PROMPT = `You independently sort each disaster-affected neighbor's raw note into structured fields inside { "items": [...] }.
For each input note (identified by id), return:
- id: exact id from the input.
- kind: "need" if someone needs help or items, "offer" if someone can give help or items, else "info".
- category: one of water, food, medical, power, shelter, transport, rescue, supplies, other.
- urgency: "critical" only for immediate danger to life (trapped, cannot breathe, insulin or oxygen concentrator or medical device battery running out today, medical emergency). "high" for urgent needs within a day (such as a household out of drinking water). Otherwise "normal".
- peopleCount: integer only if stated or clearly implied in the note; else null.
- street: if Known streets are provided, pick the exact official street name from that list that matches the place in the note; else null.
- reasons: array of { "field", "quote" } for "urgency" and for any other field (kind, category, peopleCount, street) supported by a phrase in the note. Each quote MUST be copied verbatim (exact substring, 3 to 100 characters, no rewording) from that card's raw note. For example, if a note says "with 3 hours of battery left", use quote "3 hours of battery left" for urgency.`;

const reviewOnlyInCloudModel = getGenerativeModel(ai, {
  mode: InferenceMode.ONLY_IN_CLOUD,
  inCloudParams: {
    model: CLOUD_MODEL_NAME,
    systemInstruction: REVIEW_SYSTEM_PROMPT,
    generationConfig: {
      responseMimeType: "application/json",
      responseSchema: reviewBatchSchema,
    },
  },
  onDeviceParams: sharedOnDeviceParams,
});

export async function runCloudReviewBatch(
  prompt: string,
): Promise<{ text: string; model: string; latencyMs: number }> {
  const modelName = resolveCloudModelName();
  const model =
    modelName === CLOUD_MODEL_NAME
      ? reviewOnlyInCloudModel
      : getCachedModel(`review:${modelName}`, () =>
          getGenerativeModel(ai, {
            mode: InferenceMode.ONLY_IN_CLOUD,
            inCloudParams: {
              model: modelName,
              systemInstruction: REVIEW_SYSTEM_PROMPT,
              generationConfig: {
                responseMimeType: "application/json",
                responseSchema: reviewBatchSchema,
              },
            },
            onDeviceParams: sharedOnDeviceParams,
          }),
        );
  const startedAtMs = performance.now();
  const result = await model.generateContent(prompt);
  const latencyMs = Math.max(1, Math.round(performance.now() - startedAtMs));
  return {
    text: result.response.text(),
    model: readModelVersion(result.response, "cloud"),
    latencyMs,
  };
}

const briefMatchSchema = Schema.object({
  properties: {
    needId: Schema.string({ description: "Exact ID of an unresolved need card from the input" }),
    offerId: Schema.string({ description: "Exact ID of an unresolved offer card from the input" }),
    quoteNeed: Schema.string({
      description: "Exact verbatim substring (3 to 120 characters) copied from the need card's rawText",
    }),
    quoteOffer: Schema.string({
      description: "Exact verbatim substring (3 to 120 characters) copied from the offer card's rawText",
    }),
    reason: Schema.string({
      description: "Neutral factual explanation of how the offer helps the need, max 100 characters",
    }),
  },
});

const situationBriefSchema = Schema.object({
  properties: {
    headline: Schema.string({ description: "Short factual situation headline, max 120 characters" }),
    summary: Schema.string({
      description: "Concise coordinator situation brief across unresolved notices, max 600 characters",
    }),
    matches: Schema.array({
      items: briefMatchSchema,
      minItems: 0,
      maxItems: 6,
    }),
  },
});

const BRIEF_SYSTEM_PROMPT = `You synthesize a neighborhood disaster needs board for volunteer coordinators inside { "headline": string, "summary": string, "matches": [...] }.

Rules:
- Report only facts directly present in the input notices. Never invent addresses, people, quantities, or capabilities.
- Never give medical, rescue, or safety advice.
- headline: crisp one-line overview of critical needs and key bottlenecks, max 120 characters.
- summary: concise factual situation brief across streets and categories, max 600 characters.
- matches: propose 0 to 6 practical pairings between unresolved "need" and "offer" cards (prioritizing critical needs and shorter walking distances when listed).
- Each match MUST use exact "needId" and "offerId" from the input, a neutral "reason" (max 100 characters), "quoteNeed" copied verbatim from that need card's rawText (3 to 120 characters), and "quoteOffer" copied verbatim from that offer card's rawText (3 to 120 characters). Never paraphrase quotes.`;

export async function runCloudSituationBrief(
  prompt: string,
  overrideInstruction?: string,
): Promise<{ text: string; model: string; latencyMs: number }> {
  const modelName = resolveCloudModelName();
  const extra = overrideInstruction?.trim();
  const systemInstruction = extra ? `${BRIEF_SYSTEM_PROMPT}\n\nAdditional guidance:\n${extra}` : BRIEF_SYSTEM_PROMPT;
  const cacheKey = `brief:${modelName}:${extra ?? ""}`;
  const model = getCachedModel(cacheKey, () =>
    getGenerativeModel(ai, {
      mode: InferenceMode.ONLY_IN_CLOUD,
      inCloudParams: {
        model: modelName,
        systemInstruction,
        generationConfig: {
          responseMimeType: "application/json",
          responseSchema: situationBriefSchema,
        },
      },
      onDeviceParams: sharedOnDeviceParams,
    }),
  );
  const startedAtMs = performance.now();
  const result = await model.generateContent(prompt);
  const latencyMs = Math.max(1, Math.round(performance.now() - startedAtMs));
  return {
    text: result.response.text(),
    model: readModelVersion(result.response, "cloud"),
    latencyMs,
  };
}

const distilledPatchSchema = Schema.object({
  properties: {
    patternLabel: Schema.string({ description: "Concise rule title, 4 to 48 characters" }),
    syntheticExampleInput: Schema.string({
      description: "Brand-new synthetic note (10 to 140 chars) without real names, phones, or board numbers",
    }),
    expectedKind: Schema.enumString({ enum: [...KINDS] }),
    expectedCategory: Schema.enumString({ enum: [...CATEGORIES] }),
    expectedUrgency: Schema.enumString({ enum: [...URGENCIES] }),
    rationale: Schema.string({ description: "Concise factual triage rationale, 10 to 90 characters" }),
  },
});

const distillationBatchSchema = Schema.object({
  properties: {
    patches: Schema.array({
      items: distilledPatchSchema,
      minItems: 0,
      maxItems: 3,
    }),
  },
});

export async function runCloudDistillationBatch(
  prompt: string,
): Promise<{ text: string; model: string; latencyMs: number }> {
  const modelName = resolveCloudModelName();
  const model = getCachedModel(`distill:${modelName}`, () =>
    getGenerativeModel(ai, {
      mode: InferenceMode.ONLY_IN_CLOUD,
      inCloudParams: {
        model: modelName,
        systemInstruction: DISTILLATION_SYSTEM_PROMPT,
        generationConfig: {
          responseMimeType: "application/json",
          responseSchema: distillationBatchSchema,
        },
      },
      onDeviceParams: sharedOnDeviceParams,
    }),
  );
  const startedAtMs = performance.now();
  const result = await model.generateContent(prompt);
  const latencyMs = Math.max(1, Math.round(performance.now() - startedAtMs));
  return {
    text: result.response.text(),
    model: readModelVersion(result.response, "cloud"),
    latencyMs,
  };
}

export const PHOTO_OFFLINE_NO_MODEL_MESSAGE =
  "Reading a photo needs this device's model or a signal. You can type the note instead.";

const PHOTO_READ_SYSTEM_PROMPT = `You transcribe handwritten or paper notes from a photo of a community bulletin board, sign-up sheet, or paper note.

Output format:
- Return plain text only. No markdown, no numbering, no bullet points, no commentary.
- Put each separate note on the paper in its own block.
- Separate blocks with a single line containing only: ---
- Return at most 6 notes.

Rules:
- Copy the handwriting word for word. Do not fix spelling, do not summarize, and do not add anything.
- Write [unclear] for any word you cannot read. Never guess names, numbers, or addresses.
- Skip printed headers, signage, and logos. Keep names, phone-like numbers, and addresses only if they are written in the note.
- If there is no handwriting or note in the photo, return exactly: NO NOTES`;

const photoOnDeviceParams = {
  createOptions: {
    expectedInputs: [
      { type: "image" as const },
      { type: "text" as const, languages: ["en"] },
    ],
    expectedOutputs: [{ type: "text" as const, languages: ["en"] }],
    initialPrompts: [
      {
        role: "system" as const,
        content: [{ type: "text" as const, value: PHOTO_READ_SYSTEM_PROMPT }],
      },
    ],
  },
};

const photoInCloudParams = {
  model: CLOUD_MODEL_NAME,
  systemInstruction: PHOTO_READ_SYSTEM_PROMPT,
};

export const readPhotoPreferOnDevice = getGenerativeModel(ai, {
  mode: InferenceMode.PREFER_ON_DEVICE,
  inCloudParams: photoInCloudParams,
  onDeviceParams: photoOnDeviceParams,
});

export const readPhotoOnlyOnDevice = getGenerativeModel(ai, {
  mode: InferenceMode.ONLY_ON_DEVICE,
  inCloudParams: photoInCloudParams,
  onDeviceParams: photoOnDeviceParams,
});

export const readPhotoOnlyInCloud = getGenerativeModel(ai, {
  mode: InferenceMode.ONLY_IN_CLOUD,
  inCloudParams: photoInCloudParams,
  onDeviceParams: photoOnDeviceParams,
});

async function readLanguageModelAvailability(createOptions: object): Promise<OnDeviceStatus> {
  const LM = (
    globalThis as unknown as {
      LanguageModel?: { availability(options?: object): Promise<string> };
    }
  ).LanguageModel;
  if (!LM) return "unsupported";
  try {
    const state = await LM.availability(createOptions);
    return state === "unavailable" ||
      state === "downloadable" ||
      state === "downloading" ||
      state === "available"
      ? state
      : "unavailable";
  } catch {
    return "unavailable";
  }
}

/** Reads Chrome's built-in model availability directly because Firebase AI Logic does not expose it. */
export async function getOnDeviceStatus(): Promise<OnDeviceStatus> {
  return readLanguageModelAvailability({
    expectedInputs: [{ type: "text", languages: ["en"] }],
    expectedOutputs: [{ type: "text", languages: ["en"] }],
  });
}

/** Reads Chrome's built-in multimodal availability separately from text-only availability. */
export async function getOnDevicePhotoStatus(): Promise<OnDeviceStatus> {
  return readLanguageModelAvailability({
    expectedInputs: [{ type: "image" }, { type: "text", languages: ["en"] }],
    expectedOutputs: [{ type: "text", languages: ["en"] }],
  });
}

/** Call from a user gesture so Chrome can download Gemini Nano locally. */
export function prepareOnDeviceModel(onProgress?: (fraction: number) => void): Promise<void> {
  return getMainModel("prefer_on_device").initializeDeviceModel(onProgress);
}

function readModelVersion(response: unknown, aiSource: "on_device" | "cloud"): string {
  if (typeof response === "object" && response !== null && "modelVersion" in response) {
    const value = (response as { modelVersion?: unknown }).modelVersion;
    if (typeof value === "string" && value.trim().length > 0) {
      return value;
    }
  }
  return aiSource === "on_device" ? ON_DEVICE_MODEL_NAME : CLOUD_MODEL_NAME;
}

export type StructureResult =
  | {
      status: "structured";
      items: StructuredCardDraft[];
      aiSource: "on_device" | "cloud";
      routeCode: RouteCode;
      routeReason: string;
      fallbackReason: string | null;
      latencyMs: number;
      modelVersion: string;
      warnings: string[];
      nonConformity?: NonConformityResult | null;
    }
  | {
      status: "queued";
      items: [];
      aiSource: "pending";
      routeCode: RouteCode;
      routeReason: string;
      fallbackReason: string | null;
      latencyMs: number | null;
      modelVersion: null;
      error?: string;
    };

export interface StructureNoteOptions {
  decision: RouteDecision;
  allowCloudFallback: boolean;
  knownStreets?: readonly string[];
  calibrationProfile?: CalibrationProfileDoc | null;
  conformalEnabled?: boolean;
  enableSelfProbe?: boolean;
  onConformalDeferral?: (nc: NonConformityResult) => void;
}

async function runCloudStructuring(
  prompt: string,
  rawText: string,
  knownStreets: readonly string[] | undefined,
  routeCode: RouteCode,
  routeReason: string,
  fallbackReason: string | null,
  startedAtMs: number,
  calibrationProfile?: CalibrationProfileDoc | null,
): Promise<StructureResult> {
  try {
    const result = await getMainModel("only_in_cloud", calibrationProfile).generateContent(prompt);
    const validated = validateStructuredOutput(result.response.text(), rawText, knownStreets);
    const latencyMs = Math.max(1, Math.round(performance.now() - startedAtMs));

    if (!validated.ok) {
      return {
        status: "queued",
        items: [],
        aiSource: "pending",
        routeCode: "cloud_error_queued",
        routeReason: "Cloud response invalid — queued to retry",
        fallbackReason: fallbackReason ?? validated.reason,
        latencyMs,
        modelVersion: null,
        error: validated.reason,
      };
    }

    return {
      status: "structured",
      items: validated.items,
      aiSource: "cloud",
      routeCode,
      routeReason,
      fallbackReason,
      latencyMs,
      modelVersion: readModelVersion(result.response, "cloud"),
      warnings: validated.warnings,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      status: "queued",
      items: [],
      aiSource: "pending",
      routeCode: "cloud_error_queued",
      routeReason: "Cloud unreachable — queued for reconnect",
      fallbackReason,
      latencyMs: Math.max(1, Math.round(performance.now() - startedAtMs)),
      modelVersion: null,
      error: message,
    };
  }
}

/**
 * Structures a raw neighbor note into 1..4 validated cards using the router's decision.
 * Applies zero-logit conformal risk control on on-device outputs (deferring online when above threshold
 * or flagging `needsSecondCheck` offline) and retries once in the cloud if schema validation fails.
 */
export async function structureNote(
  rawText: string,
  options: StructureNoteOptions,
): Promise<StructureResult> {
  const { decision, allowCloudFallback, calibrationProfile = null } = options;

  if (decision.route === "queue") {
    return {
      status: "queued",
      items: [],
      aiSource: "pending",
      routeCode: decision.code,
      routeReason: decision.reason,
      fallbackReason: null,
      latencyMs: null,
      modelVersion: null,
    };
  }

  const cappedStreets = (options.knownStreets ?? [])
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 80);
  const streetBlock =
    cappedStreets.length > 0 ? `\nKnown streets: ${cappedStreets.join(", ")}` : "";
  const prompt = `Message: """${rawText.slice(0, 2000)}"""${streetBlock}`;
  const startedAtMs = performance.now();

  if (decision.route === "cloud") {
    return runCloudStructuring(
      prompt,
      rawText,
      cappedStreets,
      decision.code,
      decision.reason,
      null,
      startedAtMs,
      calibrationProfile,
    );
  }

  // On-device route: enforce local-only execution when offline/simulated offline so cloud isn't attempted.
  const deviceModel = getMainModel(
    allowCloudFallback ? "prefer_on_device" : "only_on_device",
    calibrationProfile,
  );

  try {
    const result = await deviceModel.generateContent(prompt);
    const aiSource: "on_device" | "cloud" =
      result.response.inferenceSource === "on_device" ? "on_device" : "cloud";
    const validated = validateStructuredOutput(result.response.text(), rawText, cappedStreets);

    if (validated.ok) {
      const sdkFellBackToCloud = aiSource === "cloud";
      const modelVersion = readModelVersion(result.response, aiSource);
      const conformalOn = options.conformalEnabled ?? getRuntimeConfig().conformalEnabled;

      if (!sdkFellBackToCloud && conformalOn) {
        const threshold = calibrationProfile?.threshold ?? DEFAULT_PRIOR_THRESHOLD;
        const profileVersion =
          calibrationProfile && calibrationProfile.version > 0 ? calibrationProfile.version : null;

        let nc = computeNonConformityScore(rawText, validated.items, {
          knownStreets: cappedStreets,
          threshold,
        });

        if (options.enableSelfProbe && shouldRunSelfProbe(nc.score, cappedStreets.length)) {
          try {
            const reversedStreets = [...cappedStreets].reverse();
            const probePrompt = `Message: """${rawText.slice(0, 2000)}"""\nKnown streets: ${reversedStreets.join(", ")}`;
            const probeResult = await getMainModel("only_on_device", calibrationProfile).generateContent(
              probePrompt,
            );
            const probeValidated = validateStructuredOutput(
              probeResult.response.text(),
              rawText,
              cappedStreets,
            );
            if (probeValidated.ok) {
              nc = computeNonConformityScore(rawText, validated.items, {
                knownStreets: cappedStreets,
                threshold,
                selfProbeDrafts: probeValidated.items,
              });
            }
          } catch {
            // Optional self-probe failure safely leaves fast non-conformity score intact.
          }
        }

        if (nc.exceeded && allowCloudFallback) {
          options.onConformalDeferral?.(nc);
          const deferredResult = await runCloudStructuring(
            prompt,
            rawText,
            cappedStreets,
            "conformal_deferral",
            "On-device confidence below safety bar — checked in cloud",
            `Conformal score ${nc.score.toFixed(2)} exceeded threshold ${nc.threshold.toFixed(2)}`,
            startedAtMs,
            calibrationProfile,
          );
          if (deferredResult.status === "structured") {
            return {
              ...deferredResult,
              items: deferredResult.items.map((item) => ({
                ...item,
                conformalScore: nc.score,
                conformalThreshold: nc.threshold,
                needsSecondCheck: false,
                deferredFromOnDevice: true,
                calibrationProfileVersion: profileVersion,
              })),
              nonConformity: nc,
            };
          }
        }

        const stampedItems = validated.items.map((item) => ({
          ...item,
          conformalScore: nc.score,
          conformalThreshold: nc.threshold,
          needsSecondCheck: nc.exceeded,
          deferredFromOnDevice: false,
          calibrationProfileVersion: profileVersion,
        }));

        return {
          status: "structured",
          items: stampedItems,
          aiSource,
          routeCode: decision.code,
          routeReason: decision.reason,
          fallbackReason: null,
          latencyMs: Math.max(1, Math.round(performance.now() - startedAtMs)),
          modelVersion,
          warnings: validated.warnings,
          nonConformity: nc,
        };
      }

      return {
        status: "structured",
        items: validated.items,
        aiSource,
        routeCode: sdkFellBackToCloud ? "on_device_unavailable" : decision.code,
        routeReason: sdkFellBackToCloud ? "Fell back to cloud during inference" : decision.reason,
        fallbackReason: sdkFellBackToCloud ? "SDK fell back from on-device to cloud" : null,
        latencyMs: Math.max(1, Math.round(performance.now() - startedAtMs)),
        modelVersion,
        warnings: validated.warnings,
        nonConformity: null,
      };
    }

    // Retry once in the cloud if on-device produced invalid JSON or missing fields.
    if (aiSource === "on_device" && allowCloudFallback) {
      const reason = `On-device output failed validation: ${validated.reason}`;
      return runCloudStructuring(
        prompt,
        rawText,
        cappedStreets,
        "cloud_retry_invalid_output",
        "On-device output invalid — retried in cloud",
        reason,
        startedAtMs,
        calibrationProfile,
      );
    }

    return {
      status: "queued",
      items: [],
      aiSource: "pending",
      routeCode: "cloud_error_queued",
      routeReason: "AI output invalid — queued for reconnect",
      fallbackReason: validated.reason,
      latencyMs: Math.max(1, Math.round(performance.now() - startedAtMs)),
      modelVersion: null,
      error: validated.reason,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (allowCloudFallback) {
      return runCloudStructuring(
        prompt,
        rawText,
        cappedStreets,
        "cloud_retry_invalid_output",
        "On-device error — retried in cloud",
        `On-device inference error: ${message}`,
        startedAtMs,
        calibrationProfile,
      );
    }

    return {
      status: "queued",
      items: [],
      aiSource: "pending",
      routeCode: "cloud_error_queued",
      routeReason: "On-device AI failed offline — queued for reconnect",
      fallbackReason: `On-device offline error: ${message}`,
      latencyMs: Math.max(1, Math.round(performance.now() - startedAtMs)),
      modelVersion: null,
      error: message,
    };
  }
}

/**
 * Strictly on-device structuring for cross-platform Zero-Radio compute lending (never attempts cloud).
 */
export async function structureNoteOnDeviceOnly(
  rawText: string,
  knownStreets?: readonly string[],
  calibrationProfile?: CalibrationProfileDoc | null,
): Promise<StructureResult> {
  const status = await getOnDeviceStatus();
  if (status !== "available") {
    return {
      status: "queued",
      items: [],
      aiSource: "pending",
      routeCode: "on_device_unavailable",
      routeReason: "On-device model is not available for lending",
      fallbackReason: null,
      latencyMs: null,
      modelVersion: null,
      error: "On-device model is unavailable",
    };
  }

  const cappedStreets = (knownStreets ?? [])
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 80);
  const streetBlock =
    cappedStreets.length > 0 ? `\nKnown streets: ${cappedStreets.join(", ")}` : "";
  const prompt = `Message: """${rawText.slice(0, 2000)}"""${streetBlock}`;
  const startedAtMs = performance.now();

  try {
    const result = await getMainModel("only_on_device", calibrationProfile).generateContent(prompt);
    if (result.response.inferenceSource !== "on_device") {
      return {
        status: "queued",
        items: [],
        aiSource: "pending",
        routeCode: "on_device_unavailable",
        routeReason: "Lender model response did not come from on-device engine",
        fallbackReason: null,
        latencyMs: Math.max(1, Math.round(performance.now() - startedAtMs)),
        modelVersion: null,
        error: "Non-on-device inferenceSource",
      };
    }

    const validated = validateStructuredOutput(result.response.text(), rawText, cappedStreets);
    const latencyMs = Math.max(1, Math.round(performance.now() - startedAtMs));
    if (!validated.ok) {
      return {
        status: "queued",
        items: [],
        aiSource: "pending",
        routeCode: "cloud_error_queued",
        routeReason: "On-device output failed validation",
        fallbackReason: validated.reason,
        latencyMs,
        modelVersion: null,
        error: validated.reason,
      };
    }

    return {
      status: "structured",
      items: validated.items,
      aiSource: "on_device",
      routeCode: "neighbor_device",
      routeReason: "Sorted on nearby device",
      fallbackReason: null,
      latencyMs,
      modelVersion: readModelVersion(result.response, "on_device"),
      warnings: validated.warnings,
    };
  } catch (err) {
    return {
      status: "queued",
      items: [],
      aiSource: "pending",
      routeCode: "cloud_error_queued",
      routeReason: "On-device lending error",
      fallbackReason: err instanceof Error ? err.message : String(err),
      latencyMs: Math.max(1, Math.round(performance.now() - startedAtMs)),
      modelVersion: null,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/** Dedicated cloud-only structuring used by the pending queue once connectivity returns. */
export async function structureNoteInCloud(
  rawText: string,
  knownStreets?: readonly string[],
): Promise<StructureResult> {
  return structureNote(rawText, {
    decision: {
      route: "cloud",
      code: "offline_queued",
      reason: "Queued offline — structured in cloud on reconnect",
    },
    allowCloudFallback: true,
    knownStreets,
  });
}

export interface ReadPhotoProgress {
  text: string;
  source: "on_device" | "cloud" | null;
}

export interface ReadPhotoOptions {
  imageBase64: string;
  mimeType: "image/jpeg" | "image/png";
  photoOnDeviceStatus: OnDeviceStatus;
  allowCloud: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
  onProgress?: (progress: ReadPhotoProgress) => void;
}

export type ReadPhotoResult =
  | {
      ok: true;
      rawTranscript: string;
      readBy: "on_device" | "cloud";
      modelVersion: string;
      latencyMs: number;
    }
  | {
      ok: false;
      reason: "offline_no_model" | "timeout" | "error" | "aborted";
      message: string;
    };

function raceWithDeadline<T>(
  promise: Promise<T>,
  deadlineMs: number,
  signal: AbortSignal,
): Promise<T> {
  if (signal.aborted) {
    return Promise.reject(new DOMException("Aborted", "AbortError"));
  }
  const remainingMs = deadlineMs - Date.now();
  if (remainingMs <= 0) {
    return Promise.reject(new Error("PHOTO_READ_TIMEOUT"));
  }

  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      cleanup();
      reject(new DOMException("Aborted", "AbortError"));
    };
    const timer = globalThis.setTimeout(() => {
      cleanup();
      reject(new Error("PHOTO_READ_TIMEOUT"));
    }, remainingMs);

    function cleanup() {
      globalThis.clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
    }

    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        cleanup();
        resolve(value);
      },
      (err) => {
        cleanup();
        reject(err);
      },
    );
  });
}

function isAbortError(err: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  return err instanceof Error && (err.name === "AbortError" || err.message === "Aborted");
}

function isTimeoutError(err: unknown): boolean {
  return err instanceof Error && err.message === "PHOTO_READ_TIMEOUT";
}

async function streamPhotoTranscript(
  model: GenerativeModel,
  parts: Part[],
  timeoutMs: number,
  userSignal: AbortSignal | undefined,
  onProgress: ((progress: ReadPhotoProgress) => void) | undefined,
): Promise<{
  rawTranscript: string;
  readBy: "on_device" | "cloud";
  modelVersion: string;
  latencyMs: number;
}> {
  const startedAtMs = performance.now();
  const deadlineMs = Date.now() + timeoutMs;
  const attemptController = new AbortController();

  const forwardAbort = () => attemptController.abort();
  if (userSignal) {
    if (userSignal.aborted) {
      attemptController.abort();
    } else {
      userSignal.addEventListener("abort", forwardAbort, { once: true });
    }
  }

  const timeoutHandle = globalThis.setTimeout(() => {
    attemptController.abort();
  }, timeoutMs);

  try {
    const streamResult = await raceWithDeadline(
      model.generateContentStream(parts, {
        signal: attemptController.signal,
        timeout: timeoutMs,
      }),
      deadlineMs,
      attemptController.signal,
    );

    let accumulated = "";
    const iterator = streamResult.stream[Symbol.asyncIterator]();
    while (true) {
      const next = await raceWithDeadline(
        iterator.next(),
        deadlineMs,
        attemptController.signal,
      );
      if (next.done) break;
      const chunk = next.value;
      const chunkText = chunk.text();
      if (chunkText) {
        accumulated += chunkText;
      }
      const chunkSource: "on_device" | "cloud" | null =
        chunk.inferenceSource === "on_device"
          ? "on_device"
          : chunk.inferenceSource
            ? "cloud"
            : null;
      onProgress?.({ text: accumulated, source: chunkSource });
    }

    const finalResponse = await raceWithDeadline(
      streamResult.response,
      deadlineMs,
      attemptController.signal,
    );
    const readBy: "on_device" | "cloud" =
      finalResponse.inferenceSource === "on_device" ? "on_device" : "cloud";
    const finalText = finalResponse.text();
    const rawTranscript = finalText || accumulated;
    const latencyMs = Math.max(1, Math.round(performance.now() - startedAtMs));

    return {
      rawTranscript,
      readBy,
      modelVersion: readModelVersion(finalResponse, readBy),
      latencyMs,
    };
  } finally {
    globalThis.clearTimeout(timeoutHandle);
    userSignal?.removeEventListener("abort", forwardAbort);
  }
}

/**
 * Pass 1 multimodal photo reading with streaming output and per-pass inferenceSource tracking.
 * Never attempts cloud inference when `allowCloud` is false.
 */
export async function readPhotoNotes(options: ReadPhotoOptions): Promise<ReadPhotoResult> {
  const {
    imageBase64,
    mimeType,
    photoOnDeviceStatus,
    allowCloud,
    timeoutMs = PHOTO_READ_TIMEOUT_MS,
    signal,
    onProgress,
  } = options;

  if (!allowCloud && photoOnDeviceStatus !== "available") {
    return {
      ok: false,
      reason: "offline_no_model",
      message: PHOTO_OFFLINE_NO_MODEL_MESSAGE,
    };
  }

  const parts: Part[] = [
    { type: "inlineData", inlineData: { mimeType, data: imageBase64 } },
    { type: "text", text: "Read every handwritten note in this photo." },
  ];

  const photoCloudModelName = resolveCloudModelName();
  const resolvedPhotoCloudModel =
    photoCloudModelName === CLOUD_MODEL_NAME
      ? readPhotoOnlyInCloud
      : getCachedModel(`photo:cloud:${photoCloudModelName}`, () =>
          getGenerativeModel(ai, {
            mode: InferenceMode.ONLY_IN_CLOUD,
            inCloudParams: { ...photoInCloudParams, model: photoCloudModelName },
            onDeviceParams: photoOnDeviceParams,
          }),
        );
  const resolvedPhotoPreferModel =
    photoCloudModelName === CLOUD_MODEL_NAME
      ? readPhotoPreferOnDevice
      : getCachedModel(`photo:prefer:${photoCloudModelName}`, () =>
          getGenerativeModel(ai, {
            mode: InferenceMode.PREFER_ON_DEVICE,
            inCloudParams: { ...photoInCloudParams, model: photoCloudModelName },
            onDeviceParams: photoOnDeviceParams,
          }),
        );

  const primaryModel = !allowCloud
    ? readPhotoOnlyOnDevice
    : photoOnDeviceStatus === "available"
      ? resolvedPhotoPreferModel
      : resolvedPhotoCloudModel;

  try {
    const result = await streamPhotoTranscript(primaryModel, parts, timeoutMs, signal, onProgress);
    if (!allowCloud && result.readBy !== "on_device") {
      return {
        ok: false,
        reason: "offline_no_model",
        message: PHOTO_OFFLINE_NO_MODEL_MESSAGE,
      };
    }
    console.info(
      `[PhotoRead] completed in ${result.latencyMs} ms (${result.readBy}, ${result.modelVersion})`,
    );
    return {
      ok: true,
      ...result,
    };
  } catch (err) {
    if (isAbortError(err, signal)) {
      return { ok: false, reason: "aborted", message: "" };
    }

    if (!allowCloud) {
      return {
        ok: false,
        reason: isTimeoutError(err) ? "timeout" : "error",
        message: PHOTO_OFFLINE_NO_MODEL_MESSAGE,
      };
    }

    const canRetryCloud =
      primaryModel !== resolvedPhotoCloudModel || !isTimeoutError(err);
    if (!canRetryCloud) {
      return {
        ok: false,
        reason: "timeout",
        message: "Couldn't read that photo right now. You can try again or type the note instead.",
      };
    }

    // Retry once in the cloud when online if on-device timed out/errored or cloud hit a transient error.
    onProgress?.({ text: "", source: null });
    try {
      const retryResult = await streamPhotoTranscript(
        resolvedPhotoCloudModel,
        parts,
        timeoutMs,
        signal,
        onProgress,
      );
      console.info(
        `[PhotoRead] cloud retry completed in ${retryResult.latencyMs} ms (${retryResult.readBy}, ${retryResult.modelVersion})`,
      );
      return {
        ok: true,
        ...retryResult,
      };
    } catch (retryErr) {
      if (isAbortError(retryErr, signal)) {
        return { ok: false, reason: "aborted", message: "" };
      }
      return {
        ok: false,
        reason: isTimeoutError(retryErr) ? "timeout" : "error",
        message:
          "Couldn't read that photo right now. You can try again or type the note instead.",
      };
    }
  }
}
