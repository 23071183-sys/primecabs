// Spoke partners: fleet owners in a spoke town. They sign up on the partner website (phone code, then email and
// password), an admin approves them, and they run their fleet: drivers, cars, documents, fares, rides, rentals,
// earnings, and bookings for walk-in customers. PrimeCabs keeps the partner's commissionBp of each fleet trip;
// the rest (the trip's driverEarning) is the partner's, who pays their drivers outside PrimeCabs.
import type { Partner, Prisma } from "@prisma/client";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { prisma } from "../db.js";
import { bankAccountNo, email, gender, age, ifsc, indianMobile, personName, upiId, uuid } from "../domain/validators.js";
import { badRequest, conflict, notFound, tooMany, unauthorized } from "../errors.js";
import { audit } from "./audit.js";
import { encrypt } from "./crypto.js";
import { addVehicle, getMyDriverProfile, submitForReview, updateVehicle, uploadDocument, vehicleInput } from "./drivers.js";
import { createListing, listingInclude, listingInput, listingUpdate, listingView, updateListing } from "./rentalListings.js";
import { cancelRide, createRide, rideInput } from "./rides.js";

// ---------------------------------------------------------------- sign-up and sign-in

const password = z.string().min(8, "Use at least 8 characters").max(200);
const gstin = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]$/, "Enter a valid 15-character GSTIN");

export const registerInput = z.object({
  businessName: z.string().trim().min(2, "Enter the business name").max(100),
  contactName: personName,
  email,
  password,
  spokeCityId: uuid,
  address: z.string().trim().min(5, "Enter the business address").max(300),
  gstin: gstin.optional(),
});

/** Creates the partner (PENDING) for an owner whose phone was just verified. */
export async function registerPartner(userId: string, input: z.infer<typeof registerInput>, ip?: string) {
  if (await prisma.partner.findUnique({ where: { userId } })) throw conflict("ALREADY_REGISTERED", "This number already has a partner account. Sign in instead.");
  if (await prisma.partner.findUnique({ where: { email: input.email } })) throw conflict("EMAIL_TAKEN", "This email is already used by another partner");
  const city = await prisma.city.findUnique({ where: { id: input.spokeCityId } });
  if (!city?.active || city.type !== "SPOKE") throw badRequest("NOT_A_SPOKE", "Choose your spoke town from the list");
  const { password: pw, ...rest } = input;
  const p = await prisma.partner.create({
    data: { ...rest, gstin: input.gstin ?? null, userId, passwordHash: await bcrypt.hash(pw, 10) },
    include: { spokeCity: true },
  });
  await prisma.user.update({ where: { id: userId }, data: { name: input.contactName, email: input.email } });
  await audit({ actorType: "PARTNER", actorId: userId, action: "partner.registered", entity: "partner", entityId: p.id, after: partnerView(p), ip });
  return partnerView(p);
}

const LOCK_AFTER = 5;
const LOCK_MINUTES = 15;
const DUMMY_HASH = bcrypt.hashSync("not-a-real-password", 10);

/** Email and password sign-in. Pending, rejected and suspended partners can sign in to see their status. */
export async function partnerLogin(emailAddress: string, pw: string, ip?: string) {
  const p = await prisma.partner.findUnique({ where: { email: emailAddress.toLowerCase() }, include: { user: true } });
  const now = new Date();
  if (p?.lockedUntil && p.lockedUntil > now) throw tooMany("ACCOUNT_LOCKED", "Too many failed sign-ins. Try again in 15 minutes.");
  // Compare even when the account doesn't exist, so response time doesn't reveal valid emails.
  const ok = await bcrypt.compare(pw, p?.passwordHash ?? DUMMY_HASH);
  if (!p || !ok || p.user.status === "BLOCKED") {
    if (p) {
      const failed = p.failedLogins + 1;
      await prisma.partner.update({
        where: { id: p.id },
        data: { failedLogins: failed, lockedUntil: failed >= LOCK_AFTER ? new Date(now.getTime() + LOCK_MINUTES * 60_000) : null },
      });
      await audit({ actorType: "PARTNER", actorId: p.userId, action: "partner.login_failed", entity: "partner", entityId: p.id, ip });
    }
    throw unauthorized("Email or password is incorrect");
  }
  await prisma.partner.update({ where: { id: p.id }, data: { failedLogins: 0, lockedUntil: null } });
  await audit({ actorType: "PARTNER", actorId: p.userId, action: "partner.login", entity: "partner", entityId: p.id, ip });
  return p;
}

