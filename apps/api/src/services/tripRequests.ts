// Phase 2 trip requests: a customer asks for a car (One-way Drop, Rental or seats in a shared car),
// pays an advance, and the first driver in a matching city who accepts gets the trip.
// See docs/phase2_plan.md. Money in paise; prices are fixed when the request is created.
import { partnerBp } from "../domain/fare.js";
import type { Prisma, TripRequest } from "@prisma/client";
import { z } from "zod";
import { fakeCheckoutSuccess, paymentGateway } from "../adapters/payments.js";
import { prisma, type Tx } from "../db.js";
import { checkTripOtp, generateNumericCode } from "../domain/otp.js";
import { computeRefund, type CancelledBy } from "../domain/refund.js";
import type { Settings } from "../domain/settings.js";
import { addMinutes } from "../domain/time.js";
import {
  REQUEST_SEQ_START,
  checkRequestTiming,
  formatRequestCode,
  oneWayExtraSeats,
  oneWaySeatFare,
  priceRequest,
  requestAcceptDeadline,
  requestCityIds,
  requestCommission,
  requestCounterKey,
  type PriceRequestInput,
} from "../domain/tripRequest.js";
import { uuid } from "../domain/validators.js";
import { AppError, badRequest, conflict, forbidden, notFound } from "../errors.js";
import { audit } from "./audit.js";
import { returnSeats } from "./holds.js";
import { processRefund } from "./refunds.js";
import { bookableListing, hostedFor, type BookableListing } from "./rentalListings.js";
import { getSettings } from "./settings.js";

/** How long a new request waits for the advance payment before it lapses. */
export const REQUEST_PAYMENT_MINUTES = 15;

const ACTIVE_RIDE = ["PENDING_APPROVAL", "OPEN", "FULL", "STARTED"] as const;

const text = (max: number) => z.string().trim().min(3, "Too short").max(max);

export const requestInput = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("FULL_CAR"),
    fromCityId: uuid,
    toCityId: uuid,
    vehicleTypeId: uuid,
    departureAt: z.coerce.date(),
    travellers: z.number().int().min(1).max(20),
    pickupAddress: text(300),
    dropAddress: text(300).optional(),
    notes: z.string().trim().max(500).optional(),
  }),
  z.object({
    type: z.literal("RENTAL"),
    fromCityId: uuid,
    toCityId: uuid.optional(),
    destination: text(120),
    vehicleTypeId: uuid,
    departureAt: z.coerce.date(),
    days: z.number().int().min(1).max(60),
    travellers: z.number().int().min(1).max(20),
    pickupAddress: text(300),
    notes: z.string().trim().max(500).optional(),
    listingId: uuid.optional(), // book this driver's listed car (vehicleTypeId must be the car's type)
  }),
  z.object({
    type: z.literal("SHARED_SEATS"),
    fromCityId: uuid,
    toCityId: uuid,
    departureAt: z.coerce.date(),
    seats: z.number().int().min(1).max(12),
    pickupAddress: text(300),
    dropAddress: text(300).optional(),
    notes: z.string().trim().max(500).optional(),
  }),
]);
export type RequestInput = z.infer<typeof requestInput>;

// ---------------------------------------------------------------- pricing

