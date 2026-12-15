// Journey time on a route comes from its distance at PrimeCabs' average speed.

/** Average speed used for every route's approximate journey time. */
export const AVERAGE_SPEED_KMH = 80;

/** Approximate journey time for a distance, rounded to the nearest 5 minutes (at least 10). */
export function journeyMinutes(distanceKm: number): number {
  const exact = (distanceKm * 60) / AVERAGE_SPEED_KMH;
  return Math.max(10, Math.round(exact / 5) * 5);
}

/** Where a route's journey time came from. */
export type JourneyTimeSource = "GOOGLE" | "SPEED";

/** Rounds Google's minutes to the nearest 5 (at least 10), like the average-speed estimate. */
export const roundJourney = (minutes: number) => Math.max(10, Math.round(minutes / 5) * 5);
