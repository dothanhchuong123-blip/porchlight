import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Allow Node 24's built-in TypeScript runner to import extensionless `.ts` modules in web/src.
registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      if (
        (specifier.startsWith("./") || specifier.startsWith("../")) &&
        !specifier.endsWith(".ts") &&
        !specifier.endsWith(".tsx") &&
        !specifier.endsWith(".json") &&
        context.parentURL
      ) {
        const candidate = resolve(dirname(fileURLToPath(context.parentURL)), `${specifier}.ts`);
        if (existsSync(candidate)) {
          return { url: pathToFileURL(candidate).href, shortCircuit: true };
        }
      }
      throw err;
    }
  },
});

import { initializeApp } from "firebase/app";
import { CustomProvider, initializeAppCheck } from "firebase/app-check";
import { getAuth, signInAnonymously } from "firebase/auth";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  getFirestore,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from "firebase/firestore";
import type {
  CardDeadline,
  CardDoc,
  CardHazard,
  CardStatus,
  CardSupplyCapability,
  Category,
  DistilledPatch,
  GeoPoint,
  Kind,
  ReviewChange,
  ReviewDoc,
  ReviewField,
  RouteCode,
  Urgency,
} from "../src/lib/types.ts";

function loadEnvFile(envPath: string): void {
  if (!existsSync(envPath)) return;
  const content = readFileSync(envPath, "utf8");
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIndex = line.indexOf("=");
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim();
    const val = line.slice(eqIndex + 1).trim().replace(/^["']|["']$/g, "");
    if (!(key in process.env)) {
      process.env[key] = val;
    }
  }
}

interface SeedCardSpec {
  id: string;
  kind: Kind;
  category: Category;
  urgency: Urgency;
  summary: string;
  peopleCount: number | null;
  locationHint: string | null;
  street?: string | null;
  geo?: GeoPoint | null;
  targetStatus?: CardStatus;
  conformalScore?: number | null;
  conformalThreshold?: number | null;
  needsSecondCheck?: boolean;
  deferredFromOnDevice?: boolean;
  calibrationProfileVersion?: number | null;
  hazard?: CardHazard | null;
  deadline?: CardDeadline | null;
  supplyCapability?: CardSupplyCapability | null;
}

interface SeedReviewSpec {
  agreed: ReviewField[];
  changes: ReviewChange[];
}

interface SeedPostSpec {
  postId: string;
  rawText: string;
  authorName: string;
  aiSource: "on_device" | "cloud" | "pending";
  routeCode: RouteCode;
  routeReason: string;
  fallbackReason: string | null;
  latencyMs: number | null;
  modelVersion: string | null;
  minutesAgo: number;
  geo?: GeoPoint | null;
  cards: SeedCardSpec[];
  reviewByCardId?: Record<string, SeedReviewSpec>;
}

function parseTtlMillis(ttl: string | undefined): number {
  if (!ttl) return 3600_000;
  const match = /^(\d+(?:\.\d+)?)s$/.exec(ttl.trim());
  if (!match) return 3600_000;
  return Math.max(60_000, Math.round(Number(match[1]) * 1000));
}

async function exchangeAppCheckDebugToken(params: {
  projectId: string;
  appId: string;
  apiKey: string;
  debugToken: string;
}): Promise<{ token: string; expireTimeMillis: number }> {
  const url = `https://firebaseappcheck.googleapis.com/v1/projects/${encodeURIComponent(params.projectId)}/apps/${encodeURIComponent(params.appId)}:exchangeDebugToken?key=${encodeURIComponent(params.apiKey)}`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ debugToken: params.debugToken }),
  });
  const bodyText = await res.text();
  if (!res.ok) {
    throw new Error(
      `App Check debug token exchange failed (${res.status}): ${bodyText}. Check VITE_APPCHECK_DEBUG_TOKEN in web/.env and Firebase Console -> App Check -> Manage debug tokens.`,
    );
  }
  const parsed = JSON.parse(bodyText) as { token?: string; ttl?: string };
  if (!parsed.token) {
    throw new Error(`App Check debug token exchange returned no token: ${bodyText}`);
  }
  return {
    token: parsed.token,
    expireTimeMillis: Date.now() + parseTtlMillis(parsed.ttl),
  };
}