async function resolveRequest(input: RequestInput, settings: Settings) {
  const from = await prisma.city.findFirst({ where: { id: input.fromCityId, active: true } });
  if (!from) throw badRequest("UNKNOWN_CITY", "Choose a starting city from the list");
  const toCityId = input.toCityId ?? null;
  const to = toCityId ? await prisma.city.findFirst({ where: { id: toCityId, active: true } }) : null;
  if (toCityId && !to) throw badRequest("UNKNOWN_CITY", "Choose a destination city from the list");
  if (input.type !== "RENTAL" && toCityId === input.fromCityId) throw badRequest("SAME_CITY", "Start and destination must be different cities");

  const route = toCityId
    ? await prisma.route.findFirst({ where: { fromCityId: input.fromCityId, toCityId, active: true } })
    : null;
  if (input.type !== "RENTAL" && !route) throw badRequest("NO_ROUTE", "We don't run between these cities yet");

  const timing = checkRequestTiming(input.departureAt, new Date(), settings.requests.minLeadMinutes, settings.bookingHorizonDays);
  if (timing === "TOO_SOON") {
    throw badRequest("TOO_SOON", `Pickup must be at least ${Math.ceil((settings.requests.minLeadMinutes + 15) / 60)} hours from now`);
  }
  if (timing === "TOO_FAR_AHEAD") throw badRequest("TOO_FAR_AHEAD", `You can request up to ${settings.bookingHorizonDays} days ahead`);

  let vehicleType: { id: string; code: string; name: string; passengerSeats: number } | null = null;
  let priceInput!: PriceRequestInput; // set below: from the route, PrimeCabs' rate, or a listed car
  if (input.type === "SHARED_SEATS") {
    // Cheapest reference seat fare the admin set for this route.
    const fare = await prisma.routeFare.findFirst({
      where: { routeId: route!.id, vehicleType: { active: true } },
      orderBy: { referenceSeatFare: "asc" },
    });
    if (!fare) throw badRequest("NO_SEAT_FARE", "Shared seats aren't available on this route yet");
    priceInput = { type: "SHARED_SEATS", routeKm: route!.distanceKm, seatFare: fare.referenceSeatFare, seats: input.seats };
  } else {
    vehicleType = await prisma.vehicleType.findFirst({
      where: { id: input.vehicleTypeId, active: true },
      select: { id: true, code: true, name: true, passengerSeats: true },
    });
    const rate = vehicleType && settings.requestRates.find((r) => r.vehicleTypeCode === vehicleType!.code);
    // A listed car has the driver's own price, so PrimeCabs' rate for the car type isn't needed.
    const listed = input.type === "RENTAL" && !!input.listingId;
    if (!vehicleType || (!rate && !listed)) throw badRequest("CAR_TYPE_NOT_OFFERED", "This car type isn't available for requests");
    if (input.travellers > vehicleType.passengerSeats) {
      throw badRequest("TOO_MANY_TRAVELLERS", `A ${vehicleType.name} takes up to ${vehicleType.passengerSeats} travellers`);
    }
    if (input.type === "RENTAL" && input.days > settings.requests.maxRentalDays) {
      throw badRequest("TOO_MANY_DAYS", `Rentals can be up to ${settings.requests.maxRentalDays} days`);
    }
    if (input.type === "RENTAL" && !listed) priceInput = { type: "RENTAL", days: input.days, rate: rate! };
    if (input.type === "FULL_CAR") {
      // One-way Drop: the middle of the route's seat fare range for this car × (seats + 1, or + 0.5 for a hatchback).
      const fare = await prisma.routeFare.findUnique({ where: { routeId_vehicleTypeId: { routeId: route!.id, vehicleTypeId: vehicleType.id } } });
      const seatFare = fare ? oneWaySeatFare(fare) : 0;
      if (seatFare <= 0) throw badRequest("CAR_TYPE_NOT_OFFERED", `A ${vehicleType.name} isn't available one-way on this route yet`);
      priceInput = { type: "FULL_CAR", routeKm: route!.distanceKm, seatFare, fareSeats: vehicleType.passengerSeats + oneWayExtraSeats(vehicleType.code) };
    }
  }

  // A listed car: the driver's own price, and the car must be free for the whole rental.
  let listing: BookableListing | null = null;
  if (input.type === "RENTAL" && input.listingId) {
    listing = await bookableListing(input.listingId);
    if (listing.cityId !== input.fromCityId || listing.vehicle.vehicleTypeId !== input.vehicleTypeId) throw notFound("Car");
    if (!hostedFor(listing, input.departureAt, input.days)) {
      throw conflict("CAR_NOT_AVAILABLE", "This car isn't hosted on all of those days. Pick other dates or another car.");
    }
    const end = addMinutes(input.departureAt, input.days * 24 * 60);
    if (await driverBusy(prisma, listing.driverId, input.departureAt, end)) {
      throw conflict("CAR_NOT_AVAILABLE", "This car is already booked for some of those days. Pick other dates or another car.");
    }
    priceInput = { type: "RENTAL_LISTING", days: input.days, ratePerDay: listing.ratePerDay, kmPerDay: listing.kmPerDay, extraKmRate: listing.extraKmRate };
  }

  const price = priceRequest(priceInput, settings.gst, settings.requests.advancePercent);
  return { from, to, route, vehicleType, price, listing };
}

/** Price shown before the customer confirms. Nothing is saved. */
export const oneWayFaresQuery = z.object({ fromCityId: z.string().uuid(), toCityId: z.string().uuid() });

/** One-way Drop price per car type on a route (car types PrimeCabs offers that have a fare there). */
export async function oneWayFares(q: z.infer<typeof oneWayFaresQuery>) {
  const settings = await getSettings();
  const route = await prisma.route.findFirst({ where: { fromCityId: q.fromCityId, toCityId: q.toCityId, active: true } });
  if (!route) return [];
  const fares = await prisma.routeFare.findMany({ where: { routeId: route.id, vehicleType: { active: true } }, include: { vehicleType: true } });
  const offered = new Set(settings.requestRates.map((r) => r.vehicleTypeCode));
  return fares
    .filter((f) => offered.has(f.vehicleType.code) && oneWaySeatFare(f) > 0)
    .map((f) => {
      const fareSeats = f.vehicleType.passengerSeats + oneWayExtraSeats(f.vehicleType.code);
      const p = priceRequest({ type: "FULL_CAR", routeKm: route.distanceKm, seatFare: oneWaySeatFare(f), fareSeats }, settings.gst, settings.requests.advancePercent);
      return { vehicleTypeId: f.vehicleTypeId, total: p.total, advanceAmount: p.advanceAmount };
    })
    .sort((a, b) => a.total - b.total);
}

export async function quoteRequest(input: RequestInput) {
  const settings = await getSettings();
  const r = await resolveRequest(input, settings);
  return {
    type: input.type,
    from: { id: r.from.id, name: r.from.name },
    to: r.to && { id: r.to.id, name: r.to.name },
    distanceKm: r.route?.distanceKm ?? null,
    durationMinutes: r.route?.durationMinutes ?? null, // approximate journey time from the route
    vehicleType: r.vehicleType && { id: r.vehicleType.id, name: r.vehicleType.name },
    ...r.price,
    acceptWindowMinutes: settings.requests.acceptWindowMinutes,
  };
}

// ---------------------------------------------------------------- customer

async function nextRequestCode(tx: Tx, now: Date): Promise<string> {
  const key = requestCounterKey(now);
  const rows = await tx.$queryRaw<{ lastSeq: number }[]>`
    INSERT INTO "booking_counters" ("day", "lastSeq") VALUES (${key}, ${REQUEST_SEQ_START})
    ON CONFLICT ("day") DO UPDATE SET "lastSeq" = "booking_counters"."lastSeq" + 1
    RETURNING "lastSeq"`;
  return formatRequestCode(now, rows[0]!.lastSeq);
}

function tripCodes(): { startCode: string; endCode: string } {
  const startCode = generateNumericCode(4);
  let endCode = generateNumericCode(4);
  while (endCode === startCode) endCode = generateNumericCode(4);
  return { startCode, endCode };
}

