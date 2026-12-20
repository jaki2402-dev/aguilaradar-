import { describe, it, expect } from "vitest";
import { isExcluded, scoreOpportunity, scan } from "../scripts/opportunities-scan.mjs";

const coin = (o = {}) => ({ id: "aaa", symbol: "aaa", name: "Aaa", image: "x", current_price: 3, market_cap: 1e9, total_volume: 5e7, market_cap_rank: 40,
  price_change_percentage_24h: -2, price_change_percentage_7d_in_currency: -15, price_change_percentage_30d_in_currency: -20, ath_change_percentage: -70, ...o });
const NOW = "2026-12-20T10:00:00Z";

describe("scripts/opportunities-scan.mjs", () => {
  it("exclut les memecoins, stablecoins et jetons enveloppés", () => {
    expect(isExcluded(coin({ id: "dogecoin", symbol: "doge" }))).toBe("meme");
    expect(isExcluded(coin({ id: "pepe", symbol: "pepe" }))).toBe("meme");
    expect(isExcluded(coin({ symbol: "usdt" }))).toBe("stable");
    expect(isExcluded(coin({ id: "wrapped-bitcoin", name: "Wrapped Bitcoin", symbol: "wbtc" }))).not.toBeNull();
    expect(isExcluded(coin())).toBeNull();
  });
  it("score : repli modéré liquide oui ; chute en cours, spéculation ou donnée manquante non", () => {
    expect(scoreOpportunity(coin())).toBeGreaterThan(0);
    expect(scoreOpportunity(coin({ price_change_percentage_24h: -20 }))).toBeNull();
    expect(scoreOpportunity(coin({ total_volume: 5e8 }))).toBeNull();
    expect(scoreOpportunity(coin({ price_change_percentage_7d_in_currency: -3 }))).toBeNull();
    expect(scoreOpportunity(coin({ ath_change_percentage: undefined }))).toBeNull();
  });
  it("max 3 nouvelles, dédoublonnage, memecoins comptés, horizons en attente", () => {
    const coins = ["a", "b", "c", "d", "e"].map((s, i) => coin({ id: s, symbol: s, price_change_percentage_7d_in_currency: -10 - i }))
      .concat([coin({ id: "dogecoin", symbol: "doge" })]);
    const data = { opportunities: [{ cgId: "e" }], archived_opportunities: [] };
    const { data: out, added } = scan(data, coins, NOW);
    expect(added).toHaveLength(3);
    expect(added.map((a) => a.cgId)).not.toContain("e");
    expect(out.excluded_meme_count).toBe(1);
    expect(out.scanned_count).toBe(6);
    expect(out.opportunities).toHaveLength(4);
    expect(added[0].horizons.m6.status).toBe("pending");
    expect(added[0].horizons.j1.check_at).toBe("2026-12-21T10:00:00Z");
    expect(added[0].reason).toContain("pas une prédiction");
  });
  it("0 candidat est un résultat valide", () => {
    const { added, data } = scan({ opportunities: [] }, [coin({ price_change_percentage_7d_in_currency: 5 })], NOW);
    expect(added).toHaveLength(0);
    expect(data.last_scan_at).toBe(NOW);
  });
});
