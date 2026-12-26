import { describe, it, expect } from "vitest";
import { buildReport } from "../scripts/rapport.mjs";
const now = "2026-12-26T08:00:00Z";
const base = { equipe: { resume: "1 robot(s) à surveiller sur 13 : Noé.", robots: [{ prenom: "Noé", statut: "en_retard" }, { prenom: "Théo", statut: "ok" }], a_ameliorer: ["Noé : dernière donnée il y a 9 h."] },
  history: { snapshots: [{ date: "2026-12-25", total_value_eur: 5356.81, total_invested_eur: 10342.47, total_pnl_eur: -4985.66, total_pnl_pct: -48.21 }] },
  alerts: [{ type: "avis_du_jour", triggered_at: "2026-12-26T03:00:00Z", message: "PATIENCE : <b>x</b>\nACHETER 1/3", ticker_ou_theme: "PORTEFEUILLE" }],
  longTerm: { portfolio: { verdict_counts: { ACCUMULER: 2, CONSERVER: 9, "ALLÉGER": 3 }, satellite_weight_pct: 47.9 } },
  deriv: { assets: { BTC: { price: 50226, change24h: 3.7, verdict: { label: "Rien d'anormal" } } } }, gauges: { fear_greed: { value: 15 } }, etf: { btc: [{ net_musd: -10 }, { net_musd: 36.4 }] }, macro: { fed_funds: { range: "4.00%-4.25%" }, curve_2s10s_pts: 0.17 } };
describe("rapport (Clara)", () => {
  it("rapport complet : équipe, marché, portefeuille, avis, échappement HTML", () => {
    const r = buildReport(base, now);
    expect(r.subject).toContain("26/12/2026");
    expect(r.subject).toContain("1 point(s) à surveiller");
    expect(r.html).toContain("compte rendu de Victor");
    expect(r.html).toContain("5 357");
    expect(r.html).toContain("-48,2");
    expect(r.html).toContain("&lt;b&gt;x&lt;/b&gt;");
    expect(r.html).not.toContain("<b>x</b>");
    expect(r.html).toContain("Noé : dernière donnée il y a 9 h.");
    expect(r.html).not.toContain("Pourquoi le marché bouge");
  });
  it("données absentes : « non disponible », jamais de chiffre inventé ; analyse IA seulement du jour", () => {
    const r = buildReport({ equipe: { resume: "Les 13 robots sont à jour.", robots: [] }, ia: { updated_at: "2026-12-26T03:00:00Z", explication: "Rebond.", certitude: "moyenne" } }, now);
    expect(r.html).toContain("non disponible");
    expect(r.html).toContain("Pourquoi le marché bouge");
    expect(r.subject).toContain("tout va bien");
    expect(buildReport({ ia: { updated_at: "2026-12-20T03:00:00Z", explication: "vieux" } }, now).html).not.toContain("vieux");
  });
});
