-- Admin sets a fare range per route and car type; a driver's fare inside it is approved automatically.
-- Existing routes start with the range at their reference fare, so only that exact fare skips review
-- until an admin widens it. 0/0 means no range: every fare is reviewed.
ALTER TABLE "route_fares" ADD COLUMN "minSeatFare" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "route_fares" ADD COLUMN "maxSeatFare" INTEGER NOT NULL DEFAULT 0;
UPDATE "route_fares" SET "minSeatFare" = "referenceSeatFare", "maxSeatFare" = "referenceSeatFare";
