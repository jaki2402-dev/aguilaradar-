import { describe, it, expect } from "vitest";
import { ROBOTS } from "../scripts/lib/equipe.mjs";
import { evaluate, suggestions } from "../scripts/chef.mjs";
import { parseFredSeries, stanceFromChange, employmentFrom, parseFredCsv, parseRssItems, newPress } from "../scripts/macro-fed.mjs";
import { readFileSync, existsSync } from "node:fs";
describe("équipe", () => {
  it("prénoms uniques, workflows existants, docs/equipe.md les cite tous", () => {
    expect(new Set(ROBOTS.map((r) => r.prenom)).size).toBe(ROBOTS.length);
    const doc = readFileSync("docs/equipe.md", "utf8");
    for (const r of ROBOTS) { expect(existsSync(`.github/workflows/${r.workflow}`)).toBe(true); expect(doc).toContain(r.prenom); }
  });
  it("Victor : ok, en retard, erreur de workflow ; jours de problème cumulés", () => {
    const now = new Date("2026-12-25T12:00:00Z");
    const files = { "data/derivatives.json": { updated_at: "2026-12-23T00:00:00Z" }, "data/news-feed.json": { updated_at: "2026-12-25T11:00:00Z" } };
    const robots = [{ prenom: "Théo", role: "r", workflow: "a.yml", file: "data/derivatives.json", maxAgeH: 32 }, { prenom: "Noé", role: "r", workflow: "b.yml", file: "data/news-feed.json", maxAgeH: 3 }];
    const res = evaluate(robots, now, (p) => files[p] || null, { "b.yml": [{ conclusion: "failure", createdAt: "x" }] }, { robots: [{ prenom: "Théo", jours_de_probleme: 1, jour: "2026-12-24" }] });
    expect(res[0].statut).toBe("en_retard");
    expect(res[0].jours_de_probleme).toBe(2);
    expect(res[1].statut).toBe("erreur");
    expect(suggestions(res).join(" ")).toContain("corrige Théo");
  });
  it("Fabien : séries FRED, emploi et position de la Fed", () => {
    const s = parseFredSeries("DATE,PAYEMS\n2026-10-01,159000\n2026-11-01,158994\n2026-12-01,.\n", "PAYEMS");
    expect(s).toHaveLength(2);
    expect(employmentFrom([{ date: "2026-11-01", value: 4 }], s)).toMatchObject({ reference_month: "2026-11", unemployment_rate_pct: 4, nonfarm_payrolls_change_k: -6 });
    expect(employmentFrom([], s)).toBeNull();
    expect([stanceFromChange(0.25), stanceFromChange(-0.5), stanceFromChange(0), stanceFromChange(null)]).toEqual(["hawkish", "dovish", "neutre", null]);
  });
  it("Fabien : parse FRED et RSS, détecte un nouveau communiqué", () => {
    expect(parseFredCsv("DATE,DGS10\n2026-12-22,5.02\n2026-12-23,.\n", "DGS10")).toEqual({ date: "2026-12-22", value: 5.02 });
    expect(parseFredCsv("x", "DGS10")).toBeNull();
    const xml = "<rss><item><title><![CDATA[FOMC statement]]></title><link>http://f/1</link><pubDate>Tue, 09 Dec 2026 19:00:00 GMT</pubDate></item><item><title>B</title><link>http://f/2</link></item></rss>";
    const it = parseRssItems(xml);
    expect(it[0]).toEqual({ title: "FOMC statement", url: "http://f/1", date: "2026-12-09" });
    expect(newPress(it, ["http://f/2"]).map((x) => x.url)).toEqual(["http://f/1"]);
  });
});

describe("équipe — Clara et Inès surveillées", () => {
  const now = new Date("2026-12-27T12:00:00Z");
  const find = (n) => ROBOTS.find((r) => r.prenom === n);
  it("Clara en retard si son rapport date de plus de 48 h", () => {
    const html = (d) => ({ "rapports/latest.html": { _raw: `<title>Rapport d'équipe AguilaRadar — ${d}</title>` } });
    const ok = evaluate([find("Clara")], now, (p) => html("27/12/2026")[p] || null, {}, null)[0];
    const late = evaluate([find("Clara")], now, (p) => html("20/12/2026")[p] || null, {}, null)[0];
    expect(ok.statut).toBe("ok");
    expect(late.statut).toBe("en_retard");
  });
  it("Inès en retard si aucun passage depuis plus de 30 h, ok sinon", () => {
    const run = (h) => ({ "resolve-due.yml": [{ conclusion: "success", createdAt: new Date(now - h * 3600e3).toISOString() }] });
    expect(evaluate([find("Inès")], now, () => null, run(5), null)[0].statut).toBe("ok");
    expect(evaluate([find("Inès")], now, () => null, run(40), null)[0].statut).toBe("en_retard");
  });
});
