import { describe, it, expect } from "vitest";
import { zoneScore, quality, decide, build } from "../scripts/long-term.mjs";

const T = (o = {}) => ({ price_usd: 10, drawdown_from_365d_high_pct: -50, sma200_gap_pct: -35, valuation: { score: 8 }, ...o });
const NOW = "2026-12-21T10:00:00Z";

describe("moteur long terme", () => {
  it("zone : repli profond + peur extrême = attractif ; euphorie = pénalisée ; donnée absente = règle non appliquée", () => {
    expect(zoneScore(T(), 13).score).toBeGreaterThanOrEqual(7);
    expect(zoneScore(T(), 80).score).toBeLessThan(zoneScore(T(), 13).score);
    expect(zoneScore({}, null).score).toBe(0);
  });
  it("qualité : cœur passe, satellite exige thèse validée ET conviction ≥ 4, thèse absente = non validée", () => {
    expect(quality("BTC", { recommendation: "Conserver", conviction: 6 }).ok).toBe(true);
    expect(quality("LINK", { recommendation: "Conserver", conviction: 6 }).ok).toBe(true);
    expect(quality("FET", { recommendation: "Attendre", conviction: 3 }).ok).toBe(false);
    expect(quality("FLUX", { recommendation: "Attendre", conviction: 2 }).weak).toBe(true);
    expect(quality("XYZ", undefined).ok).toBe(false);
    expect(quality("BTC", { recommendation: "Réduire", conviction: 6 }).broken).toBe(true);
  });
  it("jamais de renfort sur une thèse non validée, même très bas ; tranche jamais en une fois", () => {
    const zone = { score: 9, parts: [] };
    expect(decide({ ticker: "FET", weightPct: 3, q: quality("FET", { recommendation: "Attendre", conviction: 3 }), zone }).verdict).toBe("CONSERVER");
    const acc = decide({ ticker: "BTC", weightPct: 30, q: quality("BTC", { recommendation: "Conserver", conviction: 6 }), zone });
    expect(acc.verdict).toBe("ACCUMULER");
    expect(acc.tranche).toContain("jamais tout d'un coup");
  });
  it("plafond de poids et thèse faible → ALLÉGER ; satellite au plafond → CONSERVER", () => {
    const zone = { score: 9, parts: [] };
    const ok = quality("LINK", { recommendation: "Conserver", conviction: 6 });
    expect(decide({ ticker: "LINK", weightPct: 8.8, q: ok, zone }).verdict).toBe("CONSERVER");
    expect(decide({ ticker: "LINK", weightPct: 13, q: ok, zone }).verdict).toBe("ALLÉGER");
    expect(decide({ ticker: "FLUX", weightPct: 2, q: quality("FLUX", { recommendation: "Attendre", conviction: 2 }), zone }).verdict).toBe("ALLÉGER");
  });
  const base = () => ({
    favoris: [{ ticker: "BTC", cgId: "bitcoin" }], portfolio: { positions: [{ cgId: "bitcoin", qty: 1 }] },
    technical: { assets: { BTC: T({ price_usd: 100 }) } }, thesis: { positions: { bitcoin: { recommendation: "Conserver", conviction: 6 } } },
    gauges: { fear_greed: { value: 13 } }, nowIso: NOW,
  });
  it("patience : un changement de verdict avant 14 jours est différé, après 14 jours appliqué", () => {
    const first = build({ ...base(), previous: null });
    expect(first.positions[0].verdict).toBe("ACCUMULER");
    const thesisDown = { positions: { bitcoin: { recommendation: "Réduire", conviction: 6 } } };
    const early = build({ ...base(), thesis: thesisDown, previous: first, nowIso: "2026-12-25T10:00:00Z" });
    expect(early.positions[0].verdict).toBe("ACCUMULER");
    expect(early.positions[0].held_back).toBe(true);
    const late = build({ ...base(), thesis: thesisDown, previous: first, nowIso: "2027-01-10T10:00:00Z" });
    expect(late.positions[0].verdict).toBe("ALLÉGER");
  });
  it("évaluation à 3 mois : ACCUMULER validé seulement si le cours a monté, comparé au bitcoin ; jamais avant l'échéance", () => {
    const first = build({ ...base(), previous: null });
    const early = build({ ...base(), previous: first, nowIso: "2027-02-01T10:00:00Z" });
    expect(early.positions[0].horizons.m3.status).toBe("pending");
    const b = base(); b.technical.assets.BTC = T({ price_usd: 130 });
    const done = build({ ...b, previous: first, nowIso: "2027-03-30T10:00:00Z" });
    expect(done.positions[0].horizons.m3.status).toBe("resolved");
    expect(done.positions[0].horizons.m3.outcome.move_pct).toBe(30);
    expect(done.positions[0].horizons.m3.outcome.validated).toBe(true);
    expect(done.positions[0].horizons.m12.status).toBe("pending");
  });
  it("les preuves ne présentent pas le « 99 % » comme établi", () => {
    const out = build({ ...base(), previous: null });
    expect(out.evidence.some((e) => e.claim.includes("« 99 % » n'est PAS établi"))).toBe(true);
  });
});

