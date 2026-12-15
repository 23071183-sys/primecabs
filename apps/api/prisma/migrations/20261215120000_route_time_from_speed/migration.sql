-- Journey time is now worked out from distance at an average of 80 km/h,
-- rounded to the nearest 5 minutes (at least 10). Same rule as journeyMinutes() in src/domain/route.ts.
UPDATE "routes"
SET "durationMinutes" = GREATEST(10, ROUND("distanceKm" * 60.0 / 80 / 5) * 5);

-- Rides that haven't left yet get the matching arrival time.
UPDATE "rides" AS r
SET "arrivalAt" = r."departureAt" + make_interval(mins => rt."durationMinutes")
FROM "routes" AS rt
WHERE r."routeId" = rt."id"
  AND r."departureAt" > NOW()
  AND r."status" IN ('PENDING_APPROVAL', 'OPEN', 'FULL');
