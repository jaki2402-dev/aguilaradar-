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

describe("Victor — ne détourne jamais une question d'investissement", () => {
  const dom = loadPage(["assistant.js"]);
  const t = (q) => dom.window.isTeamQuestion(q);

  it("questions d'investissement en texte libre : pas du tout une question d'équipe", () => {
    expect(t("J'hésite entre Worldcoin et Render, lequel recharger ? Quel rapport risque/rendement ?")).toBe(false);
    expect(t("Mes prix sont-ils à jour pour INJ ? Je veux recharger 100 € au max")).toBe(false);
    expect(t("Paul dit que le marché va retourner, qu'en penses-tu ?")).toBe(false);
    expect(t("Je veux le rapport complet sur mon portefeuille, qu'est-ce que je risque ?")).toBe(false);
  });
  it("questions sur l'équipe : reconnues", () => {
    expect(t("Où en est l'équipe de robots ?")).toBe(true);
    expect(t("Sophie a un souci ?")).toBe(true);
    expect(t("Équipe : tout est à jour ?")).toBe(true);
    expect(t("Est-ce que Max a un souci, le robot ?")).toBe(true);
  });
});

describe("Victor — comprend le texte libre, pas seulement des questions", () => {
  const dom = loadPage(["config.js", "viz.js", "prices.js", "cards.js", "detail.js", "search.js", "assistant.js"]);
  const m = (q) => dom.window.detectResponseMode(q);
  it("une hésitation entre deux projets est une comparaison, même sans point d'interrogation ni 2e actif suivi", () => {
    expect(m("J'hésite entre INJ et Worldcoin pour mes 100 € de la semaine")).toBe("comparison");
    expect(m("je prendrais LINK plutôt que JUP mais je doute")).toBe("comparison");
    expect(m("Lequel recharger en ce moment")).toBe("comparison");
  });
  it("une phrase d'intention reste une allocation", () => {
    expect(m("Je pense recharger LINK demain")).toBe("allocation");
  });
});
