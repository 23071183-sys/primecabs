// A route's approximate journey time: Google Maps' driving time when available,
// otherwise the distance at the average speed (80 km/h).
import { googleDriveEstimate } from "../adapters/maps.js";
import { journeyMinutes, roundJourney, type JourneyTimeSource } from "../domain/route.js";

type Place = { name: string; state: string };

export async function estimateJourney(from: Place, to: Place, distanceKm: number): Promise<{ durationMinutes: number; durationSource: JourneyTimeSource }> {
  const google = await googleDriveEstimate(`${from.name}, ${from.state}, India`, `${to.name}, ${to.state}, India`);
  return google
    ? { durationMinutes: roundJourney(google.minutes), durationSource: "GOOGLE" }
    : { durationMinutes: journeyMinutes(distanceKm), durationSource: "SPEED" };
}
