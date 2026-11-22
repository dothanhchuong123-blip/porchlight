import { getGenerativeModel, InferenceMode, Schema } from "firebase/ai";
import { ai } from "./firebase";
import type {
  OnDeviceStatus,
  RouteCode,
  RouteDecision,
  StructuredCardDraft,
} from "./types";
import { CATEGORIES, KINDS, URGENCIES } from "./types";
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
  },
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
Output: {"items":[{"kind":"info","category":"transport","urgency":"high","summary":"Bridge on the road by the creek washed out, foot traffic only","peopleCount":null,"locationHint":"the road by the creek","street":"Bee Tree Road","quote":"Bridge on the road by the creek is washed out"}]}`;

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

/** Reads Chrome's built-in model availability directly because Firebase AI Logic does not expose it. */
export async function getOnDeviceStatus(): Promise<OnDeviceStatus> {
  const LM = (
    globalThis as unknown as {
      LanguageModel?: { availability(options?: object): Promise<string> };
    }
  ).LanguageModel;
  if (!LM) return "unsupported";
  try {
    const state = await LM.availability({
      expectedInputs: [{ type: "text", languages: ["en"] }],
      expectedOutputs: [{ type: "text", languages: ["en"] }],
    });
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

/** Call from a user gesture so Chrome can download Gemini Nano locally. */
export function prepareOnDeviceModel(onProgress?: (fraction: number) => void): Promise<void> {
  return preferOnDeviceModel.initializeDeviceModel(onProgress);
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
}

async function runCloudStructuring(
  prompt: string,
  rawText: string,
  knownStreets: readonly string[] | undefined,
  routeCode: RouteCode,
  routeReason: string,
  fallbackReason: string | null,
  startedAtMs: number,
): Promise<StructureResult> {
  try {
    const result = await onlyInCloudModel.generateContent(prompt);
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
 * If on-device output fails schema validation while online, retries once in the cloud.
 */
export async function structureNote(
  rawText: string,
  options: StructureNoteOptions,
): Promise<StructureResult> {
  const { decision, allowCloudFallback } = options;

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
    );
  }

  // On-device route: enforce local-only execution when offline/simulated offline so cloud isn't attempted.
  const deviceModel = allowCloudFallback ? preferOnDeviceModel : onlyOnDeviceModel;

  try {
    const result = await deviceModel.generateContent(prompt);
    const aiSource: "on_device" | "cloud" =
      result.response.inferenceSource === "on_device" ? "on_device" : "cloud";
    const validated = validateStructuredOutput(result.response.text(), rawText, cappedStreets);

    if (validated.ok) {
      const sdkFellBackToCloud = aiSource === "cloud";
      return {
        status: "structured",
        items: validated.items,
        aiSource,
        routeCode: sdkFellBackToCloud ? "on_device_unavailable" : decision.code,
        routeReason: sdkFellBackToCloud ? "Fell back to cloud during inference" : decision.reason,
        fallbackReason: sdkFellBackToCloud ? "SDK fell back from on-device to cloud" : null,
        latencyMs: Math.max(1, Math.round(performance.now() - startedAtMs)),
        modelVersion: readModelVersion(result.response, aiSource),
        warnings: validated.warnings,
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