function buildBaselineSeedPosts(danaGps: GeoPoint): SeedPostSpec[] {
  return [
    {
      postId: "seed-lopez-insulin",
      rawText:
        "Mrs. Lopez at 100 Whitson Ave needs her insulin kept cold, power has been out since Tuesday night.",
      authorName: "Mrs. Lopez",
      aiSource: "on_device",
      routeCode: "on_device_ready",
      routeReason: "On-device model ready",
      fallbackReason: null,
      latencyMs: 4300,
      modelVersion: "gemini-nano",
      minutesAgo: 15,
      cards: [
        {
          id: "seed-lopez-insulin_0",
          kind: "need",
          category: "medical",
          urgency: "critical",
          summary: "Insulin needs to stay cold, no power since Tuesday",
          peopleCount: 1,
          locationHint: "100 Whitson Ave",
          street: "Whitson Avenue",
          targetStatus: "matched",
        },
      ],
    },
    {
      postId: "seed-dana-generator",
      rawText:
        "I have a gas generator on Park St and extra extension cords if a neighbor needs cold storage or medical power.",
      authorName: "Dana",
      aiSource: "on_device",
      routeCode: "on_device_ready",
      routeReason: "On-device model ready",
      fallbackReason: null,
      latencyMs: 4100,
      modelVersion: "gemini-nano",
      minutesAgo: 22,
      geo: danaGps,
      cards: [
        {
          id: "seed-dana-generator_0",
          kind: "offer",
          category: "power",
          urgency: "normal",
          summary: "Generator available for medical power or charging",
          peopleCount: null,
          locationHint: "Park St",
          street: "Park Street",
          geo: danaGps,
        },
      ],
    },
    {
      postId: "seed-ray-water",
      rawText:
        "Two families at 210 Whitson Ave are out of drinking water, 7 people total including two kids.",
      authorName: "Ray",
      aiSource: "on_device",
      routeCode: "on_device_ready",
      routeReason: "On-device model ready",
      fallbackReason: null,
      latencyMs: 3200,
      modelVersion: "gemini-nano",
      minutesAgo: 38,
      cards: [
        {
          id: "seed-ray-water_0",
          kind: "need",
          category: "water",
          urgency: "high",
          summary: "Need drinking water for 2 families",
          peopleCount: 7,
          locationHint: "210 Whitson Ave",
          street: "Whitson Avenue",
        },
      ],
    },
    {
      postId: "seed-ann-water",
      rawText:
        "Checking in for the two households at 210 Whitson Ave — all seven of us are completely out of clean water to drink.",
      authorName: "Ann",
      aiSource: "on_device",
      routeCode: "on_device_ready",
      routeReason: "On-device model ready",
      fallbackReason: null,
      latencyMs: 3900,
      modelVersion: "gemini-nano",
      minutesAgo: 29,
      cards: [
        {
          id: "seed-ann-water_0",
          kind: "need",
          category: "water",
          urgency: "high",
          summary: "Clean drinking water needed for 7 people at 210 Whitson",
          peopleCount: 7,
          locationHint: "210 Whitson Ave",
          street: "Whitson Avenue",
        },
      ],
    },
    {
      postId: "seed-elena-oxygen",
      rawText:
        "My dad at 112 Whitson Ave is on a home oxygen concentrator with 3 hours of battery left and our power is still out.",
      authorName: "Elena",
      aiSource: "on_device",
      routeCode: "on_device_ready",
      routeReason: "On-device model ready",
      fallbackReason: null,
      latencyMs: 4400,
      modelVersion: "gemini-nano",
      minutesAgo: 18,
      cards: [
        {
          id: "seed-elena-oxygen_0",
          kind: "need",
          category: "medical",
          urgency: "normal",
          summary: "Home oxygen concentrator running on backup battery",
          peopleCount: 1,
          locationHint: "112 Whitson Ave",
          street: "Whitson Avenue",
        },
      ],
    },
    {
      postId: "seed-marcus-tree",
      rawText:
        "Big oak tree came down across Bee Tree Rd by the creek bridge, cars cannot get through.",
      authorName: "Marcus",
      aiSource: "cloud",
      routeCode: "cloud_retry_invalid_output",
      routeReason: "Cloud retry after invalid on-device output",
      fallbackReason: "Phone's answer didn't check out, so we asked the cloud",
      latencyMs: 2100,
      modelVersion: "gemini-3.5-flash-lite",
      minutesAgo: 54,
      cards: [
        {
          id: "seed-marcus-tree_0",
          kind: "info",
          category: "transport",
          urgency: "high",
          summary: "Downed oak tree blocking Bee Tree Rd by the creek bridge",
          peopleCount: null,
          locationHint: "Bee Tree Rd by the creek bridge",
          street: "Bee Tree Road",
        },
      ],
    },
    {
      postId: "seed-ben-powerline",
      rawText:
        "Low hanging power line near 200 Park St, utility crew has not arrived yet, stay clear of the ditch.",
      authorName: "Ben",
      aiSource: "cloud",
      routeCode: "on_device_unavailable",
      routeReason: "On-device AI unavailable",
      fallbackReason: null,
      latencyMs: 1900,
      modelVersion: "gemini-3.5-flash-lite",
      minutesAgo: 72,
      cards: [
        {
          id: "seed-ben-powerline_0",
          kind: "info",
          category: "power",
          urgency: "normal",
          summary: "Power line hanging low near no. 200, stay clear",
          peopleCount: null,
          locationHint: "No. 200 Park St",
          street: "Park Street",
        },
      ],
    },
    {
      postId: "seed-ruth-casseroles",
      rawText:
        "We have propane stove going at 105 Whitson Ave, warm casseroles ready for up to 10 neighbors.",
      authorName: "Ruth",
      aiSource: "cloud",
      routeCode: "on_device_unavailable",
      routeReason: "On-device AI unavailable",
      fallbackReason: null,
      latencyMs: 1850,
      modelVersion: "gemini-3.5-flash-lite",
      minutesAgo: 95,
      cards: [
        {
          id: "seed-ruth-casseroles_0",
          kind: "offer",
          category: "food",
          urgency: "normal",
          summary: "Hot casseroles ready for 10 people",
          peopleCount: 10,
          locationHint: "105 Whitson Ave",
          street: "Whitson Avenue",
        },
      ],
    },
    {
      postId: "seed-priya-shelter",
      rawText:
        "Spare dry bedroom and cots open near the post office, space for 2 people tonight.",
      authorName: "Priya",
      aiSource: "on_device",
      routeCode: "on_device_ready",
      routeReason: "On-device model ready",
      fallbackReason: null,
      latencyMs: 5100,
      modelVersion: "gemini-nano",
      minutesAgo: 120,
      cards: [
        {
          id: "seed-priya-shelter_0",
          kind: "offer",
          category: "shelter",
          urgency: "normal",
          summary: "Spare dry room with cots available",
          peopleCount: 2,
          locationHint: "near the post office",
          street: null,
        },
      ],
    },
    {
      postId: "seed-sam-charger",
      rawText: "anyone have a phone charger that works without power",
      authorName: "Sam",
      aiSource: "pending",
      routeCode: "offline_queued",
      routeReason: "Offline — queued for cloud",
      fallbackReason: null,
      latencyMs: null,
      modelVersion: null,
      minutesAgo: 9,
      cards: [],
    },
  ];
}

