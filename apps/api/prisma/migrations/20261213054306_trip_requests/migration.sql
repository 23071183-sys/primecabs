-- CreateEnum
CREATE TYPE "TripRequestType" AS ENUM ('SHARED_SEATS', 'FULL_CAR', 'RENTAL');

-- CreateEnum
CREATE TYPE "TripRequestStatus" AS ENUM ('AWAITING_PAYMENT', 'OPEN', 'ACCEPTED', 'STARTED', 'COMPLETED', 'CANCELLED', 'EXPIRED');

-- DropForeignKey
ALTER TABLE "payments" DROP CONSTRAINT "payments_bookingId_fkey";

-- DropForeignKey
ALTER TABLE "refunds" DROP CONSTRAINT "refunds_bookingId_fkey";

-- AlterTable
ALTER TABLE "payments" ADD COLUMN     "tripRequestId" TEXT,
ALTER COLUMN "bookingId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "refunds" ADD COLUMN     "tripRequestId" TEXT,
ALTER COLUMN "bookingId" DROP NOT NULL;

-- CreateTable
CREATE TABLE "trip_requests" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "type" "TripRequestType" NOT NULL,
    "status" "TripRequestStatus" NOT NULL DEFAULT 'AWAITING_PAYMENT',
    "fromCityId" TEXT NOT NULL,
    "toCityId" TEXT,
    "routeId" TEXT,
    "destination" TEXT NOT NULL,
    "pickupAddress" TEXT NOT NULL,
    "dropAddress" TEXT,
    "departureAt" TIMESTAMP(3) NOT NULL,
    "days" INTEGER,
    "travellers" INTEGER NOT NULL,
    "seats" INTEGER NOT NULL,
    "vehicleTypeId" TEXT,
    "notes" TEXT,
    "billableKm" INTEGER NOT NULL,
    "ratePerKm" INTEGER NOT NULL,
    "kmAmount" INTEGER NOT NULL,
    "allowanceAmount" INTEGER NOT NULL,
    "total" INTEGER NOT NULL,
    "gstMode" TEXT NOT NULL,
    "gstRateBp" INTEGER NOT NULL,
    "gstAmount" INTEGER NOT NULL,
    "netAmount" INTEGER NOT NULL,
    "advancePercentBp" INTEGER NOT NULL,
    "advanceAmount" INTEGER NOT NULL,
    "balanceAmount" INTEGER NOT NULL,
    "extraKmRate" INTEGER,
    "paymentDueAt" TIMESTAMP(3) NOT NULL,
    "expiresAt" TIMESTAMP(3),
    "acceptedDriverId" TEXT,
    "acceptedVehicleId" TEXT,
    "acceptedAt" TIMESTAMP(3),
    "rideId" TEXT,
    "commissionModel" TEXT,
    "commissionRateBp" INTEGER,
    "commissionAmount" INTEGER,
    "driverEarning" INTEGER,
    "startCode" TEXT NOT NULL,
    "endCode" TEXT NOT NULL,
    "codeAttempts" INTEGER NOT NULL DEFAULT 0,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "paidAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "cancelledBy" "ActorType",
    "cancelReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "trip_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "trip_requests_code_key" ON "trip_requests"("code");

-- CreateIndex
CREATE UNIQUE INDEX "trip_requests_rideId_key" ON "trip_requests"("rideId");

-- CreateIndex
CREATE INDEX "trip_requests_status_expiresAt_idx" ON "trip_requests"("status", "expiresAt");

-- CreateIndex
CREATE INDEX "trip_requests_status_paymentDueAt_idx" ON "trip_requests"("status", "paymentDueAt");

-- CreateIndex
CREATE INDEX "trip_requests_customerId_status_idx" ON "trip_requests"("customerId", "status");

-- CreateIndex
CREATE INDEX "trip_requests_acceptedDriverId_status_idx" ON "trip_requests"("acceptedDriverId", "status");

-- CreateIndex
CREATE INDEX "trip_requests_fromCityId_status_idx" ON "trip_requests"("fromCityId", "status");

-- CreateIndex
CREATE INDEX "trip_requests_toCityId_status_idx" ON "trip_requests"("toCityId", "status");

-- CreateIndex
CREATE INDEX "payments_tripRequestId_idx" ON "payments"("tripRequestId");

-- CreateIndex
CREATE INDEX "refunds_tripRequestId_idx" ON "refunds"("tripRequestId");

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "bookings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_tripRequestId_fkey" FOREIGN KEY ("tripRequestId") REFERENCES "trip_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "bookings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_tripRequestId_fkey" FOREIGN KEY ("tripRequestId") REFERENCES "trip_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trip_requests" ADD CONSTRAINT "trip_requests_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trip_requests" ADD CONSTRAINT "trip_requests_fromCityId_fkey" FOREIGN KEY ("fromCityId") REFERENCES "cities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trip_requests" ADD CONSTRAINT "trip_requests_toCityId_fkey" FOREIGN KEY ("toCityId") REFERENCES "cities"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trip_requests" ADD CONSTRAINT "trip_requests_routeId_fkey" FOREIGN KEY ("routeId") REFERENCES "routes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trip_requests" ADD CONSTRAINT "trip_requests_vehicleTypeId_fkey" FOREIGN KEY ("vehicleTypeId") REFERENCES "vehicle_types"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trip_requests" ADD CONSTRAINT "trip_requests_acceptedDriverId_fkey" FOREIGN KEY ("acceptedDriverId") REFERENCES "drivers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trip_requests" ADD CONSTRAINT "trip_requests_acceptedVehicleId_fkey" FOREIGN KEY ("acceptedVehicleId") REFERENCES "vehicles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trip_requests" ADD CONSTRAINT "trip_requests_rideId_fkey" FOREIGN KEY ("rideId") REFERENCES "rides"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Each payment and refund belongs to exactly one booking or one trip request.
ALTER TABLE "payments" ADD CONSTRAINT "payments_one_parent" CHECK (("bookingId" IS NULL) <> ("tripRequestId" IS NULL));
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_one_parent" CHECK (("bookingId" IS NULL) <> ("tripRequestId" IS NULL));

-- Request sanity checks
ALTER TABLE "trip_requests" ADD CONSTRAINT "trip_requests_amounts_check" CHECK (
  "total" > 0 AND "advanceAmount" >= 0 AND "balanceAmount" >= 0 AND "advanceAmount" + "balanceAmount" = "total"
);
ALTER TABLE "trip_requests" ADD CONSTRAINT "trip_requests_shape_check" CHECK (
  ("type" = 'RENTAL') = ("days" IS NOT NULL)
  AND ("type" = 'SHARED_SEATS' OR "vehicleTypeId" IS NOT NULL)
  AND ("type" = 'RENTAL' OR "routeId" IS NOT NULL)
);