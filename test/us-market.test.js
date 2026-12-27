import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { missingSessions, etfFreshness, US_HOLIDAYS } from "../scripts/lib/us-market.mjs";

describe("us-market", () => {
  it("dimanche 27/12 après le 24/12 : rien ne manque (Noël férié + week-end)", () => {
    expect(missingSessions("2026-12-24", new Date("2026-12-27T10:00:00Z"))).toBe(0);
    expect(missingSessions("2026-12-24", new Date("2026-12-28T10:00:00Z"))).toBe(0);
  });
  it("mardi 29/12 sans la séance du 28 : 1 manque", () => {
    expect(missingSessions("2026-12-24", new Date("2026-12-29T10:00:00Z"))).toBe(1);
  });
  it("fraîcheur : maintenant si rien ne manque, date périmée sinon", () => {
    const d = { btc: [{ date: "2026-12-24" }], eth: [{ date: "2026-12-24" }] };
    expect(etfFreshness(d, new Date("2026-12-27T10:00:00Z"))).toBe("2026-12-27T10:00:00.000Z");
    expect(etfFreshness(d, new Date("2026-12-30T10:00:00Z"))).toBe("2026-12-24T00:00:00Z");
  });
  it("le site utilise la même liste de fériés", () => {
    const js = readFileSync(new URL("../js/etf-flows.js", import.meta.url), "utf-8");
    for (const h of US_HOLIDAYS) expect(js).toContain(`"${h}"`);
  });
});
