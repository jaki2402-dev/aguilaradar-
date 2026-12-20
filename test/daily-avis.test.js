import { describe, it, expect } from "vitest";
import { buildAvis } from "../scripts/daily-avis.mjs";

const snaps = [{ total_value_eur: 5400, total_pnl_pct: -47.8 }, { total_value_eur: 5313.44, total_pnl_pct: -48.63 }];
const tech = (vs) => ({ assets: Object.fromEntries(vs.map((v, i) => ["T" + i, { proposed_verdict: { verdict: v } }])) });

describe("scripts/daily-avis.mjs", () => {
  it("construit l'avis à partir des seuls chiffres du dépôt", () => {
    const a = buildAvis({ snapshots: snaps, gauges: { fear_greed: { value: 13 } }, technical: tech(["VENTE", "VENTE", "ACHAT", "VENTE", "ATTENTE"]), nowIso: "2026-12-20T09:00:00Z" });
    expect(a.id).toBe("avis-jour-2026-12-20");
    expect(a.type).toBe("avis_du_jour");
    expect(a.message).toContain("5 313 €");
    expect(a.message).toContain("peur/cupidité à 13");
    expect(a.message).toContain("3/5 en VENTE");
  });
  it("signale un signal robot très homogène", () => {
    const a = buildAvis({ snapshots: snaps, technical: tech(Array(6).fill("VENTE")), nowIso: "2026-12-20T09:00:00Z" });
    expect(a.message).toContain("très homogène");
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