/** Creates a request waiting for its advance payment. byPartnerId: a spoke partner requesting for a walk-in customer. */
export async function createTripRequest(customerId: string, input: RequestInput, byPartnerId?: string) {
  const customer = await prisma.user.findUniqueOrThrow({ where: { id: customerId } });
  if (byPartnerId ? !customer.name : !customer.name || !customer.email) throw badRequest("PROFILE_INCOMPLETE", "Complete your profile before requesting a car");
  const settings = await getSettings();
  const r = await resolveRequest(input, settings);
  const now = new Date();

  const created = await prisma.$transaction(async (tx) => {
    if (r.listing && input.type === "RENTAL") {
      // Two customers booking the same car at once: the second waits here, then sees it taken.
      await tx.$queryRaw`SELECT "id" FROM "rental_listings" WHERE "id" = ${r.listing.id} FOR UPDATE`;
      if (await driverBusy(tx, r.listing.driverId, input.departureAt, addMinutes(input.departureAt, input.days * 24 * 60))) {
        throw conflict("CAR_NOT_AVAILABLE", "Someone just booked this car for those days. Pick other dates or another car.");
      }
    }
    const code = await nextRequestCode(tx, now);
    const req = await tx.tripRequest.create({
      data: {
        code,
        customerId,
        bookedByPartnerId: byPartnerId ?? null,
        type: input.type,
        fromCityId: input.fromCityId,
        toCityId: input.toCityId ?? null,
        routeId: r.route?.id ?? null,
        destination: input.type === "RENTAL" ? input.destination : r.to!.name,
        pickupAddress: input.pickupAddress,
        dropAddress: input.type === "RENTAL" ? null : (input.dropAddress ?? null),
        departureAt: input.departureAt,
        days: input.type === "RENTAL" ? input.days : null,
        travellers: input.type === "SHARED_SEATS" ? input.seats : input.travellers,
        seats: input.type === "SHARED_SEATS" ? input.seats : r.vehicleType!.passengerSeats,
        vehicleTypeId: r.vehicleType?.id ?? null,
        notes: input.notes ?? null,
        ...r.price,
        paymentDueAt: addMinutes(now, REQUEST_PAYMENT_MINUTES),
        ...tripCodes(),
        // A listed car is held for this customer while they pay; paying confirms it.
        ...(r.listing
          ? {
              listingId: r.listing.id,
              acceptedDriverId: r.listing.driverId,
              acceptedVehicleId: r.listing.vehicleId,
              ...requestCommission(r.price.netAmount, settings.commission, r.listing.vehicle.plateType, partnerBp(r.listing.vehicle)),
            }
          : {}),
      },
    });
    await audit({ actorType: "CUSTOMER", actorId: customerId, action: "request.created", entity: "trip_request", entityId: req.id, after: { code, type: req.type, total: req.total } }, tx);
    return req;
  });
  return getCustomerRequest(created.id, customerId);
}

async function lockRequest(tx: Tx, id: string) {
  await tx.$queryRaw`SELECT "id" FROM "trip_requests" WHERE "id" = ${id} FOR UPDATE`;
}

/** Creates (or reuses) a gateway order for the request's advance. */
export async function createRequestPaymentOrder(requestId: string, customerId: string) {
  const req = await prisma.tripRequest.findUnique({ where: { id: requestId } });
  if (!req || req.customerId !== customerId) throw notFound("Request");
  if (req.status !== "AWAITING_PAYMENT") throw conflict("NOT_PAYABLE", "This request is not waiting for payment");
  if (req.paymentDueAt <= new Date()) throw conflict("PAYMENT_WINDOW_CLOSED", "Time's up. Please make the request again.");

  const gateway = paymentGateway();
  const open = await prisma.payment.findFirst({
    where: { tripRequestId: requestId, status: "CREATED", provider: gateway.name, amount: req.advanceAmount },
    orderBy: { createdAt: "desc" },
  });
  const payment =
    open ??
    (await (async () => {
      const order = await gateway.createOrder(req.advanceAmount, req.code);
      return prisma.payment.create({ data: { tripRequestId: requestId, provider: gateway.name, providerOrderId: order.orderId, amount: req.advanceAmount } });
    })());
  return {
    provider: gateway.name,
    keyId: gateway.publicKey,
    orderId: payment.providerOrderId,
    amount: payment.amount,
    currency: "INR",
    requestCode: req.code,
    paymentDueAt: req.paymentDueAt,
  };
}

export async function verifyRequestPayment(
  customerId: string,
  input: { requestId: string; razorpayOrderId: string; razorpayPaymentId: string; razorpaySignature: string },
) {
  const payment = await prisma.payment.findUnique({ where: { providerOrderId: input.razorpayOrderId }, include: { tripRequest: true } });
  if (!payment?.tripRequest || payment.tripRequestId !== input.requestId || payment.tripRequest.customerId !== customerId) throw notFound("Payment order");
  if (!paymentGateway().verifyPaymentSignature(input.razorpayOrderId, input.razorpayPaymentId, input.razorpaySignature)) {
    throw badRequest("BAD_SIGNATURE", "Payment could not be verified");
  }
  return confirmRequestPayment({ providerOrderId: input.razorpayOrderId, providerPaymentId: input.razorpayPaymentId, source: "app" });
}

/** Development only: what the Razorpay checkout would return. */
export async function fakeRequestCheckout(requestId: string, customerId: string, orderId: string) {
  if (paymentGateway().name !== "FAKE") throw notFound("Route");
  const payment = await prisma.payment.findUnique({ where: { providerOrderId: orderId }, include: { tripRequest: true } });
  if (!payment?.tripRequest || payment.tripRequestId !== requestId || payment.tripRequest.customerId !== customerId) throw notFound("Payment order");
  return fakeCheckoutSuccess(orderId);
}

export type RequestPayOutcome = "OPENED" | "ALREADY_PAID" | "REFUNDED_TOO_LATE";

/**
 * Marks the advance paid and offers the request to drivers. Safe to call many times (app + webhook).
 * Money that arrives after the request lapsed or was cancelled is refunded in full.
 */
