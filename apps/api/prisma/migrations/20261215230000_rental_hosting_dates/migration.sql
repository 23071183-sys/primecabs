-- Drivers choose the dates they host their car (null: any date).
-- AlterTable
ALTER TABLE "rental_listings" ADD COLUMN     "availableFrom" DATE,
ADD COLUMN     "availableUntil" DATE;

