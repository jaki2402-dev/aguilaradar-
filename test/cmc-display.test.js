import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { loadPage } from "./helpers/loadPage.js";

// data/cmc-favoris.json (scripts/cmc-snapshot.py) : valeurs réelles de CTSI au 10/10/2026.
const CMC = {
  as_of: "2026-10-10T22:55:00Z",
  assets: {
    CTSI: {
      cmc_id: 5444,
      price_usd: 0.0353061,
      rank: 519,
      change_pct: { "24h": 4.32, "7d": 17.49, "30d": 48.84, "90d": 52.3, "1y": -26.56, ytd: 6.16 },
      technical: { rsi14: 71.02, sma200: 0.027135, macd_histogram: 0.00030654 },
    },
    BTC: { cmc_id: 1, price_usd: 82990.22, rank: 1, change_pct: { "90d": 30.17, "1y": -27.3 }, technical: null },
  },
};

// data/technical-favoris.json réel (robot technical-daily, 11/10/2026 02h UTC).
const ROBOT = JSON.parse(readFileSync(new URL("./fixtures/technical-favoris-20261011.json", import.meta.url), "utf-8"));

// Titre (avec sa bulle « ? » de glossaire) et valeur sont deux éléments distincts, espacés en CSS.
const rowText = (li) => [...li.children].map((c) => c.textContent.replace(/\?/g, "").trim()).join(" ");

// Même fichier avec le verdict proposé par la règle du moteur (ajouté le 11/10 à 09h, valeurs réelles).
const WITH_RULE = JSON.parse(JSON.stringify(ROBOT));
for (const a of Object.values(WITH_RULE.assets)) a.proposed_verdict = { rule: "retour_moyenne_rsi", verdict: "ACHAT", confidence_pct: 61, sample_n: 66, basis: "RSI < 70" };
WITH_RULE.assets.CTSI.proposed_verdict = { rule: "retour_moyenne_rsi", verdict: "VENTE", confidence_pct: 44, sample_n: 16, context: "élan du bitcoin négatif", context_n: 4, basis: "RSI 72 ≥ 70 : hausse étirée, repli plus fréquent ensuite" };

describe("fiche détaillée : règle du moteur appliquée aujourd'hui", () => {
  it("en tête du bloc, avec son taux de réussite mesuré", () => {
    const dom = loadPage(["config.js", "prices.js", "detail.js"], { html: "<!doctype html><html><body><div id='out'></div></body></html>" });
    dom.window.aguilaradarData = { technicalFavoris: WITH_RULE };
    const out = dom.window.document.getElementById("out");
    out.innerHTML = dom.window.renderDailyTechnicalSection("CTSI");
    expect(rowText(out.querySelector(".cmc-rows li"))).toBe("Règle du moteur aujourd'hui VENTE — confiance mesurée 44 % (élan du bitcoin négatif), sur 16 cas passés");
  });
});

describe("fiche détaillée : analyse technique du jour", () => {
  function render(ticker, data) {
    const dom = loadPage(["config.js", "prices.js", "detail.js"], { html: "<!doctype html><html><body><div id='out'></div></body></html>" });
    dom.window.aguilaradarData = data;
    const out = dom.window.document.getElementById("out");
    out.innerHTML = dom.window.renderDailyTechnicalSection(ticker);
    return out;
  }

  it("robot quotidien (prioritaire) : phrase de lecture, tendance + croisement, RSI, élan, volatilité, repli, évolutions", () => {
    const out = render("CTSI", { technicalFavoris: ROBOT, cmcFavoris: CMC });
    expect(out.querySelector(".text-resume").textContent).toBe("Tendance de fond haussière (+28 % vs moyenne 200 j), élan positif ; RSI 72 : surachat, mouvement étiré.");
    expect(out.textContent).toContain("calcul quotidien sur 1 an d'historique du 11/10");
    expect([...out.querySelectorAll(".cmc-rows li")].map(rowText)).toEqual([
      "Cours / moyenne 200 j +28 % (au-dessus) · MM50 au-dessus de la MM200",
      "RSI 14 j 72 — zone de surachat",
      "MACD élan haussier",
      "Volatilité 30 j 74 % par an",
      "Depuis le plus haut sur 1 an −44 %",
      "Évolution 30 j +46 % · 90 j +55 % · 1 an −33 %",
    ]);
  });

  it("sans fichier du robot : relevé CoinMarketCap (CTSI, RSI en surachat, cours 30 % au-dessus de la MM200)", () => {
    const rows = [...render("CTSI", { cmcFavoris: CMC }).querySelectorAll(".cmc-rows li")].map(rowText);
    expect(rows).toEqual([
      "Cours / moyenne 200 j +30 % (au-dessus)",
      "RSI 14 j 71 — zone de surachat",
      "MACD élan haussier",
      "Évolution 90 j +52 % · 1 an −27 % · depuis janvier +6 %",
    ]);
  });

  it("CoinMarketCap sans analyse technique (BTC ce jour-là) : seulement les évolutions", () => {
    const rows = [...render("BTC", { cmcFavoris: CMC }).querySelectorAll(".cmc-rows li")].map(rowText);
    expect(rows).toEqual(["Évolution 90 j +30 % · 1 an −27 %"]);
  });

  it("rien si aucune source n'a l'actif", () => {
    expect(render("CTSI", {}).innerHTML).toBe("");
    expect(render("LINK", { cmcFavoris: CMC }).innerHTML).toBe("");
  });
});

