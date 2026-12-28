import { describe, it, expect } from "vitest";

describe("liquidité nette (proxy)", () => {
  it("calcule WALCL - TGA - RRP, normalise les unités, refuse l'implausible", async () => {
    const { buildLiquidity } = await import("../scripts/macro-fed.mjs");
    const dates = Array.from({ length: 20 }, (_, i) => new Date(Date.UTC(2026, 0, 7 + 7 * i)).toISOString().slice(0, 10));
    const walcl = dates.map((date, i) => ({ date, value: 6_600_000 + i * 10_000 })); // millions
    const tga = dates.map((date) => ({ date, value: 800_000 })); // millions
    const rrp = dates.map((date) => ({ date, value: 200 })); // milliards
    const l = buildLiquidity(walcl, tga, rrp);
    expect(l.net_liquidity_bn).toBe(6790 - 800 - 200);
    expect(l.trend).toBe("en hausse");
    expect(buildLiquidity(walcl.map((x) => ({ ...x, value: 5 })), tga, rrp)).toBeNull();
  });
});
