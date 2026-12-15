import { describe, expect, it } from "vitest";
import { AVERAGE_SPEED_KMH, journeyMinutes } from "../../src/domain/route.js";

describe("journeyMinutes", () => {
  it("uses 80 km/h, rounded to the nearest 5 minutes", () => {
    expect(AVERAGE_SPEED_KMH).toBe(80);
    expect(journeyMinutes(130)).toBe(100); // 97.5 min -> 1h 40m
    expect(journeyMinutes(125)).toBe(95); // 93.75 min -> 1h 35m
    expect(journeyMinutes(80)).toBe(60);
  });

  it("is at least 10 minutes", () => {
    expect(journeyMinutes(1)).toBe(10);
  });
});

describe("Google Maps duration", () => {
  it("reads Google's seconds and rounds like the rest", async () => {
    const { parseGoogleDuration } = await import("../../src/adapters/maps.js");
    const { roundJourney } = await import("../../src/domain/route.js");
    expect(parseGoogleDuration("5880s")).toBe(98);
    expect(parseGoogleDuration("bad")).toBeNull();
    expect(roundJourney(98)).toBe(100);
    expect(roundJourney(3)).toBe(10);
  });
});
