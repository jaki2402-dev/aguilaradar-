import { describe, it, expect } from "vitest";
import { classify } from "../scripts/derivatives.mjs";
describe("derivatives.classify", () => {
  it("squeeze : funding négatif + hausse + OI qui baisse", () => {
    const v = classify({ price: 100, change24h: 6, funding_pct: -0.01, oi_usd: 95 }, { oi_usd: 100 });
    expect(v.code).toBe("squeeze");
  });
  it("squeeze par liquidations de vendeurs dominantes + hausse", () => {
    expect(classify({ price: 1, change24h: 4, liq_short_usd: 9e6, liq_long_usd: 1e6 }, null).code).toBe("squeeze");
  });
  it("longs liquidés", () => {
    expect(classify({ price: 1, change24h: -5, funding_pct: 0.05, liq_long_usd: 8e6, liq_short_usd: 1e6 }, null).code).toBe("long_flush");
  });
  it("vendeurs nombreux, calme, indisponible", () => {
    expect(classify({ price: 1, change24h: 0, funding_pct: -0.03 }, null).code).toBe("crowded_short");
    expect(classify({ price: 1, change24h: 1, funding_pct: 0.005 }, null).code).toBe("calme");
    expect(classify({}, null).code).toBe("na");
  });
});
