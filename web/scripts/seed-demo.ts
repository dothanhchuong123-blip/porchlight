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
import { connectAuthEmulator, getAuth, signInAnonymously } from "firebase/auth";
import {
  collection,
  connectFirestoreEmulator,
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
  ReviewDoc,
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

function parseBoardArg(argv: readonly string[]): string {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--board" && argv[i + 1]) {
      return argv[i + 1].trim();
    }
    if (arg.startsWith("--board=")) {
      return arg.slice("--board=".length).trim();
    }
  }
  return "swannanoa-demo";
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

async function main(): Promise<void> {
  const here = dirname(fileURLToPath(import.meta.url));
  loadEnvFile(resolve(here, "../.env"));

  const boardId = parseBoardArg(process.argv.slice(2));
  const useEmulator = process.argv.includes("--emulator") || Boolean(process.env.FIRESTORE_EMULATOR_HOST);

  const [
    { decodeMapV1 },
    { buildDemoSeedPosts, selectDemoAnchorsFromMap },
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
    import("../src/lib/demoSeed.ts"),
    import("../src/lib/cardCrypto.ts"),
    import("../src/lib/conformal.ts"),
    import("../src/lib/review.ts"),
    import("../src/lib/zeroRadioLending.ts"),
  ]);

  const firebaseConfig = useEmulator
    ? {
        apiKey: process.env.VITE_FIREBASE_API_KEY || "demo-key",
        authDomain: process.env.VITE_FIREBASE_AUTH_DOMAIN || "demo-porchlight.firebaseapp.com",
        projectId: process.env.GCLOUD_PROJECT || process.env.VITE_FIREBASE_PROJECT_ID || "demo-porchlight",
        storageBucket: process.env.VITE_FIREBASE_STORAGE_BUCKET || "demo-porchlight.appspot.com",
        messagingSenderId: process.env.VITE_FIREBASE_MESSAGING_SENDER_ID || "123456",
        appId: process.env.VITE_FIREBASE_APP_ID || "1:123456:web:demo",
      }
    : {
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
  if (debugToken && !useEmulator) {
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
  if (useEmulator) {
    const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST || "127.0.0.1:9099";
    const [fsHost, fsPortRaw] = (process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8080").split(":");
    connectAuthEmulator(auth, `http://${authHost}`, { disableWarnings: true });
    connectFirestoreEmulator(db, fsHost, Number(fsPortRaw || 8080));
  }

  const cred = await signInAnonymously(auth);
  const uid = cred.user.uid;

  const boardRef = doc(db, "boards", boardId);
  const boardSnap = await getDoc(boardRef);
  if (!boardSnap.exists()) {
    throw new Error(`boards/${boardId} does not exist. Create the board first.`);
  }
  const boardData = boardSnap.data();
  const center = (boardData.center as { lat: number; lng: number } | undefined) ?? {
    lat: 35.601,
    lng: -82.3985,
  };
  if (boardData.createdBy === uid && boardData.isDemo !== true) {
    await updateDoc(boardRef, { isDemo: true }).catch(() => {});
  }

  const mapSnap = await getDoc(doc(db, "boards", boardId, "map", "v1"));
  if (!mapSnap.exists()) {
    throw new Error(`boards/${boardId}/map/v1 does not exist. Create a mapped board first.`);
  }
  const decodedMap = decodeMapV1(mapSnap.data() as Parameters<typeof decodeMapV1>[0]);
  const anchors = selectDemoAnchorsFromMap(decodedMap, center);
  const now = Date.now();
  const seedPosts = buildDemoSeedPosts(anchors, now);

  console.log(
    `Seeding boards/${boardId}: primary=${anchors.primaryStreet}, secondary=${anchors.secondaryStreet}, washout=${anchors.washoutStreet}, tarjanIsland=${anchors.hasTarjanIsland}.`,
  );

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
        `Can share 20 gallons of clean spring water in jugs at ${anchors.relayedHint} if someone can haul.`,
      kind: "offer" as const,
      category: "water" as const,
      urgency: "normal" as const,
      summary: `20 gallons of clean water in jugs at ${anchors.relayedHint}`.slice(0, 80),
      peopleCount: 10,
      locationHint: anchors.relayedHint,
      street: anchors.relayedStreet,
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

  await setDoc(doc(db, "boards", boardId, "calibration", "gemini-nano"), signedProfile);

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
