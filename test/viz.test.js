import { describe, it, expect } from "vitest";
import { loadPage } from "./helpers/loadPage.js";

describe("viz.js — petits visuels", () => {
  const dom = loadPage(["config.js", "viz.js"]);
  const w = dom.window;
  it("barre empilée : proportions, légende échappée, vide si total nul", () => {
    const h = w.vizSplitBar([{ label: "<b>A</b>", value: 3, color: "red" }, { label: "B", value: 1, color: "blue" }]);
    expect(h).toContain("flex:3");
    expect(h).toContain("&lt;b&gt;A&lt;/b&gt;");
    expect(h).not.toContain("<b>A</b>");
    expect(w.vizSplitBar([{ label: "x", value: 0, color: "red" }])).toBe("");
  });
  it("marqueur de plafond placé à la bonne position", () => {
    expect(w.vizSplitBar([{ label: "a", value: 54, color: "r" }, { label: "b", value: 46, color: "g" }], { markerPct: 70 })).toContain("left:70%");
  });
  it("jauge : refuse une valeur hors 0-100 (jamais inventée)", () => {
    expect(w.vizGauge(12, "FG")).toContain("left:12%");
    expect(w.vizGauge(150, "FG")).toBe("");
    expect(w.vizGauge(NaN, "FG")).toBe("");
  });
  it("frise : au moins 2 jours, sinon rien ; regroupe par jour", () => {
    const g = w.vizGroupByDay([{ date: "2026-12-01T10:00Z", key: "A" }, { date: "2026-12-01T12:00Z", key: "A" }, { date: "2026-12-02T10:00Z", key: "B" }], [{ id: "A", color: "r" }, { id: "B", color: "g" }], 21);
    expect(g.length).toBe(2);
    expect(g[0].parts[0].value).toBe(2);
    expect(w.vizDayStrip(g.slice(0, 1))).toBe("");
    expect(w.vizDayStrip(g)).toContain("viz-col");
  });
  it("barres comparées : ignore les valeurs absentes", () => {
    const h = w.vizPairBars([{ label: "P", a: 8, b: null }], ["Moteur", "Réf"]);
    expect(h).toContain("8 %");
    expect(h.match(/viz-pair-line/g).length).toBe(1);
  });
});