/** New password after the owner verified their phone again ("Forgot password"). */
export async function resetPartnerPassword(userId: string, pw: string, ip?: string) {
  const p = await prisma.partner.findUnique({ where: { userId } });
  if (!p) throw notFound("Partner account");
  await prisma.partner.update({ where: { id: p.id }, data: { passwordHash: await bcrypt.hash(pw, 10), failedLogins: 0, lockedUntil: null } });
  await audit({ actorType: "PARTNER", actorId: userId, action: "partner.password_reset", entity: "partner", entityId: p.id, ip });
  return { ok: true };
}
export const resetInput = z.object({ password });

// ---------------------------------------------------------------- profile

type PartnerWithCity = Partner & { spokeCity: { id: string; name: string } };

export function partnerView(p: PartnerWithCity) {
  return {
    id: p.id,
    status: p.status,
    rejectionReason: p.rejectionReason,
    businessName: p.businessName,
    contactName: p.contactName,
    email: p.email,
    address: p.address,
    gstin: p.gstin,
    spokeCity: { id: p.spokeCity.id, name: p.spokeCity.name },
    commissionPercent: p.commissionBp / 100,
    bank: { accountName: p.bankAccountName, accountNoLast4: p.bankAccountNoLast4, ifsc: p.bankIfsc, upiId: p.upiId },
    approvedAt: p.approvedAt,
    createdAt: p.createdAt,
  };
}

export async function getPartnerMe(userId: string) {
  const p = await prisma.partner.findUnique({ where: { userId }, include: { spokeCity: true, user: { select: { phone: true } } } });
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  return { phone: user.phone, partner: p ? partnerView(p) : null };
}

export const profileUpdate = z
  .object({
    contactName: personName,
    address: z.string().trim().min(5).max(300),
    gstin: gstin.nullable(),
    bankAccountName: personName,
    bankAccountNo,
    bankIfsc: ifsc,
    upiId,
  })
  .partial()
  .refine((v) => !v.bankAccountNo || (v.bankIfsc && v.bankAccountName), {
    message: "Add the account holder name and IFSC with the account number",
    path: ["bankIfsc"],
  });

export async function updatePartnerProfile(p: Partner, input: z.infer<typeof profileUpdate>) {
  const { bankAccountNo: acct, ...rest } = input;
  const updated = await prisma.partner.update({
    where: { id: p.id },
    data: { ...rest, ...(acct ? { bankAccountNoEnc: encrypt(acct), bankAccountNoLast4: acct.slice(-4) } : {}) },
    include: { spokeCity: true },
  });
  await audit({ actorType: "PARTNER", actorId: p.userId, action: "partner.profile_updated", entity: "partner", entityId: p.id, after: { ...rest, bankAccountNo: acct ? "changed" : undefined } });
  return partnerView(updated);
}

// ---------------------------------------------------------------- fleet: drivers

const fleetDriverInclude = {
  user: { select: { id: true, name: true, phone: true, age: true, gender: true } },
  vehicles: { include: { vehicleType: true }, orderBy: { createdAt: "asc" } },
} satisfies Prisma.DriverInclude;

async function fleetDriver(p: Partner, driverId: string) {
  const d = await prisma.driver.findUnique({ where: { id: driverId }, include: fleetDriverInclude });
  if (!d || d.partnerId !== p.id) throw notFound("Driver");
  return d;
}

function driverRow(d: Prisma.DriverGetPayload<{ include: typeof fleetDriverInclude }>) {
  return {
    id: d.id,
    name: d.user.name,
    phone: d.user.phone,
    age: d.user.age,
    gender: d.user.gender,
    status: d.status,
    rejectionReason: d.rejectionReason,
    canPublishRides: d.canPublishRides,
    cars: d.vehicles.map((v) => ({ id: v.id, registrationNo: v.registrationNo, type: v.vehicleType.name, status: v.status })),
  };
}

export const fleetDriverInput = z.object({ phone: indianMobile, name: personName, age: age.optional(), gender: gender.optional() });

/**
 * Adds a driver to the fleet by phone. A new number gets a driver profile the owner can complete (documents) or
 * the driver can complete in the driver app ("Spoke partner driver"). A driver who already drives independently
 * can't join with the same number.
 */
