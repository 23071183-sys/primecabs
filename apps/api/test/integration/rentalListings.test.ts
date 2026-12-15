// Drivers list their car (with themselves driving) for rental at their own daily price; customers
// find cars free on their dates and book one directly. Paying confirms it with that driver.
import { beforeEach, describe, expect, it } from "vitest";
import { fakeCheckoutSuccess } from "../../src/adapters/payments.js";
import { prisma } from "../../src/db.js";
import { adminPauseListing, createListing, searchListings, updateListing } from "../../src/services/rentalListings.js";
import { istYmd } from "../../src/domain/time.js";
import {
  cancelTripRequest,
  createRequestPaymentOrder,
  createTripRequest,
  listDriverRequests,
  verifyRequestPayment,
  type RequestInput,
} from "../../src/services/tripRequests.js";
import { makeCustomer, makeDriver, resetDb, seedBasics, type Basics } from "./helpers.js";

let b: Basics;
beforeEach(async () => {
  await resetDb();
  b = await seedBasics();
});

const inDays = (d: number) => new Date(Date.now() + d * 86_400_000);

/** perKm 1_200 × 250 km = ₹3,000 a day. */
async function host(perKm = 1_200) {
  const d = await makeDriver(b);
  const listing = await createListing(d.user.id, { vehicleId: d.vehicle.id, kmPerDay: 250, extraKmRate: perKm, description: "AC, music", active: true });
  return { d, listing };
}

const rental = (listingId: string, departureAt: Date, days = 2): RequestInput => ({
  type: "RENTAL",
  fromCityId: b.nagpur.id,
  destination: "Pachmarhi",
  vehicleTypeId: b.ertiga.id,
  departureAt,
  days,
  travellers: 4,
  pickupAddress: "12 Civil Lines, Nagpur",
  listingId,
});

async function book(listingId: string, departureAt: Date, days = 2) {
  const c = await makeCustomer();
  const req = await createTripRequest(c.id, rental(listingId, departureAt, days));
  const order = await createRequestPaymentOrder(req.id, c.id);
  const r = await verifyRequestPayment(c.id, { requestId: req.id, ...fakeCheckoutSuccess(order.orderId) });
  return { c, req, outcome: r.outcome };
}

