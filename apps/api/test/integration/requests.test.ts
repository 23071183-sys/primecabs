// Phase 2 trip requests: pay the advance, city-scoped driver feed, first accept wins, codes, expiry and refunds.
import { beforeEach, describe, expect, it } from "vitest";
import { fakeCheckoutSuccess, fakeWebhookSignature } from "../../src/adapters/payments.js";
import { prisma } from "../../src/db.js";
import { handleWebhook } from "../../src/services/payments.js";
import {
  acceptTripRequest,
  cancelTripRequest,
  completeTripRequest,
  createRequestPaymentOrder,
  createTripRequest,
  oneWayFares,
  expireTripRequests,
  listOpenRequestsForDriver,
  startTripRequest,
  verifyRequestPayment,
  type RequestInput,
} from "../../src/services/tripRequests.js";
import { makeCustomer, makeDriver, resetDb, seedBasics, type Basics } from "./helpers.js";

let b: Basics;
beforeEach(async () => {
  await resetDb();
  b = await seedBasics();
  // One-way Drop fares: the middle of the route's seat fare range × (seats + 1).
  await prisma.routeFare.create({ data: { routeId: b.route.id, vehicleTypeId: b.ertiga.id, referenceSeatFare: 45_000, minSeatFare: 40_000, maxSeatFare: 50_000 } });
  await prisma.routeFare.create({ data: { routeId: b.route.id, vehicleTypeId: b.sedan.id, referenceSeatFare: 40_000, minSeatFare: 35_000, maxSeatFare: 45_000 } });
  // The test cars are Ertigas; give them a request rate.
  await prisma.setting.create({
    data: {
      key: "requestRates",
      value: [
        { vehicleTypeCode: "ERTIGA_7S", perKm: 1_400, rentalMinKmPerDay: 250, driverAllowancePerDay: 30_000 },
        { vehicleTypeCode: "SEDAN", perKm: 1_200, rentalMinKmPerDay: 250, driverAllowancePerDay: 30_000 },
      ],
    },
  });
});

const tomorrow = () => new Date(Date.now() + 26 * 3_600_000);

const carDrop = (over: Partial<Extract<RequestInput, { type: "FULL_CAR" }>> = {}): RequestInput => ({
  type: "FULL_CAR",
  fromCityId: b.nagpur.id,
  toCityId: b.seoni.id,
  vehicleTypeId: b.ertiga.id,
  departureAt: tomorrow(),
  travellers: 3,
  pickupAddress: "12 Civil Lines, Nagpur",
  ...over,
});

async function driverIn(cityId: string) {
  const d = await makeDriver(b);
  await prisma.driver.update({ where: { id: d.driver.id }, data: { homeCityId: cityId } });
  return d;
}

/** Creates a request and pays its advance through the app verify path. */
async function paidRequest(input: RequestInput = carDrop()) {
  const c = await makeCustomer();
  const req = await createTripRequest(c.id, input);
  const order = await createRequestPaymentOrder(req.id, c.id);
  const pay = fakeCheckoutSuccess(order.orderId);
  const r = await verifyRequestPayment(c.id, { requestId: req.id, ...pay });
  expect(r.outcome).toBe("OPENED");
  return { c, req, order };
}

describe("creating and paying", () => {
  it("lists the One-way Drop price per car type on a route", async () => {
    expect(await oneWayFares({ fromCityId: b.nagpur.id, toCityId: b.seoni.id })).toMatchObject([
      { vehicleTypeId: b.sedan.id, total: 40_000 * 5 }, // ₹400 × (4 seats + 1)
      { vehicleTypeId: b.ertiga.id, total: 45_000 * 7 }, // ₹450 × (6 seats + 1)
    ]);
    expect(await oneWayFares({ fromCityId: b.seoni.id, toCityId: b.nagpur.id })).toEqual([]); // no fares set on the way back
  });

  it("prices a One-way Drop from the route fare range and opens it once the advance is paid", async () => {
    const c = await makeCustomer();
    const req = await createTripRequest(c.id, carDrop());
    expect(req.status).toBe("AWAITING_PAYMENT");
    expect(req.code).toMatch(/^RQ-\d{6}-1001$/);
    expect(req.price.total).toBe(45_000 * 7); // Ertiga, 6 seats: ₹450 (middle of ₹400–₹500) × 7
    expect(req.price.advanceAmount).toBe(63_000); // 20% of ₹3,150
    expect(req.startCode).toBeNull(); // codes are shown only once a driver accepts

    const order = await createRequestPaymentOrder(req.id, c.id);
    expect(order.amount).toBe(req.price.advanceAmount);
    const pay = fakeCheckoutSuccess(order.orderId);
    const body = JSON.stringify({ event: "payment.captured", payload: { payment: { entity: { id: pay.razorpayPaymentId, order_id: order.orderId } } } });
    const [app, hook] = await Promise.all([verifyRequestPayment(c.id, { requestId: req.id, ...pay }), handleWebhook(body, fakeWebhookSignature(body))]);
    expect([app.outcome, (hook as { outcome: string }).outcome].sort()).toEqual(["ALREADY_PAID", "OPENED"]);

    const row = await prisma.tripRequest.findUniqueOrThrow({ where: { id: req.id } });
    expect(row.status).toBe("OPEN");
    expect(row.expiresAt!.getTime()).toBeGreaterThan(Date.now());
  });

  it("refuses pickups too soon, unknown car types and too many travellers", async () => {
    const c = await makeCustomer();
    await expect(createTripRequest(c.id, carDrop({ departureAt: new Date(Date.now() + 60 * 60_000) }))).rejects.toMatchObject({ code: "TOO_SOON" });
    const suv = await prisma.vehicleType.create({ data: { code: "SUV", name: "SUV", passengerSeats: 6 } });
    await expect(createTripRequest(c.id, carDrop({ vehicleTypeId: suv.id }))).rejects.toMatchObject({ code: "CAR_TYPE_NOT_OFFERED" });
    await expect(createTripRequest(c.id, carDrop({ vehicleTypeId: b.sedan.id, travellers: 5 }))).rejects.toMatchObject({ code: "TOO_MANY_TRAVELLERS" });
  });
});

