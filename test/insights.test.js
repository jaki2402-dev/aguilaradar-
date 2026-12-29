import { describe, it, expect } from "vitest";
import { loadPage, setGlobal, runScript } from "./helpers/loadPage.js";

describe("insights.js — computeProvisionalStanding", () => {
  function pageWithPrice(prices) {
    const dom = loadPage(["config.js", "prices.js", "insights.js"]);
    // latestFavorisPrices est un `let` de prices.js, lu par cette fonction — voir la note
    // dans loadPage.js sur pourquoi ça passe par setGlobal plutôt que dom.window.xxx =.
    setGlobal(dom, "latestFavorisPrices", prices);
    return dom;
  }

  it("is on track for an ACHAT verdict when the price has moved up, and caps progress at 100%", () => {
    const dom = pageWithPrice({ bitcoin: { eur: 60000 } });
    const standing = dom.window.computeProvisionalStanding({ asset: "bitcoin", verdict: "ACHAT", price_at_issue: 55000, threshold_pct: 5 });
    expect(standing.onTrack).toBe(true);
    expect(standing.interimMovePct).toBeCloseTo(9.0909, 3);
    expect(standing.progressPct).toBe(100); // (9.09/5)*100 > 100, plafonné
  });

  it("is on track for a VENTE verdict when the price has moved down", () => {
    const dom = pageWithPrice({ bitcoin: { eur: 60000 } });
    const standing = dom.window.computeProvisionalStanding({ asset: "bitcoin", verdict: "VENTE", price_at_issue: 65000, threshold_pct: 5 });
    expect(standing.onTrack).toBe(true);
    expect(standing.interimMovePct).toBeLessThan(0);
  });

  it("is on track for an ATTENTE verdict only while the move stays within the threshold band, with unclamped progress below 100%", () => {
    const dom = pageWithPrice({ bitcoin: { eur: 60000 } });
    const standing = dom.window.computeProvisionalStanding({ asset: "bitcoin", verdict: "ATTENTE", price_at_issue: 59000, threshold_pct: 5 });
    expect(standing.onTrack).toBe(true);
    expect(standing.progressPct).toBeLessThan(100);
    expect(standing.progressPct).toBeGreaterThan(0);
  });

  it("returns null when there is no live price yet for that asset", () => {
    const dom = pageWithPrice({});
    expect(dom.window.computeProvisionalStanding({ asset: "unknown-coin", verdict: "ACHAT", price_at_issue: 1 })).toBeNull();
  });
});

describe("insights.js — renderWeeklyDigest (fenêtre glissante de 7 jours)", () => {
  it("includes items from exactly 7 days ago (inclusive) and excludes anything older", () => {
    const dom = loadPage(["insights.js"], { html: `<!doctype html><html><body><div id="weekly-digest"></div></body></html>` });
    dom.window.Date.now = () => new Date("2026-08-17T12:00:00Z").getTime();

    const verdicts = [
      { issued_at: "2026-08-10T13:00:00Z" }, // 1h a l'interieur de la fenetre
      { issued_at: "2026-08-10T11:00:00Z" }, // 1h a l'exterieur -> exclu
      { issued_at: "2026-08-10T12:00:00Z", outcome: { resolved_at: "2026-08-12T00:00:00Z", verdict_correct: true } }, // exactement 7j -> inclus (>=)
    ];
    const opportunities = { opportunities: [{ flagged_at: "2026-08-16T00:00:00Z" }, { flagged_at: "2026-07-01T00:00:00Z" }] };
    const alerts = [{ triggered_at: "2026-08-15T00:00:00Z" }, { triggered_at: "2026-08-16T00:00:00Z" }];

    dom.window.renderWeeklyDigest(verdicts, opportunities, alerts);
    const html = dom.window.document.getElementById("weekly-digest").innerHTML;

    expect(html).toContain("Verdicts émis (7j)</div><div class=\"stat-value\">2<");
    expect(html).toContain("Vérifiés (7j)</div><div class=\"stat-value\">1 (1 juste)<");
    expect(html).toContain("Opportunités (7j)</div><div class=\"stat-value\">1<");
    expect(html).toContain("Alertes (7j)</div><div class=\"stat-value\">2<");
  });
});

