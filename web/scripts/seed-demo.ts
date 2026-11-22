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
  setDoc,
  updateDoc,
  writeBatch,
} from "firebase/firestore";
import type { CardStatus, Category, Kind, RouteCode, Urgency } from "../src/lib/types";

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
  cards: SeedCardSpec[];
}

const SEED_POSTS: SeedPostSpec[] = [
  {
    postId: "seed-lopez-insulin",
    rawText:
      "Mrs. Lopez at 22 Elm Rd needs her insulin kept cold, power has been out since Tuesday night.",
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
        locationHint: "22 Elm Rd",
        targetStatus: "matched",
      },
    ],
  },
  {
    postId: "seed-dana-generator",
    rawText: "I have a gas generator at 14 Oak St and extra extension cords if a neighbor needs cold storage or medical power.",
    authorName: "Dana",
    aiSource: "on_device",
    routeCode: "on_device_ready",
    routeReason: "On-device model ready",
    fallbackReason: null,
    latencyMs: 4100,
    modelVersion: "gemini-nano",
    minutesAgo: 22,
    cards: [
      {
        id: "seed-dana-generator_0",
        kind: "offer",
        category: "power",
        urgency: "normal",
        summary: "Generator available for medical power or charging",
        peopleCount: null,
        locationHint: "14 Oak St",
      },
    ],
  },
  {
    postId: "seed-ray-water",
    rawText: "Two families at 108 Cedar Ln are out of drinking water, 7 people total including two kids.",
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
        locationHint: "108 Cedar Ln",
      },
    ],
  },
  {
    postId: "seed-marcus-tree",
    rawText: "Big oak tree came down across Cedar Ln by the creek bridge, cars cannot get through.",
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
        summary: "Downed oak tree blocking Cedar Ln by the creek bridge",
        peopleCount: null,
        locationHint: "Cedar Ln by the creek bridge",
      },
    ],
  },
  {
    postId: "seed-ben-powerline",
    rawText: "Low hanging power line near 30 Elm Rd, utility crew has not arrived yet, stay clear of the ditch.",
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
        summary: "Power line hanging low near no. 30, stay clear",
        peopleCount: null,
        locationHint: "No. 30 Elm Rd",
      },
    ],
  },
  {
    postId: "seed-ruth-casseroles",
    rawText: "We have propane stove going at 9 Oak St, warm casseroles ready for up to 10 neighbors.",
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
        locationHint: "9 Oak St",
      },
    ],
  },
  {
    postId: "seed-priya-shelter",
    rawText: "Spare dry bedroom and cots open at 4 Birch Ct, space for 2 people tonight.",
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
        locationHint: "4 Birch Ct",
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
  const boardId = "elm-valley";

  const boardRef = doc(db, "boards", boardId);
  const boardSnap = await getDoc(boardRef);
  if (!boardSnap.exists()) {
    await setDoc(boardRef, {
      name: "Elm Valley",
      area: "Elm Valley",
      createdAt: serverTimestamp(),
    });
  }

  const now = Date.now();
  let createdPosts = 0;
  let createdCards = 0;

  for (const spec of SEED_POSTS) {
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
