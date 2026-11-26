import {
  analyzeTopology,
  applyHazardsToGraph,
  buildAttributedStreetGraph,
  findNearestGraphNode,
} from "../features/map/hazardGraph.ts";
import {
  pointAlongStreet,
  unprojectXY,
  type DecodedBuilding,
  type DecodedMap,
  type DecodedStreet,
  type LatLng,
} from "./mapdata.ts";
import { placeCard } from "./placement.ts";
import type {
  CardDeadline,
  CardDoc,
  CardHazard,
  CardStatus,
  CardSupplyCapability,
  Category,
  GeoPoint,
  Kind,
  ReviewChange,
  ReviewField,
  RouteCode,
  Urgency,
} from "./types.ts";

export interface SeedCardSpec {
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

export interface SeedReviewSpec {
  agreed: ReviewField[];
  changes: ReviewChange[];
}

export interface SeedPostSpec {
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

export interface DemoBoardAnchors {
  primaryStreet: string;
  primaryHints: string[];
  secondaryStreet: string;
  secondaryHints: string[];
  tertiaryStreet: string;
  fourthStreet: string;
  fifthStreet: string;
  danaGps: GeoPoint;
  liveWireGeo: GeoPoint;
  washoutStreet: string;
  washoutGeo: GeoPoint;
  trappedStreet: string;
  trappedLabel: string;
  trappedGeo: GeoPoint;
  relayedStreet: string;
  relayedHint: string;
  hasTarjanIsland: boolean;
}

function geoFromXY(x: number, y: number, center: LatLng, accuracyM = 10): GeoPoint {
  const ll = unprojectXY(x, y, center);
  return {
    lat: Number(ll.lat.toFixed(6)),
    lng: Number(ll.lng.toFixed(6)),
    accuracyM,
  };
}

function formatStreetAddress(street: DecodedStreet, building?: DecodedBuilding): string {
  if (building?.houseNumber) {
    return `${building.houseNumber} ${street.name}`;
  }
  return street.name;
}

function pickNamedStreets(decodedMap: DecodedMap): DecodedStreet[] {
  const counts = new Map<string, number>();
  for (const b of decodedMap.buildings) {
    if (b.streetId) {
      counts.set(b.streetId, (counts.get(b.streetId) ?? 0) + 1);
    }
  }
  return [...decodedMap.namedStreets].sort((a, b) => {
    const bDiff = (counts.get(b.id) ?? 0) - (counts.get(a.id) ?? 0);
    if (bDiff !== 0) return bDiff;
    return b.totalLengthM - a.totalLengthM;
  });
}

function streetByPreferredOrRank(
  ranked: readonly DecodedStreet[],
  preferredName: string,
  fallbackIndex: number,
  fallbackStreet: DecodedStreet,
): DecodedStreet {
  const exact = ranked.find((s) => s.name.toLowerCase() === preferredName.toLowerCase());
  if (exact) return exact;
  return ranked[fallbackIndex] ?? fallbackStreet;
}

/**
 * Selects real street names, house numbers, coordinates, and a real Tarjan washout bridge
 * (or central road fallback when the topology has no bridges or 0 buildings) from any saved map.
 */
export function selectDemoAnchorsFromMap(
  decodedMap: DecodedMap,
  center: LatLng,
): DemoBoardAnchors {
  const ranked = pickNamedStreets(decodedMap);
  const fallbackStreet: DecodedStreet = ranked[0] ?? {
    id: "st-main",
    name: "Main Street",
    normalizedKey: "main street",
    roadClass: "residential",
    polylines: [[[0, 0], [80, 0]]],
    polylineOffsets: [0],
    totalLengthM: 80,
    unnamed: false,
  };

  const primary = streetByPreferredOrRank(ranked, "Whitson Avenue", 0, fallbackStreet);
  const secondary = streetByPreferredOrRank(ranked, "Park Street", 1, primary);
  const tertiary = streetByPreferredOrRank(ranked, "Bee Tree Road", 2, secondary);
  const fourth = streetByPreferredOrRank(ranked, "Richmond Avenue", 3, primary);
  const fifth = streetByPreferredOrRank(ranked, "Patton Cove Road", 4, secondary);

  const buildingsOn = (st: DecodedStreet) =>
    decodedMap.buildings.filter((b) => b.streetId === st.id);

  const primaryBuildings = buildingsOn(primary);
  const primaryAddressed = primaryBuildings.filter((b) => b.houseNumber !== null);
  const makePrimaryHint = (preferred: string, idx: number): string => {
    if (primary.name === "Whitson Avenue") return preferred;
    const chosen = primaryAddressed[idx] ?? primaryBuildings[idx];
    return formatStreetAddress(primary, chosen);
  };
  const primaryHints = [
    makePrimaryHint("100 Whitson Ave", 0),
    makePrimaryHint("112 Whitson Ave", 1),
    makePrimaryHint("210 Whitson Ave", 2),
    makePrimaryHint("105 Whitson Ave", 3),
    makePrimaryHint("101 Whitson Ave", 4),
    makePrimaryHint("216 Whitson Ave", 5),
  ];

  const secondaryBuildings = buildingsOn(secondary);
  const parkBuilding =
    decodedMap.buildingById.get("b-1215107320") ??
    secondaryBuildings[0] ??
    decodedMap.buildings[0];
  const parkSecondBuilding =
    secondaryBuildings[Math.min(2, secondaryBuildings.length - 1)] ?? parkBuilding;

  const secondaryAnchorXY = parkBuilding
    ? parkBuilding.centroid
    : pointAlongStreet(secondary, secondary.totalLengthM * 0.35);
  const liveWireXY = parkSecondBuilding
    ? parkSecondBuilding.centroid
    : pointAlongStreet(secondary, secondary.totalLengthM * 0.65);

  const danaGps = geoFromXY(secondaryAnchorXY[0], secondaryAnchorXY[1], center, 10);
  const liveWireGeo = geoFromXY(liveWireXY[0], liveWireXY[1], center, 10);

  const secondaryHints =
    secondary.name === "Park Street"
      ? ["200 Park St", "204 Park St"]
      : [
          formatStreetAddress(secondary, parkSecondBuilding),
          formatStreetAddress(secondary, parkBuilding),
        ];

  const baseGraph = buildAttributedStreetGraph(decodedMap);
  const baseTopo = analyzeTopology(baseGraph, decodedMap, []);
  const sortedBridges = [...baseTopo.allBridges].sort(
    (a, b) => a.cutBuildingCount - b.cutBuildingCount,
  );
  const chosenBridge =
    sortedBridges.find((b) => b.cutBuildingCount >= 3 && b.cutBuildingCount <= 25) ??
    sortedBridges.find((b) => b.cutBuildingCount >= 1) ??
    null;

  let washoutStreet = chosenBridge?.streetName || tertiary.name;
  let washoutXY = chosenBridge?.midpoint ?? pointAlongStreet(tertiary, tertiary.totalLengthM * 0.5);
  let washoutGeo = geoFromXY(washoutXY[0], washoutXY[1], center, 8);

  let trappedStreet = primary.name;
  let trappedLabel = primaryHints[0];
  let trappedGeo = geoFromXY(
    primaryBuildings[0]?.centroid[0] ?? 20,
    primaryBuildings[0]?.centroid[1] ?? 20,
    center,
    10,
  );
  let hasTarjanIsland = false;

  if (chosenBridge) {
    const mapWithCenter = { ...decodedMap, center };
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
      authorUid: "seed",
      authorName: "Marcus",
      clientCreatedAt: 1000,
      createdAtMs: 1000,
      hasPendingWrites: false,
      hazard: { blockage: "impassable_all", quote: "bridge washed out" },
    } as CardDoc;

    const washoutPlacement = placeCard(syntheticWashoutCard, mapWithCenter);
    const { graph: severedGraph } = applyHazardsToGraph(baseGraph, decodedMap, [
      { card: syntheticWashoutCard, placement: washoutPlacement },
    ]);
    const postHazardTopo = analyzeTopology(severedGraph, decodedMap, []);
    const targetIsland = postHazardTopo.isolatedIslands[0];
    if (targetIsland) {
      hasTarjanIsland = true;
      const trappedBuilding =
        decodedMap.buildings.find((b) => {
          const nodeIdx = findNearestGraphNode(b.centroid, severedGraph.nodes, 60);
          return (
            nodeIdx !== null &&
            postHazardTopo.componentByNode[nodeIdx] === targetIsland.componentId
          );
        }) ?? decodedMap.buildings[0];

      if (trappedBuilding) {
        trappedStreet =
          (trappedBuilding.streetId && decodedMap.streetById.get(trappedBuilding.streetId)?.name) ||
          targetIsland.streetNames[0] ||
          chosenBridge.streetName;
        trappedLabel = trappedBuilding.houseNumber
          ? `${trappedBuilding.houseNumber} ${trappedStreet}`
          : trappedStreet;
        trappedGeo = geoFromXY(trappedBuilding.centroid[0], trappedBuilding.centroid[1], center, 10);
      } else {
        trappedStreet = targetIsland.streetNames[0] || chosenBridge.streetName;
        trappedLabel = trappedStreet;
        const stObj = decodedMap.namedStreets.find((s) => s.name === trappedStreet);
        const pt = stObj ? pointAlongStreet(stObj, stObj.totalLengthM * 0.5) : washoutXY;
        trappedGeo = geoFromXY(pt[0], pt[1], center, 10);
      }
    }
  } else if (baseGraph.edges.length > 0) {
    const centralEdge = baseGraph.edges[Math.floor(baseGraph.edges.length / 2)];
    washoutStreet = centralEdge.streetName || tertiary.name;
    washoutXY = centralEdge.midpoint;
    washoutGeo = geoFromXY(washoutXY[0], washoutXY[1], center, 8);
  }

