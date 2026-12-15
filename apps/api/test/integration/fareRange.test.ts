// Admin sets a fare range per route and car type: a driver's fare inside it goes live without review.
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../../src/app.js";
import { prisma } from "../../src/db.js";
import { withinRange } from "../../src/services/rides.js";
import { makeDriver, resetDb, seedBasics, type Basics } from "./helpers.js";

let app: FastifyInstance;
let b: Basics;

beforeAll(async () => {
  await resetDb();
  b = await seedBasics();
  app = await buildApp();
  await prisma.routeFare.create({ data: { routeId: b.route.id, vehicleTypeId: b.ertiga.id, referenceSeatFare: 50_000, minSeatFare: 45_000, maxSeatFare: 55_000 } });
});
afterAll(() => app.close());

async function publish(seatFare: number, hoursAhead: number) {
  const d = await makeDriver(b);
  const token = app.jwt.sign({ sub: d.user.id, kind: "driver" });
  const departureAt = new Date(Date.now() + hoursAhead * 3_600_000).toISOString();
  const res = await app.inject({
    method: "POST",
    url: "/api/v1/driver/rides",
    headers: { authorization: `Bearer ${token}` },
    payload: { vehicleId: d.vehicle.id, routeId: b.route.id, departureAt, totalSeats: 4, seatFare },
  });
  return { res, token };
}

describe("fare range", () => {
  it("counts both ends of the range, and no range means review", () => {
    const r = { min: 45_000, max: 55_000 };
    expect(withinRange(45_000, r)).toBe(true);
    expect(withinRange(55_000, r)).toBe(true);
    expect(withinRange(55_100, r)).toBe(false);
    expect(withinRange(50_000, null)).toBe(false);
  });

  it("puts a ride priced inside the range live straight away", async () => {
    const { res } = await publish(52_000, 5);
    expect(res.statusCode).toBe(201);
    expect(res.json().ride).toMatchObject({ status: "OPEN", seatFare: 52_000 });
    const fa = await prisma.fareApproval.findFirstOrThrow({ where: { rideId: res.json().ride.id } });
    expect(fa).toMatchObject({ decision: "APPROVED", approvedFare: 52_000, decidedById: null });
  });

  it("sends a ride priced outside the range for approval", async () => {
    const { res } = await publish(60_000, 9);
    expect(res.json().ride).toMatchObject({ status: "PENDING_APPROVAL", seatFare: null });
  });

  it("sends a fare change outside the range back for approval, and one inside it straight live", async () => {
    const { res, token } = await publish(50_000, 13);
    const rideId = res.json().ride.id;
    const edit = (seatFare: number) =>
      app.inject({ method: "PUT", url: `/api/v1/driver/rides/${rideId}`, headers: { authorization: `Bearer ${token}` }, payload: { seatFare } });
    expect((await edit(58_000)).json()).toMatchObject({ status: "PENDING_APPROVAL", seatFare: null });
    expect((await edit(47_000)).json()).toMatchObject({ status: "OPEN", seatFare: 47_000 });
  });
});
