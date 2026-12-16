// Rental listings: a driver offers their car, with themselves driving, for rentals from a city at
// their own price per day. Customers see the cars free on their dates and book one directly; the
// booking is a RENTAL trip request already assigned to that driver (see tripRequests.ts).
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../db.js";
import { priceRequest } from "../domain/tripRequest.js";
import { addMinutes, istYmd } from "../domain/time.js";
import { isoDate, rupeesToPaise, uuid } from "../domain/validators.js";
import { badRequest, conflict, forbidden, notFound } from "../errors.js";
import { audit } from "./audit.js";
import { getSettings } from "./settings.js";
import { driverBusy } from "./tripRequests.js";

// The driver sets a price per km (extraKmRate, paise) and the minimum km a day; the day price is
// worked out here as km × price, and km beyond the minimum are charged at the same price.
export const listingInput = z.object({
  vehicleId: uuid,
  kmPerDay: z.number().int().min(50, "Include at least 50 km a day").max(1000),
  extraKmRate: rupeesToPaise.min(100, "Enter your price per km").max(10_000, "That's more than ₹100 a km"),
  description: z.string().trim().max(500).optional(),
  // Hosting dates, IST days "YYYY-MM-DD", both included. Send both, or null for any date.
  availableFrom: isoDate.nullable().optional(),
  availableUntil: isoDate.nullable().optional(),
  active: z.boolean().default(true),
});
export const listingUpdate = listingInput.omit({ vehicleId: true }).partial();

const dbDate = (s: string) => new Date(`${s}T00:00:00.000Z`);
const ymdOf = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

/** Checks the hosting dates and turns them into what the database stores. */
function hostingDates(from: string | null | undefined, until: string | null | undefined) {
  if (from === undefined && until === undefined) return {};
  if (!from || !until) {
    if (from || until) throw badRequest("DATES_INCOMPLETE", "Choose both the first and the last day you host");
    return { availableFrom: null, availableUntil: null };
  }
  if (until < from) throw badRequest("DATES_REVERSED", "The last day is before the first day");
  if (until < istYmd(new Date())) throw badRequest("DATES_PAST", "Those dates are over. Choose dates from today.");
  if (until > istYmd(new Date(), 366)) throw badRequest("DATES_TOO_FAR", "Choose dates within the next year");
  return { availableFrom: dbDate(from), availableUntil: dbDate(until) };
}

/** Is the car hosted on every day of the rental (IST days)? */
export function hostedFor(l: { availableFrom: Date | null; availableUntil: Date | null }, departureAt: Date, days: number) {
  if (!l.availableFrom || !l.availableUntil) return true;
  return ymdOf(l.availableFrom)! <= istYmd(departureAt) && istYmd(departureAt, days - 1) <= ymdOf(l.availableUntil)!;
}

const MIN_DAY = 50_000; // ₹500

/** Price per day for the minimum km, at least ₹500. */
function dayPrice(kmPerDay: number, perKm: number) {
  const day = kmPerDay * perKm;
  if (day < MIN_DAY) throw badRequest("RATE_TOO_LOW", `That makes ₹${day / 100} a day. The lowest is ₹500: raise the price per km or the km.`);
  return day;
}

export const listingInclude = {
  vehicle: { include: { vehicleType: true, partner: { select: { commissionBp: true } } } },
  city: true,
  driver: { include: { user: { select: { name: true, phone: true } } } },
} satisfies Prisma.RentalListingInclude;
const include = listingInclude;
type Row = Prisma.RentalListingGetPayload<{ include: typeof include }>;

const carName = (v: Row["vehicle"]) => `${v.make} ${v.model}`;

/** Live: the driver hasn't paused it, PrimeCabs hasn't, and the driver and car are approved. */
const live = (l: Row) => l.active && !l.pausedByAdmin && l.driver.status === "APPROVED" && l.vehicle.status === "APPROVED";

export function listingView(l: Row) {
  return {
    id: l.id,
    vehicle: { id: l.vehicle.id, name: carName(l.vehicle), colour: l.vehicle.colour, year: l.vehicle.year, registrationNo: l.vehicle.registrationNo },
    vehicleType: { id: l.vehicle.vehicleType.id, name: l.vehicle.vehicleType.name, seats: l.vehicle.vehicleType.passengerSeats },
    city: { id: l.city.id, name: l.city.name },
    ratePerDay: l.ratePerDay,
    kmPerDay: l.kmPerDay,
    extraKmRate: l.extraKmRate,
    description: l.description,
    availableFrom: ymdOf(l.availableFrom),
    availableUntil: ymdOf(l.availableUntil),
    active: l.active,
    pausedByAdmin: l.pausedByAdmin,
    pauseReason: l.pauseReason,
    live: live(l),
  };
}

// ---------------------------------------------------------------- driver

async function driverFor(userId: string) {
  const d = await prisma.driver.findUnique({ where: { userId } });
  if (!d) throw notFound("Driver profile");
  if (d.status !== "APPROVED") throw forbidden("Your profile must be approved before you can host rentals");
  return d;
}

export async function myListings(userId: string) {
  const d = await driverFor(userId);
  const rows = await prisma.rentalListing.findMany({ where: { driverId: d.id }, include, orderBy: { createdAt: "asc" } });
  return rows.map(listingView);
}

