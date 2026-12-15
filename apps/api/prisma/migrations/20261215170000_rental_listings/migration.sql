-- Drivers list their car (with themselves driving) for rentals at their own daily price; customers book a listed car directly.
-- AlterTable
ALTER TABLE "trip_requests" ADD COLUMN     "listingId" TEXT;

-- CreateTable
CREATE TABLE "rental_listings" (
    "id" TEXT NOT NULL,
    "driverId" TEXT NOT NULL,
    "vehicleId" TEXT NOT NULL,
    "cityId" TEXT NOT NULL,
    "ratePerDay" INTEGER NOT NULL,
    "kmPerDay" INTEGER NOT NULL,
    "extraKmRate" INTEGER NOT NULL,
    "description" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "pausedByAdmin" BOOLEAN NOT NULL DEFAULT false,
    "pauseReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rental_listings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "rental_listings_vehicleId_key" ON "rental_listings"("vehicleId");

-- CreateIndex
CREATE INDEX "rental_listings_cityId_active_idx" ON "rental_listings"("cityId", "active");

-- AddForeignKey
ALTER TABLE "trip_requests" ADD CONSTRAINT "trip_requests_listingId_fkey" FOREIGN KEY ("listingId") REFERENCES "rental_listings"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_listings" ADD CONSTRAINT "rental_listings_driverId_fkey" FOREIGN KEY ("driverId") REFERENCES "drivers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_listings" ADD CONSTRAINT "rental_listings_vehicleId_fkey" FOREIGN KEY ("vehicleId") REFERENCES "vehicles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_listings" ADD CONSTRAINT "rental_listings_cityId_fkey" FOREIGN KEY ("cityId") REFERENCES "cities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