export async function addFleetDriver(p: Partner, input: z.infer<typeof fleetDriverInput>) {
  const existing = await prisma.user.findUnique({ where: { phone: input.phone }, include: { driver: { include: { vehicles: true } } } });
  if (existing && existing.role !== "DRIVER") throw conflict("PHONE_USED_BY_OTHER_APP", "This number is used by a PrimeCabs customer or partner. Use another number.");
  const d = existing?.driver;
  if (d?.partnerId === p.id) throw conflict("ALREADY_IN_FLEET", "This driver is already in your fleet");
  if (d?.partnerId) throw conflict("IN_OTHER_FLEET", "This driver drives for another fleet owner");
  if (d && (d.vehicles.length > 0 || d.status !== "DRAFT")) {
    throw conflict("INDEPENDENT_DRIVER", "This number belongs to an independent PrimeCabs driver. Use another number.");
  }
  const driver = await prisma.$transaction(async (tx) => {
    const user = existing
      ? await tx.user.update({ where: { id: existing.id }, data: { name: input.name, age: input.age, gender: input.gender } })
      : await tx.user.create({ data: { phone: input.phone, role: "DRIVER", name: input.name, age: input.age, gender: input.gender } });
    return d
      ? tx.driver.update({ where: { id: d.id }, data: { partnerId: p.id, homeCityId: p.spokeCityId } })
      : tx.driver.create({ data: { userId: user.id, partnerId: p.id, homeCityId: p.spokeCityId } });
  });
  await audit({ actorType: "PARTNER", actorId: p.userId, action: "partner.driver_added", entity: "driver", entityId: driver.id, after: { phone: input.phone, name: input.name } });
  return driverRow(await fleetDriver(p, driver.id));
}

export async function listFleetDrivers(p: Partner) {
  const rows = await prisma.driver.findMany({ where: { partnerId: p.id }, include: fleetDriverInclude, orderBy: { createdAt: "asc" } });
  return rows.map(driverRow);
}

/** The driver's full profile with the document checklist, as the driver app shows it. */
export async function getFleetDriver(p: Partner, driverId: string) {
  const d = await fleetDriver(p, driverId);
  return { ...(await getMyDriverProfile(d.userId)), canPublishRides: d.canPublishRides };
}

export const fleetDriverUpdate = z.object({ name: personName, age, gender, canPublishRides: z.boolean() }).partial();

export async function updateFleetDriver(p: Partner, driverId: string, input: z.infer<typeof fleetDriverUpdate>) {
  const d = await fleetDriver(p, driverId);
  await prisma.$transaction([
    prisma.user.update({ where: { id: d.userId }, data: { name: input.name, age: input.age, gender: input.gender } }),
    prisma.driver.update({ where: { id: d.id }, data: { canPublishRides: input.canPublishRides } }),
  ]);
  await audit({ actorType: "PARTNER", actorId: p.userId, action: "partner.driver_updated", entity: "driver", entityId: d.id, before: { canPublishRides: d.canPublishRides }, after: input });
  return getFleetDriver(p, driverId);
}

export async function submitFleetDriver(p: Partner, driverId: string) {
  const d = await fleetDriver(p, driverId);
  await submitForReview(d.userId, { type: "PARTNER", id: p.userId });
  return getFleetDriver(p, driverId);
}

/** A driver document, or a car document (vehicleId), uploaded by the owner. */
export async function uploadFleetDocument(
  p: Partner,
  meta: { driverId?: string; vehicleId?: string; documentTypeId: string; expiryDate?: Date },
  file: { data: Buffer; declaredMime: string },
) {
  let userId: string;
  if (meta.vehicleId) {
    const v = await fleetVehicle(p, meta.vehicleId);
    userId = v.driver.userId;
  } else if (meta.driverId) {
    userId = (await fleetDriver(p, meta.driverId)).userId;
  } else {
    throw badRequest("OWNER_REQUIRED", "Choose the driver or car this document is for");
  }
  return uploadDocument(userId, { documentTypeId: meta.documentTypeId, vehicleId: meta.vehicleId ?? null, expiryDate: meta.expiryDate ?? null }, file);
}

// ---------------------------------------------------------------- fleet: cars

async function fleetVehicle(p: Partner, vehicleId: string) {
  const v = await prisma.vehicle.findUnique({ where: { id: vehicleId }, include: { driver: true, vehicleType: true } });
  if (!v || v.partnerId !== p.id) throw notFound("Car");
  return v;
}

export const fleetVehicleInput = vehicleInput.extend({ driverId: uuid });

export async function addFleetVehicle(p: Partner, input: z.infer<typeof fleetVehicleInput>) {
  const { driverId, ...car } = input;
  const d = await fleetDriver(p, driverId);
  const v = await addVehicle(d.userId, car, p.id);
  await audit({ actorType: "PARTNER", actorId: p.userId, action: "partner.car_added", entity: "vehicle", entityId: v.id, after: v });
  return v;
}

export async function updateFleetVehicle(p: Partner, vehicleId: string, input: Partial<z.infer<typeof vehicleInput>>) {
  const v = await fleetVehicle(p, vehicleId);
  return updateVehicle(v.driver.userId, vehicleId, input);
}