describe("plafond de l'ensemble des altcoins", () => {
  it("satellites au-dessus du plafond total : pas d'argent neuf, le cœur reste ACCUMULER", async () => {
    const { decide, quality } = await import("../scripts/long-term.mjs");
    const zone = { score: 8, parts: ["zone"] };
    const ok = quality("INJ", { recommendation: "Accumuler", conviction: 6 });
    expect(decide({ ticker: "INJ", weightPct: 3, q: ok, zone, satTotalPct: 48 }).verdict).toBe("CONSERVER");
    expect(decide({ ticker: "INJ", weightPct: 3, q: ok, zone, satTotalPct: 20 }).verdict).toBe("ACCUMULER");
    expect(decide({ ticker: "BTC", weightPct: 25, q: quality("BTC", { recommendation: "Conserver", conviction: 6 }), zone, satTotalPct: 48 }).verdict).toBe("ACCUMULER");
  });
});

describe("santé du projet", () => {
  it("une baisse de prix seule n'est pas une preuve ; 3 signaux indépendants = preuves cumulées", async () => {
    const { health } = await import("../scripts/long-term.mjs");
    const btc = { change_pct: { "90d": -10 } };
    expect(health({ change_pct: { "90d": -60 }, drawdown_from_365d_high_pct: -85, supply: { market_cap_usd: 100, fdv_usd: 100, volume_24h_usd: 10 } }, btc).level).toBe("À SURVEILLER");
    const bad = health({ change_pct: { "90d": -60 }, drawdown_from_365d_high_pct: -85, supply: { market_cap_usd: 100, fdv_usd: 200, volume_24h_usd: 0.5 } }, btc);
    expect(bad.level).toBe("PREUVES CUMULÉES");
    expect(health({ change_pct: { "90d": -60 }, drawdown_from_365d_high_pct: -60, supply: { market_cap_usd: 100, fdv_usd: 100, volume_24h_usd: 10 } }, btc).level).toBe("RIEN DE GRAVE");
    expect(health({ change_pct: { "90d": -12 }, drawdown_from_365d_high_pct: -50, supply: { market_cap_usd: 100, fdv_usd: 100, volume_24h_usd: 10 } }, btc).level).toBe("RIEN DE GRAVE");
  });
});

describe("plan d'achat par paliers", () => {
  it("ancré sur le prix d'émission, palier 2 par prix OU délai, pause si santé dégradée, rien hors ACCUMULER", async () => {
    const { buildPlan } = await import("../scripts/long-term.mjs");
    const base = { verdict: "ACCUMULER", priceAtIssue: 100, issuedAt: "2026-12-21T00:00:00Z", healthLevel: "RIEN DE GRAVE" };
    const a = buildPlan({ ...base, priceNow: 90, nowIso: "2026-12-27T00:00:00Z" });
    expect(a.steps.map((s) => s.reached)).toEqual([true, false, false]);
    expect(a.steps[1].below_price).toBe(85);
    const b = buildPlan({ ...base, priceNow: 84, nowIso: "2026-12-27T00:00:00Z" });
    expect(b.steps[1]).toMatchObject({ reached: true, reason: "prix atteint" });
    const c = buildPlan({ ...base, priceNow: 99, nowIso: "2027-01-25T00:00:00Z" });
    expect(c.steps[1]).toMatchObject({ reached: true, reason: "délai écoulé" });
    expect(buildPlan({ ...base, healthLevel: "SIGNAL À SURVEILLER", priceNow: 90, nowIso: "2026-12-27T00:00:00Z" }).paused).toBe(true);
    expect(buildPlan({ ...base, verdict: "CONSERVER", priceNow: 90, nowIso: "2026-12-27T00:00:00Z" })).toBeNull();
  });
});