describe("Assistant : analyse technique et fiabilité mesurée dans le contexte de l'IA", () => {
  async function context(extra) {
    const dom = loadPage(["config.js", "assistant.js"]);
    dom.window.aguilaradarData = { verdicts: [], engineHistory: {}, marketContext: {}, ...extra };
    await dom.window.ensureChatData();
    return dom.window.buildAiContext();
  }

  it("robot : une ligne compacte par favori, dans l'ordre des favoris", async () => {
    const ctx = await context({ technicalFavoris: ROBOT, cmcFavoris: CMC });
    expect(ctx).toContain("Analyse technique des favoris (calcul quotidien du 11/10) : BTC : RSI14 43, +15 % vs moyenne 200 j, MACD baissier, volatilité 39 %/an, 30 j +8 %, 90 j +33 %, 1 an -25 % ; ETH : RSI14 29 (survente)");
    expect(ctx).toContain("CTSI : RSI14 72 (surachat), +28 % vs moyenne 200 j, MACD haussier");
    expect(ctx).not.toContain("CoinMarketCap des favoris");
  });

  it("robot : règle du moteur par favori quand elle existe", async () => {
    expect(await context({ technicalFavoris: WITH_RULE })).toContain("CTSI : RSI14 72 (surachat), +28 % vs moyenne 200 j, MACD haussier, volatilité 74 %/an, règle du moteur : VENTE (juste 44 % du temps)");
  });

  it("robot : fiabilité mesurée du moteur, avec le cas du RSI en surachat", async () => {
    expect(await context({ technicalFavoris: ROBOT })).toContain(
      "Fiabilité mesurée du moteur sur 82 verdicts vérifiés : 25.6 % d'exacts. Il a dit ATTENTE 66 fois alors que le marché est resté stable dans 19 cas, monté nettement dans 44 et baissé dans 19. Verdicts émis avec un RSI ≥ 70 : 16, dont 4 suivis d'une hausse et 7 d'une baisse."
    );
  });

  it("sans robot : relevé CoinMarketCap, surachat signalé", async () => {
    expect(await context({ cmcFavoris: CMC })).toContain(
      "Analyse technique CoinMarketCap des favoris (relevé du 10/10) : BTC : 90 j +30 %, 1 an -27 % ; CTSI : RSI14 71 (surachat), +30 % vs moyenne 200 j, MACD haussier, 90 j +52 %, 1 an -27 %."
    );
  });

  it("rien quand aucun fichier n'existe", async () => {
    const ctx = await context({});
    expect(ctx).not.toContain("Analyse technique");
    expect(ctx).not.toContain("Fiabilité mesurée");
  });
});

