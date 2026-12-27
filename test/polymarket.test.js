import { describe, it, expect } from "vitest";
import { normalize, buildThemes } from "../scripts/polymarket.mjs";
const mk = (id, q, yes, vol) => ({ id, question: q, slug: `s-${id}`, outcomes: '["Yes","No"]', outcomePrices: `["${yes}","${1 - yes}"]`, volume: String(vol), endDate: "2026-12-31T00:00:00Z" });
describe("polymarket", () => {
  it("normalise un marché binaire et refuse le reste", () => {
    expect(normalize(mk(1, "US strike on Cuba by Dec 31?", 0.05, 900000))).toMatchObject({ yes_pct: 5, volume_usd: 900000, end_date: "2026-12-31" });
    expect(normalize({ ...mk(2, "x", 0.5, 10), outcomes: '["A","B","C"]' })).toBeNull();
    expect(normalize({ ...mk(3, "x", 0.5, 10), closed: true })).toBeNull();
  });
  it("classe par thème, exclut les marchés minces, calcule la variation sans l'inventer", () => {
    const ms = [mk(1, "Will the Fed cut rates in January?", 0.2, 5e6), mk(2, "Fed rate cut in March?", 0.4, 1e4), mk(3, "Will the US strike Cuba in 2026?", 0.05, 8e5), mk(4, "Will it rain?", 0.5, 9e6)];
    const a = buildThemes(ms, null, "2026-12-27");
    expect(a.themes.map((t) => t.key)).toEqual(["fed", "geopolitique"]);
    expect(a.themes[0].markets).toHaveLength(1);
    expect(a.themes[0].markets[0].change_pts).toBeNull();
    const b = buildThemes([mk(1, "Will the Fed cut rates in January?", 0.27, 5e6)], a.history, "2026-12-28");
    expect(b.themes[0].markets[0]).toMatchObject({ change_pts: 7, since: "2026-12-27" });
  });
});