export async function listFleetVehicles(p: Partner) {
  const rows = await prisma.vehicle.findMany({
    where: { partnerId: p.id },
    include: { vehicleType: true, driver: { include: { user: { select: { name: true } } } }, rentalListing: { select: { id: true } } },
    orderBy: { createdAt: "asc" },
  });
  return rows.map((v) => ({
    id: v.id,
    registrationNo: v.registrationNo,
    make: v.make,
    model: v.model,
    year: v.year,
    colour: v.colour,
    plateType: v.plateType,
    type: { id: v.vehicleType.id, name: v.vehicleType.name, passengerSeats: v.vehicleType.passengerSeats },
    status: v.status,
    rejectionReason: v.rejectionReason,
    driver: { id: v.driverId, name: v.driver.user.name },
    listingId: v.rentalListing?.id ?? null,
  }));
}

/** Gives the car to another fleet driver. Its documents and rental listing move with it. */
export async function assignVehicle(p: Partner, vehicleId: string, driverId: string) {
  const v = await fleetVehicle(p, vehicleId);
  const d = await fleetDriver(p, driverId);
  if (v.driverId === d.id) return { ok: true };
  const [rides, trips] = await Promise.all([
    prisma.ride.count({ where: { vehicleId, status: { in: ["PENDING_APPROVAL", "OPEN", "FULL", "STARTED"] } } }),
    prisma.tripRequest.count({ where: { acceptedVehicleId: vehicleId, status: { in: ["AWAITING_PAYMENT", "ACCEPTED", "STARTED"] } } }),
  ]);
  if (rides + trips > 0) throw conflict("VEHICLE_IN_USE", "This car has upcoming trips. Finish or cancel them before giving it to another driver.");
  await prisma.$transaction([
    prisma.vehicle.update({ where: { id: vehicleId }, data: { driverId: d.id } }),
    prisma.document.updateMany({ where: { vehicleId }, data: { driverId: d.id } }),
    prisma.rentalListing.updateMany({ where: { vehicleId }, data: { driverId: d.id } }),
  ]);
  await audit({ actorType: "PARTNER", actorId: p.userId, action: "partner.car_assigned", entity: "vehicle", entityId: vehicleId, before: { driverId: v.driverId }, after: { driverId: d.id } });
  return { ok: true };
}

// ---------------------------------------------------------------- fares

/** Routes to and from the partner's spoke town, per car type, with the fleet fare and PrimeCabs' range. */
export async function listFares(p: Partner) {
  const [routes, types, fares, ranges] = await Promise.all([
    prisma.route.findMany({
      where: { active: true, OR: [{ fromCityId: p.spokeCityId }, { toCityId: p.spokeCityId }] },
      include: { fromCity: true, toCity: true },
      orderBy: [{ fromCity: { name: "asc" } }, { toCity: { name: "asc" } }],
    }),
    prisma.vehicleType.findMany({ where: { active: true }, orderBy: { sortOrder: "asc" } }),
    prisma.partnerFare.findMany({ where: { partnerId: p.id } }),
    prisma.routeFare.findMany(),
  ]);
  return {
    routes: routes.map((r) => ({
      id: r.id,
      from: r.fromCity.name,
      to: r.toCity.name,
      distanceKm: r.distanceKm,
      fares: types.map((t) => {
        const f = fares.find((x) => x.routeId === r.id && x.vehicleTypeId === t.id);
        const range = ranges.find((x) => x.routeId === r.id && x.vehicleTypeId === t.id);
        return {
          vehicleTypeId: t.id,
          vehicleType: t.name,
          seatFare: f?.seatFare ?? null,
          // Fares inside PrimeCabs' range go live at once; others wait for an admin.
          range: range && range.maxSeatFare > 0 ? { min: range.minSeatFare, max: range.maxSeatFare } : null,
        };
      }),
    })),
  };
}

export const faresInput = z.object({
  items: z
    .array(z.object({ routeId: uuid, vehicleTypeId: uuid, seatFare: z.number().int().min(100).max(10_000_000).nullable() }))
    .min(1)
    .max(200),
});

/** Sets or clears (null) fleet fares. Rides already published keep their fare. */
export async function setFares(p: Partner, input: z.infer<typeof faresInput>) {
  const routeIds = [...new Set(input.items.map((i) => i.routeId))];
  const ok = await prisma.route.count({ where: { id: { in: routeIds }, OR: [{ fromCityId: p.spokeCityId }, { toCityId: p.spokeCityId }] } });
  if (ok !== routeIds.length) throw badRequest("ROUTE_NOT_IN_SPOKE", "You can set fares only on routes to or from your town");
  await prisma.$transaction(
    input.items.map((i) =>
      i.seatFare === null
        ? prisma.partnerFare.deleteMany({ where: { partnerId: p.id, routeId: i.routeId, vehicleTypeId: i.vehicleTypeId } })
        : prisma.partnerFare.upsert({
            where: { partnerId_routeId_vehicleTypeId: { partnerId: p.id, routeId: i.routeId, vehicleTypeId: i.vehicleTypeId } },
            create: { partnerId: p.id, routeId: i.routeId, vehicleTypeId: i.vehicleTypeId, seatFare: i.seatFare },
            update: { seatFare: i.seatFare },
          }),
    ),
  );
  await audit({ actorType: "PARTNER", actorId: p.userId, action: "partner.fares_set", entity: "partner", entityId: p.id, after: input.items });
  return listFares(p);
}