describe("driver feed and accepting", () => {
  it("One-way Drop goes to drivers in both cities; Rental only to the start city", async () => {
    const ngp = await driverIn(b.nagpur.id);
    const seo = await driverIn(b.seoni.id);
    const indore = await prisma.city.create({ data: { name: "Indore", state: "Madhya Pradesh", type: "HUB" } });
    const ind = await driverIn(indore.id);

    const drop = await paidRequest();
    const rental = await paidRequest({
      type: "RENTAL",
      fromCityId: b.nagpur.id,
      destination: "Ujjain",
      vehicleTypeId: b.ertiga.id,
      departureAt: tomorrow(),
      days: 4,
      travellers: 4,
      pickupAddress: "Sitabuldi, Nagpur",
    });
    expect(rental.req.price.total).toBe(4 * 250 * 1_400 + 4 * 30_000);

    const ids = async (userId: string) => (await listOpenRequestsForDriver(userId)).items.map((i) => i.id).sort();
    expect(await ids(ngp.user.id)).toEqual([drop.req.id, rental.req.id].sort());
    expect(await ids(seo.user.id)).toEqual([drop.req.id]);
    expect(await ids(ind.user.id)).toEqual([]);

    const item = (await listOpenRequestsForDriver(ngp.user.id)).items.find((i) => i.id === drop.req.id)!;
    expect(item.customer).toBeNull(); // no customer details before accepting
    expect(item.pickupAddress).toBeNull();
    expect(item.collectFromCustomer).toBe(drop.req.price.balanceAmount);
  });

  it("drivers without a car of the requested type don't see it", async () => {
    const ngp = await driverIn(b.nagpur.id);
    await paidRequest(carDrop({ vehicleTypeId: b.sedan.id }));
    expect((await listOpenRequestsForDriver(ngp.user.id)).items).toHaveLength(0);
  });

  it("first accept wins when two drivers accept at once", async () => {
    const d1 = await driverIn(b.nagpur.id);
    const d2 = await driverIn(b.seoni.id);
    const { c, req } = await paidRequest();
    const results = await Promise.allSettled([
      acceptTripRequest(d1.user.id, req.id, d1.vehicle.id),
      acceptTripRequest(d2.user.id, req.id, d2.vehicle.id),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const lost = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(lost.reason).toMatchObject({ code: "REQUEST_TAKEN" });

    const row = await prisma.tripRequest.findUniqueOrThrow({ where: { id: req.id } });
    expect(row.status).toBe("ACCEPTED");
    expect(row.commissionAmount! + row.driverEarning!).toBe(row.netAmount);
    expect(await prisma.auditLog.count({ where: { action: "request.accepted", entityId: req.id } })).toBe(1);

    const { getCustomerRequest } = await import("../../src/services/tripRequests.js");
    const view = await getCustomerRequest(req.id, c.id);
    expect(view.driver?.registrationNo).toBeTruthy();
    expect(view.startCode).toMatch(/^\d{4}$/);
  });

  it("a driver can't accept two trips at the same time", async () => {
    const d = await driverIn(b.nagpur.id);
    const first = await paidRequest();
    const second = await paidRequest();
    await acceptTripRequest(d.user.id, first.req.id, d.vehicle.id);
    await expect(acceptTripRequest(d.user.id, second.req.id, d.vehicle.id)).rejects.toMatchObject({ code: "DRIVER_BUSY" });
  });

  it("start and end codes move the trip to completed", async () => {
    const d = await driverIn(b.nagpur.id);
    const { req } = await paidRequest();
    await acceptTripRequest(d.user.id, req.id, d.vehicle.id);
    await prisma.tripRequest.update({ where: { id: req.id }, data: { departureAt: new Date(Date.now() + 30 * 60_000) } });
    const row = await prisma.tripRequest.findUniqueOrThrow({ where: { id: req.id } });
    const wrong = row.startCode === "0000" ? "1111" : "0000";
    await expect(startTripRequest(d.user.id, req.id, wrong)).rejects.toMatchObject({ code: "WRONG_CODE" });
    expect((await startTripRequest(d.user.id, req.id, row.startCode)).status).toBe("STARTED");
    expect((await completeTripRequest(d.user.id, req.id, row.endCode)).status).toBe("COMPLETED");
  });
});

describe("shared seats", () => {
  it("accepting publishes a ride with the rest of the seats; cancelling gives them back", async () => {
    await prisma.routeFare.deleteMany({ where: { vehicleTypeId: b.sedan.id } }); // seats sell at the Ertiga fare, ₹450
    const d = await driverIn(b.nagpur.id);
    const { c, req } = await paidRequest({
      type: "SHARED_SEATS",
      fromCityId: b.nagpur.id,
      toCityId: b.seoni.id,
      departureAt: tomorrow(),
      seats: 2,
      pickupAddress: "Railway Station, Nagpur",
    });
    expect(req.price.total).toBe(90_000);
    expect(req.price.balanceAmount).toBe(0);

    const accepted = await acceptTripRequest(d.user.id, req.id, d.vehicle.id);
    const ride = await prisma.ride.findUniqueOrThrow({ where: { id: accepted.rideId! } });
    expect(ride).toMatchObject({ totalSeats: 6, availableSeats: 4, seatFare: 45_000, status: "OPEN" });

    // 26 h before pickup: the 24 h tier gives everything back.
    const r = await cancelTripRequest(req.id, { type: "CUSTOMER", id: c.id }, { reason: "Plans changed" });
    expect(r.refundPercent).toBe(100);
    expect((await prisma.ride.findUniqueOrThrow({ where: { id: ride.id } })).availableSeats).toBe(6);
  });
});

describe("cancelling and expiry", () => {
  it("customer cancels after accept: refund tiers apply to the advance", async () => {
    const d = await driverIn(b.nagpur.id);
    const { c, req } = await paidRequest();
    await acceptTripRequest(d.user.id, req.id, d.vehicle.id);
    await prisma.tripRequest.update({ where: { id: req.id }, data: { departureAt: new Date(Date.now() + 13 * 3_600_000) } });
    const r = await cancelTripRequest(req.id, { type: "CUSTOMER", id: c.id }, { reason: "Not needed" });
    expect(r.refundPercent).toBe(75);
    expect(r.refundAmount).toBe(Math.floor((req.price.advanceAmount * 75) / 100 / 100) * 100);
    expect(r.refund?.status).toBe("PROCESSED");
  });

  it("driver backs out: customer gets the whole advance back", async () => {
    const d = await driverIn(b.nagpur.id);
    const { req } = await paidRequest();
    await acceptTripRequest(d.user.id, req.id, d.vehicle.id);
    await prisma.tripRequest.update({ where: { id: req.id }, data: { departureAt: new Date(Date.now() + 5 * 3_600_000) } });
    const r = await cancelTripRequest(req.id, { type: "DRIVER", id: d.user.id }, { reason: "Car broke down" });
    expect(r.refundPercent).toBe(100);
    expect(r.refundAmount).toBe(req.price.advanceAmount);
  });

  it("no driver in time: the request expires and the advance is refunded in full", async () => {
    const { req } = await paidRequest();
    await prisma.tripRequest.update({ where: { id: req.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect(await expireTripRequests()).toBe(1);
    const row = await prisma.tripRequest.findUniqueOrThrow({ where: { id: req.id }, include: { refunds: true } });
    expect(row.status).toBe("EXPIRED");
    expect(row.refunds).toHaveLength(1);
    expect(row.refunds[0]).toMatchObject({ amount: req.price.advanceAmount, percent: 100, status: "PROCESSED" });
    expect(await expireTripRequests()).toBe(0); // runs once
  });

  it("unpaid requests lapse without a refund; money arriving later is sent back", async () => {
    const c = await makeCustomer();
    const req = await createTripRequest(c.id, carDrop());
    const order = await createRequestPaymentOrder(req.id, c.id);
    await prisma.tripRequest.update({ where: { id: req.id }, data: { paymentDueAt: new Date(Date.now() - 1000) } });
    expect(await expireTripRequests()).toBe(1);
    expect(await prisma.refund.count()).toBe(0);

    const pay = fakeCheckoutSuccess(order.orderId);
    const late = await verifyRequestPayment(c.id, { requestId: req.id, ...pay });
    expect(late.outcome).toBe("REFUNDED_TOO_LATE");
    const refund = await prisma.refund.findFirstOrThrow({ where: { tripRequestId: req.id } });
    expect(refund).toMatchObject({ amount: req.price.advanceAmount, percent: 100 });
  });

  it("a payment or refund can't belong to both a booking and a request", async () => {
    await expect(
      prisma.$executeRaw`INSERT INTO "payments" ("id", "provider", "providerOrderId", "amount", "updatedAt") VALUES ('x', 'FAKE', 'order_x', 100, now())`,
    ).rejects.toThrow(/payments_one_parent/);
  });
});
