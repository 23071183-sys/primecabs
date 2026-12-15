// Customer and driver can message each other on a rental, and only on a rental.
import { beforeEach, describe, expect, it } from "vitest";
import { fakeCheckoutSuccess } from "../../src/adapters/payments.js";
import { prisma } from "../../src/db.js";
import { listMessages, sendMessage, unreadMessages } from "../../src/services/messages.js";
import { createListing } from "../../src/services/rentalListings.js";
import { createRequestPaymentOrder, createTripRequest, getCustomerRequest, getDriverRequest, verifyRequestPayment } from "../../src/services/tripRequests.js";
import { makeCustomer, makeDriver, resetDb, seedBasics, type Basics } from "./helpers.js";

let b: Basics;
beforeEach(async () => {
  await resetDb();
  b = await seedBasics();
});

async function rental(pay = true) {
  const d = await makeDriver(b);
  const listing = await createListing(d.user.id, { vehicleId: d.vehicle.id, kmPerDay: 250, extraKmRate: 1_200, active: true });
  const c = await makeCustomer();
  const req = await createTripRequest(c.id, {
    type: "RENTAL",
    fromCityId: b.nagpur.id,
    destination: "Pachmarhi",
    vehicleTypeId: b.ertiga.id,
    departureAt: new Date(Date.now() + 3 * 86_400_000),
    days: 2,
    travellers: 2,
    pickupAddress: "12 Civil Lines, Nagpur",
    listingId: listing.id,
  });
  if (pay) {
    const order = await createRequestPaymentOrder(req.id, c.id);
    await verifyRequestPayment(c.id, { requestId: req.id, ...fakeCheckoutSuccess(order.orderId) });
  }
  return { d, c, req };
}

describe("rental messages", () => {
  it("lets the customer and the driver write to each other, with unread counts", async () => {
    const { d, c, req } = await rental();
    await sendMessage("CUSTOMER", c.id, req.id, "Hi, can you pick me up at 8:30 instead?");
    expect(await unreadMessages("DRIVER", d.user.id, req.id)).toEqual({ count: 1 });
    const driverView = await listMessages("DRIVER", d.user.id, req.id);
    expect(driverView).toMatchObject({ canSend: true, items: [{ mine: false, body: "Hi, can you pick me up at 8:30 instead?" }] });
    expect(await unreadMessages("DRIVER", d.user.id, req.id)).toEqual({ count: 0 });

    await sendMessage("DRIVER", d.user.id, req.id, "Yes, 8:30 is fine.");
    const customerView = await listMessages("CUSTOMER", c.id, req.id);
    expect(customerView.items.map((m) => [m.mine, m.body])).toEqual([
      [true, "Hi, can you pick me up at 8:30 instead?"],
      [false, "Yes, 8:30 is fine."],
    ]);
    expect(customerView.items[0]!.readAt).not.toBeNull(); // the driver has read it
  });

  it("keeps other people out", async () => {
    const { req } = await rental();
    const stranger = await makeCustomer();
    const otherDriver = await makeDriver(b);
    await expect(listMessages("CUSTOMER", stranger.id, req.id)).rejects.toMatchObject({ status: 404 });
    await expect(sendMessage("DRIVER", otherDriver.user.id, req.id, "hello")).rejects.toMatchObject({ status: 404 });
  });

  it("has no chat before the rental is paid", async () => {
    const { c, req } = await rental(false);
    await expect(sendMessage("CUSTOMER", c.id, req.id, "hello")).rejects.toMatchObject({ status: 404 });
  });

  it("stays open for 3 days after the trip, then is read-only", async () => {
    const { c, req } = await rental();
    await prisma.tripRequest.update({ where: { id: req.id }, data: { status: "COMPLETED", completedAt: new Date(Date.now() - 86_400_000) } });
    await sendMessage("CUSTOMER", c.id, req.id, "I left my sunglasses in the car");
    await prisma.tripRequest.update({ where: { id: req.id }, data: { completedAt: new Date(Date.now() - 4 * 86_400_000) } });
    expect((await listMessages("CUSTOMER", c.id, req.id)).canSend).toBe(false);
    await expect(sendMessage("CUSTOMER", c.id, req.id, "hello?")).rejects.toMatchObject({ code: "CHAT_CLOSED" });
  });
});

describe("phone numbers on a listed-car rental", () => {
  it("are shared only once the trip is accepted and paid", async () => {
    const { d, c, req } = await rental(false);
    // Booked but not paid: the driver knows the name, not the phone or address; the customer doesn't get the driver's phone.
    const before = await getDriverRequest(d.user.id, req.id);
    expect(before).toMatchObject({ mine: true, status: "AWAITING_PAYMENT", customer: { phone: null }, pickupAddress: null });
    expect((await getCustomerRequest(req.id, c.id)).driver).toBeNull();

    const order = await createRequestPaymentOrder(req.id, c.id);
    await verifyRequestPayment(c.id, { requestId: req.id, ...fakeCheckoutSuccess(order.orderId) });
    const after = await getDriverRequest(d.user.id, req.id);
    expect(after).toMatchObject({ status: "ACCEPTED", customer: { phone: c.phone }, pickupAddress: "12 Civil Lines, Nagpur" });
    expect((await getCustomerRequest(req.id, c.id)).driver).toMatchObject({ phone: d.user.phone });
  });
});