describe("onglet Favoris : comparatif technique des 15", () => {
  function render(data) {
    const dom = loadPage(["config.js", "prices.js", "insights.js"], { html: "<!doctype html><html><body><div id='favoris-technical'></div><div id='engine-technical-backtest'></div></body></html>" });
    dom.window.renderFavorisTechnical(data);
    dom.window.renderTechnicalBacktest(data);
    return dom.window.document;
  }

  it("synthèse visible sans rien ouvrir, tableau trié par tendance de fond", () => {
    const doc = render(ROBOT);
    expect(doc.querySelector(".tech-compare summary .hint").textContent).toBe("15/15 au-dessus de leur moyenne 200 j · surachat : CTSI · survente : ETH, GRT, ONDO");
    const rows = [...doc.querySelectorAll("#favoris-technical tbody tr")];
    expect(rows).toHaveLength(15);
    expect(rows.map((r) => r.querySelector("th").textContent).slice(0, 3)).toEqual(["PEAQ", "AIOZ", "ARB"]);
    const ctsi = rows.find((r) => r.querySelector("th").textContent === "CTSI");
    expect([...ctsi.querySelectorAll("td")].map((c) => c.textContent)).toEqual(["+28\u00a0%", "72 surachat", "haussier", "+46\u00a0%", "74\u00a0%"]);
  });

  it("synthèse : verdicts de la règle du moteur en tête", () => {
    const doc = render(WITH_RULE);
    expect(doc.querySelector(".tech-compare summary .hint").textContent).toBe("règle du moteur : 14 ACHAT, VENTE CTSI · 15/15 au-dessus de leur moyenne 200 j · surachat : CTSI · survente : ETH, GRT, ONDO");
  });

  it("onglet Moteur : constats chiffrés et tableau des issues réelles", () => {
    const doc = render(ROBOT);
    const lead = [...doc.querySelectorAll("#engine-technical-backtest .text-resume")].map((p) => p.textContent);
    expect(lead[0]).toBe("Sur 82 verdicts vérifiés (depuis le 07/08), le moteur a vu juste dans 25,6 % des cas.");
    expect(lead[1]).toBe("Il a répondu ATTENTE 66 fois (80 %), alors que le cours est resté stable dans seulement 19 cas (23 %) : il a monté nettement dans 44 cas et baissé dans 19.");
    expect(lead[2]).toBe("Quand le RSI 14 j dépassait 70 le jour du verdict (16 cas), le cours a ensuite monté nettement dans 25 % des cas et baissé dans 44 %, contre 61 % et 18 % avec un RSI neutre.");
    const labels = [...doc.querySelectorAll("#engine-technical-backtest tbody th")].map((th) => th.textContent);
    expect(labels).toEqual(["RSI ≥ 70 (surachat)", "RSI neutre", "Cours au-dessus de la MM200", "Cours sous la MM200", "Tous les verdicts"]);
  });

  it("onglet Moteur : règles candidates, passé et test réel côte à côte", () => {
    const rules = {
      registered_at: "2026-10-11T09:00:00Z",
      definitions: { moteur: { name: "Moteur actuel", rule: "Le verdict émis, tel quel" }, toujours_achat: { name: "Toujours ACHAT (référence)", rule: "ACHAT à chaque fois" } },
      retrospective: { n: 82, results: { moteur: { correct: 21, pct: 25.6 }, toujours_achat: { correct: 44, pct: 53.7 } } },
      prospective: { n: 0, results: { moteur: { correct: 0, pct: null }, toujours_achat: { correct: 0, pct: null } } },
    };
    const doc = render({ ...ROBOT, backtest: { ...ROBOT.backtest, rules } });
    const tables = doc.querySelectorAll("#engine-technical-backtest table");
    expect(tables).toHaveLength(2);
    expect([...tables[1].querySelectorAll("thead th")].map((th) => th.textContent)).toEqual(["Règle", "Passé (82)", "Test réel (0)"]);
    expect([...tables[1].querySelectorAll("tbody tr")].map((tr) => tr.textContent)).toEqual(["Moteur actuel25,6\u00a0%—", "Toujours ACHAT (référence)53,7\u00a0%—"]);
    expect(doc.getElementById("engine-technical-backtest").textContent).toContain("fixées le 11/10 avant de connaître les issues");
  });

  it("onglet Moteur : règle en place, fiabilité mesurée et auto-correction visibles", () => {
    const engine_rule = {
      id: "retour_moyenne_rsi", name: "Retour à la moyenne (RSI)", rule: "VENTE si RSI ≥ 70, sinon ACHAT", since: "2026-10-11T10:00:00Z",
      selection: { window: 30, margin_pts: 5, window_n: 30, scores: { retour_moyenne_rsi: 63.3, tendance_pure: 40 } },
      calibration: { ACHAT: { n: 66, correct: 40, pct: 61 }, VENTE: { n: 16, correct: 7, pct: 44 } },
      history: [],
    };
    const doc = render({ ...ROBOT, engine_rule });
    const box = doc.querySelector("#engine-technical-backtest .engine-rule-box").textContent.replace(/\s+/g, " ");
    expect(box).toContain("Règle du moteur en place : Retour à la moyenne (RSI) (depuis le 11/10).");
    expect(box).toContain("ACHAT juste 61 % du temps (66 cas) · VENTE juste 44 % du temps (16 cas)"); // \s+ a normalisé les espaces insécables
    expect(box).toContain("rejouées sur les 30 derniers verdicts vérifiés — retour_moyenne_rsi 63,3 % · tendance_pure 40 %");
  });

  it("sans fichier : rien dans Favoris, message honnête dans Moteur", () => {
    const doc = render(null);
    expect(doc.getElementById("favoris-technical").innerHTML).toBe("");
    expect(doc.getElementById("engine-technical-backtest").textContent).toContain("pas encore disponible");
  });
});

