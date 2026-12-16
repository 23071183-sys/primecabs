// Spoke partners (fleet owners) through the HTTP API: sign-up and approval, the fleet (drivers, cars,
// documents), fleet fares and rides, the partner's commission, booking for walk-in customers, and payouts.
import bcrypt from "bcryptjs";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../../src/app.js";
import { prisma } from "../../src/db.js";
import { passengers, resetDb, seedBasics, type Basics } from "./helpers.js";

let app: FastifyInstance;
let b: Basics;
const PASSWORD = "test-password-123";
const PNG = Buffer.from(
  "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8cfc0f01f0005000201d6d9a3f10000000049454e44ae426082",
  "hex",
);
let docs: { licence: string; rc: string };

beforeAll(async () => {
  await resetDb();
  b = await seedBasics();
  const licence = await prisma.documentType.create({ data: { code: "DRIVING_LICENCE", label: "Driving licence", appliesTo: "DRIVER" } });
  const rc = await prisma.documentType.create({ data: { code: "RC", label: "RC", appliesTo: "VEHICLE" } });
  docs = { licence: licence.id, rc: rc.id };
  const hash = await bcrypt.hash(PASSWORD, 4);
  await prisma.adminUser.create({ data: { email: "super@test.local", name: "Super", role: "SUPER_ADMIN", passwordHash: hash } });
  await prisma.adminUser.create({ data: { email: "money@test.local", name: "Accounts", role: "ACCOUNTANT", passwordHash: hash } });
  // Seat fares go live without review between ₹400 and ₹700.
  await prisma.routeFare.create({ data: { routeId: b.back.id, vehicleTypeId: b.ertiga.id, referenceSeatFare: 55_000, minSeatFare: 40_000, maxSeatFare: 70_000 } });
  app = await buildApp();
});
afterAll(() => app.close());

type Json = Record<string, any>;
async function call(method: "GET" | "POST" | "PUT", url: string, token?: string, body?: unknown) {
  const res = await app.inject({
    method,
    url: `/api/v1${url}`,
    headers: token ? { authorization: `Bearer ${token}` } : {},
    ...(body !== undefined ? { payload: body as Json } : {}),
  });
  return { status: res.statusCode, body: res.json() as Json };
}

