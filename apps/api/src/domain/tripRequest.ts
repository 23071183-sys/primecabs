// Phase 2 trip requests (One-way Drop, Rental, shared-seat requests): price, advance, deadlines.
// Pure functions; the server is the only place request prices are calculated. See docs/phase2_plan.md.
import { applyBp, toBp } from "./money.js";
import { commissionFor, gstIncludedIn, type PlateType } from "./fare.js";
import type { Settings } from "./settings.js";
import { addMinutes, istYYMMDD } from "./time.js";

export type TripRequestType = "SHARED_SEATS" | "FULL_CAR" | "RENTAL";
export type RequestRate = Settings["requestRates"][number];

export const REQUEST_SEQ_START = 1001;

/** RQ-YYMMDD-NNNN (IST date), numbered separately from bookings. */
export function formatRequestCode(createdAt: Date, seq: number): string {
  return `RQ-${istYYMMDD(createdAt)}-${String(seq).padStart(4, "0")}`;
}

/** Key in the shared counter table, kept apart from booking days ("261213"). */
export const requestCounterKey = (createdAt: Date) => `RQ${istYYMMDD(createdAt)}`;

/**
 * One-way Drop counts the car as its seats plus this many: half a seat for a hatchback, one for
 * every other car type (sedans, SUVs and the larger cars).
 */
export const oneWayExtraSeats = (vehicleTypeCode: string) => (vehicleTypeCode === "HATCHBACK" ? 0.5 : 1);

/** The middle of the route's seat fare range for the car type (its single fare when no range is set). */
export function oneWaySeatFare(f: { minSeatFare: number; maxSeatFare: number; referenceSeatFare: number }) {
  return f.maxSeatFare > 0 ? Math.round((f.minSeatFare + f.maxSeatFare) / 2) : f.referenceSeatFare;
}

export type PriceRequestInput =
  // One-way Drop: the route's seat fare for the car type × (its seats + extra seats)
  | { type: "FULL_CAR"; routeKm: number; seatFare: number; fareSeats: number }
  | { type: "RENTAL"; days: number; rate: RequestRate }
  // A driver's listed car: their own price per day (car and driver) and km included per day
  | { type: "RENTAL_LISTING"; days: number; ratePerDay: number; kmPerDay: number; extraKmRate: number }
  | { type: "SHARED_SEATS"; routeKm: number; seatFare: number; seats: number };

export interface RequestPrice {
  billableKm: number;
  ratePerKm: number; // paise; 0 for shared seats (priced per seat)
  kmAmount: number; // km × rate, or seats × seat fare
  allowanceAmount: number; // rental driver allowance
  total: number; // what the whole trip costs the customer
  gstMode: "INCLUDED" | "ADDED";
  gstRateBp: number;
  gstAmount: number;
  netAmount: number; // total minus GST: commission is taken from this
  advancePercentBp: number;
  advanceAmount: number; // paid online now
  balanceAmount: number; // paid to the driver on the trip
  extraKmRate: number | null; // rental: per km beyond billableKm, settled with the driver
}

const ceilToRupee = (paise: number) => Math.ceil(paise / 100) * 100;

/**
 * Fixed price for a request.
 * FULL_CAR: the middle of the route's seat fare range × (seats + 1; + 0.5 for a hatchback), to a whole rupee. RENTAL: days × minimum km/day × rate + days × driver allowance.
 * RENTAL_LISTING: days × the driver's price per day, with days × their km per day included.
 * SHARED_SEATS: seats × the route's seat fare, paid in full online (like a booking).
 * Advance: the advance % of the total, rounded up to a whole rupee (never more than the total).
 */
