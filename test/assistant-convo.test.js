import { describe, it, expect } from "vitest";
import { loadPage, setGlobal, getGlobal } from "./helpers/loadPage.js";

describe("assistant.js — mémoire de conversation et réponse long terme", () => {
  const dom = loadPage(["config.js", "prices.js", "assistant.js"]);
  const w = dom.window;
  const flux = { cgId: "zelcash", ticker: "FLUX", name: "Flux", tracked: "favori" };
  const lt = { positions: [{ cgId: "zelcash", verdict: "ALLÉGER", quality: "thèse faible", conviction: 2, weight_pct: 2.8, reasons: ["thèse faible (2/10)"], measures: { drawdown_365d_pct: -66.9, valuation_score: 2 } }] };

  it("« oui ou non » sur un favori à ALLÉGER répond Non, avec la raison du moteur", () => {
    setGlobal(dom, "chatLongTerm", lt);
    setGlobal(dom, "chatData", {});
    const r = w.answerLongTermAsset(flux, "Tu le garderais ou pas ? Réponds juste oui ou non ? A long terme");
    expect(r.startsWith("Non")).toBe(true);
    expect(r).toContain("ALLÉGER");
    expect(r).toContain("-66,9 %");
  });

  it("sans donnée long terme, renvoie null (jamais inventé)", () => {
    setGlobal(dom, "chatLongTerm", { positions: [] });
    expect(w.answerLongTermAsset(flux, "garder ?")).toBeNull();
  });

  it("« Pourquoi ? » est une suite seulement quand un actif est en cours", () => {
    setGlobal(dom, "lastAssetMention", null);
    expect(w.isFollowUp("Pourquoi ?")).toBe(false);
    setGlobal(dom, "lastAssetMention", flux);
    expect(w.isFollowUp("Pourquoi ?")).toBe(true);
    expect(w.isFollowUp("Mais alors qu'es qui te fait dire non ? Sur quoi tu te bases ?")).toBe(true);
  });

  it("formats français pour les nombres", () => {
    expect(getGlobal(dom, "chatFrNum")(4075.85, 4)).toBe("4\u202f075,85");
    expect(getGlobal(dom, "chatFrPct")(-71.7)).toBe("-71,7 %");
  });
});