export async function confirmRequestPayment(args: {
  providerOrderId: string;
  providerPaymentId: string;
  source: "app" | "webhook";
  raw?: unknown;
}): Promise<{ requestId: string; outcome: RequestPayOutcome }> {
  const found = await prisma.payment.findUnique({ where: { providerOrderId: args.providerOrderId } });
  if (!found?.tripRequestId) throw notFound("Payment order");
  const requestId = found.tripRequestId;
  const settings = await getSettings();

  let refundToProcess: string | null = null;
  const outcome = await prisma.$transaction(async (tx) => {
    await lockRequest(tx, requestId);
    const now = new Date();
    await tx.payment.updateMany({
      where: { id: found.id, status: { not: "PAID" } },
      data: { status: "PAID", providerPaymentId: args.providerPaymentId, paidAt: now, raw: (args.raw ?? undefined) as Prisma.InputJsonValue },
    });
    const req = await tx.tripRequest.findUniqueOrThrow({ where: { id: requestId } });
    if (req.paidAt) return "ALREADY_PAID" as const;

    // A listed car already has its driver: paying confirms the booking.
    if (req.listingId && req.status === "AWAITING_PAYMENT" && req.departureAt > now) {
      await tx.tripRequest.update({ where: { id: req.id }, data: { status: "ACCEPTED", paidAt: now, acceptedAt: now } });
      await audit({ actorType: "SYSTEM", action: "request.paid", entity: "trip_request", entityId: req.id, after: { via: args.source, listingId: req.listingId } }, tx);
      return "OPENED" as const;
    }

    const expiresAt = requestAcceptDeadline(now, req.departureAt, settings.requests.acceptWindowMinutes, settings.requests.minLeadMinutes);
    if (!req.listingId && req.status === "AWAITING_PAYMENT" && expiresAt > now) {
      await tx.tripRequest.update({ where: { id: req.id }, data: { status: "OPEN", paidAt: now, expiresAt } });
      await audit({ actorType: "SYSTEM", action: "request.paid", entity: "trip_request", entityId: req.id, after: { via: args.source, expiresAt } }, tx);
      return "OPENED" as const;
    }

    // Lapsed, cancelled, or too close to pickup: give the money back.
    if (req.status === "AWAITING_PAYMENT") await tx.tripRequest.update({ where: { id: req.id }, data: { status: "EXPIRED" } });
    const existing = await tx.refund.findFirst({ where: { paymentId: found.id } });
    if (!existing) {
      const refund = await tx.refund.create({
        data: {
          tripRequestId: req.id,
          paymentId: found.id,
          amount: found.amount,
          percent: 100,
          tierLabel: "Request closed before payment: 100%",
          reason: "Payment arrived after the request closed",
          initiatedBy: "SYSTEM",
        },
      });
      refundToProcess = refund.id;
    }
    return "REFUNDED_TOO_LATE" as const;
  });
  if (refundToProcess) await processRefund(refundToProcess);
  return { requestId, outcome };
}

const customerInclude = {
  fromCity: true,
  toCity: true,
  route: true,
  vehicleType: true,
  acceptedDriver: { include: { user: { select: { name: true, phone: true } } } },
  acceptedVehicle: { include: { vehicleType: true } },
  refunds: true,
} satisfies Prisma.TripRequestInclude;
type CustomerRow = Prisma.TripRequestGetPayload<{ include: typeof customerInclude }>;

function customerView(r: CustomerRow) {
  const assigned = ["ACCEPTED", "STARTED"].includes(r.status) && !!r.paidAt; // driver contact only once accepted and paid
  return {
    id: r.id,
    code: r.code,
    type: r.type,
    status: r.status,
    from: { id: r.fromCity.id, name: r.fromCity.name },
    to: r.toCity && { id: r.toCity.id, name: r.toCity.name },
    destination: r.destination,
    distanceKm: r.route?.distanceKm ?? null,
    durationMinutes: r.route?.durationMinutes ?? null,
    pickupAddress: r.pickupAddress,
    dropAddress: r.dropAddress,
    departureAt: r.departureAt,
    days: r.days,
    travellers: r.travellers,
    seats: r.seats,
    vehicleType: r.vehicleType && { id: r.vehicleType.id, name: r.vehicleType.name },
    notes: r.notes,
    price: {
      billableKm: r.billableKm,
      ratePerKm: r.ratePerKm,
      kmAmount: r.kmAmount,
      allowanceAmount: r.allowanceAmount,
      total: r.total,
      gstMode: r.gstMode,
      gstAmount: r.gstAmount,
      advanceAmount: r.advanceAmount,
      balanceAmount: r.balanceAmount,
      extraKmRate: r.extraKmRate,
    },
    paymentDueAt: r.status === "AWAITING_PAYMENT" ? r.paymentDueAt : null,
    expiresAt: r.status === "OPEN" ? r.expiresAt : null,
    driver:
      r.acceptedDriver && r.acceptedVehicle && assigned
        ? {
            name: r.acceptedDriver.user.name,
            phone: r.acceptedDriver.user.phone,
            vehicle: `${r.acceptedVehicle.colour} ${r.acceptedVehicle.make} ${r.acceptedVehicle.model}`,
            registrationNo: r.acceptedVehicle.registrationNo,
            vehicleType: r.acceptedVehicle.vehicleType.name,
          }
        : null,
    // A listed car is known from the start (contact details once it's paid).
    listedCar:
      r.listingId && r.acceptedDriver && r.acceptedVehicle
        ? {
            vehicle: `${r.acceptedVehicle.colour} ${r.acceptedVehicle.make} ${r.acceptedVehicle.model}`,
            vehicleType: r.acceptedVehicle.vehicleType.name,
            driverName: r.acceptedDriver.user.name,
            kmPerDay: r.days ? Math.round(r.billableKm / r.days) : null,
          }
        : null,
    // The customer shows these to the driver at pickup and at drop.
    startCode: assigned && r.status === "ACCEPTED" ? r.startCode : null,
    endCode: r.status === "STARTED" ? r.endCode : null,
    rideId: r.rideId,
    cancelledAt: r.cancelledAt,
    cancelledBy: r.cancelledBy,
    cancelReason: r.cancelReason,
    refunds: r.refunds.map((x) => ({ id: x.id, amount: x.amount, percent: x.percent, status: x.status, tierLabel: x.tierLabel })),
    createdAt: r.createdAt,
  };
}