describe("insights.js — renderMarketContext (contexte macro : stablecoins/emploi/ETF/or/Fed)", () => {
  function pageWithContext() {
    return loadPage(["config.js", "viz.js", "prices.js", "cards.js", "insights.js"], { html: `<!doctype html><html><body><div id="market-context-body"></div></body></html>` });
  }

  it("valeurs de secours du robot : Trésor 10 ans (FRED) et stablecoins sur 7 jours (DefiLlama), relevés réels du 11/10", () => {
    const dom = pageWithContext();
    const ctx = { last_computed_at: "2026-10-11T08:45:00Z", stablecoins: { dominance_pct: 10.4, supply_trend_7d_pct: null }, fed_policy: { funds_rate_range: "3.75%-4.00%", treasury_yield_10y_pct: null } };
    const gauges = { treasury_10y: { pct: 4.14, date: "2026-10-09" }, stablecoins: { total_usd: 292070924236, change_7d_pct: 0.42 } };
    dom.window.renderMarketContext(ctx, gauges, null);
    const text = dom.window.document.getElementById("market-context-body").textContent;
    expect(text).toContain("Trésor US 10 ans");
    expect(text).toContain("4,14 %");
    expect(text).toContain("FRED, séance du 09/10");
    expect(text).toContain("292,07 Md$ (+0,42 % sur 7 jours, DefiLlama)");
    // La valeur de la routine, quand elle existe, garde la priorité.
    dom.window.renderMarketContext({ ...ctx, fed_policy: { treasury_yield_10y_pct: 4.2 } }, gauges, null);
    expect(dom.window.document.getElementById("market-context-body").textContent).not.toContain("FRED");
  });

  it("affiche les valeurs réelles (stablecoins/emploi/ETF/or/Fed) quand tous les champs sont renseignés", () => {
    const dom = pageWithContext();
    dom.window.renderMarketContext({
      last_computed_at: "2026-08-31T00:38:00Z",
      stablecoins: { dominance_pct: 11.11, note: "Note stablecoins." },
      employment_us: { unemployment_rate_pct: 4.1, market_reaction_note: "Note emploi." },
      etf_flows: { btc_etf_net_flow_usd: -201900000, note: "Note ETF." },
      gold: { spot_usd_per_oz: 2415.3, note: "Note or." },
      fed_policy: { funds_rate_range: "4.25%-4.50%", treasury_yield_10y_pct: 4.28, note: "Note Fed." },
    });
    const html = dom.window.document.getElementById("market-context-body").innerHTML;
    expect(html).toContain("11,1 %"); // dominance stablecoins
    expect(html).toContain("4,1 %"); // chômage
    expect(html).toMatch(/\$2\s*415/); // or, arrondi (espace insécable via toLocaleString)
    expect(html).toContain("4.25%-4.50%"); // taux Fed cible
    expect(html).toContain("4,28 %"); // rendement Trésor 10 ans
    expect(html).toContain("Note or.");
    expect(html).toContain("Note Fed.");
  });

  it("affiche des tirets pour l'or et la Fed tant que la routine ne les a pas encore renseignés, sans casser le reste déjà présent", () => {
    const dom = pageWithContext();
    dom.window.renderMarketContext({
      last_computed_at: "2026-08-31T00:38:00Z",
      stablecoins: { dominance_pct: 11.11 },
      employment_us: { unemployment_rate_pct: 4.1 },
      etf_flows: { btc_etf_net_flow_usd: -201900000 },
      // gold / fed_policy absents : jamais un chiffre inventé pour combler.
    });
    const html = dom.window.document.getElementById("market-context-body").innerHTML;
    expect(html).toContain("11,1 %");
    // Le label porte désormais une bulle d'aide glossaire (info-tip) avant la fermeture du
    // </div> — on vérifie label et valeur séparément plutôt qu'une sous-chaîne contiguë.
    expect(html).toContain("Or (once, USD)");
    expect(html).toContain("Taux Fed (cible)");
    expect(html).toContain("Trésor US 10 ans");
    expect(html.match(/stat-value">—</g).length).toBe(3);
  });

  it("or absent côté routine : affiche le relevé du robot (jetons or) comme une approximation datée", () => {
    const dom = pageWithContext();
    dom.window.renderMarketContext(
      { last_computed_at: "2026-10-10T08:50:00Z", gold: { spot_usd_per_oz: null, note: "Aucun cours spot daté trouvé, laissé à null." } },
      { gold: { usd_per_oz: 4182.45, as_of: "2026-10-10T15:56:00Z" } }
    );
    const html = dom.window.document.getElementById("market-context-body").innerHTML;
    expect(html).toMatch(/≈ \$4\s*182/);
    expect(html).toContain("jetons adossés à l'or");
    expect(html).toContain("10/10 15:56");
    expect(html).not.toContain("laissé à null"); // la note "pas de cours" contredirait la valeur affichée
  });

  it("or trouvé par la routine : il reste prioritaire sur le relevé du robot", () => {
    const dom = pageWithContext();
    dom.window.renderMarketContext(
      { last_computed_at: "2026-10-10T08:50:00Z", gold: { spot_usd_per_oz: 4150, note: "Cours LBMA." } },
      { gold: { usd_per_oz: 4182.45, as_of: "2026-10-10T15:56:00Z" } }
    );
    const html = dom.window.document.getElementById("market-context-body").innerHTML;
    expect(html).toMatch(/\$4\s*150/);
    expect(html).not.toContain("≈");
    expect(html).toContain("Cours LBMA.");
  });

  // Valeurs réelles relevées via le connecteur CoinMarketCap le 10/10/2026 (get_global_metrics_latest).
  const cmcBlock = {
    as_of: "2026-10-10T22:30:00Z",
    altcoin_season_index: 64,
    open_interest_usd: 378.07e9,
    open_interest_change_7d_pct: -12.34,
    funding_rate_avg_pct: 0.0042474,
    btc_liquidations_24h_usd: 3.67e6,
    btc_etf_aum_usd: 108.82e9,
    eth_etf_aum_usd: 14.6e9,
    source: "CoinMarketCap get_global_metrics_latest",
  };

  it("affiche la rangée levier/rotation (data/crypto-global.json) quand la routine l'a écrite", () => {
    const dom = pageWithContext();
    dom.window.renderMarketContext({ last_computed_at: "2026-10-10T08:50:00Z" }, null, cmcBlock);
    const html = dom.window.document.getElementById("market-context-body").innerHTML;
    expect(html).toContain("64/100");
    expect(html).toMatch(/378,07\sMd\$/);
    expect(html).toMatch(/−12,3\s%\ssur 7 j/);
    expect(html).toMatch(/\+0,0042\s%/);
    expect(html).toMatch(/108,82\sMd\$/);
    expect(html).toMatch(/3,67\sM\$/);
    expect(html).toContain("CoinMarketCap, relevé le 10/10 22:30 UTC");
    expect(html).toContain('data-tip="Indice CoinMarketCap de 0 à 100'); // bulle glossaire
  });

  it("n'affiche rien de CoinMarketCap tant que data/crypto-global.json n'existe pas (chargé comme null)", () => {
    const dom = pageWithContext();
    dom.window.renderMarketContext({ last_computed_at: "2026-10-10T08:50:00Z" }, null, null);
    expect(dom.window.document.getElementById("market-context-body").innerHTML).not.toContain("Saison des altcoins");
  });

  it("flux ETF en dollars avec son signe (régression : affiché en Md€/M€ et sans signe négatif)", () => {
    const dom = pageWithContext();
    dom.window.renderMarketContext({ last_computed_at: "2026-10-10T08:50:00Z", etf_flows: { btc_etf_net_flow_usd: -201900000 } });
    const html = dom.window.document.getElementById("market-context-body").innerHTML;
    expect(html).toMatch(/−201,9\sM\$/);
    expect(html).not.toContain("€");
  });

  it("highlights a key figure inside a market-context note (highlightKeyInfo, not a bare escapeHtml)", () => {
    const dom = pageWithContext();
    dom.window.renderMarketContext({
      last_computed_at: "2026-08-31T00:38:00Z",
      stablecoins: { dominance_pct: 11.11, note: "Dominance en repli de 2,3 % ce mois-ci." },
    });
    expect(dom.window.document.querySelector("#market-context-body mark.hl-stat").textContent).toBe("2,3 %");
  });
});

describe("insights.js — renderSectorBreakdown (seuil de concentration partagé, THRESHOLDS.concentrationWarningPct)", () => {
  function pageWithBreakdown() {
    return loadPage(["config.js", "insights.js"], { html: `<!doctype html><html><body><div id="sector-breakdown"></div></body></html>` });
  }

  it("ne déclenche pas d'avertissement au seuil par défaut (30%) sur la répartition réelle des 15 favoris", () => {
    const dom = pageWithBreakdown();
    dom.window.renderSectorBreakdown([]);
    const html = dom.window.document.getElementById("sector-breakdown").innerHTML;
    expect(html).toContain("raisonnablement diversifiée");
  });

  it("déclenche l'avertissement dès que la concentration réelle dépasse THRESHOLDS.concentrationWarningPct, jamais un seuil recodé en dur ici", () => {
    const dom = pageWithBreakdown();
    // Mutation en place (pas de réaffectation : THRESHOLDS est un const) pour abaisser le seuil
    // sous la concentration max réelle des 15 favoris et vérifier que le rendu suit bien la
    // valeur vivante de THRESHOLDS plutôt qu'un "30" ou "0.3" figé dans la fonction.
    runScript(dom, "THRESHOLDS.concentrationWarningPct = 1;", "lower threshold");
    dom.window.renderSectorBreakdown([]);
    const html = dom.window.document.getElementById("sector-breakdown").innerHTML;
    expect(html).toContain("Concentration notable");
    expect(html).toContain("plus de 1%");
  });
});

describe("insights.js — initDayReplay (régression 3caff5e : accumulation d'écouteurs)", () => {
  it("only ever fires the render exactly once per change, no matter how many times initDayReplay was called before (e.g. across refreshes)", () => {
    const dom = loadPage(["insights.js"], {
      html: `<!doctype html><html><body><input id="replay-date"><div id="replay-result"></div></body></html>`,
    });

    // Simule 3 rafraichissements successifs (loadAllData rappelle initDayReplay a chaque fois
    // sans jamais retirer l'ecouteur precedent, avant le correctif).
    dom.window.initDayReplay({ verdicts: [] });
    dom.window.initDayReplay({ verdicts: [] });
    dom.window.initDayReplay({ verdicts: [] });

    let calls = 0;
    const original = dom.window.renderDayReplay;
    dom.window.renderDayReplay = (...args) => {
      calls++;
      return original(...args);
    };

    const input = dom.window.document.getElementById("replay-date");
    input.value = "2026-08-10";
    input.dispatchEvent(new dom.window.Event("change"));

    expect(calls).toBe(1); // avant le correctif : 3
  });
});

describe("insights.js — verdictCurrency (prix d'émission en $ ou en €)", () => {
  it("compares a USD-issued verdict with the USD price, not the EUR one", async () => {
    const { loadPage, setGlobal } = await import("./helpers/loadPage.js");
    const dom = loadPage(["config.js", "viz.js", "prices.js", "cards.js", "insights.js"]);
    setGlobal(dom, "latestFavorisPrices", { "the-graph": { usd: 0.0352, eur: 0.0306 } });
    const v = { asset: "the-graph", verdict: "ATTENTE", price_at_issue: 0.0352, threshold_pct: 5, issued_at: "2026-09-28T00:20:00Z" };
    expect(dom.window.verdictCurrency(v)).toBe("usd");
    expect(dom.window.computeProvisionalStanding(v).interimMovePct).toBeCloseTo(0, 5);
    expect(dom.window.verdictCurrency({ issued_at: "2026-09-13T23:26:00Z" })).toBe("eur");
    expect(dom.window.verdictCurrency({ asset: "cartesi", issued_at: "2026-10-03T07:18:00Z" })).toBe("eur");
    expect(dom.window.verdictCurrency({ currency: "USD" })).toBe("usd");
  });
});
