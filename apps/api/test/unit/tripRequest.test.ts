import { describe, expect, it } from "vitest";
import { rupees } from "../../src/domain/money.js";
import { defaultSettings } from "../../src/domain/settings.js";
import {
  checkRequestTiming,
  formatRequestCode,
  priceRequest,
  requestAcceptDeadline,
  requestCityIds,
  requestCommission,
  requestCounterKey,
} from "../../src/domain/tripRequest.js";

const rate = (code: string) => defaultSettings.requestRates.find((r) => r.vehicleTypeCode === code)!;
const gst = defaultSettings.gst;

describe("priceRequest", () => {
  it("One-way Drop: route km × the car type's rate, 20% advance", () => {
    const p = priceRequest({ type: "FULL_CAR", routeKm: 130, rate: rate("SEDAN") }, gst, 20);
    expect(p.total).toBe(rupees(1560)); // 130 km × ₹12
    expect(p.kmAmount).toBe(rupees(1560));
    expect(p.allowanceAmount).toBe(0);
    expect(p.advanceAmount).toBe(rupees(312));
    expect(p.balanceAmount).toBe(rupees(1248));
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

  it("rounds the advance up to a whole rupee and never above the total", () => {
    const odd = { ...rate("SEDAN"), perKm: 1_201 }; // 130 km → ₹1,561.30
    const p = priceRequest({ type: "FULL_CAR", routeKm: 130, rate: odd }, gst, 20);
    expect(p.total).toBe(156_130);
    expect(p.advanceAmount).toBe(31_300); // 20% = ₹312.26 → ₹313
    expect(p.advanceAmount + p.balanceAmount).toBe(p.total);
    const all = priceRequest({ type: "FULL_CAR", routeKm: 130, rate: odd }, gst, 100);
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
    const p = priceRequest({ type: "FULL_CAR", routeKm: 100, rate: rate("SEDAN") }, { mode: "ADDED", ratePercent: 5 }, 20);
    expect(p.netAmount).toBe(rupees(1200));
    expect(p.gstAmount).toBe(rupees(60));
    expect(p.total).toBe(rupees(1260));
  });

  it("rejects nonsense input", () => {
    expect(() => priceRequest({ type: "RENTAL", days: 0, rate: rate("SUV") }, gst, 20)).toThrow(RangeError);
    expect(() => priceRequest({ type: "FULL_CAR", routeKm: -5, rate: rate("SUV") }, gst, 20)).toThrow(RangeError);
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
