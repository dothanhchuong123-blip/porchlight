import assert from "node:assert/strict";
import { initializeApp, deleteApp } from "../web/node_modules/firebase/app/dist/index.mjs";
import {
  getAuth,
  connectAuthEmulator,
  signInAnonymously,
} from "../web/node_modules/firebase/auth/dist/index.mjs";
import {
  getFirestore,
  connectFirestoreEmulator,
  doc,
  getDoc,
  setDoc,
  updateDoc,
  serverTimestamp,
} from "../web/node_modules/firebase/firestore/dist/index.mjs";

const projectId = process.env.GCLOUD_PROJECT || "demo-porchlight";
const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST || "127.0.0.1:9099";
const firestoreHost = process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8080";
const [fsHostname, fsPortStr] = firestoreHost.split(":");
const fsPort = Number(fsPortStr || "8080");

async function createClient(name) {
  const app = initializeApp({ apiKey: "demo-key", projectId }, name);
  const auth = getAuth(app);
  connectAuthEmulator(auth, `http://${authHost}`, { disableWarnings: true });
  const cred = await signInAnonymously(auth);
  const db = getFirestore(app);
  connectFirestoreEmulator(db, fsHostname, fsPort);
  return { app, uid: cred.user.uid, db };
}

function makeCardData(authorUid, overrides = {}) {
  const now = 1732440000000;
  return {
    postId: "post-1",
    rawText: "Ray on Elm Rd, insulin needs a fridge, power out 3 days",
    kind: "need",
    category: "medical",
    urgency: "critical",
    summary: "Insulin needs refrigeration, power out 3 days",
    peopleCount: 1,
    locationHint: "Elm Rd",
    street: "Elm Rd",
    geo: null,
    status: "open",
    statusUpdatedAt: now,
    aiSource: "on_device",
    routeCode: "simulated_offline_device",
    routeReason: "Simulated offline — on-device AI",
    fallbackReason: null,
    latencyMs: 1200,
    modelVersion: "apple-foundation-models-system-language-model",
    authorUid,
    authorName: "Ray",
    clientCreatedAt: now,
    authorKey: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
    sig: "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBA==",
    ...overrides,
  };
}

async function expectDenied(label, promise) {
  try {
    await promise;
    assert.fail(`${label}: expected permission-denied, but succeeded`);
  } catch (err) {
    assert.equal(
      err?.code,
      "permission-denied",
      `${label}: expected permission-denied, got ${err?.code || err?.message}`,
    );
  }
}

const ray = await createClient("ray-client");
const ana = await createClient("ana-client");

