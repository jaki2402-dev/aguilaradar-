import { describe, it, expect } from "vitest";
import { loadPage, setGlobal } from "./helpers/loadPage.js";

describe("Victor — suggestions du moment", () => {
  const dom = loadPage(["assistant.js"]);
  const now = new Date("2026-12-27T10:00:00Z");

  it("reflètent l'équipe, la dernière alerte, la peur/cupidité et la fiabilité du moteur", () => {
    setGlobal(dom, "chatEquipe", { robots: [{ prenom: "Sophie", statut: "retard" }, { prenom: "Léa", statut: "ok" }] });
    setGlobal(dom, "chatData", {
      alerts: [{ type: "mouvement_jour", ticker_ou_theme: "PEAQ", triggered_at: "2026-12-26T02:36:40Z" }],
      marketGauges: { fear_greed: { value: 16 } },
      engineHistory: { global_stats: { accuracy_strict_pct: 19.1, baseline_majority_class_pct: 45.6 } },
    });
    const s = dom.window.buildSmartSuggestions(now);
    expect(s).toContain("Sophie a un souci ?");
    expect(s).toContain("Pourquoi PEAQ bouge ?");
    expect(s).toContain("Peur extrême : j'achète ou j'attends ?");
    expect(s).toContain("Le moteur se trompe : à quel point ?");
    expect(s.length).toBeLessThanOrEqual(6);
    expect(s.every((q) => q.length <= 48)).toBe(true);
  });

  it("sans données : suggestions de secours, jamais vide, et elles tournent d'un jour à l'autre", () => {
    setGlobal(dom, "chatEquipe", null);
    setGlobal(dom, "chatData", null);
    const a = dom.window.buildSmartSuggestions(now);
    const b = dom.window.buildSmartSuggestions(new Date("2026-12-28T10:00:00Z"));
    expect(a.length).toBeGreaterThan(0);
    expect(a).not.toEqual(b);
  });
});
