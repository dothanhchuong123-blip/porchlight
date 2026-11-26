import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { initializeApp } from "firebase/app";
import { getAuth, signInAnonymously } from "firebase/auth";
import { doc, getDoc, getFirestore, serverTimestamp, setDoc } from "firebase/firestore";
import {
  decodeMapV1,
  fetchOverpassMap,
  MAP_RADIUS_M,
  processOverpassData,
  unprojectXY,
  type EncodedMapV1,
} from "../src/lib/mapdata.ts";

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
  const center = { lat: 35.6010, lng: -82.3985 };
  const boardRef = doc(db, "boards", boardId);
  const mapRef = doc(db, "boards", boardId, "map", "v1");

  const existingBoard = await getDoc(boardRef);
  const existingMap = await getDoc(mapRef);

  let encoded: EncodedMapV1;
  let serializedBytes: number;
  let streetNames: string[];

  if (existingBoard.exists() && existingMap.exists() && !process.argv.includes("--force")) {
    encoded = existingMap.data() as EncodedMapV1;
    serializedBytes = new TextEncoder().encode(JSON.stringify(encoded)).length;
    streetNames = (existingBoard.data().streetNames as string[] | undefined) ?? [];
    console.log(`Board ${boardId} already exists; skipping write (pass --force if owner).`);
  } else {
    console.log(`Fetching Overpass data for ${boardId} (${center.lat}, ${center.lng})…`);
    const osm = await fetchOverpassMap(center, MAP_RADIUS_M);
    const processed = processOverpassData(osm, center);
    encoded = processed.encoded;
    serializedBytes = processed.serializedBytes;
    streetNames = processed.streetNames;

    const osmFetchedAt = Date.now();
    await setDoc(boardRef, {
      name: "Swannanoa",
      area: "Swannanoa, NC",
      center,
      radiusM: processed.radiusM,
      createdBy: uid,
      createdAt: serverTimestamp(),
      mapVersion: 1,
      streetNames,
      source: "openstreetmap",
      osmFetchedAt,
    });

    await setDoc(mapRef, encoded);
    console.log(`Created boards/${boardId} and boards/${boardId}/map/v1.`);
  }

  const decoded = decodeMapV1(encoded);
  console.log({
    boardId,
    mapSizeKB: Number((serializedBytes / 1024).toFixed(1)),
    streets: decoded.streets.length,
    namedStreets: decoded.namedStreets.length,
    buildings: decoded.buildings.length,
    standaloneAddresses: decoded.addresses.length,
  });

  // Summarize streets that have house numbers so demo seed notes can use real data.
  for (const st of decoded.namedStreets) {
    const bWithNum = decoded.buildings.filter((b) => b.streetId === st.id && b.houseNumber !== null);
    const aWithNum = decoded.addresses.filter((a) => a.streetId === st.id);
    if (bWithNum.length + aWithNum.length > 0) {
      console.log(`Addressable street: ${st.name} (${st.id})`, {
        buildingNums: bWithNum.map((b) => ({ id: b.id, num: b.houseNumber, side: b.side, posM: b.streetPosM })),
        addrPoints: aWithNum.map((a) => ({ id: a.id, num: a.houseNumber, side: a.side, posM: a.streetPosM })),
      });
    }
  }

  // Print a few residential buildings near Whitson Ave / Park St / Bee Tree Rd for GPS & nearby match check.
  for (const targetName of ["Whitson Avenue", "Park Street", "Bee Tree Road", "Patton Cove Road", "South Avenue"]) {
    const st = decoded.namedStreets.find((s) => s.name === targetName);
    if (!st) continue;
    const nearbyBuildings = decoded.buildings
      .filter((b) => b.streetId === st.id)
      .slice(0, 4)
      .map((b) => ({
        id: b.id,
        houseNumber: b.houseNumber,
        centroid: b.centroid,
        latLng: unprojectXY(b.centroid[0], b.centroid[1], center),
        posM: b.streetPosM,
      }));
    console.log(`Sample buildings on ${targetName}:`, nearbyBuildings);
  }

  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