try {
  const boardId = "swannanoa-demo";

  // 1. Author's create -> allowed
  const rayCardId = "post-ray-1_0";
  const rayCardByRay = doc(ray.db, "boards", boardId, "cards", rayCardId);
  await setDoc(rayCardByRay, {
    ...makeCardData(ray.uid, { postId: "post-ray-1" }),
    createdAt: serverTimestamp(),
  });
  console.log("PASS 1: Author create allowed");

  // 2. Relay's create -> allowed
  const relayedCardId = "post-ray-2_0";
  const relayedCardByAna = doc(ana.db, "boards", boardId, "cards", relayedCardId);
  await setDoc(
    relayedCardByAna,
    makeCardData(ray.uid, {
      postId: "post-ray-2",
      relayedBy: ana.uid,
      relayedByName: "Ana",
      relayHops: 1,
    }),
    { merge: true },
  );
  const createdRelayed = await getDoc(relayedCardByAna);
  assert.equal(createdRelayed.exists(), true);
  assert.equal(createdRelayed.data().relayedBy, ana.uid);
  assert.equal(createdRelayed.data().relayHops, 1);
  console.log("PASS 2: Relay create allowed");

  // 3. Relay that changes summary on existing card -> denied
  const rayCardByAna = doc(ana.db, "boards", boardId, "cards", rayCardId);
  await expectDenied(
    "Relay summary tamper",
    setDoc(
      rayCardByAna,
      makeCardData(ray.uid, {
        postId: "post-ray-1",
        summary: "Tampered summary by relay",
        relayedBy: ana.uid,
        relayedByName: "Ana",
        relayHops: 1,
      }),
      { merge: true },
    ),
  );
  console.log("PASS 3: Relay changing summary denied");

  // 4. Relay upload of a card that already exists on server -> allowed, summary preserved
  await setDoc(
    rayCardByAna,
    makeCardData(ray.uid, {
      postId: "post-ray-1",
      relayedBy: ana.uid,
      relayedByName: "Ana",
      relayHops: 1,
    }),
    { merge: true },
  );
  // Second upload with no changes -> allowed
  await setDoc(
    rayCardByAna,
    makeCardData(ray.uid, {
      postId: "post-ray-1",
      relayedBy: ana.uid,
      relayedByName: "Ana",
      relayHops: 1,
    }),
    { merge: true },
  );
  const existingSnap = await getDoc(rayCardByAna);
  assert.equal(existingSnap.data().summary, "Insulin needs refrigeration, power out 3 days");
  console.log("PASS 4: Relay upload of existing card allowed (and no-change re-upload allowed)");

  // 5. Extra guardrails: hop > 8 denied, missing sig denied, collaborative status/duplicateOf allowed
  await expectDenied(
    "Relay hops > 8",
    setDoc(
      doc(ana.db, "boards", boardId, "cards", "post-bad-hops_0"),
      makeCardData(ray.uid, {
        postId: "post-bad-hops",
        relayedBy: ana.uid,
        relayHops: 9,
      }),
    ),
  );
  const noSigData = makeCardData(ray.uid, {
    postId: "post-no-sig",
    relayedBy: ana.uid,
    relayHops: 1,
  });
  delete noSigData.sig;
  await expectDenied(
    "Relay create missing sig",
    setDoc(doc(ana.db, "boards", boardId, "cards", "post-no-sig_0"), noSigData),
  );
  await updateDoc(rayCardByAna, {
    status: "matched",
    statusUpdatedAt: 1732440005000,
    duplicateOf: "post-other_0",
  });
  console.log("PASS 5: Hop limit, signature presence, and status/duplicateOf updates verified");

  // 6. Dual-signed neighbor-sorted card create and relay -> allowed
  const borrowedCardId = "post-ana-borrowed_0";
  await setDoc(doc(ana.db, "boards", boardId, "cards", borrowedCardId), {
    ...makeCardData(ana.uid, {
      postId: "post-ana-borrowed",
      authorName: "Ana",
      routeCode: "neighbor_device",
      routeReason: "Borrowed Ray's on-device model offline",
      sortedByName: "Ray",
      sortedByKey: "5/FioQvsVZr+oZXk3OhLaVaNXSywlj60RsBoXisX8vA=",
      sortedBySig: "iDFuvchwIBlOo04EaF1pcG5l911dai2hxrgJ3pERPOzqaWCYgUsE5U6xBOaSUnH3kuZKO8E/QrRClscSwPtPBg==",
    }),
    createdAt: serverTimestamp(),
  });
  await setDoc(
    doc(ray.db, "boards", boardId, "cards", "post-ana-borrowed-relay_0"),
    makeCardData(ana.uid, {
      postId: "post-ana-borrowed-relay",
      authorName: "Ana",
      routeCode: "neighbor_device",
      relayedBy: ray.uid,
      relayedByName: "Ray",
      relayHops: 1,
      sortedByName: "Ray",
      sortedByKey: "5/FioQvsVZr+oZXk3OhLaVaNXSywlj60RsBoXisX8vA=",
      sortedBySig: "iDFuvchwIBlOo04EaF1pcG5l911dai2hxrgJ3pERPOzqaWCYgUsE5U6xBOaSUnH3kuZKO8E/QrRClscSwPtPBg==",
    }),
    { merge: true },
  );
  console.log("PASS 6: Dual-signed neighbor-sorted card create and relay allowed");

  // 7. Coordinator situation brief & match creation / acceptance / validation
  const now = 1732440010000;
  await setDoc(doc(ray.db, "boards", boardId, "briefs", "brief-1"), {
    headline: "1 critical medical need on Elm Rd",
    text: "Insulin refrigeration needed on Elm Rd; generator available at 14 Elm.",
    postCount: 2,
    model: "gemini-3.5-flash-lite",
    latencyMs: 640,
    createdBy: ray.uid,
    clientCreatedAt: now,
    createdAt: serverTimestamp(),
  });
  await expectDenied(
    "Brief createdBy spoof",
    setDoc(doc(ray.db, "boards", boardId, "briefs", "brief-bad"), {
      headline: "Fake brief",
      text: "Spoofed creator",
      postCount: 1,
      model: "gemini-3.5-flash-lite",
      createdBy: ana.uid,
      clientCreatedAt: now,
    }),
  );

  const matchRef = doc(ray.db, "boards", boardId, "matches", "post-ray-1_0__post-ana_0");
  await setDoc(matchRef, {
    briefId: "brief-1",
    needId: "post-ray-1_0",
    offerId: "post-ana_0",
    reason: "Ana's generator can power Ray's insulin fridge",
    quoteNeed: "insulin needs a fridge",
    quoteOffer: "I have a generator",
    distanceM: 60,
    status: "suggested",
    model: "gemini-3.5-flash-lite",
    createdBy: ray.uid,
    clientCreatedAt: now,
    createdAt: serverTimestamp(),
  });
  await updateDoc(doc(ana.db, "boards", boardId, "matches", "post-ray-1_0__post-ana_0"), {
    status: "accepted",
  });
  await expectDenied(
    "Match invalid quote length",
    setDoc(doc(ray.db, "boards", boardId, "matches", "bad-match"), {
      briefId: "brief-1",
      needId: "a",
      offerId: "b",
      reason: "Test",
      quoteNeed: "no",
      quoteOffer: "valid quote",
      status: "suggested",
      model: "gemini-3.5-flash-lite",
      createdBy: ray.uid,
      clientCreatedAt: now,
    }),
  );
  console.log("PASS 7: Situation brief and verified match rules verified");

  // 8. Card optional conformal & physical predicate fields (author create, relay create, invalid rejections)
  const validFrontierFields = {
    routeCode: "conformal_deferral",
    conformalScore: 0.72,
    conformalThreshold: 0.42,
    needsSecondCheck: true,
    deferredFromOnDevice: true,
    calibrationProfileVersion: 3,
    hazard: {
      blockage: "impassable_all",
      quote: "bridge washed out on Elm",
    },
    deadline: {
      hoursRemaining: 2.5,
      deadlineAtMs: now + 9_000_000,
      resourceLabel: "oxygen tank",
      quote: "oxygen tank has 2.5 hours left",
    },
    supplyCapability: {
      item: "generator power",
      capacityCount: 3,
      quote: "can power 3 fridges",
    },
  };

  await setDoc(doc(ray.db, "boards", boardId, "cards", "post-frontier-ray_0"), {
    ...makeCardData(ray.uid, {
      postId: "post-frontier-ray",
      ...validFrontierFields,
    }),
    createdAt: serverTimestamp(),
  });
  await setDoc(
    doc(ana.db, "boards", boardId, "cards", "post-frontier-relay_0"),
    makeCardData(ray.uid, {
      postId: "post-frontier-relay",
      relayedBy: ana.uid,
      relayedByName: "Ana",
      relayHops: 1,
      ...validFrontierFields,
    }),
    { merge: true },
  );

  await expectDenied(
    "Card conformalScore > 1",
    setDoc(
      doc(ray.db, "boards", boardId, "cards", "post-bad-conformal_0"),
      makeCardData(ray.uid, { postId: "post-bad-conformal", conformalScore: 1.2 }),
    ),
  );
  await expectDenied(
    "Card invalid hazard blockage",
    setDoc(
      doc(ray.db, "boards", boardId, "cards", "post-bad-hazard_0"),
      makeCardData(ray.uid, {
        postId: "post-bad-hazard",
        hazard: { blockage: "flooded_maybe", quote: "bridge washed out" },
      }),
    ),
  );
  await expectDenied(
    "Card deadline hoursRemaining out of bounds",
    setDoc(
      doc(ray.db, "boards", boardId, "cards", "post-bad-deadline_0"),
      makeCardData(ray.uid, {
        postId: "post-bad-deadline",
        deadline: {
          hoursRemaining: 0.01,
          deadlineAtMs: now + 36_000,
          resourceLabel: "battery",
          quote: "battery almost dead",
        },
      }),
    ),
  );
  await expectDenied(
    "Card supplyCapability capacityCount < 1",
    setDoc(
      doc(ray.db, "boards", boardId, "cards", "post-bad-supply_0"),
      makeCardData(ray.uid, {
        postId: "post-bad-supply",
        supplyCapability: {
          item: "generator",
          capacityCount: 0,
          quote: "have a generator",
        },
      }),
    ),
  );
  console.log("PASS 8: Card optional conformal and physical predicate fields verified");

  // 9. Calibration profile create, monotonic update, downgrade rejection, and invalid patch rejection
  const validPatch = {
    patternLabel: "Medical devices without power are critical",
    syntheticExampleInput: "Neighbor at 12 River Rd needs CPAP running tonight, power is out.",
    expectedKind: "need",
    expectedCategory: "medical",
    expectedUrgency: "critical",
    rationale: "Life-support or refrigerated medicine during outage is critical.",
  };
  const makeCalProfile = (signerUid, overrides = {}) => ({
    modelFamily: "apple-foundation-models",
    version: 1,
    targetAlpha: 0.05,
    threshold: 0.42,
    sampleCount: 14,
    isWarmStart: false,
    empiricalRisk: 0.02,
    onDeviceCoverage: 0.85,
    criticalRecall: 0.96,
    patches: [validPatch],
    updatedAtMs: now,
    signerUid,
    signerKey: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
    sig: "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBA==",
    ...overrides,
  });

  const calRefRay = doc(ray.db, "boards", boardId, "calibration", "apple-foundation-models");
  await setDoc(calRefRay, makeCalProfile(ray.uid, { version: 1 }));
  await setDoc(calRefRay, makeCalProfile(ray.uid, { version: 2, threshold: 0.38 }));
  // Same-version idempotent update allowed
  await setDoc(calRefRay, makeCalProfile(ray.uid, { version: 2, threshold: 0.38 }));

  await expectDenied(
    "Calibration version downgrade",
    setDoc(calRefRay, makeCalProfile(ray.uid, { version: 1 })),
  );
  await expectDenied(
    "Calibration invalid patch rationale too short",
    setDoc(
      calRefRay,
      makeCalProfile(ray.uid, {
        version: 3,
        patches: [{ ...validPatch, rationale: "short" }],
      }),
    ),
  );
  await expectDenied(
    "Calibration too many patches (> 3)",
    setDoc(
      calRefRay,
      makeCalProfile(ray.uid, {
        version: 3,
        patches: [validPatch, validPatch, validPatch, validPatch],
      }),
    ),
  );
  await expectDenied(
    "Calibration unknown modelFamily",
    setDoc(
      doc(ray.db, "boards", boardId, "calibration", "unknown-model"),
      makeCalProfile(ray.uid, { modelFamily: "unknown-model" }),
    ),
  );

  // 10. Calibration distillation claim lifecycle
  const claimRefRay = doc(ray.db, "boards", boardId, "calibrationClaims", "apple-foundation-models");
  const claimRefAna = doc(ana.db, "boards", boardId, "calibrationClaims", "apple-foundation-models");
  await setDoc(claimRefRay, {
    claimedBy: ray.uid,
    claimedAt: now,
    state: "claimed",
  });
  await updateDoc(claimRefRay, { state: "done" });
  // Lease re-claim by another client -> allowed
  await setDoc(claimRefAna, {
    claimedBy: ana.uid,
    claimedAt: now + 180_000,
    state: "claimed",
  });
  await expectDenied(
    "Calibration claim spoofed claimedBy",
    setDoc(doc(ray.db, "boards", boardId, "calibrationClaims", "gemini-nano"), {
      claimedBy: ana.uid,
      claimedAt: now,
      state: "claimed",
    }),
  );
  console.log("PASS 9-10: Calibration profile and calibrationClaims rules verified");
} finally {
  await Promise.all([deleteApp(ray.app), deleteApp(ana.app)]);
}