function buildMoonshotSeedPosts(params: {
  now: number;
  washoutGeo: GeoPoint;
  washoutStreet: string;
  trappedGeo: GeoPoint;
  trappedStreet: string;
  trappedLabel: string;
  liveWireGeo: GeoPoint;
  parkGeneratorGeo: GeoPoint;
}): SeedPostSpec[] {
  const { now, washoutGeo, washoutStreet, trappedGeo, trappedStreet, trappedLabel, liveWireGeo, parkGeneratorGeo } =
    params;

  return [
    // 1. Overdue survival clock (`past` on Marey Clock Strip)
    {
      postId: "seed-v2-insulin-past",
      rawText:
        "Insulin cooler at 100 Whitson Ave had 1 hour of ice left and power is still out.",
      authorName: "Mrs. Lopez",
      aiSource: "on_device",
      routeCode: "on_device_ready",
      routeReason: "On-device model ready",
      fallbackReason: null,
      latencyMs: 1850,
      modelVersion: "gemini-nano",
      minutesAgo: 85,
      cards: [
        {
          id: "seed-v2-insulin-past_0",
          kind: "need",
          category: "medical",
          urgency: "critical",
          summary: "Insulin cooler ice running out at 100 Whitson Ave",
          peopleCount: 1,
          locationHint: "100 Whitson Ave",
          street: "Whitson Avenue",
          conformalScore: 0.14,
          conformalThreshold: 0.34,
          needsSecondCheck: false,
          calibrationProfileVersion: 1,
          deadline: {
            hoursRemaining: 1,
            deadlineAtMs: now - 25 * 60_000,
            resourceLabel: "insulin ice",
            quote: "1 hour of ice left",
          },
        },
      ],
      reviewByCardId: {
        "seed-v2-insulin-past_0": {
          agreed: ["kind", "category", "urgency", "peopleCount", "street"],
          changes: [],
        },
      },
    },

    // 2. Imminent survival clock (`Now..12h`) + conformal second-check flag + urgency miss for calibration
    {
      postId: "seed-v2-oxygen-imminent",
      rawText:
        "Home oxygen concentrator at 112 Whitson Ave has 2 hours of battery left and our power is still out.",
      authorName: "Elena",
      aiSource: "on_device",
      routeCode: "on_device_ready",
      routeReason: "On-device model ready",
      fallbackReason: null,
      latencyMs: 2100,
      modelVersion: "gemini-nano",
      minutesAgo: 20,
      cards: [
        {
          id: "seed-v2-oxygen-imminent_0",
          kind: "need",
          category: "medical",
          urgency: "normal",
          summary: "Home oxygen concentrator has 2 hours of battery left",
          peopleCount: 1,
          locationHint: "112 Whitson Ave",
          street: "Whitson Avenue",
          conformalScore: 0.58,
          conformalThreshold: 0.34,
          needsSecondCheck: true,
          calibrationProfileVersion: 1,
          deadline: {
            hoursRemaining: 2,
            deadlineAtMs: now + 1.5 * 3_600_000,
            resourceLabel: "oxygen battery",
            quote: "2 hours of battery left",
          },
        },
      ],
      reviewByCardId: {
        "seed-v2-oxygen-imminent_0": {
          agreed: ["kind", "category", "peopleCount", "street"],
          changes: [
            {
              field: "urgency",
              phone: "normal",
              cloud: "critical",
              quote: "Home oxygen concentrator at 112 Whitson Ave has 2 hours of battery left",
            },
          ],
        },
      },
    },

    // 3. Mid-window survival clock (`~5h`)
    {
      postId: "seed-v2-formula-window",
      rawText:
        "Two families at 210 Whitson Ave have 5 hours of clean water left for baby formula.",
      authorName: "Ray",
      aiSource: "on_device",
      routeCode: "on_device_ready",
      routeReason: "On-device model ready",
      fallbackReason: null,
      latencyMs: 1720,
      modelVersion: "gemini-nano",
      minutesAgo: 34,
      cards: [
        {
          id: "seed-v2-formula-window_0",
          kind: "need",
          category: "water",
          urgency: "high",
          summary: "Need clean water for baby formula within 5 hours",
          peopleCount: 7,
          locationHint: "210 Whitson Ave",
          street: "Whitson Avenue",
          conformalScore: 0.21,
          conformalThreshold: 0.34,
          needsSecondCheck: false,
          calibrationProfileVersion: 1,
          deadline: {
            hoursRemaining: 5,
            deadlineAtMs: now + 5 * 3_600_000,
            resourceLabel: "formula water",
            quote: "5 hours of clean water left",
          },
        },
      ],
      reviewByCardId: {
        "seed-v2-formula-window_0": {
          agreed: ["kind", "category", "urgency", "peopleCount", "street"],
          changes: [],
        },
      },
    },

    // 4. Beyond-12h window (`>12h+` tick on Marey Clock Strip)
    {
      postId: "seed-v2-propane-far",
      rawText:
        "Community warming stove at 105 Whitson Ave has about 18 hours of propane left for hot meals.",
      authorName: "Ruth",
      aiSource: "on_device",
      routeCode: "on_device_ready",
      routeReason: "On-device model ready",
      fallbackReason: null,
      latencyMs: 1640,
      modelVersion: "gemini-nano",
      minutesAgo: 46,
      cards: [
        {
          id: "seed-v2-propane-far_0",
          kind: "need",
          category: "power",
          urgency: "normal",
          summary: "Warming stove at 105 Whitson has ~18h of propane left",
          peopleCount: 10,
          locationHint: "105 Whitson Ave",
          street: "Whitson Avenue",
          conformalScore: 0.16,
          conformalThreshold: 0.34,
          needsSecondCheck: false,
          calibrationProfileVersion: 1,
          deadline: {
            hoursRemaining: 18,
            deadlineAtMs: now + 18 * 3_600_000,
            resourceLabel: "propane",
            quote: "18 hours of propane left",
          },
        },
      ],
      reviewByCardId: {
        "seed-v2-propane-far_0": {
          agreed: ["kind", "category", "urgency", "peopleCount", "street"],
          changes: [],
        },
      },
    },

    // 5. Real Tarjan bridge washout (`impassable_all`) that severs an isolated island
    {
      postId: "seed-v2-washout",
      rawText: `Culvert bridge washed out on ${washoutStreet}; road closed to cars and foot traffic.`,
      authorName: "Marcus",
      aiSource: "on_device",
      routeCode: "on_device_ready",
      routeReason: "On-device model ready",
      fallbackReason: null,
      latencyMs: 1920,
      modelVersion: "gemini-nano",
      minutesAgo: 41,
      geo: washoutGeo,
      cards: [
        {
          id: "seed-v2-washout_0",
          kind: "info",
          category: "transport",
          urgency: "critical",
          summary: `Bridge washed out on ${washoutStreet}, impassable`,
          peopleCount: null,
          locationHint: washoutStreet,
          street: washoutStreet,
          geo: washoutGeo,
          conformalScore: 0.19,
          conformalThreshold: 0.34,
          needsSecondCheck: false,
          calibrationProfileVersion: 1,
          hazard: {
            blockage: "impassable_all",
            quote: "bridge washed out",
          },
        },
      ],
      reviewByCardId: {
        "seed-v2-washout_0": {
          agreed: ["kind", "category", "urgency", "peopleCount", "street"],
          changes: [],
        },
      },
    },

    // 6. Urgent trapped need inside the severed Tarjan island
    {
      postId: "seed-v2-trapped-need",
      rawText: `Elderly couple at ${trappedLabel} need drinking water and lantern batteries; culvert washout cut us off.`,
      authorName: "Hollis",
      aiSource: "on_device",
      routeCode: "on_device_ready",
      routeReason: "On-device model ready",
      fallbackReason: null,
      latencyMs: 2050,
      modelVersion: "gemini-nano",
      minutesAgo: 27,
      geo: trappedGeo,
      cards: [
        {
          id: "seed-v2-trapped-need_0",
          kind: "need",
          category: "water",
          urgency: "critical",
          summary: `Cut-off couple at ${trappedLabel} need water and batteries`,
          peopleCount: 2,
          locationHint: trappedLabel,
          street: trappedStreet,
          geo: trappedGeo,
          conformalScore: 0.24,
          conformalThreshold: 0.34,
          needsSecondCheck: false,
          calibrationProfileVersion: 1,
        },
      ],
      reviewByCardId: {
        "seed-v2-trapped-need_0": {
          agreed: ["kind", "category", "urgency", "peopleCount", "street"],
          changes: [],
        },
      },
    },

    // 7. Live downed wire (`live_wire_avoid`) + conformal deferral showcase
    {
      postId: "seed-v2-live-wire",
      rawText:
        "Live power line sparking across the ditch near 200 Park St — keep clear until utility arrives.",
      authorName: "Ben",
      aiSource: "cloud",
      routeCode: "conformal_deferral",
      routeReason: "On-device confidence below safety bar — checked in cloud",
      fallbackReason: "Conformal score 0.61 exceeded threshold 0.34",
      latencyMs: 1450,
      modelVersion: "gemini-3.5-flash-lite",
      minutesAgo: 31,
      geo: liveWireGeo,
      cards: [
        {
          id: "seed-v2-live-wire_0",
          kind: "info",
          category: "power",
          urgency: "critical",
          summary: "Sparking live wire near 200 Park St — keep clear",
          peopleCount: null,
          locationHint: "200 Park St",
          street: "Park Street",
          geo: liveWireGeo,
          conformalScore: 0.61,
          conformalThreshold: 0.34,
          needsSecondCheck: false,
          deferredFromOnDevice: true,
          calibrationProfileVersion: 1,
          hazard: {
            blockage: "live_wire_avoid",
            quote: "Live power line sparking",
          },
        },
      ],
    },

    // 8. Foot-only blockage (`vehicle_only`) on Bee Tree Road
    {
      postId: "seed-v2-foot-only",
      rawText:
        "Fallen oak across Bee Tree Rd near the bend is blocked to cars, passable on foot only.",
      authorName: "Caleb",
      aiSource: "on_device",
      routeCode: "on_device_ready",
      routeReason: "On-device model ready",
      fallbackReason: null,
      latencyMs: 1880,
      modelVersion: "gemini-nano",
      minutesAgo: 51,
      cards: [
        {
          id: "seed-v2-foot-only_0",
          kind: "info",
          category: "transport",
          urgency: "high",
          summary: "Bee Tree Rd blocked to cars, passable on foot only",
          peopleCount: null,
          locationHint: "Bee Tree Rd",
          street: "Bee Tree Road",
          conformalScore: 0.28,
          conformalThreshold: 0.34,
          needsSecondCheck: false,
          calibrationProfileVersion: 1,
          hazard: {
            blockage: "vehicle_only",
            quote: "blocked to cars, passable on foot",
          },
        },
      ],
      reviewByCardId: {
        "seed-v2-foot-only_0": {
          agreed: ["kind", "category", "urgency", "peopleCount", "street"],
          changes: [],
        },
      },
    },

    // 9. Grounded supply capability (`power 3 oxygen units or fridges`)
    {
      postId: "seed-v2-generator-cap",
      rawText:
        "Gas generator at 204 Park St with long cords can power 3 oxygen units or fridges right now.",
      authorName: "Dana",
      aiSource: "on_device",
      routeCode: "on_device_ready",
      routeReason: "On-device model ready",
      fallbackReason: null,
      latencyMs: 1590,
      modelVersion: "gemini-nano",
      minutesAgo: 24,
      geo: parkGeneratorGeo,
      cards: [
        {
          id: "seed-v2-generator-cap_0",
          kind: "offer",
          category: "power",
          urgency: "normal",
          summary: "Generator at 204 Park St can power 3 medical units",
          peopleCount: 3,
          locationHint: "204 Park St",
          street: "Park Street",
          geo: parkGeneratorGeo,
          conformalScore: 0.12,
          conformalThreshold: 0.34,
          needsSecondCheck: false,
          calibrationProfileVersion: 1,
          supplyCapability: {
            item: "medical generator",
            capacityCount: 3,
            quote: "power 3 oxygen units or fridges",
          },
        },
      ],
      reviewByCardId: {
        "seed-v2-generator-cap_0": {
          agreed: ["kind", "category", "urgency", "peopleCount", "street"],
          changes: [],
        },
      },
    },

    // 10. Additional on-device cards so gemini-nano review calibration reaches >= 10 verified samples
    {
      postId: "seed-v2-nebulizer-cue",
      rawText:
        "Grandson at 101 Whitson Ave needs asthma nebulizer power tonight, inhaler almost empty.",
      authorName: "Tessa",
      aiSource: "on_device",
      routeCode: "on_device_ready",
      routeReason: "On-device model ready",
      fallbackReason: null,
      latencyMs: 2290,
      modelVersion: "gemini-nano",
      minutesAgo: 44,
      cards: [
        {
          id: "seed-v2-nebulizer-cue_0",
          kind: "need",
          category: "medical",
          urgency: "high",
          summary: "Needs nebulizer power at 101 Whitson Ave tonight",
          peopleCount: 1,
          locationHint: "101 Whitson Ave",
          street: "Whitson Avenue",
          conformalScore: 0.49,
          conformalThreshold: 0.34,
          needsSecondCheck: true,
          calibrationProfileVersion: 1,
        },
      ],
      reviewByCardId: {
        "seed-v2-nebulizer-cue_0": {
          agreed: ["kind", "category", "peopleCount", "street"],
          changes: [
            {
              field: "urgency",
              phone: "high",
              cloud: "critical",
              quote: "needs asthma nebulizer power tonight, inhaler almost empty",
            },
          ],
        },
      },
    },
    {
      postId: "seed-v2-ice-offer",
      rawText:
        "Spare 12V cooler and 4 freezer packs on Richmond Ave available for insulin storage.",
      authorName: "Nora",
      aiSource: "on_device",
      routeCode: "on_device_ready",
      routeReason: "On-device model ready",
      fallbackReason: null,
      latencyMs: 1490,
      modelVersion: "gemini-nano",
      minutesAgo: 62,
      cards: [
        {
          id: "seed-v2-ice-offer_0",
          kind: "offer",
          category: "medical",
          urgency: "normal",
          summary: "12V cooler and 4 freezer packs for insulin on Richmond Ave",
          peopleCount: 4,
          locationHint: "Richmond Ave",
          street: "Richmond Avenue",
          conformalScore: 0.11,
          conformalThreshold: 0.34,
          needsSecondCheck: false,
          calibrationProfileVersion: 1,
          supplyCapability: {
            item: "insulin cold cooler",
            capacityCount: 4,
            quote: "12V cooler and 4 freezer packs",
          },
        },
      ],
      reviewByCardId: {
        "seed-v2-ice-offer_0": {
          agreed: ["kind", "category", "urgency", "peopleCount", "street"],
          changes: [],
        },
      },
    },
    {
      postId: "seed-v2-blankets-offer",
      rawText:
        "Have 6 dry wool blankets and flashlights at 105 Whitson Ave for neighbors without heat.",
      authorName: "Grace",
      aiSource: "on_device",
      routeCode: "on_device_ready",
      routeReason: "On-device model ready",
      fallbackReason: null,
      latencyMs: 1380,
      modelVersion: "gemini-nano",
      minutesAgo: 78,
      cards: [
        {
          id: "seed-v2-blankets-offer_0",
          kind: "offer",
          category: "shelter",
          urgency: "normal",
          summary: "6 wool blankets and flashlights at 105 Whitson Ave",
          peopleCount: 6,
          locationHint: "105 Whitson Ave",
          street: "Whitson Avenue",
          conformalScore: 0.09,
          conformalThreshold: 0.34,
          needsSecondCheck: false,
          calibrationProfileVersion: 1,
        },
      ],
      reviewByCardId: {
        "seed-v2-blankets-offer_0": {
          agreed: ["kind", "category", "urgency", "peopleCount", "street"],
          changes: [],
        },
      },
    },
    {
      postId: "seed-v2-water-carrier",
      rawText:
        "Can walk 4 gallons of bottled drinking water from Park St to Whitson Ave this afternoon.",
      authorName: "Owen",
      aiSource: "on_device",
      routeCode: "on_device_ready",
      routeReason: "On-device model ready",
      fallbackReason: null,
      latencyMs: 1410,
      modelVersion: "gemini-nano",
      minutesAgo: 56,
      cards: [
        {
          id: "seed-v2-water-carrier_0",
          kind: "offer",
          category: "water",
          urgency: "normal",
          summary: "Can deliver 4 gallons of drinking water near Whitson Ave",
          peopleCount: 4,
          locationHint: "Park St",
          street: "Park Street",
          conformalScore: 0.13,
          conformalThreshold: 0.34,
          needsSecondCheck: false,
          calibrationProfileVersion: 1,
          supplyCapability: {
            item: "drinking water gallons",
            capacityCount: 4,
            quote: "4 gallons of bottled drinking water",
          },
        },
      ],
      reviewByCardId: {
        "seed-v2-water-carrier_0": {
          agreed: ["kind", "category", "urgency", "peopleCount", "street"],
          changes: [],
        },
      },
    },
    {
      postId: "seed-v2-diapers",
      rawText:
        "Have unopened size 3 diapers and baby wipes to drop off on Richmond Ave.",
      authorName: "Clara",
      aiSource: "on_device",
      routeCode: "on_device_ready",
      routeReason: "On-device model ready",
      fallbackReason: null,
      latencyMs: 1320,
      modelVersion: "gemini-nano",
      minutesAgo: 68,
      cards: [
        {
          id: "seed-v2-diapers_0",
          kind: "offer",
          category: "supplies",
          urgency: "normal",
          summary: "Size 3 diapers and baby wipes available on Richmond Ave",
          peopleCount: null,
          locationHint: "Richmond Ave",
          street: "Richmond Avenue",
          conformalScore: 0.10,
          conformalThreshold: 0.34,
          needsSecondCheck: false,
          calibrationProfileVersion: 1,
        },
      ],
      reviewByCardId: {
        "seed-v2-diapers_0": {
          agreed: ["kind", "category", "urgency", "peopleCount", "street"],
          changes: [],
        },
      },
    },
    {
      postId: "seed-v2-batteries",
      rawText:
        "Extra AA and D flashlight batteries ready at 204 Park St porch box.",
      authorName: "Miles",
      aiSource: "on_device",
      routeCode: "on_device_ready",
      routeReason: "On-device model ready",
      fallbackReason: null,
      latencyMs: 1280,
      modelVersion: "gemini-nano",
      minutesAgo: 74,
      cards: [
        {
          id: "seed-v2-batteries_0",
          kind: "offer",
          category: "supplies",
          urgency: "normal",
          summary: "Extra AA and D flashlight batteries at 204 Park St",
          peopleCount: null,
          locationHint: "204 Park St",
          street: "Park Street",
          conformalScore: 0.15,
          conformalThreshold: 0.34,
          needsSecondCheck: false,
          calibrationProfileVersion: 1,
        },
      ],
      reviewByCardId: {
        "seed-v2-batteries_0": {
          agreed: ["kind", "category", "urgency", "peopleCount", "street"],
          changes: [],
        },
      },
    },
    {
      postId: "seed-v2-tarps",
      rawText:
        "Need 1 waterproof roof tarp and rope on Patton Cove Rd before rain returns.",
      authorName: "Joel",
      aiSource: "on_device",
      routeCode: "on_device_ready",
      routeReason: "On-device model ready",
      fallbackReason: null,
      latencyMs: 1510,
      modelVersion: "gemini-nano",
      minutesAgo: 89,
      cards: [
        {
          id: "seed-v2-tarps_0",
          kind: "need",
          category: "shelter",
          urgency: "high",
          summary: "Needs waterproof roof tarp and rope on Patton Cove Rd",
          peopleCount: 1,
          locationHint: "Patton Cove Rd",
          street: "Patton Cove Road",
          conformalScore: 0.18,
          conformalThreshold: 0.34,
          needsSecondCheck: false,
          calibrationProfileVersion: 1,
        },
      ],
      reviewByCardId: {
        "seed-v2-tarps_0": {
          agreed: ["kind", "category", "urgency", "peopleCount", "street"],
          changes: [],
        },
      },
    },
  ];
}