// ---------------------------------------------------------------- rides

export const fleetRideInput = rideInput.omit({ seatFare: true }).extend({ driverId: uuid });

/** Publishes a ride for a fleet driver and car, at the fleet fare. */
export async function publishFleetRide(p: Partner, input: z.infer<typeof fleetRideInput>) {
  const { driverId, ...ride } = input;
  const d = await fleetDriver(p, driverId);
  await fleetVehicle(p, ride.vehicleId);
  // seatFare is replaced by the fleet fare inside createRide.
  return createRide(d.userId, { ...ride, seatFare: 1 }, { userId: p.userId });
}

export async function listFleetRides(p: Partner, scope: "upcoming" | "past") {
  const now = new Date();
  const rides = await prisma.ride.findMany({
    where: {
      vehicle: { partnerId: p.id },
      ...(scope === "upcoming" ? { arrivalAt: { gte: now }, status: { notIn: ["COMPLETED"] } } : { OR: [{ arrivalAt: { lt: now } }, { status: "COMPLETED" }] }),
    },
    include: {
      route: { include: { fromCity: true, toCity: true } },
      vehicle: { include: { vehicleType: true } },
      driver: { include: { user: { select: { name: true } } } },
      bookings: { where: { status: { in: ["CONFIRMED", "COMPLETED"] } }, select: { seats: true, driverEarning: true } },
    },
    orderBy: { departureAt: scope === "upcoming" ? "asc" : "desc" },
    take: 200,
  });
  return rides.map((r) => ({
    id: r.id,
    from: r.route.fromCity.name,
    to: r.route.toCity.name,
    departureAt: r.departureAt,
    arrivalAt: r.arrivalAt,
    status: r.status,
    cancelReason: r.cancelReason,
    driver: { id: r.driverId, name: r.driver.user.name },
    vehicle: { id: r.vehicleId, type: r.vehicle.vehicleType.name, registrationNo: r.vehicle.registrationNo },
    totalSeats: r.totalSeats,
    seatsSold: r.bookings.reduce((n, b) => n + b.seats, 0),
    seatFare: r.seatFare ?? r.proposedSeatFare,
    earnings: r.bookings.reduce((n, b) => n + b.driverEarning, 0),
  }));
}

export async function cancelFleetRide(p: Partner, rideId: string, reason: string, ip?: string) {
  const ride = await prisma.ride.findUnique({ where: { id: rideId }, include: { vehicle: true } });
  if (!ride || ride.vehicle.partnerId !== p.id) throw notFound("Ride");
  return cancelRide(rideId, { type: "PARTNER", id: p.userId }, reason, ip);
}

// ---------------------------------------------------------------- rentals

export async function listFleetListings(p: Partner) {
  const rows = await prisma.rentalListing.findMany({ where: { vehicle: { partnerId: p.id } }, include: listingInclude, orderBy: { createdAt: "asc" } });
  return rows.map((l) => ({ ...listingView(l), driver: { id: l.driverId, name: l.driver.user.name } }));
}

/** Lists a fleet car for rental, driven by the driver it's assigned to. */
export async function createFleetListing(p: Partner, input: z.infer<typeof listingInput>) {
  const v = await fleetVehicle(p, input.vehicleId);
  return createListing(v.driver.userId, input);
}

export async function updateFleetListing(p: Partner, id: string, input: z.infer<typeof listingUpdate>) {
  const l = await prisma.rentalListing.findUnique({ where: { id }, include: { vehicle: true, driver: true } });
  if (!l || l.vehicle.partnerId !== p.id) throw notFound("Listing");
  return updateListing(l.driver.userId, id, input);
}

// ---------------------------------------------------------------- bookings, requests, money

const fleetBookingWhere = (p: Partner): Prisma.BookingWhereInput => ({ OR: [{ ride: { vehicle: { partnerId: p.id } } }, { bookedByPartnerId: p.id }] });
const fleetRequestWhere = (p: Partner): Prisma.TripRequestWhereInput => ({ OR: [{ acceptedVehicle: { partnerId: p.id } }, { bookedByPartnerId: p.id }] });

