import { describe, it, expect } from "vitest";
import { loadPage } from "./helpers/loadPage.js";

describe("carte long terme", () => {
  it("échappe le texte, affiche les verdicts, et reste vide sans données", async () => {
    const dom = loadPage(["config.js", "viz.js", "long-term.js"], { html: '<!doctype html><html><body><div id="long-term-body"></div></body></html>' });
    dom.window.renderLongTerm(null);
    expect(dom.window.document.getElementById("long-term-body").innerHTML).toBe("");
    dom.window.renderLongTerm({ method: "m", market: { fear_greed: 13, note: "n" }, evidence: [{ claim: "<img src=x>", source: "s" }], updated_at: "2026-12-21T10:00:00Z",
      positions: [{ ticker: "BTC", role: "cœur", weight_pct: 23, verdict: "ACCUMULER", reasons: ["<b>x</b>"], tranche: "1/3" }] });
    const html = dom.window.document.getElementById("long-term-body").innerHTML;
    expect(html).toContain("ACCUMULER");
    expect(html).not.toContain("<img src=x>");
    expect(html).not.toContain("<b>x</b>");
  });
});