  return {
    primaryStreet: primary.name,
    primaryHints,
    secondaryStreet: secondary.name,
    secondaryHints,
    tertiaryStreet: tertiary.name,
    fourthStreet: fourth.name,
    fifthStreet: fifth.name,
    danaGps,
    liveWireGeo,
    washoutStreet,
    washoutGeo,
    trappedStreet,
    trappedLabel,
    trappedGeo,
    relayedStreet: primary.name,
    relayedHint: primaryHints[5] ?? primary.name,
    hasTarjanIsland,
  };
}

export function buildDemoSeedPosts(anchors: DemoBoardAnchors, now: number): SeedPostSpec[] {
  const [h100, h112, h210, h105, h101] = anchors.primaryHints;
  const [s200, s204] = anchors.secondaryHints;

  const baseline: SeedPostSpec[] = [
    {
      postId: "seed-lopez-insulin",
      rawText: `Mrs. Lopez at ${h100} needs her insulin kept cold, power has been out since Tuesday night.`,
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
          locationHint: h100,
          street: anchors.primaryStreet,
          targetStatus: "matched",
        },
      ],
    },
    {
      postId: "seed-dana-generator",
      rawText: `I have a gas generator on ${anchors.secondaryStreet} and extra extension cords if a neighbor needs cold storage or medical power.`,
      authorName: "Dana",
      aiSource: "on_device",
      routeCode: "on_device_ready",
      routeReason: "On-device model ready",
      fallbackReason: null,
      latencyMs: 4100,
      modelVersion: "gemini-nano",
      minutesAgo: 22,
      geo: anchors.danaGps,
      cards: [
        {
          id: "seed-dana-generator_0",
          kind: "offer",
          category: "power",
          urgency: "normal",
          summary: "Generator available for medical power or charging",
          peopleCount: null,
          locationHint: anchors.secondaryStreet,
          street: anchors.secondaryStreet,
          geo: anchors.danaGps,
        },
      ],
    },
    {
      postId: "seed-ray-water",
      rawText: `Two families at ${h210} are out of drinking water, 7 people total including two kids.`,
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
          locationHint: h210,
          street: anchors.primaryStreet,
        },
      ],
    },
    {
      postId: "seed-ann-water",
      rawText: `Checking in for the two households at ${h210} — all seven of us are completely out of clean water to drink.`,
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
          summary: `Clean drinking water needed for 7 people at ${h210}`.slice(0, 80),
          peopleCount: 7,
          locationHint: h210,
          street: anchors.primaryStreet,
        },
      ],
    },
    {
      postId: "seed-elena-oxygen",
      rawText: `My dad at ${h112} is on a home oxygen concentrator with 3 hours of battery left and our power is still out.`,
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
          locationHint: h112,
          street: anchors.primaryStreet,
        },
      ],
    },
    {
      postId: "seed-marcus-tree",
      rawText: `Big oak tree came down across ${anchors.tertiaryStreet} by the creek bridge, cars cannot get through.`,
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
          summary: `Downed oak tree blocking ${anchors.tertiaryStreet}`.slice(0, 80),
          peopleCount: null,
          locationHint: `${anchors.tertiaryStreet} by the creek bridge`.slice(0, 120),
          street: anchors.tertiaryStreet,
        },
      ],
    },
    {
      postId: "seed-ben-powerline",
      rawText: `Low hanging power line near ${s200}, utility crew has not arrived yet, stay clear of the ditch.`,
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
          summary: `Power line hanging low near ${s200}, stay clear`.slice(0, 80),
          peopleCount: null,
          locationHint: s200,
          street: anchors.secondaryStreet,
        },
      ],
    },
    {
      postId: "seed-ruth-casseroles",
      rawText: `We have propane stove going at ${h105}, warm casseroles ready for up to 10 neighbors.`,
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
          locationHint: h105,
          street: anchors.primaryStreet,
        },
      ],
    },
    {
      postId: "seed-priya-shelter",
      rawText: "Spare dry bedroom and cots open near the post office, space for 2 people tonight.",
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

  const moonshot: SeedPostSpec[] = [
    {
      postId: "seed-v2-insulin-past",
      rawText: `Insulin cooler at ${h100} had 1 hour of ice left and power is still out.`,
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
          summary: `Insulin cooler ice running out at ${h100}`.slice(0, 80),
          peopleCount: 1,
          locationHint: h100,
          street: anchors.primaryStreet,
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
    {
      postId: "seed-v2-oxygen-imminent",
      rawText: `Home oxygen concentrator at ${h112} has 2 hours of battery left and our power is still out.`,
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
          locationHint: h112,
          street: anchors.primaryStreet,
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
              quote: `Home oxygen concentrator at ${h112} has 2 hours of battery left`.slice(0, 120),
            },
          ],
        },
      },
    },
    {
      postId: "seed-v2-formula-window",
      rawText: `Two families at ${h210} have 5 hours of clean water left for baby formula.`,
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
          locationHint: h210,
          street: anchors.primaryStreet,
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
    {
      postId: "seed-v2-propane-far",
      rawText: `Community warming stove at ${h105} has about 18 hours of propane left for hot meals.`,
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
          summary: `Warming stove at ${h105} has ~18h of propane left`.slice(0, 80),
          peopleCount: 10,
          locationHint: h105,
          street: anchors.primaryStreet,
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
    {
      postId: "seed-v2-washout",
      rawText: `Culvert bridge washed out on ${anchors.washoutStreet}; road closed to cars and foot traffic.`,
      authorName: "Marcus",
      aiSource: "on_device",
      routeCode: "on_device_ready",
      routeReason: "On-device model ready",
      fallbackReason: null,
      latencyMs: 1920,
      modelVersion: "gemini-nano",
      minutesAgo: 41,
      geo: anchors.washoutGeo,
      cards: [
        {
          id: "seed-v2-washout_0",
          kind: "info",
          category: "transport",
          urgency: "critical",
          summary: `Bridge washed out on ${anchors.washoutStreet}, impassable`.slice(0, 80),
          peopleCount: null,
          locationHint: anchors.washoutStreet,
          street: anchors.washoutStreet,
          geo: anchors.washoutGeo,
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
    {
      postId: "seed-v2-trapped-need",
      rawText: `Elderly couple at ${anchors.trappedLabel} need drinking water and lantern batteries; culvert washout cut us off.`,
      authorName: "Hollis",
      aiSource: "on_device",
      routeCode: "on_device_ready",
      routeReason: "On-device model ready",
      fallbackReason: null,
      latencyMs: 2050,
      modelVersion: "gemini-nano",
      minutesAgo: 27,
      geo: anchors.trappedGeo,
      cards: [
        {
          id: "seed-v2-trapped-need_0",
          kind: "need",
          category: "water",
          urgency: "critical",
          summary: `Cut-off couple at ${anchors.trappedLabel} need water`.slice(0, 80),
          peopleCount: 2,
          locationHint: anchors.trappedLabel,
          street: anchors.trappedStreet,
          geo: anchors.trappedGeo,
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
    {
      postId: "seed-v2-live-wire",
      rawText: `Live power line sparking across the ditch near ${s200} — keep clear until utility arrives.`,
      authorName: "Ben",
      aiSource: "cloud",
      routeCode: "conformal_deferral",
      routeReason: "On-device confidence below safety bar — checked in cloud",
      fallbackReason: "Conformal score 0.61 exceeded threshold 0.34",
      latencyMs: 1450,
      modelVersion: "gemini-3.5-flash-lite",
      minutesAgo: 31,
      geo: anchors.liveWireGeo,
      cards: [
        {
          id: "seed-v2-live-wire_0",
          kind: "info",
          category: "power",
          urgency: "critical",
          summary: `Sparking live wire near ${s200} — keep clear`.slice(0, 80),
          peopleCount: null,
          locationHint: s200,
          street: anchors.secondaryStreet,
          geo: anchors.liveWireGeo,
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
    {
      postId: "seed-v2-foot-only",
      rawText: `Fallen oak across ${anchors.tertiaryStreet} near the bend is blocked to cars, passable on foot only.`,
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
          summary: `${anchors.tertiaryStreet} blocked to cars, foot only`.slice(0, 80),
          peopleCount: null,
          locationHint: anchors.tertiaryStreet,
          street: anchors.tertiaryStreet,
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
    {
      postId: "seed-v2-generator-cap",
      rawText: `Gas generator at ${s204} with long cords can power 3 oxygen units or fridges right now.`,
      authorName: "Dana",
      aiSource: "on_device",
      routeCode: "on_device_ready",
      routeReason: "On-device model ready",
      fallbackReason: null,
      latencyMs: 1590,
      modelVersion: "gemini-nano",
      minutesAgo: 24,
      geo: anchors.danaGps,
      cards: [
        {
          id: "seed-v2-generator-cap_0",
          kind: "offer",
          category: "power",
          urgency: "normal",
          summary: `Generator at ${s204} can power 3 medical units`.slice(0, 80),
          peopleCount: 3,
          locationHint: s204,
          street: anchors.secondaryStreet,
          geo: anchors.danaGps,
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
    {
      postId: "seed-v2-nebulizer-cue",
      rawText: `Grandson at ${h101} needs asthma nebulizer power tonight, inhaler almost empty.`,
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
          summary: `Needs nebulizer power at ${h101} tonight`.slice(0, 80),
          peopleCount: 1,
          locationHint: h101,
          street: anchors.primaryStreet,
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
      rawText: `Spare 12V cooler and 4 freezer packs on ${anchors.fourthStreet} available for insulin storage.`,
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
          summary: `12V cooler and 4 freezer packs on ${anchors.fourthStreet}`.slice(0, 80),
          peopleCount: 4,
          locationHint: anchors.fourthStreet,
          street: anchors.fourthStreet,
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
      rawText: `Have 6 dry wool blankets and flashlights at ${h105} for neighbors without heat.`,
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
          summary: `6 wool blankets and flashlights at ${h105}`.slice(0, 80),
          peopleCount: 6,
          locationHint: h105,
          street: anchors.primaryStreet,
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
      rawText: `Can walk 4 gallons of bottled drinking water from ${anchors.secondaryStreet} to ${anchors.primaryStreet} this afternoon.`,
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
          summary: `Can deliver 4 gallons of water near ${anchors.primaryStreet}`.slice(0, 80),
          peopleCount: 4,
          locationHint: anchors.secondaryStreet,
          street: anchors.secondaryStreet,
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
      rawText: `Have unopened size 3 diapers and baby wipes to drop off on ${anchors.fourthStreet}.`,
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
          summary: `Size 3 diapers and wipes on ${anchors.fourthStreet}`.slice(0, 80),
          peopleCount: null,
          locationHint: anchors.fourthStreet,
          street: anchors.fourthStreet,
          conformalScore: 0.1,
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
      rawText: `Extra AA and D flashlight batteries ready at ${s204} porch box.`,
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
          summary: `Extra AA and D flashlight batteries at ${s204}`.slice(0, 80),
          peopleCount: null,
          locationHint: s204,
          street: anchors.secondaryStreet,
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
      rawText: `Need 1 waterproof roof tarp and rope on ${anchors.fifthStreet} before rain returns.`,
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
          summary: `Needs waterproof roof tarp on ${anchors.fifthStreet}`.slice(0, 80),
          peopleCount: 1,
          locationHint: anchors.fifthStreet,
          street: anchors.fifthStreet,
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

  return [...baseline, ...moonshot];
}
