import { describe, expect, it } from "vitest";
import { rupees } from "../../src/domain/money.js";
import { defaultSettings } from "../../src/domain/settings.js";
import {
  checkRequestTiming,
  formatRequestCode,
  oneWayExtraSeats,
  oneWaySeatFare,
  priceRequest,
  requestAcceptDeadline,
  requestCityIds,
  requestCommission,
  requestCounterKey,
} from "../../src/domain/tripRequest.js";

const rate = (code: string) => defaultSettings.requestRates.find((r) => r.vehicleTypeCode === code)!;
const gst = defaultSettings.gst;

describe("priceRequest", () => {
  it("One-way Drop: the middle of the seat fare range × (seats + 1), 20% advance", () => {
    // Sedan, 4 seats, route range ₹450–₹550: ₹500 × 5
    const seatFare = oneWaySeatFare({ minSeatFare: rupees(450), maxSeatFare: rupees(550), referenceSeatFare: rupees(480) });
    expect(seatFare).toBe(rupees(500));
    const p = priceRequest({ type: "FULL_CAR", routeKm: 130, seatFare, fareSeats: 4 + oneWayExtraSeats("SEDAN") }, gst, 20);
    expect(p.total).toBe(rupees(2500));
    expect(p.kmAmount).toBe(rupees(2500));
    expect(p.ratePerKm).toBe(0);
    expect(p.billableKm).toBe(130);
    expect(p.allowanceAmount).toBe(0);
    expect(p.advanceAmount).toBe(rupees(500));
    expect(p.balanceAmount).toBe(rupees(2000));
    expect(p.gstAmount + p.netAmount).toBe(p.total); // GST included by default
    expect(p.extraKmRate).toBeNull();
  });

  it("Rental (plan example): 4 days SUV = 1000 km minimum + 4 days allowance", () => {
    const p = priceRequest({ type: "RENTAL", days: 4, rate: rate("SUV") }, gst, 20);
    expect(p.billableKm).toBe(1000);
    expect(p.kmAmount).toBe(rupees(16_000));
    expect(p.allowanceAmount).toBe(rupees(1_600));
    expect(p.total).toBe(rupees(17_600));
    expect(p.advanceAmount).toBe(rupees(3_520));
    expect(p.extraKmRate).toBe(rate("SUV").perKm);
  });

  it("One-way Drop: half a seat extra for a hatchback, one for other cars; no range uses the single fare", () => {
    expect(oneWayExtraSeats("HATCHBACK")).toBe(0.5);
    for (const code of ["SEDAN", "SUV", "ERTIGA_7S", "TEMPO_TRAVELLER"]) expect(oneWayExtraSeats(code)).toBe(1);
    expect(oneWaySeatFare({ minSeatFare: 0, maxSeatFare: 0, referenceSeatFare: rupees(400) })).toBe(rupees(400));
    // Hatchback, 4 seats at ₹400: ₹400 × 4.5
    expect(priceRequest({ type: "FULL_CAR", routeKm: 130, seatFare: rupees(400), fareSeats: 4.5 }, gst, 20).total).toBe(rupees(1800));
  });

  it("rounds to a whole rupee, the advance up, and never above the total", () => {
    const p = priceRequest({ type: "FULL_CAR", routeKm: 130, seatFare: 34_701, fareSeats: 4.5 }, gst, 20); // ₹1,561.545
    expect(p.total).toBe(156_200);
    expect(p.advanceAmount).toBe(31_300); // 20% = ₹312.40 → ₹313
    expect(p.advanceAmount + p.balanceAmount).toBe(p.total);
    const all = priceRequest({ type: "FULL_CAR", routeKm: 130, seatFare: 34_701, fareSeats: 4.5 }, gst, 100);
    expect(all.advanceAmount).toBe(all.total);
    expect(all.balanceAmount).toBe(0);
  });

  it("shared seats: seat fare × seats, all paid online", () => {
    const p = priceRequest({ type: "SHARED_SEATS", routeKm: 130, seatFare: rupees(450), seats: 2 }, gst, 20);
    expect(p.total).toBe(rupees(900));
    expect(p.advanceAmount).toBe(rupees(900));
    expect(p.balanceAmount).toBe(0);
  });

  it("adds GST on top when the mode is ADDED", () => {
    const p = priceRequest({ type: "FULL_CAR", routeKm: 100, seatFare: rupees(240), fareSeats: 5 }, { mode: "ADDED", ratePercent: 5 }, 20);
    expect(p.netAmount).toBe(rupees(1200));
    expect(p.gstAmount).toBe(rupees(60));
    expect(p.total).toBe(rupees(1260));
  });

  it("rejects nonsense input", () => {
    expect(() => priceRequest({ type: "RENTAL", days: 0, rate: rate("SUV") }, gst, 20)).toThrow(RangeError);
    expect(() => priceRequest({ type: "FULL_CAR", routeKm: -5, seatFare: rupees(500), fareSeats: 7 }, gst, 20)).toThrow(RangeError);
    expect(() => priceRequest({ type: "FULL_CAR", routeKm: 130, seatFare: 0, fareSeats: 7 }, gst, 20)).toThrow(RangeError);
  });
});

describe("request rules", () => {
  it("commission depends on the accepting car's plate", () => {
    const yellow = requestCommission(100_000, defaultSettings.commission, "YELLOW");
    const white = requestCommission(100_000, defaultSettings.commission, "WHITE");
    expect(yellow.commissionAmount + yellow.driverEarning).toBe(100_000);
    expect(white.commissionAmount).toBeGreaterThan(yellow.commissionAmount);
  });

  it("timing: needs the lead time plus 15 minutes, within the booking horizon", () => {
    const now = new Date("2026-12-13T06:00:00Z");
    const h = (n: number) => new Date(now.getTime() + n * 3_600_000);
    expect(checkRequestTiming(h(2), now, 120, 30)).toBe("TOO_SOON");
    expect(checkRequestTiming(h(2.5), now, 120, 30)).toBe("OK");
    expect(checkRequestTiming(h(24 * 31), now, 120, 30)).toBe("TOO_FAR_AHEAD");
  });

  it("accept deadline: the accept window, but never closer to pickup than the lead time", () => {
    const paid = new Date("2026-12-13T06:00:00Z");
    expect(requestAcceptDeadline(paid, new Date("2026-12-14T06:00:00Z"), 60, 120).toISOString()).toBe("2026-12-13T07:00:00.000Z");
    expect(requestAcceptDeadline(paid, new Date("2026-12-13T08:30:00Z"), 60, 120).toISOString()).toBe("2026-12-13T06:30:00.000Z");
  });

  it("rentals go to the start city only; one-way trips to both cities", () => {
    expect(requestCityIds("RENTAL", "ngp", "ujn")).toEqual(["ngp"]);
    expect(requestCityIds("FULL_CAR", "ngp", "seo")).toEqual(["ngp", "seo"]);
    expect(requestCityIds("SHARED_SEATS", "ngp", "seo")).toEqual(["ngp", "seo"]);
  });

  it("codes are RQ-YYMMDD-NNNN in IST, counted apart from bookings", () => {
    const at = new Date("2026-12-13T20:00:00Z"); // 14 Dec in IST
    expect(formatRequestCode(at, 1001)).toBe("RQ-261214-1001");
    expect(requestCounterKey(at)).toBe("RQ261214");
  });
});
