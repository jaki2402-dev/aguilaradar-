import { describe, it, expect } from "vitest";
import { buildFacts, numbersGrounded, validate, buildMessages } from "../scripts/analyste-ia.mjs";
const facts = buildFacts({
  deriv: { assets: { BTC: { price: 50226.3, change24h: 3.72, funding_pct: 0.00215, verdict: { label: "Rien d'anormal" } } } },
  gauges: { fear_greed: { value: 15 } }, etf: { btc: [{ date: "2026-12-24", net_musd: 36.4 }] },
  macro: { fed_funds: { range: "4.00%-4.25%", change_6m_pts: 0.5 }, treasury_10y: { pct: 5.02 }, fed_press: [{ title: "FOMC", date: "2026-12-09" }] },
  feed: { items: [{ title: "Short squeeze sur le bitcoin" }] },
});
describe("analyste-ia", () => {
  it("faits : chiffres et titres numérotés", () => {
    expect(facts.join("\n")).toContain("BTC : 50226.3 $");
    expect(facts).toContain("Titre [1] : Short squeeze sur le bitcoin");
    expect(buildMessages(facts)[0].content).toContain("UNIQUEMENT");
  });
  it("nombres présents acceptés (format français inclus), nombre inventé rejeté", () => {
    expect(numbersGrounded("BTC à 50 226,3 $, +3,72 % ; peur 15 ; ETF +36,4 M$ [1]", facts)).toBe(true);
    expect(numbersGrounded("BTC va monter de 12 % d'ici lundi", facts)).toBe(false);
  });
  it("validate : accepte une réponse fondée, rejette sinon, certitude par défaut faible", () => {
    const good = validate({ explication: "Rebond de 3,72 % avec peur à 15.", catalyseurs: ["Short squeeze [1]"], a_surveiller: "ETF", certitude: "inconnue" }, facts);
    expect(good.certitude).toBe("faible");
    expect(validate({ explication: "Hausse de 40 % attendue." }, facts)).toBeNull();
    expect(validate({ explication: "" }, facts)).toBeNull();
    expect(validate(null, facts)).toBeNull();
  });
});
