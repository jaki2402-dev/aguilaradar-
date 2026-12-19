import { describe, it, expect } from "vitest";
import { regimeFromFearGreed, horizonFor, buildVerdict, selectEmissions } from "../scripts/emit-verdicts.mjs";

const NOW = "2026-12-19T17:00:00Z";
const tech = (verdict = "VENTE") => ({
  price_usd: 2, rsi14: 40, sma200_gap_pct: -20, macd_histogram: -0.1, change_pct: { "7d": -5, "30d": -10 }, as_of: "2026-12-19T00:00:00Z", reading: "Tendance baissière.",
  proposed_verdict: { rule: "tendance_pure", verdict, confidence_pct: 80, sample_n: 100 },
});
const technical = (extra = {}) => ({ updated_at: "2026-12-19T02:00:00Z", engine_rule: { id: "tendance_pure" }, assets: { AAA: tech(), BBB: tech(), CCC: tech(), DDD: tech(), EEE: tech("ATTENTE") }, ...extra });
const favoris = ["AAA", "BBB", "CCC", "DDD", "EEE"].map((t) => ({ ticker: t, cgId: t.toLowerCase() }));

describe("scripts/emit-verdicts.mjs : émission sans quota", () => {
  it("régime dérivé de la peur/cupidité", () => {
    expect(regimeFromFearGreed(12)).toBe("risk-off");
    expect(regimeFromFearGreed(70)).toBe("risk-on");
    expect(regimeFromFearGreed(50)).toBe("neutre");
    expect(regimeFromFearGreed(undefined)).toBe("neutre");
  });
  it("max 3 par passage, jamais un favori déjà en attente, jamais ATTENTE (pas de lecture)", () => {
    const verdicts = [{ asset: "aaa", status: "pending", issued_at: "2026-12-10T00:00:00Z" }];
    const out = selectEmissions({ verdicts, technical: technical(), favoris, regime: "risk-off", nowIso: NOW });
    expect(out.map((v) => v.ticker)).toEqual(["BBB", "CCC", "DDD"]);
  });
  it("le verdict reprend exactement la proposition du robot (contrôle de conformité)", () => {
    const [v] = selectEmissions({ verdicts: [], technical: technical(), favoris, regime: "risk-off", nowIso: NOW });
    expect(v.verdict).toBe(v.proposed_at_issue.verdict);
    expect(v.decision_rule).toBe("tendance_pure");
    expect(v.status).toBe("pending");
    expect(v.currency).toBe("USD");
    expect(v.resolves_at).toBe("2027-01-02T17:00:00Z");
    expect(v.resume.length).toBeLessThanOrEqual(160);
  });
  it("rien n'est émis si l'analyse technique a plus de 2 jours", () => {
    const old = technical({ updated_at: "2026-12-10T02:00:00Z" });
    expect(selectEmissions({ verdicts: [], technical: old, favoris, regime: "neutre", nowIso: NOW })).toEqual([]);
  });
  it("horizon = dernier horizon connu de l'actif, 14 par défaut", () => {
    const vs = [{ asset: "aaa", horizon_days: "7", issued_at: "2026-11-01T00:00:00Z" }, { asset: "aaa", horizon_days: 14, issued_at: "2026-10-01T00:00:00Z" }];
    expect(horizonFor(vs, "aaa")).toBe(7);
    expect(horizonFor(vs, "zzz")).toBe(14);
  });
});