describe("onglet Moteur : laboratoire (données réelles du 11/10)", () => {
  const LAB = JSON.parse(readFileSync(new URL("./fixtures/engine-lab-20261011.json", import.meta.url), "utf-8"));
  function render(lab) {
    const dom = loadPage(["config.js", "prices.js", "insights.js"], { html: "<!doctype html><html><body><div id='engine-lab'></div></body></html>" });
    dom.window.renderEngineLab(lab);
    return dom.window.document.getElementById("engine-lab");
  }

  it("taille et période réelles, indicateurs prédictifs, test de la correction", () => {
    const lead = [...render(LAB).querySelectorAll(".text-resume")].map((p) => p.textContent);
    expect(lead[0]).toBe("2 350 cas réels (du 29/04 au 04/10) : apprentissage avant le 02/08, notation après.");
    expect(lead[1]).toContain("Élan du bitcoin — plus bas → plus de hausses (-12,5 et -31,3 points de hausses)");
    expect(lead[1]).toContain("Peur / cupidité — plus haut → plus de hausses (+12,1 et +29,2 points de hausses)");
    expect(lead[2]).toBe("Correction par l'analyse des erreurs : écartée — apprise sur l'ancienne période, elle donnerait 43,5\u00a0% sur la récente contre 52,6\u00a0% sans elle.");
  });

  it("classement des règles : la règle en place est marquée, chiffres tels quels", () => {
    const rows = [...render(LAB).querySelectorAll("tbody tr")].map((tr) => [...tr.children].map((c) => c.textContent.replace(/\s+/g, " ")).join(" | "));
    expect(rows[0]).toBe("Retour à la moyenne prudent | 21,8 % | 55,6 % | 63,3 %");
    expect(rows).toContain("Retour à la moyenne (RSI) ✓ | 22,5 % | 52,6 % | 70 %");
  });

  it("référence naïve affichée, et correction sans gain dite sans gain", () => {
    const lab = { ...LAB, actual_valid: { ACHAT: 56, ATTENTE: 223, VENTE: 696 }, selected: "x", rules: { x: { name: "X", train: 30, valid: 65.7, real_recent: 16.7 } }, corrections: { used: false, test: { raw_valid: 65.7, corrected_valid: 65.7 } } };
    const lead = [...render(lab).querySelectorAll(".text-resume")].map((p) => p.textContent.replace(/\s+/g, " "));
    expect(lead.join(" ")).toContain("aucun gain (65,7 % avec ou sans elle)");
    expect(lead.join(" ")).toContain("toujours VENTE donnerait 71,4 %");
    expect(lead.join(" ")).toContain("ne la bat pas");
  });

  it("sans fichier : message honnête", () => {
    expect(render(null).textContent).toContain("pas encore disponible");
  });
});