export async function listFleetBookings(p: Partner) {
  const rows = await prisma.booking.findMany({
    where: { ...fleetBookingWhere(p), status: { not: "EXPIRED" } },
    include: {
      customer: { select: { name: true, phone: true } },
      ride: { include: { route: { include: { fromCity: true, toCity: true } }, vehicle: true, driver: { include: { user: { select: { name: true } } } } } },
    },
    orderBy: { createdAt: "desc" },
    take: 200,
  });
  return rows.map((b) => {
    const fleet = b.ride.vehicle.partnerId === p.id;
    return {
      id: b.id,
      code: b.code,
      status: b.status,
      from: b.ride.route.fromCity.name,
      to: b.ride.route.toCity.name,
      departureAt: b.ride.departureAt,
      seats: b.seats,
      total: b.total,
      customer: { name: b.customer.name, phone: b.bookedByPartnerId === p.id ? b.customer.phone : null },
      madeByYou: b.bookedByPartnerId === p.id,
      // Your fleet's trip: what you earn from it. A booking on someone else's ride earns nothing.
      onYourFleet: fleet,
      driver: fleet ? b.ride.driver.user.name : null,
      earning: fleet ? b.driverEarning : null,
    };
  });
}

export async function listFleetRequests(p: Partner) {
  const rows = await prisma.tripRequest.findMany({
    where: fleetRequestWhere(p),
    include: {
      customer: { select: { name: true, phone: true } },
      fromCity: true,
      toCity: true,
      vehicleType: true,
      acceptedVehicle: true,
      acceptedDriver: { include: { user: { select: { name: true } } } },
    },
    orderBy: { createdAt: "desc" },
    take: 200,
  });
  return rows.map((r) => {
    const fleet = r.acceptedVehicle?.partnerId === p.id;
    return {
      id: r.id,
      code: r.code,
      type: r.type,
      status: r.status,
      from: r.fromCity.name,
      to: r.toCity?.name ?? r.destination,
      departureAt: r.departureAt,
      days: r.days,
      vehicleType: r.vehicleType?.name ?? null,
      total: r.total,
      advanceAmount: r.advanceAmount,
      balanceAmount: r.balanceAmount,
      customer: { name: r.customer.name, phone: r.bookedByPartnerId === p.id ? r.customer.phone : null },
      madeByYou: r.bookedByPartnerId === p.id,
      onYourFleet: fleet,
      driver: fleet ? (r.acceptedDriver?.user.name ?? null) : null,
      earning: fleet ? r.driverEarning : null,
    };
  });
}

/** The partner's share of fleet trips: completed, upcoming, paid out, and the balance PrimeCabs owes. */
export async function partnerEarnings(p: Partner) {
  const now = new Date();
  const [bookings, requests, payouts] = await Promise.all([
    prisma.booking.findMany({
      where: { ride: { vehicle: { partnerId: p.id } }, status: { in: ["CONFIRMED", "COMPLETED"] } },
      select: { id: true, code: true, status: true, driverEarning: true, total: true, commissionAmount: true, ride: { select: { departureAt: true, route: { select: { fromCity: { select: { name: true } }, toCity: { select: { name: true } } } } } } },
    }),
    prisma.tripRequest.findMany({
      where: { acceptedVehicle: { partnerId: p.id }, status: { in: ["ACCEPTED", "STARTED", "COMPLETED"] } },
      select: { id: true, code: true, type: true, status: true, driverEarning: true, total: true, commissionAmount: true, departureAt: true, completedAt: true, destination: true, fromCity: { select: { name: true } } },
    }),
    prisma.partnerPayout.findMany({ where: { partnerId: p.id }, orderBy: { paidAt: "desc" } }),
  ]);
  const trips = [
    ...bookings.map((b) => ({
      kind: "SEATS" as const,
      code: b.code,
      at: b.ride.departureAt,
      route: `${b.ride.route.fromCity.name} → ${b.ride.route.toCity.name}`,
      done: b.status === "COMPLETED",
      total: b.total,
      primecabs: b.commissionAmount,
      earning: b.driverEarning,
    })),
    ...requests.map((r) => ({
      kind: r.type,
      code: r.code,
      at: r.completedAt ?? r.departureAt,
      route: `${r.fromCity.name} → ${r.destination}`,
      done: r.status === "COMPLETED",
      total: r.total,
      primecabs: r.commissionAmount ?? 0,
      earning: r.driverEarning ?? 0,
    })),
  ].sort((a, b) => b.at.getTime() - a.at.getTime());
  const done = trips.filter((t) => t.done);
  const since = (days: number) => done.filter((t) => t.at.getTime() >= now.getTime() - days * 86_400_000).reduce((n, t) => n + t.earning, 0);
  const earned = done.reduce((n, t) => n + t.earning, 0);
  const paidOut = payouts.reduce((n, x) => n + x.amount, 0);
  return {
    commissionPercent: p.commissionBp / 100,
    earned,
    last7Days: since(7),
    last30Days: since(30),
    upcoming: trips.filter((t) => !t.done).reduce((n, t) => n + t.earning, 0),
    paidOut,
    balance: earned - paidOut,
    trips: trips.slice(0, 100),
    payouts: payouts.map((x) => ({ id: x.id, amount: x.amount, reference: x.reference, paidAt: x.paidAt })),
  };
}

