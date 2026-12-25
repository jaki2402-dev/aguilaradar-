import { describe, it, expect } from "vitest";
import { mergeContext, buildDigest, buildNews } from "../scripts/refresh-static.mjs";
const now = "2026-12-25T10:00:00Z";
describe("refresh-static", () => {
  it("met à jour les champs mesurables et garde le jugement intact", () => {
    const ctx = { fed_policy: { stance: "hawkish", treasury_yield_10y_pct: 4.88 }, employment_us: { unemployment_rate_pct: 4 } };
    const out = mergeContext(ctx, { nowIso: now,
      gauges: { treasury_10y: { pct: 5.02 }, gold: { usd_per_oz: 3615.89, spread_pct: 0.25, source: "s" }, stablecoins: { total_usd: 278.78e9, change_7d_pct: -0.48 } },
      etf: { btc: [{ date: "2026-12-23", net_musd: 10 }, { date: "2026-12-24", net_musd: 36.4 }], eth: [{ date: "2026-12-24", net_musd: 5 }] } });
    expect(out.fed_policy).toEqual({ stance: "hawkish", treasury_yield_10y_pct: 5.02 });
    expect(out.employment_us).toEqual({ unemployment_rate_pct: 4 });
    expect(out.gold.spot_usd_per_oz).toBe(3615.89);
    expect(out.stablecoins.resume).toContain("278,8 Md$");
    expect(out.etf_flows.btc_etf_net_flow_usd).toBe(36400000);
    expect(out.last_computed_at).toBe(now);
  });
  it("Fed : fourchette et courbe viennent de Fabien, le jugement (stance) reste", () => {
    const out = mergeContext({ fed_policy: { stance: "hawkish", funds_rate_range: "old" } }, { nowIso: now, macro: { fed_funds: { range: "4.00%-4.25%" }, treasury_2y: { pct: 4.6 }, treasury_10y: { pct: 5.02 }, curve_2s10s_pts: 0.42, fed_press: [{ title: "t", url: "u" }] } });
    expect(out.fed_policy.stance).toBe("hawkish");
    expect(out.fed_policy.funds_rate_range).toBe("4.00%-4.25%");
    expect(out.fed_policy.curve_2s10s_pts).toBe(0.42);
    expect(out.fed_press).toHaveLength(1);
  });
  it("sans données, ne casse rien et n'invente rien", () => {
    const out = mergeContext({ gold: { spot_usd_per_oz: 1 } }, { nowIso: now, gauges: {}, etf: null });
    expect(out.gold.spot_usd_per_oz).toBe(1);
  });
  it("digest : ton selon la peur, conseils repris de l'avis ; actualités : date inchangée si identiques", () => {
    const d = buildDigest({ avisMessage: "PATIENCE : x.\nACHETER 1/3 de la mise maintenant : BTC.\nGARDER sans argent neuf : FET.", gauges: { fear_greed: { value: 15 } }, nowIso: now });
    expect(d.market_tone).toBe("baissier");
    expect(d.tips).toHaveLength(2);
    const feed = { items: [{ title: "t", url: "u", source: "s" }] };
    const n1 = buildNews(feed, now, { items: [], last_updated_at: "old" });
    expect(n1.last_updated_at).toBe(now);
    const n2 = buildNews(feed, "2026-12-26T00:00:00Z", n1);
    expect(n2.last_updated_at).toBe(now);
    expect(buildNews({ items: [] }, now, n1)).toBe(n1);
  });
});