/** Lists a car for rental from the driver's home city. */
export async function createListing(userId: string, input: z.infer<typeof listingInput>) {
  const d = await driverFor(userId);
  if (!d.homeCityId) throw badRequest("NO_HOME_CITY", "Set your home city in your profile first");
  const vehicle = await prisma.vehicle.findUnique({ where: { id: input.vehicleId } });
  if (!vehicle || vehicle.driverId !== d.id) throw notFound("Vehicle");
  if (vehicle.status !== "APPROVED") throw forbidden("This car is waiting for approval");
  const exists = await prisma.rentalListing.findUnique({ where: { vehicleId: vehicle.id } });
  if (exists) throw conflict("ALREADY_LISTED", "This car is already listed. Edit its listing instead.");
  const ratePerDay = dayPrice(input.kmPerDay, input.extraKmRate);
  const { availableFrom, availableUntil, ...rest } = input;
  const l = await prisma.rentalListing.create({
    data: { ...rest, ...hostingDates(availableFrom, availableUntil), ratePerDay, description: input.description || null, driverId: d.id, cityId: d.homeCityId },
    include,
  });
  await audit({ actorType: "DRIVER", actorId: userId, action: "rental_listing.created", entity: "rental_listing", entityId: l.id, after: listingView(l) });
  return listingView(l);
}

/** Price and km changes apply to new bookings only; bookings already made keep their price. */
export async function updateListing(userId: string, id: string, input: z.infer<typeof listingUpdate>) {
  const d = await driverFor(userId);
  const before = await prisma.rentalListing.findUnique({ where: { id } });
  if (!before || before.driverId !== d.id) throw notFound("Listing");
  const { availableFrom, availableUntil, ...rest } = input;
  const data = {
    ...rest,
    ...hostingDates(availableFrom, availableUntil),
    ...(input.description !== undefined ? { description: input.description || null } : {}),
    // Pausing or editing the description keeps the price; a new km or price per km re-works it.
    ...(input.kmPerDay !== undefined || input.extraKmRate !== undefined
      ? { ratePerDay: dayPrice(input.kmPerDay ?? before.kmPerDay, input.extraKmRate ?? before.extraKmRate) }
      : {}),
  };
  const l = await prisma.rentalListing.update({ where: { id }, data, include });
  await audit({ actorType: "DRIVER", actorId: userId, action: "rental_listing.updated", entity: "rental_listing", entityId: id, before, after: listingView(l) });
  return listingView(l);
}

// ---------------------------------------------------------------- customer

export const rentalSearch = z.object({
  cityId: uuid,
  departureAt: z.coerce.date(),
  days: z.coerce.number().int().min(1).max(60),
  travellers: z.coerce.number().int().min(1).max(20).default(1),
});

/** Listed cars in the city that are free for the whole rental, cheapest first, with the price for these days. */
export async function searchListings(q: z.infer<typeof rentalSearch>) {
  const settings = await getSettings();
  const rows = await prisma.rentalListing.findMany({
    where: {
      cityId: q.cityId,
      active: true,
      pausedByAdmin: false,
      driver: { status: "APPROVED" },
      vehicle: { status: "APPROVED", vehicleType: { active: true, passengerSeats: { gte: q.travellers } } },
    },
    include,
    orderBy: { ratePerDay: "asc" },
  });
  const end = addMinutes(q.departureAt, q.days * 24 * 60);
  const free: Row[] = [];
  for (const l of rows) if (hostedFor(l, q.departureAt, q.days) && !(await driverBusy(prisma, l.driverId, q.departureAt, end))) free.push(l);
  return free.map((l) => {
    const price = priceRequest(
      { type: "RENTAL_LISTING", days: q.days, ratePerDay: l.ratePerDay, kmPerDay: l.kmPerDay, extraKmRate: l.extraKmRate },
      settings.gst,
      settings.requests.advancePercent,
    );
    const { registrationNo: _hidden, ...vehicle } = listingView(l).vehicle; // the number plate is shown once booked
    return {
      id: l.id,
      vehicle,
      vehicleType: listingView(l).vehicleType,
      driverName: l.driver.user.name,
      ratePerDay: l.ratePerDay,
      kmPerDay: l.kmPerDay,
      extraKmRate: l.extraKmRate,
      description: l.description,
      total: price.total,
      advanceAmount: price.advanceAmount,
      includedKm: price.billableKm,
    };
  });
}

export type BookableListing = Row;

/** A live listing, for booking. */
export async function bookableListing(id: string): Promise<Row> {
  const l = await prisma.rentalListing.findUnique({ where: { id }, include });
  if (!l || !live(l)) throw conflict("CAR_NOT_AVAILABLE", "This car isn't available for rental any more");
  return l;
}

// ---------------------------------------------------------------- admin

export async function adminListings(cityIds: string[] | null) {
  const rows = await prisma.rentalListing.findMany({
    where: cityIds ? { cityId: { in: cityIds } } : {},
    include: { ...include, _count: { select: { bookings: { where: { status: { in: ["ACCEPTED", "STARTED", "COMPLETED"] } } } } } },
    orderBy: { createdAt: "desc" },
  });
  return rows.map((l) => ({ ...listingView(l), driver: { id: l.driverId, name: l.driver.user.name, phone: l.driver.user.phone }, bookings: l._count.bookings }));
}

/** PrimeCabs can take a listing off the customer app (and put it back). Bookings already made stay. */
export async function adminPauseListing(id: string, adminId: string, paused: boolean, reason: string | undefined, cityIds: string[] | null, ip?: string) {
  const before = await prisma.rentalListing.findUnique({ where: { id } });
  if (!before || (cityIds && !cityIds.includes(before.cityId))) throw notFound("Listing");
  const l = await prisma.rentalListing.update({ where: { id }, data: { pausedByAdmin: paused, pauseReason: paused ? (reason ?? null) : null }, include });
  await audit({ actorType: "ADMIN", actorId: adminId, action: paused ? "rental_listing.paused" : "rental_listing.resumed", entity: "rental_listing", entityId: id, after: { reason }, ip });
  return listingView(l);
}