describe("rental listings", () => {
  it("shows a listed car with its price for the days, cheapest first, without the number plate", async () => {
    await host(1_400);
    await host(1_200);
    const cars = await searchListings({ cityId: b.nagpur.id, departureAt: inDays(3), days: 2, travellers: 4 });
    expect(cars.map((c) => c.ratePerDay)).toEqual([300_000, 350_000]);
    expect(cars[0]).toMatchObject({ total: 600_000, includedKm: 500, extraKmRate: 1_200 });
    expect(cars[0]!.vehicle).not.toHaveProperty("registrationNo");
    expect(await searchListings({ cityId: b.nagpur.id, departureAt: inDays(3), days: 2, travellers: 7 })).toHaveLength(0); // Ertiga takes 6
  });

  it("books the car straight to the driver once paid, and hides it for those days", async () => {
    const { d, listing } = await host();
    const { req, outcome } = await book(listing.id, inDays(3));
    expect(outcome).toBe("OPENED");
    const row = await prisma.tripRequest.findUniqueOrThrow({ where: { id: req.id } });
    expect(row).toMatchObject({ status: "ACCEPTED", acceptedDriverId: d.driver.id, acceptedVehicleId: d.vehicle.id, total: 600_000, billableKm: 500 });
    expect(row.driverEarning).toBeGreaterThan(0);
    expect((await listDriverRequests(d.user.id, "upcoming")).map((r) => r.id)).toEqual([req.id]);

    // Taken for days 3–5; free again after.
    expect(await searchListings({ cityId: b.nagpur.id, departureAt: inDays(4), days: 1, travellers: 2 })).toHaveLength(0);
    expect(await searchListings({ cityId: b.nagpur.id, departureAt: inDays(6), days: 1, travellers: 2 })).toHaveLength(1);
    const c2 = await makeCustomer();
    await expect(createTripRequest(c2.id, rental(listing.id, inDays(4), 1))).rejects.toMatchObject({ code: "CAR_NOT_AVAILABLE" });
  });

  it("holds the car while the first customer pays", async () => {
    const { listing } = await host();
    const c1 = await makeCustomer();
    await createTripRequest(c1.id, rental(listing.id, inDays(3)));
    const c2 = await makeCustomer();
    await expect(createTripRequest(c2.id, rental(listing.id, inDays(3)))).rejects.toMatchObject({ code: "CAR_NOT_AVAILABLE" });
  });

  it("frees the car when the customer cancels", async () => {
    const { listing } = await host();
    const { c, req } = await book(listing.id, inDays(5));
    await cancelTripRequest(req.id, { type: "CUSTOMER", id: c.id }, { reason: "Plans changed" });
    expect(await searchListings({ cityId: b.nagpur.id, departureAt: inDays(5), days: 2, travellers: 2 })).toHaveLength(1);
  });

  it("can be paused by the driver or by PrimeCabs", async () => {
    const { d, listing } = await host();
    await updateListing(d.user.id, listing.id, { active: false });
    expect(await searchListings({ cityId: b.nagpur.id, departureAt: inDays(3), days: 1, travellers: 2 })).toHaveLength(0);
    await updateListing(d.user.id, listing.id, { active: true });
    const admin = await prisma.adminUser.create({ data: { email: "a@test.local", name: "A", role: "SUPER_ADMIN", passwordHash: "x" } });
    await adminPauseListing(listing.id, admin.id, true, "Car photos needed", null);
    expect(await searchListings({ cityId: b.nagpur.id, departureAt: inDays(3), days: 1, travellers: 2 })).toHaveLength(0);
    const c = await makeCustomer();
    await expect(createTripRequest(c.id, rental(listing.id, inDays(3)))).rejects.toMatchObject({ code: "CAR_NOT_AVAILABLE" });
  });

  it("works out the day price from the price per km and the minimum km", async () => {
    const { d, listing } = await host();
    expect(listing).toMatchObject({ ratePerDay: 300_000, kmPerDay: 250, extraKmRate: 1_200 });
    expect(await updateListing(d.user.id, listing.id, { kmPerDay: 300 })).toMatchObject({ ratePerDay: 360_000 });
    expect(await updateListing(d.user.id, listing.id, { active: false })).toMatchObject({ ratePerDay: 360_000 });
    await expect(updateListing(d.user.id, listing.id, { kmPerDay: 50, extraKmRate: 900 })).rejects.toMatchObject({ code: "RATE_TOO_LOW" });
  });

  it("shows and books the car only on the driver's hosting dates", async () => {
    const { d, listing } = await host();
    // Hosting days 5 to 7 from now (IST), pickup at 9:00 AM IST.
    const from = istYmd(new Date(), 5), until = istYmd(new Date(), 7);
    expect(await updateListing(d.user.id, listing.id, { availableFrom: from, availableUntil: until })).toMatchObject({ availableFrom: from, availableUntil: until });
    const at = (ymd: string) => new Date(`${ymd}T09:00:00+05:30`);
    const search = (ymd: string, days: number) => searchListings({ cityId: b.nagpur.id, departureAt: at(ymd), days, travellers: 2 });
    expect(await search(from, 3)).toHaveLength(1); // days 5, 6, 7
    expect(await search(from, 4)).toHaveLength(0); // day 8 isn't hosted
    expect(await search(istYmd(new Date(), 4), 2)).toHaveLength(0); // day 4 isn't hosted
    const c = await makeCustomer();
    await expect(createTripRequest(c.id, rental(listing.id, at(until), 2))).rejects.toMatchObject({ code: "CAR_NOT_AVAILABLE" });
    expect((await book(listing.id, at(istYmd(new Date(), 6)), 2)).outcome).toBe("OPENED");

    await expect(updateListing(d.user.id, listing.id, { availableFrom: until, availableUntil: from })).rejects.toMatchObject({ code: "DATES_REVERSED" });
    await expect(updateListing(d.user.id, listing.id, { availableFrom: from, availableUntil: null })).rejects.toMatchObject({ code: "DATES_INCOMPLETE" });
    await expect(updateListing(d.user.id, listing.id, { availableFrom: istYmd(new Date(), -5), availableUntil: istYmd(new Date(), -1) })).rejects.toMatchObject({ code: "DATES_PAST" });
    // Clearing the dates opens it on any date again.
    expect(await updateListing(d.user.id, listing.id, { availableFrom: null, availableUntil: null })).toMatchObject({ availableFrom: null, availableUntil: null });
  });

  it("allows one listing per car, for the driver's own approved car", async () => {
    const { d } = await host();
    await expect(createListing(d.user.id, { vehicleId: d.vehicle.id, kmPerDay: 250, extraKmRate: 1_200, active: true })).rejects.toMatchObject({ code: "ALREADY_LISTED" });
    const other = await makeDriver(b);
    await expect(createListing(other.user.id, { vehicleId: d.vehicle.id, kmPerDay: 250, extraKmRate: 1_200, active: true })).rejects.toMatchObject({ status: 404 });
  });
});
