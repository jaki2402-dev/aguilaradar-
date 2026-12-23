import { describe, it, expect } from "vitest";
import { buildAvis } from "../scripts/daily-avis.mjs";

const snaps = [{ total_value_eur: 5400, total_pnl_pct: -47.8 }, { total_value_eur: 5313.44, total_pnl_pct: -48.63 }];
const tech = (vs) => ({ assets: Object.fromEntries(vs.map((v, i) => ["T" + i, { proposed_verdict: { verdict: v } }])) });

describe("scripts/daily-avis.mjs", () => {
  const longTerm = { positions: [
    { ticker: "BTC", verdict: "ACCUMULER", price_at_issue: 47000 }, { ticker: "ETH", verdict: "ACCUMULER" }, { ticker: "INJ", verdict: "ACCUMULER" },
    { ticker: "FET", verdict: "CONSERVER" }, { ticker: "CTSI", verdict: "ALLÉGER" },
  ] };
  const etfNo = { btc: [{ net_musd: -100 }, { net_musd: 10 }, { net_musd: -50 }] };
  const etfYes = { btc: [{ net_musd: 100 }, { net_musd: 10 }, { net_musd: 50 }] };
  it("avis court : direction + consignes par groupe, à partir des seuls fichiers du dépôt", () => {
    const a = buildAvis({ snapshots: snaps, gauges: { fear_greed: { value: 13 } }, longTerm, etf: etfNo, nowIso: "2026-12-20T09:00:00Z" });
    expect(a.id).toBe("avis-jour-2026-12-20");
    expect(a.type).toBe("avis_du_jour");
    expect(a.message).toContain("5 313 €");
    expect(a.message).toContain("peur/cupidité 13");
    expect(a.message).toContain("ACHETER 1/3 de la mise maintenant : BTC (2e tranche sous 40 000 $ ou dans 30 j) ; ETH.");
    expect(a.message).toContain("sorties : contexte, pas un blocage");
    expect(a.message).toContain("ACCUMULER en petites tranches : INJ.");
    expect(a.message).toContain("GARDER sans argent neuf : FET.");
    expect(a.message).toContain("ALLÉGER si tu as besoin de liquidités : CTSI.");
  });
  it("entrées ETF confirmées : mentionnées, l'achat par tranches reste identique", () => {
    const a = buildAvis({ snapshots: snaps, longTerm, etf: etfYes, nowIso: "2026-12-20T09:00:00Z" });
    expect(a.message).toContain("entrées confirmées");
  });
  it("sans fichier long terme : repli sur le signal du robot", () => {
    const a = buildAvis({ snapshots: snaps, technical: tech(["VENTE", "VENTE", "ACHAT", "VENTE", "ATTENTE"]), nowIso: "2026-12-20T09:00:00Z" });
    expect(a.message).toContain("3/5 en VENTE");
  });
  it("sans relevé de portefeuille : pas d'avis inventé", () => {
    expect(buildAvis({ snapshots: [], nowIso: "2026-12-20T09:00:00Z" })).toBeNull();
  });
  it("sentiment seulement si le mouvement 24 h dépasse 1 %", () => {
    expect(buildAvis({ snapshots: snaps, nowIso: "2026-12-20T09:00:00Z" }).sentiment).toBe("négatif");
    const flat = [{ total_value_eur: 100, total_pnl_pct: 0 }, { total_value_eur: 100.5, total_pnl_pct: 0.5 }];
    expect(buildAvis({ snapshots: flat, nowIso: "2026-12-20T09:00:00Z" }).sentiment).toBeUndefined();
  });
});
