-- A rental listing's day price is now the minimum km a day x the price per km.
UPDATE "rental_listings" SET "ratePerDay" = "kmPerDay" * "extraKmRate", "updatedAt" = CURRENT_TIMESTAMP WHERE "ratePerDay" <> "kmPerDay" * "extraKmRate";