export async function partnerOverview(p: Partner) {
  const now = new Date();
  const monthAgo = new Date(now.getTime() - 30 * 86_400_000);
  const [drivers, cars, upcomingRides, seats, upcomingRequests, nextRides, earnings] = await Promise.all([
    prisma.driver.groupBy({ by: ["status"], where: { partnerId: p.id }, _count: true }),
    prisma.vehicle.groupBy({ by: ["status"], where: { partnerId: p.id }, _count: true }),
    prisma.ride.count({ where: { vehicle: { partnerId: p.id }, status: { in: ["PENDING_APPROVAL", "OPEN", "FULL"] }, departureAt: { gte: now } } }),
    prisma.booking.aggregate({ where: { ride: { vehicle: { partnerId: p.id }, departureAt: { gte: monthAgo } }, status: { in: ["CONFIRMED", "COMPLETED"] } }, _sum: { seats: true } }),
    prisma.tripRequest.count({ where: { acceptedVehicle: { partnerId: p.id }, status: { in: ["ACCEPTED", "STARTED"] } } }),
    listFleetRides(p, "upcoming"),
    partnerEarnings(p),
  ]);
  const count = (rows: { status: string; _count: number }[], s?: string) => rows.filter((r) => !s || r.status === s).reduce((n, r) => n + r._count, 0);
  return {
    drivers: { total: count(drivers), approved: count(drivers, "APPROVED"), waiting: count(drivers, "PENDING") + count(drivers, "DRAFT") },
    cars: { total: count(cars), approved: count(cars, "APPROVED"), waiting: count(cars, "PENDING") },
    upcomingRides,
    upcomingCarTrips: upcomingRequests,
    seatsSoldLast30Days: seats._sum.seats ?? 0,
    earnedLast30Days: earnings.last30Days,
    upcomingEarnings: earnings.upcoming,
    balance: earnings.balance,
    commissionPercent: earnings.commissionPercent,
    nextRides: nextRides.slice(0, 5),
  };
}

// ---------------------------------------------------------------- booking for walk-in customers

export const walkInCustomer = z.object({ phone: indianMobile, name: personName, email: email.optional(), age: age.optional(), gender: gender.optional() });

/** The customer's account for this phone, made if new. The booking also shows in their app once they sign in. */
export async function customerFor(input: z.infer<typeof walkInCustomer>) {
  const u = await prisma.user.findUnique({ where: { phone: input.phone } });
  if (u && u.role !== "CUSTOMER") throw conflict("PHONE_USED_BY_OTHER_APP", "This number belongs to a PrimeCabs driver or partner. Use the customer's own number.");
  if (u?.status === "BLOCKED") throw conflict("CUSTOMER_BLOCKED", "This customer's account is blocked");
  if (u) {
    // Fill gaps only; never overwrite what the customer saved themselves.
    return prisma.user.update({
      where: { id: u.id },
      data: { name: u.name ?? input.name, email: u.email ?? input.email, age: u.age ?? input.age, gender: u.gender ?? input.gender },
    });
  }
  return prisma.user.create({ data: { phone: input.phone, role: "CUSTOMER", name: input.name, email: input.email, age: input.age, gender: input.gender } });
}

/** A booking or request this partner made, with its customer. */
export async function partnerBooking(p: Partner, id: string) {
  const b = await prisma.booking.findUnique({ where: { id }, select: { id: true, customerId: true, bookedByPartnerId: true } });
  if (!b || b.bookedByPartnerId !== p.id) throw notFound("Booking");
  return b;
}
export async function partnerRequest(p: Partner, id: string) {
  const r = await prisma.tripRequest.findUnique({ where: { id }, select: { id: true, customerId: true, bookedByPartnerId: true } });
  if (!r || r.bookedByPartnerId !== p.id) throw notFound("Request");
  return r;
}

// ---------------------------------------------------------------- admin

const adminInclude = { spokeCity: true, user: { select: { phone: true } }, _count: { select: { drivers: true, vehicles: true } } } satisfies Prisma.PartnerInclude;