export async function getCustomerRequest(id: string, customerId: string) {
  const r = await prisma.tripRequest.findUnique({ where: { id }, include: customerInclude });
  if (!r || r.customerId !== customerId) throw notFound("Request");
  return customerView(r);
}

export async function listCustomerRequests(customerId: string, tab: "active" | "past", page: number, limit: number) {
  const where: Prisma.TripRequestWhereInput = {
    customerId,
    status: tab === "active" ? { in: ["AWAITING_PAYMENT", "OPEN", "ACCEPTED", "STARTED"] } : { in: ["COMPLETED", "CANCELLED", "EXPIRED"] },
  };
  const [rows, total] = await Promise.all([
    prisma.tripRequest.findMany({
      where,
      include: customerInclude,
      orderBy: { departureAt: tab === "active" ? "asc" : "desc" },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.tripRequest.count({ where }),
  ]);
  return { items: rows.map(customerView), total, page, limit };
}

// ---------------------------------------------------------------- cancellation

/** Cancels a request inside an open transaction and returns the refund row to send, if any. */
async function cancelLocked(
  tx: Tx,
  req: TripRequest,
  actor: { type: "CUSTOMER" | "DRIVER" | "ADMIN" | "SYSTEM"; id?: string },
  opts: { reason: string; refundMode?: "POLICY" | "FULL"; ip?: string; status?: "CANCELLED" | "EXPIRED" },
  settings: Settings,
) {
  const now = new Date();
  const payment = req.paidAt ? await tx.payment.findFirst({ where: { tripRequestId: req.id, status: "PAID" } }) : null;

  // Before a driver accepts, the customer gets everything back. After, the refund tiers apply to the advance
  // (unless the driver or an admin choosing FULL cancels, or the system does).
  let cancelledBy: CancelledBy = "SYSTEM";
  if (req.status === "ACCEPTED") {
    cancelledBy = actor.type === "CUSTOMER" || (actor.type === "ADMIN" && opts.refundMode !== "FULL") ? "CUSTOMER" : actor.type;
  }
  const refund = payment
    ? computeRefund({ amountPaid: payment.amount, departureAt: req.departureAt, now, tiers: settings.refundTiers, cancelledBy })
    : null;

  await tx.tripRequest.update({
    where: { id: req.id },
    data: { status: opts.status ?? "CANCELLED", cancelledAt: now, cancelledBy: actor.type, cancelReason: opts.reason },
  });

  // A shared-seat request accepted by a driver holds seats in the ride it created.
  if (req.type === "SHARED_SEATS" && req.rideId && req.status === "ACCEPTED") await returnSeats(tx, req.rideId, req.seats);

  let refundId: string | null = null;
  if (payment && refund && refund.amount > 0) {
    const row = await tx.refund.create({
      data: {
        tripRequestId: req.id,
        paymentId: payment.id,
        amount: refund.amount,
        percent: refund.percent,
        tierLabel: refund.tierLabel,
        reason: opts.reason,
        initiatedBy: actor.type,
        initiatedById: actor.id ?? null,
      },
    });
    refundId = row.id;
  }
  await audit(
    {
      actorType: actor.type,
      actorId: actor.id ?? null,
      action: opts.status === "EXPIRED" ? "request.expired" : "request.cancelled",
      entity: "trip_request",
      entityId: req.id,
      before: { status: req.status },
      after: { status: opts.status ?? "CANCELLED", refundAmount: refund?.amount ?? 0, refundPercent: refund?.percent ?? 0, reason: opts.reason },
      ip: opts.ip,
    },
    tx,
  );
  return { refundId, refundAmount: refund?.amount ?? 0, refundPercent: refund?.percent ?? 0, tierLabel: refund?.tierLabel ?? "Not paid yet" };
}

/** What the customer would get back if they cancelled now. */
export async function requestCancelPreview(id: string, customerId: string) {
  const req = await prisma.tripRequest.findUnique({ where: { id } });
  if (!req || req.customerId !== customerId) throw notFound("Request");
  const settings = await getSettings();
  if (req.status === "AWAITING_PAYMENT") return { cancellable: true, refundAmount: 0, refundPercent: 0, tierLabel: "Not paid yet" };
  if (req.status === "OPEN") return { cancellable: true, refundAmount: req.advanceAmount, refundPercent: 100, tierLabel: "No driver yet: 100%" };
  if (req.status !== "ACCEPTED") return { cancellable: false, refundAmount: 0, refundPercent: 0, tierLabel: "" };
  const r = computeRefund({ amountPaid: req.advanceAmount, departureAt: req.departureAt, now: new Date(), tiers: settings.refundTiers, cancelledBy: "CUSTOMER" });
  return { cancellable: r.hoursBefore > 0, refundAmount: r.amount, refundPercent: r.percent, tierLabel: r.tierLabel };
}

export async function cancelTripRequest(
  id: string,
  actor: { type: "CUSTOMER" | "DRIVER" | "ADMIN"; id: string },
  opts: { reason: string; refundMode?: "POLICY" | "FULL"; ip?: string },
) {
  const settings = await getSettings();
  let refundId: string | null = null;
  const result = await prisma.$transaction(async (tx) => {
    await lockRequest(tx, id);
    const req = await tx.tripRequest.findUnique({ where: { id } });
    if (!req) throw notFound("Request");
    if (actor.type === "CUSTOMER" && req.customerId !== actor.id) throw notFound("Request");
    if (actor.type === "DRIVER") {
      const driver = await tx.driver.findUnique({ where: { userId: actor.id } });
      if (!driver || req.acceptedDriverId !== driver.id) throw notFound("Request");
      if (req.status !== "ACCEPTED") throw conflict("NOT_CANCELLABLE", "This trip can't be cancelled now");
      if (req.type === "SHARED_SEATS" && req.rideId) {
        const others = await tx.booking.count({ where: { rideId: req.rideId, status: { in: ["HELD", "CONFIRMED"] } } });
        if (others > 0) throw conflict("RIDE_HAS_BOOKINGS", "Other passengers booked this ride. Cancel the ride instead.");
        await tx.ride.update({ where: { id: req.rideId }, data: { status: "CANCELLED", cancelledAt: new Date(), cancelReason: opts.reason } });
      }
    }
    if (!["AWAITING_PAYMENT", "OPEN", "ACCEPTED"].includes(req.status)) {
      throw conflict("NOT_CANCELLABLE", req.status === "STARTED" ? "This trip has already started" : "This request can't be cancelled");
    }
    if (actor.type === "CUSTOMER" && req.departureAt <= new Date()) throw conflict("DEPARTED", "The pickup time has passed");
    const r = await cancelLocked(tx, req, actor, opts, settings);
    refundId = r.refundId;
    return { status: "CANCELLED" as const, refundAmount: r.refundAmount, refundPercent: r.refundPercent, tierLabel: r.tierLabel };
  });
  const refund = refundId ? await processRefund(refundId) : null;
  return { ...result, refund };
}

/**
 * Lapses unpaid requests (no refund) and requests no driver accepted in time (full refund).
 * Returns how many it closed. Safe to run on several servers: each row is locked and re-checked.
 */
export async function expireTripRequests(now = new Date()) {
  const settings = await getSettings();
  const due = await prisma.tripRequest.findMany({
    where: {
      OR: [
        { status: "AWAITING_PAYMENT", paymentDueAt: { lte: now } },
        { status: "OPEN", expiresAt: { lte: now } },
      ],
    },
    select: { id: true },
    take: 200,
  });
  let closed = 0;
  for (const { id } of due) {
    const refundId = await prisma.$transaction(async (tx) => {
      await lockRequest(tx, id);
      const req = await tx.tripRequest.findUniqueOrThrow({ where: { id } });
      const stillDue =
        (req.status === "AWAITING_PAYMENT" && req.paymentDueAt <= now) || (req.status === "OPEN" && !!req.expiresAt && req.expiresAt <= now);
      if (!stillDue) return undefined;
      const reason = req.status === "OPEN" ? "No driver accepted in time" : "Advance not paid in time";
      const r = await cancelLocked(tx, req, { type: "SYSTEM" }, { reason, status: "EXPIRED" }, settings);
      return r.refundId;
    });
    if (refundId === undefined) continue;
    closed++;
    if (refundId) await processRefund(refundId).catch(() => undefined); // retried from the admin portal if the gateway is down
  }
  return closed;
}

// ---------------------------------------------------------------- driver

async function approvedDriver(userId: string) {
  const driver = await prisma.driver.findUnique({
    where: { userId },
    include: { vehicles: { where: { status: "APPROVED" }, include: { vehicleType: true, partner: { select: { commissionBp: true } } } } },
  });
  if (!driver) throw notFound("Driver profile");
  if (driver.status !== "APPROVED") throw forbidden("Your profile must be approved before you can take requests");
  return driver;
}
type ApprovedDriver = Awaited<ReturnType<typeof approvedDriver>>;

/** The vehicles of this driver that can do the request. */
function fittingVehicles(d: ApprovedDriver, req: Pick<TripRequest, "type" | "vehicleTypeId" | "seats">) {
  return d.vehicles.filter((v) => (req.type === "SHARED_SEATS" ? v.vehicleType.passengerSeats >= req.seats : v.vehicleTypeId === req.vehicleTypeId));
}

const driverInclude = {
  fromCity: true,
  toCity: true,
  vehicleType: true,
  route: true,
  customer: { select: { name: true, phone: true } },
} satisfies Prisma.TripRequestInclude;
type DriverRow = Prisma.TripRequestGetPayload<{ include: typeof driverInclude }>;

function driverView(r: DriverRow, d: ApprovedDriver, settings: Settings, mine: boolean) {
  const vehicles = fittingVehicles(d, r);
  // Earnings depend on the plate type of the car used; show it for the first fitting car.
  const estimate = vehicles[0] ? requestCommission(r.netAmount, settings.commission, vehicles[0].plateType, partnerBp(vehicles[0])) : null;
  // Contact details only once the trip is accepted and paid (a listed car is assigned before it's paid).
  const paid = mine && !!r.paidAt && ["ACCEPTED", "STARTED", "COMPLETED"].includes(r.status);
  const contact = paid && r.status !== "COMPLETED";
  return {
    id: r.id,
    code: r.code,
    type: r.type,
    status: r.status,
    from: { id: r.fromCity.id, name: r.fromCity.name },
    to: r.toCity && { id: r.toCity.id, name: r.toCity.name },
    destination: r.destination,
    distanceKm: r.route?.distanceKm ?? null,
    durationMinutes: r.route?.durationMinutes ?? null, // approximate journey time from the route
    mine,
    pickupArea: paid ? r.pickupAddress : r.fromCity.name,
    pickupAddress: paid ? r.pickupAddress : null,
    dropAddress: paid ? r.dropAddress : null,
    departureAt: r.departureAt,
    days: r.days,
    travellers: r.travellers,
    seats: r.seats,
    vehicleType: r.vehicleType && { id: r.vehicleType.id, name: r.vehicleType.name },
    notes: r.notes,
    total: r.total,
    advancePaidOnline: r.advanceAmount,
    collectFromCustomer: r.balanceAmount,
    billableKm: r.billableKm,
    extraKmRate: r.extraKmRate,
    commission: mine ? r.commissionAmount : (estimate?.commissionAmount ?? null),
    driverEarning: mine ? r.driverEarning : (estimate?.driverEarning ?? null),
    expiresAt: r.status === "OPEN" ? r.expiresAt : null,
    eligibleVehicles: mine ? [] : vehicles.map((v) => ({ id: v.id, registrationNo: v.registrationNo, name: `${v.make} ${v.model}` })),
    customer: mine ? { name: r.customer.name, phone: contact ? r.customer.phone : null } : null,
    rideId: r.rideId,
  };
}

/** Open requests a driver can take: their home city is the start (or, for one-way trips, the destination). */
export async function listOpenRequestsForDriver(userId: string) {
  const d = await approvedDriver(userId);
  const settings = await getSettings();
  if (!d.homeCityId || d.vehicles.length === 0) return { items: [], homeCityId: d.homeCityId };
  const rows = await prisma.tripRequest.findMany({
    where: {
      status: "OPEN",
      expiresAt: { gt: new Date() },
      OR: [{ fromCityId: d.homeCityId }, { toCityId: d.homeCityId, type: { not: "RENTAL" } }],
    },
    include: driverInclude,
    orderBy: { departureAt: "asc" },
    take: 100,
  });
  const items = rows
    .filter((r) => requestCityIds(r.type, r.fromCityId, r.toCityId).includes(d.homeCityId!))
    .filter((r) => fittingVehicles(d, r).length > 0)
    .map((r) => driverView(r, d, settings, false));
  return { items, homeCityId: d.homeCityId };
}

/** Requests this driver accepted. */
export async function listDriverRequests(userId: string, scope: "upcoming" | "past") {
  const d = await approvedDriver(userId);
  const settings = await getSettings();
  const rows = await prisma.tripRequest.findMany({
    where: {
      acceptedDriverId: d.id,
      status: scope === "upcoming" ? { in: ["ACCEPTED", "STARTED"] } : { in: ["COMPLETED", "CANCELLED"] },
    },
    include: driverInclude,
    orderBy: { departureAt: scope === "upcoming" ? "asc" : "desc" },
    take: 100,
  });
  return rows.map((r) => driverView(r, d, settings, true));
}

export async function getDriverRequest(userId: string, id: string) {
  const d = await approvedDriver(userId);
  const settings = await getSettings();
  const r = await prisma.tripRequest.findUnique({ where: { id }, include: driverInclude });
  if (!r) throw notFound("Request");
  if (r.acceptedDriverId === d.id) return driverView(r, d, settings, true);
  const visible =
    r.status === "OPEN" && !!d.homeCityId && requestCityIds(r.type, r.fromCityId, r.toCityId).includes(d.homeCityId) && fittingVehicles(d, r).length > 0;
  if (!visible) throw notFound("Request");
  return driverView(r, d, settings, false);
}

function tripEnd(req: Pick<TripRequest, "type" | "departureAt" | "days">, durationMinutes: number | null) {
  if (req.type === "RENTAL") return addMinutes(req.departureAt, (req.days ?? 1) * 24 * 60);
  return addMinutes(req.departureAt, durationMinutes ?? 6 * 60);
}

/**
 * Is the driver taken between start and end? Counts their live rides, the trips they accepted,
 * and their listed car while a customer is paying for it.
 */
export async function driverBusy(db: Tx | typeof prisma, driverId: string, start: Date, end: Date) {
  const ride = await db.ride.findFirst({
    where: { driverId, status: { in: [...ACTIVE_RIDE] }, departureAt: { lt: end }, arrivalAt: { gt: start } },
    select: { id: true },
  });
  if (ride) return true;
  const trips = await db.tripRequest.findMany({
    where: {
      acceptedDriverId: driverId,
      departureAt: { lt: end },
      OR: [{ status: { in: ["ACCEPTED", "STARTED"] } }, { status: "AWAITING_PAYMENT", paymentDueAt: { gt: new Date() } }],
    },
    include: { route: true },
  });
  return trips.some((t) => tripEnd(t, t.route?.durationMinutes ?? null) > start);
}

/** First driver to accept gets the request. The row lock makes a second accept fail cleanly. */
export async function acceptTripRequest(userId: string, id: string, vehicleId: string) {
  const d = await approvedDriver(userId);
  const settings = await getSettings();
  const vehicle = d.vehicles.find((v) => v.id === vehicleId);
  if (!vehicle) throw notFound("Vehicle");

  await prisma.$transaction(async (tx) => {
    await lockRequest(tx, id);
    const req = await tx.tripRequest.findUnique({ where: { id }, include: { route: true } });
    if (!req) throw notFound("Request");
    const now = new Date();
    if (req.status !== "OPEN" || !req.expiresAt || req.expiresAt <= now) {
      throw conflict("REQUEST_TAKEN", "Another driver took this request, or it has closed");
    }
    if (!d.homeCityId || !requestCityIds(req.type, req.fromCityId, req.toCityId).includes(d.homeCityId)) throw notFound("Request");
    if (!fittingVehicles(d, req).some((v) => v.id === vehicle.id)) {
      throw badRequest("VEHICLE_DOES_NOT_FIT", req.type === "SHARED_SEATS" ? "This car doesn't have enough seats" : "This request is for a different car type");
    }

    // The driver can't already be busy at that time.
    const end = tripEnd(req, req.route?.durationMinutes ?? null);
    if (await driverBusy(tx, d.id, req.departureAt, end)) throw conflict("DRIVER_BUSY", "You already have a trip at this time");

    let rideId: string | null = null;
    if (req.type === "SHARED_SEATS") {
      // Publish a ride for the rest of the seats; the requester's seats are already taken.
      const totalSeats = vehicle.vehicleType.passengerSeats;
      const seatFare = req.kmAmount / req.seats;
      const ride = await tx.ride.create({
        data: {
          driverId: d.id,
          vehicleId: vehicle.id,
          routeId: req.routeId!,
          departureAt: req.departureAt,
          arrivalAt: end,
          totalSeats,
          availableSeats: totalSeats - req.seats,
          proposedSeatFare: seatFare,
          seatFare,
          status: totalSeats - req.seats > 0 ? "OPEN" : "FULL",
          notes: `Shared ride from request ${req.code}`,
        },
      });
      rideId = ride.id;
    }

    await tx.tripRequest.update({
      where: { id: req.id },
      data: {
        status: "ACCEPTED",
        acceptedDriverId: d.id,
        acceptedVehicleId: vehicle.id,
        acceptedAt: now,
        rideId,
        ...requestCommission(req.netAmount, settings.commission, vehicle.plateType, partnerBp(vehicle)),
      },
    });
    await audit({ actorType: "DRIVER", actorId: userId, action: "request.accepted", entity: "trip_request", entityId: req.id, after: { vehicleId: vehicle.id, rideId } }, tx);
  });
  return getDriverRequest(userId, id);
}

async function checkCode(userId: string, id: string, otp: string, stage: "start" | "end") {
  const d = await approvedDriver(userId);
  const settings = await getSettings();
  const ok = await prisma.$transaction(async (tx) => {
    await lockRequest(tx, id);
    const req = await tx.tripRequest.findUnique({ where: { id } });
    if (!req || req.acceptedDriverId !== d.id) throw notFound("Request");
    const expected = stage === "start" ? "ACCEPTED" : "STARTED";
    if (req.status !== expected) {
      throw conflict("WRONG_STAGE", stage === "start" ? "This trip can't be started now" : "This trip hasn't started");
    }
    if (stage === "start" && req.departureAt.getTime() - Date.now() > 2 * 3_600_000) {
      throw conflict("TOO_EARLY", "You can start the trip up to 2 hours before pickup");
    }
    const check = checkTripOtp(
      { code: stage === "start" ? req.startCode : req.endCode, attempts: req.codeAttempts, usedAt: null },
      otp,
      settings.tripOtpMaxAttempts,
    );
    if (check === "LOCKED") throw new AppError(423, "CODE_LOCKED", "Too many wrong codes. Contact support.");
    if (check === "WRONG_CODE") {
      await tx.tripRequest.update({ where: { id }, data: { codeAttempts: { increment: 1 } } });
      return false;
    }
    const now = new Date();
    await tx.tripRequest.update({
      where: { id },
      data: stage === "start" ? { status: "STARTED", startedAt: now, codeAttempts: 0 } : { status: "COMPLETED", completedAt: now, codeAttempts: 0 },
    });
    await audit({ actorType: "DRIVER", actorId: userId, action: stage === "start" ? "request.started" : "request.completed", entity: "trip_request", entityId: id }, tx);
    return true;
  });
  if (!ok) throw badRequest("WRONG_CODE", "That code is not right. Ask the customer to check it.");
  return getDriverRequest(userId, id);
}

export const startTripRequest = (userId: string, id: string, otp: string) => checkCode(userId, id, otp, "start");
export const completeTripRequest = (userId: string, id: string, otp: string) => checkCode(userId, id, otp, "end");

// ---------------------------------------------------------------- admin

const adminInclude = {
  fromCity: true,
  toCity: true,
  vehicleType: true,
  customer: { select: { name: true, phone: true } },
  acceptedDriver: { include: { user: { select: { name: true, phone: true } } } },
  acceptedVehicle: true,
  payments: true,
  refunds: true,
} satisfies Prisma.TripRequestInclude;

export const adminRequestQuery = z.object({
  status: z.enum(["AWAITING_PAYMENT", "OPEN", "ACCEPTED", "STARTED", "COMPLETED", "CANCELLED", "EXPIRED"]).optional(),
  type: z.enum(["SHARED_SEATS", "FULL_CAR", "RENTAL"]).optional(),
  cityId: uuid.optional(),
  q: z.string().trim().max(40).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

/** cityIds: null = all cities (location admins see requests that start or end in their cities). */
export async function adminListRequests(q: z.infer<typeof adminRequestQuery>, cityIds: string[] | null) {
  const and: Prisma.TripRequestWhereInput[] = [];
  if (q.status) and.push({ status: q.status });
  if (q.type) and.push({ type: q.type });
  if (q.cityId) and.push({ OR: [{ fromCityId: q.cityId }, { toCityId: q.cityId }] });
  if (cityIds) and.push({ OR: [{ fromCityId: { in: cityIds } }, { toCityId: { in: cityIds } }] });
  if (q.q) and.push({ OR: [{ code: { contains: q.q, mode: "insensitive" } }, { customer: { phone: { contains: q.q } } }] });
  const where: Prisma.TripRequestWhereInput = { AND: and };
  const [items, total] = await Promise.all([
    prisma.tripRequest.findMany({ where, include: adminInclude, orderBy: { createdAt: "desc" }, skip: (q.page - 1) * q.limit, take: q.limit }),
    prisma.tripRequest.count({ where }),
  ]);
  return { items, total, page: q.page, limit: q.limit };
}

export async function adminGetRequest(id: string, cityIds: string[] | null) {
  const r = await prisma.tripRequest.findUnique({ where: { id }, include: adminInclude });
  if (!r) throw notFound("Request");
  if (cityIds && !cityIds.includes(r.fromCityId) && !(r.toCityId && cityIds.includes(r.toCityId))) throw notFound("Request");
  return r;
}
