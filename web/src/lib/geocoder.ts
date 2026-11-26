import { foldLatinAccents } from "./textNormalize.ts";

export interface NominatimAddressParts {
  road?: string;
  neighbourhood?: string;
  suburb?: string;
  hamlet?: string;
  village?: string;
  town?: string;
  city?: string;
  county?: string;
  state?: string;
}

export interface NominatimPlace {
  lat?: string;
  lon?: string;
  display_name?: string;
  name?: string;
  address?: NominatimAddressParts;
}

export interface GeocodedPlace {
  lat: number;
  lng: number;
  suggestedName: string;
  displayName: string;
}

const NOMINATIM_BASE = "https://nominatim.openstreetmap.org";

export function formatSuggestedBoardName(place: NominatimPlace): string {
  const addr = place.address ?? {};
  const locality =
    addr.hamlet ||
    addr.village ||
    addr.town ||
    addr.city ||
    addr.suburb ||
    addr.neighbourhood ||
    addr.county ||
    "";
  const road = addr.road || "";

  let raw = "";
  if (locality && road) {
    raw = `${locality}, ${road} area`;
  } else if (locality) {
    raw = locality;
  } else if (road) {
    raw = `${road} area`;
  } else if (place.name) {
    raw = place.name;
  } else if (place.display_name) {
    raw = place.display_name.split(",").slice(0, 2).join(",").trim();
  }

  const clean = raw.replace(/\s+/g, " ").trim().slice(0, 80);
  return clean || "Neighborhood board";
}

export function buildBoardId(name: string, randomSuffix?: string): string {
  const slug = foldLatinAccents(name)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 38)
    .replace(/-+$/g, "");

  const suffix =
    randomSuffix ??
    Math.random()
      .toString(36)
      .slice(2, 6)
      .replace(/[^a-z0-9]/g, "0")
      .padEnd(4, "0");

  return `${slug || "board"}-${suffix}`;
}

/**
 * Geocodes a street or town once on explicit form submit using Nominatim.
 */
export async function geocodeAddress(query: string): Promise<GeocodedPlace> {
  const trimmed = query.trim();
  if (!trimmed) {
    throw new Error("Type a street address or town first.");
  }

  const url = `${NOMINATIM_BASE}/search?format=jsonv2&limit=1&addressdetails=1&q=${encodeURIComponent(trimmed)}`;
  const headers: Record<string, string> = { Accept: "application/json" };
  if (typeof window === "undefined") {
    headers["User-Agent"] = "Porchlight/1.0";
  }

  let res: Response;
  try {
    res = await fetch(url, { headers });
  } catch {
    throw new Error("Couldn't look up that address right now. Check your signal and try again.");
  }

  if (!res.ok) {
    throw new Error("Couldn't look up that address right now. Try again in a moment.");
  }

  const rows = (await res.json()) as NominatimPlace[];
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error("Couldn't find that address. Try a street and town.");
  }

  const first = rows[0];
  const lat = Number.parseFloat(first.lat ?? "");
  const lng = Number.parseFloat(first.lon ?? "");
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    throw new Error("Couldn't find that address. Try a street and town.");
  }

  return {
    lat,
    lng,
    suggestedName: formatSuggestedBoardName(first),
    displayName: first.display_name ?? trimmed,
  };
}

/**
 * Reverse-geocodes GPS coordinates into a short neighborhood label for the board name.
 */
export async function reverseGeocodePlace(lat: number, lng: number): Promise<string> {
  const url = `${NOMINATIM_BASE}/reverse?format=jsonv2&lat=${encodeURIComponent(String(lat))}&lon=${encodeURIComponent(String(lng))}&addressdetails=1`;
  const headers: Record<string, string> = { Accept: "application/json" };
  if (typeof window === "undefined") {
    headers["User-Agent"] = "Porchlight/1.0";
  }
  try {
    const res = await fetch(url, { headers });
    if (!res.ok) return "My neighborhood";
    const data = (await res.json()) as NominatimPlace;
    return formatSuggestedBoardName(data);
  } catch {
    return "My neighborhood";
  }
}