async function upload(token: string, fields: Record<string, string>, url = "/api/v1/partner/documents") {
  const boundary = "----primecabs-test";
  const parts = Object.entries(fields).map(([k, v]) => `--${boundary}\r\ncontent-disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`);
  const payload = Buffer.concat([
    Buffer.from(parts.join("")),
    Buffer.from(`--${boundary}\r\ncontent-disposition: form-data; name="file"; filename="doc.png"\r\ncontent-type: image/png\r\n\r\n`),
    PNG,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  const res = await app.inject({
    method: "POST",
    url,
    headers: { authorization: `Bearer ${token}`, "content-type": `multipart/form-data; boundary=${boundary}` },
    payload,
  });
  return { status: res.statusCode, body: res.json() as Json };
}

// Admin and partner sign-ins are rate limited per minute, so tokens are reused.
const tokens = new Map<string, string>();
async function admin(email: string) {
  if (!tokens.has(email)) tokens.set(email, (await call("POST", "/auth/admin/login", undefined, { email, password: PASSWORD })).body.token);
  return tokens.get(email)!;
}

async function verifyPhone(phone: string) {
  const req = await call("POST", "/partner/auth/otp/request", undefined, { phone });
  expect(req.status).toBe(200);
  const ver = await call("POST", "/partner/auth/otp/verify", undefined, { phone, otp: req.body.devCode });
  expect(ver.status).toBe(200);
  return ver.body as Json;
}

/** Signs up, gets approved at `percent`, and returns the partner's token. */
async function approvedPartner(phone: string, email: string, percent = 15) {
  const v = await verifyPhone(phone);
  expect(v.registered).toBe(false);
  const reg = await call("POST", "/partner/auth/register", v.token, {
    businessName: `Fleet ${phone.slice(-2)}`,
    contactName: "Owner Name",
    email,
    password: "fleet-password-1",
    spokeCityId: b.seoni.id,
    address: "Station Road, Seoni",
  });
  expect(reg.status).toBe(201);
  const s = await admin("super@test.local");
  expect((await call("POST", `/admin/partners/${reg.body.id}/approve`, s, {})).status).toBe(200);
  expect((await call("PUT", `/admin/partners/${reg.body.id}/commission`, s, { percent })).status).toBe(200);
  // The phone-verified token works once approved, like one from signing in.
  return { token: v.token as string, id: reg.body.id as string };
}

/** A fleet driver with an approved car, approved by the admin. */
async function fleetDriverWithCar(token: string, phone: string, reg: string) {
  const d = await call("POST", "/partner/drivers", token, { phone, name: "Fleet Driver" });
  expect(d.status).toBe(201);
  const car = await call("POST", "/partner/vehicles", token, {
    driverId: d.body.id, vehicleTypeId: b.ertiga.id, registrationNo: reg, make: "Maruti", model: "Ertiga", year: 2023, colour: "White", plateType: "YELLOW",
  });
  expect(car.status).toBe(201);
  expect((await upload(token, { driverId: d.body.id, documentTypeId: docs.licence })).status).toBe(201);
  expect((await upload(token, { vehicleId: car.body.id, documentTypeId: docs.rc })).status).toBe(201);
  const sub = await call("POST", `/partner/drivers/${d.body.id}/submit`, token);
  expect(sub.status).toBe(200);
  expect(sub.body.status).toBe("PENDING");
  // The admin approves through the usual driver review.
  await prisma.document.updateMany({ where: { driverId: d.body.id }, data: { status: "APPROVED" } });
  await prisma.vehicle.update({ where: { id: car.body.id }, data: { status: "APPROVED" } });
  const s = await admin("super@test.local");
  expect((await call("POST", `/admin/drivers/${d.body.id}/approve`, s, {})).status).toBe(200);
  return { driverId: d.body.id as string, vehicleId: car.body.id as string };
}

const tomorrow = () => new Date(Date.now() + 30 * 3_600_000).toISOString();

describe("spoke partners", () => {
  it("signs up with a phone code, waits for approval, then signs in with email and password", async () => {
    const v = await verifyPhone("9100000001");
    const reg = await call("POST", "/partner/auth/register", v.token, {
      businessName: "Seoni Travels", contactName: "Owner Name", email: "owner@seoni.test", password: "fleet-password-1", spokeCityId: b.seoni.id, address: "Station Road, Seoni",
    });
    expect(reg.status).toBe(201);
    expect(reg.body).toMatchObject({ status: "PENDING", commissionPercent: 10 });
    // A hub city isn't a spoke.
    const v2 = await verifyPhone("9100000002");
    const hub = await call("POST", "/partner/auth/register", v2.token, {
      businessName: "Hub Cabs", contactName: "Owner Name", email: "x@hub.test", password: "fleet-password-1", spokeCityId: b.nagpur.id, address: "Station Road, Nagpur",
    });
    expect(hub.body.error.code).toBe("NOT_A_SPOKE");

    const login = await call("POST", "/partner/auth/login", undefined, { email: "owner@seoni.test", password: "fleet-password-1" });
    expect(login.status).toBe(200);
    expect(login.body.partner.status).toBe("PENDING");
    // Pending partners see only their profile.
    expect((await call("GET", "/partner/me", login.body.token)).status).toBe(200);
    expect((await call("GET", "/partner/drivers", login.body.token)).body.error.code).toBe("PARTNER_NOT_APPROVED");

    // 5 wrong passwords lock the account.
    for (let i = 0; i < 5; i++) expect((await call("POST", "/partner/auth/login", undefined, { email: "owner@seoni.test", password: "wrong-password" })).status).toBe(401);
    expect((await call("POST", "/partner/auth/login", undefined, { email: "owner@seoni.test", password: "fleet-password-1" })).body.error.code).toBe("ACCOUNT_LOCKED");
  });

  it("runs a fleet: fleet fares, rides, the partner's commission, and driver access to publishing", async () => {
    const p = await approvedPartner("9100000011", "fleet1@test.local", 15);
    const { driverId, vehicleId } = await fleetDriverWithCar(p.token, "9100000012", "MP22AB1001");

    // No fleet fare yet: publishing is refused.
    const early = await call("POST", "/partner/rides", p.token, { driverId, vehicleId, routeId: b.back.id, departureAt: tomorrow(), totalSeats: 6 });
    expect(early.body.error.code).toBe("NO_FLEET_FARE");
    // Fares only on routes to or from the partner's town.
    expect((await call("PUT", "/partner/fares", p.token, { items: [{ routeId: b.route.id, vehicleTypeId: b.ertiga.id, seatFare: 50_000 }] })).status).toBe(200);
    const fares = await call("PUT", "/partner/fares", p.token, { items: [{ routeId: b.back.id, vehicleTypeId: b.ertiga.id, seatFare: 50_000 }] });
    expect(fares.body.routes.find((r: Json) => r.id === b.back.id).fares[0]).toMatchObject({ seatFare: 50_000, range: { min: 40_000, max: 70_000 } });

    const ride = await call("POST", "/partner/rides", p.token, { driverId, vehicleId, routeId: b.back.id, departureAt: tomorrow(), totalSeats: 6 });
    expect(ride.status).toBe(201);
    expect(ride.body.ride).toMatchObject({ status: "OPEN", seatFare: 50_000 }); // inside the range: live at once

    // The fleet driver signs in through "Spoke partner driver" only.
    expect((await call("POST", "/auth/otp/request", undefined, { phone: "9100000012", app: "driver", fleet: false })).body.error.code).toBe("USE_FLEET_SIGN_IN");
    expect((await call("POST", "/auth/otp/request", undefined, { phone: "9100000099", app: "driver", fleet: true })).body.error.code).toBe("NOT_IN_FLEET");
    const otp = await call("POST", "/auth/otp/request", undefined, { phone: "9100000012", app: "driver", fleet: true });
    const dTok = (await call("POST", "/auth/otp/verify", undefined, { phone: "9100000012", otp: otp.body.devCode, app: "driver" })).body.token as string;
    const me = await call("GET", "/driver/me", dTok);
    expect(me.body.fleet).toMatchObject({ partnerName: "Fleet 11", canPublishRides: false });
    // Without access the driver can't publish; the owner manages cars and pay.
    const later = new Date(Date.now() + 60 * 3_600_000).toISOString();
    expect((await call("POST", "/driver/rides", dTok, { vehicleId, routeId: b.back.id, departureAt: later, totalSeats: 6, seatFare: 90_000 })).body.error.code).toBe("FLEET_NO_PUBLISH");
    expect((await call("PUT", "/driver/me", dTok, { upiId: "me@upi" })).body.error.code).toBe("FLEET_MANAGED");
    // The publish screen shows the owner's fare, fixed.
    const refFare = await call("GET", `/driver/reference-fare?routeId=${b.back.id}&vehicleId=${vehicleId}&seatFare=90000`, dTok);
    expect(refFare.body).toMatchObject({ fleetSeatFare: 50_000, perSeat: { customerPays: 50_000 } });
    // With access, the driver publishes at the owner's fare, whatever they type.
    expect((await call("PUT", `/partner/drivers/${driverId}`, p.token, { canPublishRides: true })).body.canPublishRides).toBe(true);
    const own = await call("POST", "/driver/rides", dTok, { vehicleId, routeId: b.back.id, departureAt: later, totalSeats: 6, seatFare: 90_000 });
    expect(own.status).toBe(201);
    expect(own.body.ride.seatFare).toBe(50_000);
    // The driver uploads their own papers, never the car's.
    expect((await upload(dTok, { documentTypeId: docs.rc, vehicleId }, "/api/v1/driver/documents")).body.error.code).toBe("FLEET_MANAGED");
    expect((await upload(dTok, { documentTypeId: docs.licence }, "/api/v1/driver/documents")).status).toBe(201);

    // A booking on a fleet ride: PrimeCabs keeps 15% of the fare after GST, the rest is the partner's.
    await prisma.booking.create({
      data: {
        code: "PC-TEST-0001", customerId: (await prisma.user.create({ data: { phone: "+917000000123", role: "CUSTOMER", name: "C" } })).id, rideId: ride.body.ride.id, seats: 1,
        status: "COMPLETED", holdExpiresAt: new Date(), seatFare: 50_000, seatsAmount: 50_000, pickupExtra: 0, dropExtra: 0, total: 50_000, gstMode: "INCLUDED", gstRateBp: 500, gstAmount: 2_381, netAmount: 47_619,
        commissionModel: "PARTNER", commissionRateBp: 1500, commissionAmount: 7_143, driverEarning: 40_476,
      },
    });
    const earnings = await call("GET", "/partner/earnings", p.token);
    expect(earnings.body).toMatchObject({ commissionPercent: 15, earned: 40_476, balance: 40_476 });

    // Payouts: accountants only, never more than the balance.
    const s = await admin("super@test.local");
    const acc = await admin("money@test.local");
    expect((await call("POST", `/admin/partners/${p.id}/payouts`, acc, { amount: 50_000, reference: "UTR123", paidAt: new Date().toISOString() })).body.error.code).toBe("MORE_THAN_BALANCE");
    expect((await call("POST", `/admin/partners/${p.id}/payouts`, acc, { amount: 40_000, reference: "UTR123", paidAt: new Date().toISOString() })).status).toBe(201);
    expect((await call("GET", "/partner/earnings", p.token)).body).toMatchObject({ paidOut: 40_000, balance: 476 });
    expect((await call("GET", `/admin/partners/${p.id}`, s)).body.drivers).toHaveLength(1);
  });

  it("charges the partner's % on bookings of fleet rides", async () => {
    const p = await approvedPartner("9100000021", "fleet2@test.local", 20);
    const { driverId, vehicleId } = await fleetDriverWithCar(p.token, "9100000022", "MP22AB1002");
    await call("PUT", "/partner/fares", p.token, { items: [{ routeId: b.back.id, vehicleTypeId: b.ertiga.id, seatFare: 60_000 }] });
    const ride = (await call("POST", "/partner/rides", p.token, { driverId, vehicleId, routeId: b.back.id, departureAt: tomorrow(), totalSeats: 6 })).body.ride;

    // A walk-in customer, booked and paid by the partner.
    const body = { rideId: ride.id, seats: 2, pickup: { pointId: b.busStand.id }, drop: { pointId: b.station.id }, passengers: passengers(2), customer: { phone: "9200000001", name: "Walk In" } };
    const booking = await call("POST", "/partner/book/seats", p.token, body);
    expect(booking.status).toBe(201);
    const row = await prisma.booking.findUniqueOrThrow({ where: { id: booking.body.id } });
    expect(row).toMatchObject({ commissionModel: "PARTNER", commissionRateBp: 2000, bookedByPartnerId: p.id });
    expect(row.commissionAmount).toBe(Math.round(row.netAmount * 0.2));
    const order = await call("POST", `/partner/book/seats/${row.id}/pay`, p.token);
    const paid = await call("POST", `/partner/book/seats/${row.id}/fake-checkout`, p.token, { orderId: order.body.orderId });
    expect((await call("POST", `/partner/book/seats/${row.id}/verify-payment`, p.token, paid.body)).status).toBe(200);
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: row.id } })).status).toBe("CONFIRMED");
    // The customer's account exists for that phone, and the booking is listed for the partner.
    expect(await prisma.user.findUnique({ where: { phone: "+919200000001" } })).toMatchObject({ role: "CUSTOMER", name: "Walk In" });
    const list = await call("GET", "/partner/bookings", p.token);
    expect(list.body[0]).toMatchObject({ madeByYou: true, onYourFleet: true, earning: row.driverEarning });
  });

  it("keeps each partner to their own fleet", async () => {
    const a = await approvedPartner("9100000031", "fleet3@test.local");
    const other = await approvedPartner("9100000032", "fleet4@test.local");
    const { driverId, vehicleId } = await fleetDriverWithCar(a.token, "9100000033", "MP22AB1003");
    expect((await call("GET", `/partner/drivers/${driverId}`, other.token)).status).toBe(404);
    expect((await call("PUT", `/partner/drivers/${driverId}`, other.token, { canPublishRides: true })).status).toBe(404);
    expect((await call("POST", `/partner/vehicles/${vehicleId}/assign`, other.token, { driverId })).status).toBe(404);
    expect((await call("POST", "/partner/drivers", other.token, { phone: "9100000033", name: "Poached" })).body.error.code).toBe("IN_OTHER_FLEET");
    expect((await call("GET", "/partner/drivers", other.token)).body).toHaveLength(0);
  });
});