export async function adminListPartners(q: { status?: Partner["status"]; cityIds: string[] | null }) {
  const rows = await prisma.partner.findMany({
    where: { status: q.status, ...(q.cityIds ? { spokeCityId: { in: q.cityIds } } : {}) },
    include: adminInclude,
    orderBy: { createdAt: "desc" },
  });
  return rows.map((p) => ({ ...partnerView(p), phone: p.user.phone, drivers: p._count.drivers, cars: p._count.vehicles }));
}

async function adminPartner(id: string, cityIds: string[] | null) {
  const p = await prisma.partner.findUnique({ where: { id }, include: adminInclude });
  if (!p || (cityIds && !cityIds.includes(p.spokeCityId))) throw notFound("Partner");
  return p;
}

export async function adminGetPartner(id: string, cityIds: string[] | null) {
  const p = await adminPartner(id, cityIds);
  const [drivers, cars, earnings] = await Promise.all([listFleetDrivers(p), listFleetVehicles(p), partnerEarnings(p)]);
  return { ...partnerView(p), phone: p.user.phone, drivers, cars, earnings: { ...earnings, trips: earnings.trips.slice(0, 20) } };
}

export const partnerDecision = z.object({ reason: z.string().trim().min(3, "Give a reason").max(300).optional() });

export async function adminSetPartnerStatus(
  id: string,
  action: "approve" | "reject" | "suspend" | "reinstate",
  admin: { id: string; cityIds: string[] | null },
  reason?: string,
  ip?: string,
) {
  const p = await adminPartner(id, admin.cityIds);
  const allowed: Record<typeof action, Partner["status"][]> = {
    approve: ["PENDING", "REJECTED"],
    reject: ["PENDING"],
    suspend: ["APPROVED"],
    reinstate: ["SUSPENDED"],
  };
  if (!allowed[action].includes(p.status)) throw conflict("WRONG_STATUS", `A ${p.status.toLowerCase()} partner can't be ${action === "reinstate" ? "reinstated" : `${action}d`}`);
  if ((action === "reject" || action === "suspend") && !reason) throw badRequest("REASON_REQUIRED", "Give a reason");
  const status = ({ approve: "APPROVED", reject: "REJECTED", suspend: "SUSPENDED", reinstate: "APPROVED" } as const)[action];
  const updated = await prisma.partner.update({
    where: { id },
    data: {
      status,
      rejectionReason: action === "reject" || action === "suspend" ? reason : null,
      ...(action === "approve" ? { approvedById: admin.id, approvedAt: new Date() } : {}),
    },
    include: { spokeCity: true },
  });
  await audit({ actorType: "ADMIN", actorId: admin.id, action: `partner.${action}`, entity: "partner", entityId: id, before: { status: p.status }, after: { status, reason }, ip });
  return partnerView(updated);
}

export const commissionInput = z.object({ percent: z.number().min(0).max(50) });

/** PrimeCabs' share of this partner's fleet trips. New bookings and accepted requests use it; earlier ones keep theirs. */
export async function adminSetCommission(id: string, percent: number, admin: { id: string; cityIds: string[] | null }, ip?: string) {
  const p = await adminPartner(id, admin.cityIds);
  const commissionBp = Math.round(percent * 100);
  const updated = await prisma.partner.update({ where: { id }, data: { commissionBp }, include: { spokeCity: true } });
  await audit({ actorType: "ADMIN", actorId: admin.id, action: "partner.commission_set", entity: "partner", entityId: id, before: { commissionBp: p.commissionBp }, after: { commissionBp }, ip });
  return partnerView(updated);
}

export const payoutInput = z.object({
  amount: z.number().int().positive().max(100_000_000),
  reference: z.string().trim().min(3, "Enter the bank or UPI reference").max(100),
  paidAt: z.coerce.date(),
});

export async function adminAddPayout(id: string, input: z.infer<typeof payoutInput>, admin: { id: string; cityIds: string[] | null }, ip?: string) {
  const p = await adminPartner(id, admin.cityIds);
  const { balance } = await partnerEarnings(p);
  if (input.amount > balance) throw badRequest("MORE_THAN_BALANCE", `That's more than the partner's balance of ₹${(balance / 100).toLocaleString("en-IN")}`);
  if (input.paidAt.getTime() > Date.now() + 86_400_000) throw badRequest("FUTURE_DATE", "The payment date can't be in the future");
  const payout = await prisma.partnerPayout.create({ data: { partnerId: id, ...input, createdById: admin.id } });
  await audit({ actorType: "ADMIN", actorId: admin.id, action: "partner.payout", entity: "partner", entityId: id, after: payout, ip });
  return payout;
}