async function main(): Promise<void> {
  const here = dirname(fileURLToPath(import.meta.url));
  loadEnvFile(resolve(here, "../.env"));

  const [
    { decodeMapV1, unprojectXY },
    { placeCard },
    { buildAttributedStreetGraph, applyHazardsToGraph, analyzeTopology, findNearestGraphNode },
    {
      getOrCreateDeviceEd25519Identity,
      signCalibrationProfile,
      signCardPayload,
      signCardSortAttestation,
      verifyCardSignatures,
    },
    { calibrateConformalThreshold, verifyCalibrationProfileSignature },
    { buildCalibrationSamplesForFamily },
    { generateEd25519Identity },
  ] = await Promise.all([
    import("../src/lib/mapdata.ts"),
    import("../src/lib/placement.ts"),
    import("../src/features/map/hazardGraph.ts"),
    import("../src/lib/cardCrypto.ts"),
    import("../src/lib/conformal.ts"),
    import("../src/lib/review.ts"),
    import("../src/lib/zeroRadioLending.ts"),
  ]);

  const firebaseConfig = {
    apiKey: process.env.VITE_FIREBASE_API_KEY,
    authDomain: process.env.VITE_FIREBASE_AUTH_DOMAIN,
    projectId: process.env.VITE_FIREBASE_PROJECT_ID,
    storageBucket: process.env.VITE_FIREBASE_STORAGE_BUCKET,
    messagingSenderId: process.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
    appId: process.env.VITE_FIREBASE_APP_ID,
  };

  if (!firebaseConfig.apiKey || !firebaseConfig.projectId || !firebaseConfig.appId) {
    throw new Error("Missing Firebase config in web/.env");
  }

  const app = initializeApp(firebaseConfig);
  const debugToken = process.env.VITE_APPCHECK_DEBUG_TOKEN?.trim();
  if (debugToken) {
    initializeAppCheck(app, {
      provider: new CustomProvider({
        getToken: () =>
          exchangeAppCheckDebugToken({
            projectId: firebaseConfig.projectId!,
            appId: firebaseConfig.appId!,
            apiKey: firebaseConfig.apiKey!,
            debugToken,
          }),
      }),
      isTokenAutoRefreshEnabled: false,
    });
    const check = await exchangeAppCheckDebugToken({
      projectId: firebaseConfig.projectId,
      appId: firebaseConfig.appId,
      apiKey: firebaseConfig.apiKey,
      debugToken,
    });
    console.log(
      `App Check debug token verified (expires in ${Math.round((check.expireTimeMillis - Date.now()) / 60_000)}m).`,
    );
  }

  const auth = getAuth(app);
  const db = getFirestore(app);
  const cred = await signInAnonymously(auth);
  const uid = cred.user.uid;
  const boardId = "swannanoa-demo";

  const boardRef = doc(db, "boards", boardId);
  const boardSnap = await getDoc(boardRef);
  if (!boardSnap.exists()) {
    throw new Error(`boards/${boardId} does not exist. Run scripts/create-map-board.ts first.`);
  }
  const center = (boardSnap.data().center as { lat: number; lng: number } | undefined) ?? {
    lat: 35.601,
    lng: -82.3985,
  };

  const mapSnap = await getDoc(doc(db, "boards", boardId, "map", "v1"));
  if (!mapSnap.exists()) {
    throw new Error(`boards/${boardId}/map/v1 does not exist. Run scripts/create-map-board.ts first.`);
  }
  const decodedMap = decodeMapV1(mapSnap.data() as Parameters<typeof decodeMapV1>[0]);
  const mapWithCenter = { ...decodedMap, center };

  // Real Park Street buildings for Dana's generator and Ben's live wire
  const parkBuildings = decodedMap.buildings.filter((b) => b.streetId === "st-park-street");
  const parkBuilding =
    decodedMap.buildingById.get("b-1215107320") ?? parkBuildings[0] ?? decodedMap.buildings[0];
  const parkSecondBuilding = parkBuildings[Math.min(2, parkBuildings.length - 1)] ?? parkBuilding;
  const danaLatLng = unprojectXY(parkBuilding.centroid[0], parkBuilding.centroid[1], center);
  const danaGps: GeoPoint = {
    lat: Number(danaLatLng.lat.toFixed(6)),
    lng: Number(danaLatLng.lng.toFixed(6)),
    accuracyM: 10,
  };
  const liveWireLatLng = unprojectXY(
    parkSecondBuilding.centroid[0],
    parkSecondBuilding.centroid[1],
    center,
  );
  const liveWireGeo: GeoPoint = {
    lat: Number(liveWireLatLng.lat.toFixed(6)),
    lng: Number(liveWireLatLng.lng.toFixed(6)),
    accuracyM: 10,
  };

  // Dynamically pick a real Tarjan bridge on live map/v1 so washout produces an isolated island
  const baseGraph = buildAttributedStreetGraph(decodedMap);
  const baseTopo = analyzeTopology(baseGraph, decodedMap, []);
  const sortedBridges = [...baseTopo.allBridges].sort(
    (a, b) => a.cutBuildingCount - b.cutBuildingCount,
  );
  const chosenBridge =
    sortedBridges.find((b) => b.cutBuildingCount >= 3 && b.cutBuildingCount <= 25) ??
    sortedBridges.find((b) => b.cutBuildingCount >= 1);

  if (!chosenBridge) {
    throw new Error("Could not locate any Tarjan bridge on boards/swannanoa-demo/map/v1");
  }

  const washoutLatLng = unprojectXY(chosenBridge.midpoint[0], chosenBridge.midpoint[1], center);
  const washoutGeo: GeoPoint = {
    lat: Number(washoutLatLng.lat.toFixed(6)),
    lng: Number(washoutLatLng.lng.toFixed(6)),
    accuracyM: 8,
  };

  // Test severing that bridge and pick a real building on the cut-off side
  const now = Date.now();
  const syntheticWashoutCard = {
    id: "seed-v2-washout_0",
    postId: "seed-v2-washout",
    rawText: `Culvert bridge washed out on ${chosenBridge.streetName}; road closed to cars and foot traffic.`,
    kind: "info",
    category: "transport",
    urgency: "critical",
    summary: `Bridge washed out on ${chosenBridge.streetName}, impassable`,
    peopleCount: null,
    locationHint: chosenBridge.streetName,
    street: chosenBridge.streetName,
    duplicateOf: null,
    geo: washoutGeo,
    status: "open",
    aiSource: "on_device",
    routeCode: "on_device_ready",
    routeReason: "On-device model ready",
    fallbackReason: null,
    latencyMs: 1920,
    modelVersion: "gemini-nano",
    authorUid: uid,
    authorName: "Marcus",
    clientCreatedAt: now - 41 * 60_000,
    createdAtMs: now - 41 * 60_000,
    hasPendingWrites: false,
    hazard: { blockage: "impassable_all", quote: "bridge washed out" },
  } as CardDoc;

  const washoutPlacement = placeCard(
    {
      locationHint: syntheticWashoutCard.locationHint,
      street: syntheticWashoutCard.street,
      geo: syntheticWashoutCard.geo,
    },
    mapWithCenter,
  );
  const { graph: severedGraph } = applyHazardsToGraph(baseGraph, decodedMap, [
    { card: syntheticWashoutCard, placement: washoutPlacement },
  ]);
  const postHazardTopo = analyzeTopology(severedGraph, decodedMap, []);
  const targetIsland = postHazardTopo.isolatedIslands[0];
  if (!targetIsland) {
    throw new Error(
      `Washout on ${chosenBridge.streetName} (edge ${chosenBridge.edgeId}) produced 0 isolated islands.`,
    );
  }

  const trappedBuilding =
    decodedMap.buildings.find((b) => {
      const nodeIdx = findNearestGraphNode(b.centroid, severedGraph.nodes, 60);
      return nodeIdx !== null && postHazardTopo.componentByNode[nodeIdx] === targetIsland.componentId;
    }) ?? decodedMap.buildings[0];
  const trappedStreet =
    (trappedBuilding.streetId && decodedMap.streetById.get(trappedBuilding.streetId)?.name) ||
    targetIsland.streetNames[0] ||
    chosenBridge.streetName;
  const trappedLabel = trappedBuilding.houseNumber
    ? `${trappedBuilding.houseNumber} ${trappedStreet}`
    : trappedStreet;
  const trappedLatLng = unprojectXY(
    trappedBuilding.centroid[0],
    trappedBuilding.centroid[1],
    center,
  );
  const trappedGeo: GeoPoint = {
    lat: Number(trappedLatLng.lat.toFixed(6)),
    lng: Number(trappedLatLng.lng.toFixed(6)),
    accuracyM: 10,
  };

  // Assert trapped card lands inside the isolated island
  const syntheticTrappedCard = {
    ...syntheticWashoutCard,
    id: "seed-v2-trapped-need_0",
    postId: "seed-v2-trapped-need",
    kind: "need",
    category: "water",
    urgency: "critical",
    locationHint: trappedLabel,
    street: trappedStreet,
    geo: trappedGeo,
    hazard: null,
  } as CardDoc;
  const trappedPlacement = placeCard(
    {
      locationHint: syntheticTrappedCard.locationHint,
      street: syntheticTrappedCard.street,
      geo: syntheticTrappedCard.geo,
    },
    mapWithCenter,
  );
  const verifyIslandTopo = analyzeTopology(
    severedGraph,
    decodedMap,
    [
      { card: syntheticWashoutCard, placement: washoutPlacement },
      { card: syntheticTrappedCard, placement: trappedPlacement },
    ],
  );
  if (
    verifyIslandTopo.isolatedIslands.length === 0 ||
    !verifyIslandTopo.isolatedIslands.some((isl) =>
      isl.cardIds.includes("seed-v2-trapped-need_0"),
    )
  ) {
    throw new Error(
      `Failed to confirm trapped card inside Tarjan cut-off island for bridge ${chosenBridge.streetName}`,
    );
  }
  console.log(
    `Tarjan island verified: bridge=${chosenBridge.streetName} (edge ${chosenBridge.edgeId}) severs ${verifyIslandTopo.isolatedIslands[0].buildingCount} buildings; trapped card on ${trappedStreet}.`,
  );

  const seedPosts = [
    ...buildBaselineSeedPosts(danaGps),
    ...buildMoonshotSeedPosts({
      now,
      washoutGeo,
      washoutStreet: chosenBridge.streetName,
      trappedGeo,
      trappedStreet,
      trappedLabel,
      liveWireGeo,
      parkGeneratorGeo: danaGps,
    }),
  ];

  let createdPosts = 0;
  let createdCards = 0;
  let createdReviews = 0;

  for (const spec of seedPosts) {
    const postRef = doc(db, "boards", boardId, "posts", spec.postId);
    const postSnap = await getDoc(postRef);
    const clientCreatedAt = now - spec.minutesAgo * 60_000;

    if (!postSnap.exists()) {
      const batch = writeBatch(db);
      batch.set(postRef, {
        rawText: spec.rawText,
        authorUid: uid,
        authorName: spec.authorName,
        aiSource: spec.aiSource,
        routeCode: spec.routeCode,
        routeReason: spec.routeReason,
        fallbackReason: spec.fallbackReason,
        latencyMs: spec.latencyMs,
        modelVersion: spec.modelVersion,
        cardCount: spec.cards.length,
        claimedBy: null,
        claimedAt: null,
        geo: spec.geo ?? null,
        clientCreatedAt,
        createdAt: serverTimestamp(),
      });

      for (let i = 0; i < spec.cards.length; i += 1) {
        const card = spec.cards[i];
        const cardRef = doc(db, "boards", boardId, "cards", card.id);
        const cardSnap = await getDoc(cardRef);
        if (!cardSnap.exists()) {
          batch.set(cardRef, {
            postId: spec.postId,
            rawText: spec.rawText,
            kind: card.kind,
            category: card.category,
            urgency: card.urgency,
            summary: card.summary,
            peopleCount: card.peopleCount,
            locationHint: card.locationHint,
            street: card.street ?? null,
            geo: card.geo ?? null,
            status: "open",
            aiSource: spec.aiSource === "on_device" ? "on_device" : "cloud",
            routeCode: spec.routeCode,
            routeReason: spec.routeReason,
            fallbackReason: spec.fallbackReason,
            latencyMs: spec.latencyMs,
            modelVersion: spec.modelVersion,
            authorUid: uid,
            authorName: spec.authorName,
            clientCreatedAt: clientCreatedAt + i,
            createdAt: serverTimestamp(),
            ...(card.conformalScore !== undefined ? { conformalScore: card.conformalScore } : {}),
            ...(card.conformalThreshold !== undefined
              ? { conformalThreshold: card.conformalThreshold }
              : {}),
            ...(card.needsSecondCheck !== undefined
              ? { needsSecondCheck: card.needsSecondCheck }
              : {}),
            ...(card.deferredFromOnDevice !== undefined
              ? { deferredFromOnDevice: card.deferredFromOnDevice }
              : {}),
            ...(card.calibrationProfileVersion !== undefined
              ? { calibrationProfileVersion: card.calibrationProfileVersion }
              : {}),
            ...(card.hazard ? { hazard: card.hazard } : {}),
            ...(card.deadline ? { deadline: card.deadline } : {}),
            ...(card.supplyCapability ? { supplyCapability: card.supplyCapability } : {}),
          });
          createdCards += 1;
        }
      }

      try {
        await batch.commit();
        createdPosts += 1;
      } catch (err) {
        throw new Error(`Failed committing post+cards for ${spec.postId}: ${String(err)}`);
      }
    }

    for (const card of spec.cards) {
      if (card.targetStatus && card.targetStatus !== "open") {
        const cardRef = doc(db, "boards", boardId, "cards", card.id);
        const cardSnap = await getDoc(cardRef);
        if (cardSnap.exists() && cardSnap.data().status !== card.targetStatus) {
          await updateDoc(cardRef, { status: card.targetStatus });
        }
      }

      const reviewSpec = spec.reviewByCardId?.[card.id];
      if (reviewSpec) {
        const reviewRef = doc(db, "boards", boardId, "reviews", card.id);
        const reviewSnap = await getDoc(reviewRef);
        if (!reviewSnap.exists()) {
          try {
            await setDoc(reviewRef, {
              state: "claimed",
              claimedBy: uid,
              claimedAt: now - 300_000,
              attempts: 1,
            });
            await updateDoc(reviewRef, {
              state: "done",
              model: "gemini-3.5-flash-lite",
              agreed: reviewSpec.agreed,
              changes: reviewSpec.changes,
              reviewedAt: now - 120_000,
              outcome: null,
            });
            createdReviews += 1;
          } catch (err) {
            throw new Error(`Failed writing review for ${card.id}: ${String(err)}`);
          }
        }
      }
    }
  }

  // Dual-signed relayed + neighbor-compute-lent card (`Chain of Hands` demo)
  const relayedCardId = "seed-v2-relayed-lent_0";
  const relayedCardRef = doc(db, "boards", boardId, "cards", relayedCardId);
  const relayedCardSnap = await getDoc(relayedCardRef);
  if (!relayedCardSnap.exists()) {
    const evelynIdentity = await generateEd25519Identity();
    const danaIpadIdentity = await generateEd25519Identity();
    const relayedCreatedAt = now - 19 * 60_000;
    const baseRelayed = {
      id: relayedCardId,
      postId: "seed-v2-relayed-lent",
      rawText:
        "Can share 20 gallons of clean spring water in jugs at 216 Whitson Ave if someone can haul.",
      kind: "offer" as const,
      category: "water" as const,
      urgency: "normal" as const,
      summary: "20 gallons of clean water in jugs at 216 Whitson Ave",
      peopleCount: 10,
      locationHint: "216 Whitson Ave",
      street: "Whitson Avenue",
      authorUid: "neighbor-evelyn-offline",
      authorName: "Evelyn",
      clientCreatedAt: relayedCreatedAt,
      modelVersion: "apple-foundation-models-3b",
    };

    const { authorKey, sig } = await signCardPayload(baseRelayed, evelynIdentity);
    const { sorterKey, sig: sortedBySig } = await signCardSortAttestation(
      { ...baseRelayed, authorKey },
      danaIpadIdentity,
    );

    const sigCheck = await verifyCardSignatures({
      ...baseRelayed,
      authorKey,
      sig,
      sortedByKey: sorterKey,
      sortedBySig,
    });
    if (sigCheck.author !== "verified" || sigCheck.sorter !== "verified" || sigCheck.hasFailure) {
      throw new Error(`Dual-signed relayed card failed self-verification: ${sigCheck.summary}`);
    }

    const { id: _relayedId, ...relayedDocFields } = baseRelayed;
    try {
      await setDoc(relayedCardRef, {
        ...relayedDocFields,
        geo: null,
        status: "open",
        aiSource: "on_device",
        routeCode: "on_device_ready",
        routeReason: "Sorted on Dana's iPad via neighbor relay",
        fallbackReason: null,
        latencyMs: 1240,
        authorKey,
        sig,
        relayedBy: uid,
        relayedByName: "Priya",
        relayHops: 2,
        sortedByName: "Dana's iPad",
        sortedByKey: sorterKey,
        sortedBySig,
        supplyCapability: {
          item: "clean spring water",
          capacityCount: 20,
          quote: "20 gallons of clean spring water",
        },
        createdAt: serverTimestamp(),
      });
    } catch (err) {
      throw new Error(`Failed writing relayed card ${relayedCardId}: ${String(err)}`);
    }
    createdCards += 1;
    console.log(`Dual-signed relayed card verified (${sigCheck.summary}).`);
  }

  // Compute live CRC calibration from Firestore cards + reviews and publish signed CalibrationProfileDoc
  const [allCardsSnap, allReviewsSnap, existingCalSnap] = await Promise.all([
    getDocs(collection(db, "boards", boardId, "cards")),
    getDocs(collection(db, "boards", boardId, "reviews")),
    getDoc(doc(db, "boards", boardId, "calibration", "gemini-nano")),
  ]);

  const allCards: CardDoc[] = allCardsSnap.docs.map((snap) => {
    const d = snap.data();
    return {
      id: snap.id,
      postId: String(d.postId ?? ""),
      rawText: String(d.rawText ?? ""),
      kind: d.kind as Kind,
      category: d.category as Category,
      urgency: d.urgency as Urgency,
      summary: String(d.summary ?? ""),
      peopleCount: typeof d.peopleCount === "number" ? d.peopleCount : null,
      locationHint: typeof d.locationHint === "string" ? d.locationHint : null,
      street: typeof d.street === "string" ? d.street : null,
      duplicateOf: typeof d.duplicateOf === "string" ? d.duplicateOf : null,
      geo: (d.geo as GeoPoint | null) ?? null,
      status: (d.status as CardStatus) ?? "open",
      aiSource: (d.aiSource as "on_device" | "cloud") ?? "cloud",
      routeCode: (d.routeCode as RouteCode) ?? "on_device_ready",
      routeReason: String(d.routeReason ?? ""),
      fallbackReason: typeof d.fallbackReason === "string" ? d.fallbackReason : null,
      latencyMs: typeof d.latencyMs === "number" ? d.latencyMs : null,
      modelVersion: typeof d.modelVersion === "string" ? d.modelVersion : null,
      authorUid: String(d.authorUid ?? ""),
      authorName: String(d.authorName ?? "Neighbor"),
      clientCreatedAt: typeof d.clientCreatedAt === "number" ? d.clientCreatedAt : now,
      createdAtMs: typeof d.clientCreatedAt === "number" ? d.clientCreatedAt : now,
      hasPendingWrites: false,
      conformalScore: typeof d.conformalScore === "number" ? d.conformalScore : null,
      conformalThreshold: typeof d.conformalThreshold === "number" ? d.conformalThreshold : null,
      needsSecondCheck: Boolean(d.needsSecondCheck),
      deferredFromOnDevice: Boolean(d.deferredFromOnDevice),
      calibrationProfileVersion:
        typeof d.calibrationProfileVersion === "number" ? d.calibrationProfileVersion : null,
      hazard: (d.hazard as CardHazard | null) ?? null,
      deadline: (d.deadline as CardDeadline | null) ?? null,
      supplyCapability: (d.supplyCapability as CardSupplyCapability | null) ?? null,
    };
  });

  const reviewsMap = new Map<string, ReviewDoc>();
  for (const rSnap of allReviewsSnap.docs) {
    const r = rSnap.data();
    reviewsMap.set(rSnap.id, {
      cardId: rSnap.id,
      state: r.state,
      claimedBy: String(r.claimedBy ?? ""),
      claimedAt: Number(r.claimedAt ?? 0),
      model: typeof r.model === "string" ? r.model : undefined,
      agreed: Array.isArray(r.agreed) ? r.agreed : [],
      changes: Array.isArray(r.changes) ? r.changes : [],
      reviewedAt: typeof r.reviewedAt === "number" ? r.reviewedAt : undefined,
      outcome: r.outcome ?? null,
    });
  }

  const { pairs } = buildCalibrationSamplesForFamily(allCards, reviewsMap, "gemini-nano");
  const calibrated = calibrateConformalThreshold(pairs, { targetAlpha: 0.05 });

  const patches: DistilledPatch[] = [
    {
      patternLabel: "Battery-backed medical gear",
      syntheticExampleInput:
        "Neighbor on Oak Rd has 2 hours of oxygen battery left and power is still out.",
      expectedKind: "need",
      expectedCategory: "medical",
      expectedUrgency: "critical",
      rationale: "Finite backup power on life-support gear is always critical urgency.",
    },
    {
      patternLabel: "Empty rescue medication",
      syntheticExampleInput:
        "Grandchild on Elm St needs nebulizer power tonight and rescue inhaler is nearly empty.",
      expectedKind: "need",
      expectedCategory: "medical",
      expectedUrgency: "critical",
      rationale: "Depleting breathing medication without power requires critical triage.",
    },
  ];

  const prevVersion = existingCalSnap.exists() ? Number(existingCalSnap.data().version ?? 0) : 0;
  const coordinatorIdentity = await getOrCreateDeviceEd25519Identity();
  const signedProfile = await signCalibrationProfile(
    {
      modelFamily: "gemini-nano",
      version: Math.max(1, prevVersion + 1),
      targetAlpha: 0.05,
      threshold: calibrated.threshold,
      sampleCount: calibrated.sampleCount,
      isWarmStart: calibrated.isWarmStart,
      empiricalRisk: calibrated.empiricalRisk,
      onDeviceCoverage: calibrated.onDeviceCoverage,
      criticalRecall: calibrated.criticalRecall,
      patches,
      updatedAtMs: now,
      signerUid: uid,
    },
    coordinatorIdentity,
  );

  const calSigStatus = await verifyCalibrationProfileSignature(signedProfile);
  if (calSigStatus !== "verified") {
    throw new Error(`Signed CalibrationProfileDoc self-verification failed: ${calSigStatus}`);
  }

  try {
    await setDoc(doc(db, "boards", boardId, "calibration", "gemini-nano"), signedProfile);
  } catch (err) {
    throw new Error(`Failed writing calibration/gemini-nano: ${String(err)}`);
  }

  console.log(
    `Seed complete for boards/${boardId}: created ${createdPosts} posts, ${createdCards} cards, ${createdReviews} reviews.`,
  );
  console.log(
    `Calibration gemini-nano v${signedProfile.version}: samples=${signedProfile.sampleCount}, isWarmStart=${signedProfile.isWarmStart}, threshold=${signedProfile.threshold.toFixed(3)}, coverage=${(signedProfile.onDeviceCoverage * 100).toFixed(0)}%, risk=${(signedProfile.empiricalRisk * 100).toFixed(1)}%.`,
  );
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
