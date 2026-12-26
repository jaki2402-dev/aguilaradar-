import { describe, it, expect } from "vitest";
import { parseFarside, mergeSeries } from "../scripts/etf-flows.mjs";

describe("scripts/etf-flows.mjs", () => {
  const html = `<table><tr><th>Fee</th><th>Total</th></tr>
    <tr><td>21 Dec 2026</td><td>(102.0)</td><td>(216.6)</td></tr>
    <tr><td>22 Dec 2026</td><td>1.0</td><td>-</td></tr>
    <tr><td>18 Dec 2026</td><td>5</td><td>1,012.6</td></tr></table>`;
  it("lit les totaux, parenthèses = négatif, ignore les lignes sans valeur", () => {
    expect(parseFarside(html)).toEqual({ "2026-12-21": -216.6, "2026-12-18": 1012.6 });
  });
  it("n'ajoute que les dates absentes, sans jamais réécrire une valeur", () => {
    const r = mergeSeries([{ date: "2026-12-21", net_musd: -1 }], { "2026-12-21": -216.6, "2026-12-18": 12.6 });
    expect(r.added).toBe(1);
    expect(r.series).toEqual([{ date: "2026-12-18", net_musd: 12.6 }, { date: "2026-12-21", net_musd: -1 }]);
  });
  it("page illisible : rien d'inventé", () => {
    expect(parseFarside("<html>blocked</html>")).toEqual({});
  });
});

import { parseSoso } from "../scripts/etf-flows.mjs";
describe("parseSoso (repli SoSoValue)", () => {
  it("lit des lignes datées en USD et convertit en M$", () => {
    expect(parseSoso({ data: [{ date: "2026-12-23", totalNetInflow: 19800000 }, { date: "2026-12-22", totalNetInflow: { value: -77300000 } }] })).toEqual({ "2026-12-23": 19.8, "2026-12-22": -77.3 });
  });
  it("forme inattendue : rien (jamais d'invention)", () => {
    expect(parseSoso({ foo: 1 })).toEqual({});
    expect(parseSoso({ data: [{ date: "x", totalNetInflow: "abc" }] })).toEqual({});
  });
});
