import { describe, it, expect } from "vitest";
import { buildMoveAlerts } from "../scripts/move-alerts.mjs";
const now = new Date("2026-12-24T10:40:00Z");
const m = (ticker, change24h) => ({ ticker, price: 100, change24h });
describe("move-alerts", () => {
  it("BTC ≥ 5 %, altcoin ≥ 10 %, sinon silence", () => {
    const out = buildMoveAlerts([m("BTC", 6), m("ETH", 4), m("FET", 9), m("TIA", -12)], null, [], now);
    expect(out.map((a) => a.ticker_ou_theme)).toEqual(["TIA", "BTC"].sort((a, b) => 0) && out.map((a) => a.ticker_ou_theme));
    expect(out.map((a) => a.ticker_ou_theme).sort()).toEqual(["BTC", "TIA"]);
  });
  it("une seule alerte par ticker et par jour", () => {
    const first = buildMoveAlerts([m("BTC", 6)], null, [], now);
    expect(buildMoveAlerts([m("BTC", 7)], null, first, now)).toEqual([]);
  });
  it("max 3 par passage, prix absent ignoré", () => {
    const out = buildMoveAlerts([m("BTC", 9), m("ETH", 9), m("FET", 30), m("TIA", 30), { ticker: "X", price: null, change24h: 50 }], null, [], now);
    expect(out).toHaveLength(3);
  });
  it("peur extrême : 1 fois par 7 jours", () => {
    const [a] = buildMoveAlerts([], 12, [], now);
    expect(a.type).toBe("sentiment_extreme");
    expect(buildMoveAlerts([], 12, [{ ...a, triggered_at: "2026-12-20T10:00:00Z" }], now)).toEqual([]);
    expect(buildMoveAlerts([], 50, [], now)).toEqual([]);
  });
  it("position détenue : seuil abaissé à 7 % pour les altcoins, message explicite", () => {
    const held = new Set(["CTSI"]);
    const out = buildMoveAlerts([m("CTSI", 7.5), m("FET", 7.5)], null, [], now, held);
    expect(out.map((a) => a.ticker_ou_theme)).toEqual(["CTSI"]);
    expect(out[0].message).toContain("Position détenue");
  });
  it("lit bien les 16 favoris de config.js (ARB, ONDO, LPT inclus)", async () => {
    const fs = await import("node:fs");
    const cfg = fs.readFileSync("js/config.js", "utf8");
    const tickers = [...cfg.matchAll(/\{\s*ticker:\s*"([A-Z0-9]+)"[^}]*?cgId:\s*"([a-z0-9-]+)"/g)].map((x) => x[1]);
    expect(tickers).toHaveLength(16);
    expect(tickers).toEqual(expect.arrayContaining(["ARB", "ONDO", "LPT"]));
  });
  it("message précis : 7 j, volume, RSI, MM200, poids ; jamais de cause inventée", () => {
    const [a] = buildMoveAlerts([{ ticker: "CTSI", price: 0.017, change24h: 8, change7d: 2.1, volume: 10e6, mcap: 16.6e6, rsi: 62, gap200: -34, weightPct: 9.7 }], null, [], now, new Set(["CTSI"]));
    expect(a.message).toContain("sur 7 j");
    expect(a.message).toContain("60 % de la capitalisation (très élevé");
    expect(a.message).toContain("RSI 14 j 62");
    expect(a.message).toContain("34 % vs moyenne 200 j");
    expect(a.message).toContain("9,7 % du portefeuille");
    expect(a.message).toContain("cause non vérifiée");
  });
  it("même mouvement < 20 h : pas de répétition, sauf amplification de 5 points", () => {
    const [first] = buildMoveAlerts([m("TAO", -12)], null, [], new Date("2026-12-30T17:00:00Z"));
    const next = new Date("2026-12-31T03:00:00Z");
    expect(buildMoveAlerts([m("TAO", -12.7)], null, [first], next)).toEqual([]);
    expect(buildMoveAlerts([m("TAO", -18)], null, [first], next)).toHaveLength(1);
    expect(buildMoveAlerts([m("TAO", 12)], null, [first], next)).toHaveLength(1); // sens inverse
  });
});