export function priceRequest(input: PriceRequestInput, gst: Settings["gst"], advancePercent: number): RequestPrice {
  let billableKm: number;
  let ratePerKm: number;
  let kmAmount: number;
  let allowanceAmount = 0;
  let extraKmRate: number | null = null;

  switch (input.type) {
    case "FULL_CAR":
      if (!Number.isInteger(input.routeKm) || input.routeKm <= 0) throw new RangeError("routeKm must be a positive integer");
      if (!Number.isInteger(input.seatFare) || input.seatFare <= 0) throw new RangeError("seatFare must be positive paise");
      if (!(input.fareSeats > 0)) throw new RangeError("fareSeats must be positive");
      billableKm = input.routeKm;
      ratePerKm = 0; // priced per route, not per km
      kmAmount = Math.round((input.seatFare * input.fareSeats) / 100) * 100;
      break;
    case "RENTAL":
      if (!Number.isInteger(input.days) || input.days <= 0) throw new RangeError("days must be a positive integer");
      billableKm = input.days * input.rate.rentalMinKmPerDay;
      ratePerKm = input.rate.perKm;
      kmAmount = billableKm * ratePerKm;
      allowanceAmount = input.days * input.rate.driverAllowancePerDay;
      extraKmRate = input.rate.perKm;
      break;
    case "RENTAL_LISTING":
      if (!Number.isInteger(input.days) || input.days <= 0) throw new RangeError("days must be a positive integer");
      billableKm = input.days * input.kmPerDay;
      ratePerKm = 0;
      kmAmount = input.days * input.ratePerDay;
      extraKmRate = input.extraKmRate;
      break;
    case "SHARED_SEATS":
      if (!Number.isInteger(input.seats) || input.seats <= 0) throw new RangeError("seats must be a positive integer");
      if (!Number.isInteger(input.seatFare) || input.seatFare <= 0) throw new RangeError("seatFare must be positive paise");
      billableKm = input.routeKm;
      ratePerKm = 0;
      kmAmount = input.seatFare * input.seats;
      break;
  }

  const fare = kmAmount + allowanceAmount;
  const gstRateBp = toBp(gst.ratePercent);
  let total: number;
  let gstAmount: number;
  if (gst.mode === "INCLUDED") {
    total = fare;
    gstAmount = gstIncludedIn(total, gstRateBp);
  } else {
    gstAmount = applyBp(fare, gstRateBp);
    total = fare + gstAmount;
  }

  const advancePercentBp = input.type === "SHARED_SEATS" ? 10_000 : toBp(advancePercent);
  const advanceAmount = Math.min(total, advancePercentBp >= 10_000 ? total : ceilToRupee(applyBp(total, advancePercentBp)));

  return {
    billableKm,
    ratePerKm,
    kmAmount,
    allowanceAmount,
    total,
    gstMode: gst.mode,
    gstRateBp,
    gstAmount,
    netAmount: total - gstAmount,
    advancePercentBp,
    advanceAmount,
    balanceAmount: total - advanceAmount,
    extraKmRate,
  };
}

/** Commission and driver earning for the accepting driver's vehicle (known only at accept). */
export function requestCommission(netAmount: number, commission: Settings["commission"], plateType: PlateType, partnerCommissionBp?: number | null) {
  const { model, rateBp } = commissionFor(commission, plateType, partnerCommissionBp);
  const commissionAmount = applyBp(netAmount, rateBp);
  return { commissionModel: model, commissionRateBp: rateBp, commissionAmount, driverEarning: netAmount - commissionAmount };
}

export type RequestTimingCheck = "OK" | "TOO_SOON" | "TOO_FAR_AHEAD";

/** Can a request with this pickup time be created now? Drivers need at least the lead time plus a short accept window. */
export function checkRequestTiming(departureAt: Date, now: Date, minLeadMinutes: number, horizonDays: number): RequestTimingCheck {
  const ms = departureAt.getTime() - now.getTime();
  if (ms < (minLeadMinutes + 15) * 60_000) return "TOO_SOON";
  if (ms > horizonDays * 86_400_000) return "TOO_FAR_AHEAD";
  return "OK";
}

/** When an OPEN (paid) request stops being offered to drivers: the accept window, but never closer to pickup than the lead time. */
export function requestAcceptDeadline(paidAt: Date, departureAt: Date, acceptWindowMinutes: number, minLeadMinutes: number): Date {
  const windowEnd = addMinutes(paidAt, acceptWindowMinutes);
  const leadCutoff = addMinutes(departureAt, -minLeadMinutes);
  return windowEnd < leadCutoff ? windowEnd : leadCutoff;
}

/** Cities whose drivers see a request: start and destination for one-way trips, start only for rentals. */
export function requestCityIds(type: TripRequestType, fromCityId: string, toCityId: string | null): string[] {
  if (type === "RENTAL" || !toCityId) return [fromCityId];
  return fromCityId === toCityId ? [fromCityId] : [fromCityId, toCityId];
}
