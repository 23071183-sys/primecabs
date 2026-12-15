// Driving time between two places from Google Maps (Routes API, computeRoutes).
// Used for each route's approximate journey time. Without GOOGLE_MAPS_API_KEY, or when Google
// doesn't answer, callers fall back to the average-speed estimate (src/domain/route.ts).
import { config } from "../config.js";

const ENDPOINT = "https://routes.googleapis.com/directions/v2:computeRoutes";

export interface DriveEstimate {
  /** Google's driving time, in whole minutes. */
  minutes: number;
  /** Google's driving distance, in km (for reference; prices use the distance the admin enters). */
  km: number;
}

/** "5880s" -> 98 minutes. */
export function parseGoogleDuration(d: unknown): number | null {
  if (typeof d !== "string") return null;
  const m = /^(\d+(?:\.\d+)?)s$/.exec(d);
  return m ? Math.round(Number(m[1]) / 60) : null;
}

export const mapsConfigured = () => Boolean(config().GOOGLE_MAPS_API_KEY);

/** Driving estimate between two addresses, or null without a key or if Google can't route it. */
export async function googleDriveEstimate(from: string, to: string): Promise<DriveEstimate | null> {
  const key = config().GOOGLE_MAPS_API_KEY;
  if (!key) return null;
  try {
    const res = await fetch(ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Goog-Api-Key": key, "X-Goog-FieldMask": "routes.duration,routes.distanceMeters" },
      body: JSON.stringify({ origin: { address: from }, destination: { address: to }, travelMode: "DRIVE", routingPreference: "TRAFFIC_UNAWARE" }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { routes?: { duration?: string; distanceMeters?: number }[] };
    const route = body.routes?.[0];
    const minutes = parseGoogleDuration(route?.duration);
    if (!route || minutes === null || minutes <= 0) return null;
    return { minutes, km: Math.round((route.distanceMeters ?? 0) / 1000) };
  } catch {
    return null;
  }
}
