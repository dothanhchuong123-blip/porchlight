import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { initializeApp } from "firebase/app";
import { getAuth, signInAnonymously } from "firebase/auth";
import {
  doc,
  getDoc,
  getFirestore,
  serverTimestamp,
  updateDoc,
  writeBatch,
} from "firebase/firestore";
import {
  decodeMapV1,
  unprojectXY,
  type EncodedMapV1,
  type LatLng,
} from "../src/lib/mapdata.ts";
import { placeCard } from "../src/lib/placement.ts";
import type { CardStatus, Category, GeoPoint, Kind, RouteCode, Urgency } from "../src/lib/types.ts";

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
}

function buildSeedPosts(danaGps: GeoPoint): SeedPostSpec[] {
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
    // Demo data: second note in different words about the same family at 210 Whitson Ave (seeded with no duplicateOf).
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
    // Demo data: phone sorting stored with urgency: "normal" and aiSource: "on_device" that the cloud second opinion will correct to "critical".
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

async function main(): Promise<void> {
  const here = dirname(fileURLToPath(import.meta.url));
  loadEnvFile(resolve(here, "../.env"));

  const firebaseConfig = {
    apiKey: process.env.VITE_FIREBASE_API_KEY,
    authDomain: process.env.VITE_FIREBASE_AUTH_DOMAIN,
    projectId: process.env.VITE_FIREBASE_PROJECT_ID,
    storageBucket: process.env.VITE_FIREBASE_STORAGE_BUCKET,
    messagingSenderId: process.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
    appId: process.env.VITE_FIREBASE_APP_ID,
  };

  if (!firebaseConfig.apiKey || !firebaseConfig.projectId) {
    throw new Error("Missing Firebase config in web/.env");
  }

  const app = initializeApp(firebaseConfig);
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
  const center = (boardSnap.data().center as LatLng | undefined) ?? { lat: 35.6010, lng: -82.3985 };

  const mapSnap = await getDoc(doc(db, "boards", boardId, "map", "v1"));
  if (!mapSnap.exists()) {
    throw new Error(`boards/${boardId}/map/v1 does not exist. Run scripts/create-map-board.ts first.`);
  }
  const decodedMap = decodeMapV1(mapSnap.data() as EncodedMapV1);

  // Pick a real Park Street building near 100 Whitson Ave for Dana's GPS generator offer.
  const parkBuilding =
    decodedMap.buildingById.get("b-1215107320") ??
    decodedMap.buildings.find((b) => b.streetId === "st-park-street") ??
    decodedMap.buildings[0];
  const danaLatLng = unprojectXY(parkBuilding.centroid[0], parkBuilding.centroid[1], center);
  const danaGps: GeoPoint = {
    lat: Number(danaLatLng.lat.toFixed(6)),
    lng: Number(danaLatLng.lng.toFixed(6)),
    accuracyM: 10,
  };

  const seedPosts = buildSeedPosts(danaGps);
  const mapWithCenter = { ...decodedMap, center };

  const now = Date.now();
  let createdPosts = 0;
  let createdCards = 0;

  for (const spec of seedPosts) {
    for (const card of spec.cards) {
      const placement = placeCard(
        { locationHint: card.locationHint, street: card.street, geo: card.geo },
        mapWithCenter,
      );
      console.log(`Placement check [${card.id}]:`, placement);
    }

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
        });
      }

      await batch.commit();
      createdPosts += 1;
      createdCards += spec.cards.length;
    }

    for (const card of spec.cards) {
      if (card.targetStatus && card.targetStatus !== "open") {
        const cardRef = doc(db, "boards", boardId, "cards", card.id);
        const cardSnap = await getDoc(cardRef);
        if (cardSnap.exists() && cardSnap.data().status !== card.targetStatus) {
          await updateDoc(cardRef, { status: card.targetStatus });
        }
      }
    }
  }

  console.log(
    `Seed complete for boards/${boardId}: created ${createdPosts} posts, ${createdCards} cards (idempotent).`,
  );
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
