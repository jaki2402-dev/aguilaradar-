import { describe, it, expect, beforeEach } from "vitest";
import { loadPage, setGlobal, runScript } from "./helpers/loadPage.js";

const PORTFOLIO_FIXTURE_HTML = `<!doctype html><html><body>
  <div id="portfolio-totals"></div>
  <div id="portfolio-charts"></div>
  <div id="portfolio-body"></div>
  <p id="tx-mode-note"></p>
  <form id="tx-form">
    <select id="tx-asset"></select>
    <select id="tx-type">
      <option value="achat">Achat</option>
      <option value="vente">Vente</option>
      <option value="correction">Correction</option>
    </select>
    <input id="tx-price" type="number" step="any" min="0" />
    <input id="tx-qty" type="number" step="any" min="0" />
    <div class="tx-field">
      <input id="tx-invested-override" type="number" step="any" min="0" />
    </div>
    <div class="tx-field" id="tx-secret-field" hidden>
      <input id="tx-secret" type="password" />
    </div>
    <button id="tx-calc-btn" type="submit">Calculer</button>
  </form>
  <div id="tx-result"></div>
  <details id="tx-history-section">
    <div id="tx-history-body"></div>
  </details>
</body></html>`;

function pos(overrides) {
  return { cgId: "bitcoin", qty: 1, invested: 100, ...overrides };
}

describe("portfolio.js — renderPortfolio", () => {
  let dom;

  beforeEach(() => {
    dom = loadPage(["config.js", "viz.js", "prices.js", "portfolio.js", "allocation.js", "app.js"], { html: PORTFOLIO_FIXTURE_HTML });
  });

  it("computes value, P&L (€) and P&L (%) from the live price against the fixed invested capital", () => {
    setGlobal(dom, "latestFavorisPrices", { bitcoin: { eur: 100 } });
    dom.window.renderPortfolio({ positions: [pos({ qty: 3, invested: 100 })] }, []);
    const body = dom.window.document.getElementById("portfolio-body").textContent;
    expect(body).toContain("300,00"); // valeur = 3 * 100
    expect(body).toContain("100,00"); // investi, inchangé
    expect(body).toContain("+200,00"); // P&L = 300 - 100
    expect(body).toContain("200.00"); // P&L % = 200/100*100
  });

  it("renders a loss with a single leading minus sign (Math.abs + explicit sign, no double negative)", () => {
    setGlobal(dom, "latestFavorisPrices", { bitcoin: { eur: 60 } });
    dom.window.renderPortfolio({ positions: [pos({ qty: 2, invested: 300 })] }, []);
    const body = dom.window.document.getElementById("portfolio-body").textContent;
    // valeur = 120, investi = 300, P&L = -180 (-60 %)
    expect(body).toContain("-180,00");
    expect(body).toContain("-60.00");
    expect(body).not.toContain("--");
  });

  it("shows '—' for value/P&L and excludes the position from totals when no live price is available for it", () => {
    setGlobal(dom, "latestFavorisPrices", {});
    dom.window.renderPortfolio({ positions: [pos({ qty: 10, invested: 500 })] }, []);
    const bodyEl = dom.window.document.getElementById("portfolio-body");
    expect(bodyEl.textContent).toContain("—");
    expect(bodyEl.textContent).toContain("500,00"); // investi reste affiché même sans prix live
    const totals = dom.window.document.getElementById("portfolio-totals").textContent;
    expect(totals).toContain("0,00"); // mais exclue des totaux (pas de valeur calculable)
  });

  it("shows a pending row (qty/invested null) without inventing numbers, and excludes it from totals", () => {
    setGlobal(dom, "latestFavorisPrices", { bitcoin: { eur: 100 } });
    dom.window.renderPortfolio(
      {
        positions: [pos({ qty: 3, invested: 100 }), { cgId: "zelcash", qty: null, invested: null, pending: true }],
      },
      []
    );
    const bodyEl = dom.window.document.getElementById("portfolio-body");
    expect(bodyEl.textContent).toContain("En attente");
    const totals = dom.window.document.getElementById("portfolio-totals").textContent;
    expect(totals).toContain("300,00"); // seule la position bitcoin compte dans le total
  });

  it("aggregates value/invested/P&L across multiple positions into the totals block", () => {
    setGlobal(dom, "latestFavorisPrices", { bitcoin: { eur: 100 }, ethereum: { eur: 5 } });
    dom.window.renderPortfolio(
      {
        positions: [pos({ cgId: "bitcoin", qty: 3, invested: 150 }), pos({ cgId: "ethereum", qty: 20, invested: 20 })],
      },
      []
    );
    const totals = dom.window.document.getElementById("portfolio-totals").textContent;
    // valeur = 300 + 100 = 400, investi = 150 + 20 = 170, P&L = +230 (135.29 %)
    expect(totals).toContain("400,00");
    expect(totals).toContain("170,00");
    expect(totals).toContain("+230,00");
    expect(totals).toContain("135.29");
  });

  it("shows the badge of the most recent verdict (by issued_at) for that asset as advice", () => {
    setGlobal(dom, "latestFavorisPrices", { bitcoin: { eur: 100 } });
    const verdicts = [
      { asset: "bitcoin", verdict: "ACHAT", issued_at: "2026-08-01T00:00:00Z", reasoning: "ancien" },
      { asset: "bitcoin", verdict: "VENTE", issued_at: "2026-08-20T00:00:00Z", reasoning: "récent" },
    ];
    dom.window.renderPortfolio({ positions: [pos({ qty: 1, invested: 50 })] }, verdicts);
    const bodyEl = dom.window.document.getElementById("portfolio-body");
    expect(bodyEl.querySelector(".badge-vente")).not.toBeNull();
    expect(bodyEl.querySelector(".badge-achat")).toBeNull();
  });

  it("shows no advice badge when no verdict exists yet for that asset", () => {
    setGlobal(dom, "latestFavorisPrices", { bitcoin: { eur: 100 } });
    dom.window.renderPortfolio({ positions: [pos({ qty: 1, invested: 50 })] }, []);
    const bodyEl = dom.window.document.getElementById("portfolio-body");
    expect(bodyEl.querySelector(".badge-achat, .badge-vente, .badge-attente")).toBeNull();
  });

  it("escapes verdict reasoning before displaying it in the expanded detail (no HTML injection)", () => {
    setGlobal(dom, "latestFavorisPrices", { bitcoin: { eur: 100 } });
    const payload = "<img src=x onerror=alert(1)>";
    const verdicts = [{ asset: "bitcoin", verdict: "ACHAT", issued_at: "2026-08-20T00:00:00Z", reasoning: payload }];
    dom.window.renderPortfolio({ positions: [pos({ qty: 1, invested: 50 })] }, verdicts);
    const bodyEl = dom.window.document.getElementById("portfolio-body");
    expect(bodyEl.querySelector("img")).toBeNull();
    expect(bodyEl.textContent).toContain(payload);
  });

  it("shows an empty-state message when there are no positions", () => {
    dom.window.renderPortfolio({ positions: [] }, []);
    expect(dom.window.document.getElementById("portfolio-body").textContent).toContain("pas encore configuré");
  });

  it("does not throw when called with null portfolio/verdicts, and falls back to the empty state", () => {
    expect(() => dom.window.renderPortfolio(null, null)).not.toThrow();
    expect(dom.window.document.getElementById("portfolio-body").textContent).toContain("pas encore configuré");
  });

  it("recomputes value/P&L from cached positions when called with no arguments (price-tick refresh)", () => {
    setGlobal(dom, "latestFavorisPrices", { bitcoin: { eur: 100 } });
    dom.window.renderPortfolio({ positions: [pos({ qty: 2, invested: 100 })] }, []);
    expect(dom.window.document.getElementById("portfolio-body").textContent).toContain("200,00");

    setGlobal(dom, "latestFavorisPrices", { bitcoin: { eur: 200 } });
    dom.window.renderPortfolio();
    expect(dom.window.document.getElementById("portfolio-body").textContent).toContain("400,00");
  });

  it("shows Perf. globale as plain +/- text, without the ▲/▼ glyph (régression : rendu en icône emoji colorée à la taille hero-stat-value sur iOS)", () => {
    setGlobal(dom, "latestFavorisPrices", { bitcoin: { eur: 50 } });
    dom.window.renderPortfolio({ positions: [pos({ qty: 1, invested: 100 })] }, []);
    const totalsText = dom.window.document.getElementById("portfolio-totals").textContent;
    expect(totalsText).toContain("-50.00 %");
    expect(totalsText).not.toContain("▲");
    expect(totalsText).not.toContain("▼");
  });

  it("shows the weekly thesis freshness date in the totals block when a thesis exists, and omits it otherwise", () => {
    setGlobal(dom, "latestFavorisPrices", { bitcoin: { eur: 100 } });
    dom.window.renderPortfolio({ positions: [pos()] }, [], { generated_at: "2026-08-31T06:00:00Z", positions: {} });
    expect(dom.window.document.getElementById("portfolio-totals").textContent).toContain("Thèse hebdo");

    dom.window.renderPortfolio({ positions: [pos()] }, [], null);
    expect(dom.window.document.getElementById("portfolio-totals").textContent).not.toContain("Thèse hebdo");
  });
});

describe("portfolio.js — computePortfolioSummary (calcul pur, réutilisé par l'Assistant)", () => {
  const dom = loadPage(["config.js", "viz.js", "prices.js", "portfolio.js", "allocation.js", "app.js"]);
  const { computePortfolioSummary } = dom.window;

  it("calcule valeur/P&L/P&L% pour une position normale et l'inclut dans les totaux", () => {
    const summary = computePortfolioSummary({ positions: [pos({ qty: 2, invested: 100 })] }, { bitcoin: { eur: 100 } }, []);
    expect(summary.positions[0]).toMatchObject({ ticker: "BTC", value: 200, pnl: 100, pnlPct: 100 });
    expect(summary.totalValue).toBe(200);
    expect(summary.totalInvested).toBe(100);
  });

  it("marque une position pending quand qty/invested sont null, sans l'inclure dans les totaux", () => {
    const summary = computePortfolioSummary({ positions: [{ cgId: "zelcash", qty: null, invested: null, pending: true }] }, {}, []);
    expect(summary.positions[0].pending).toBe(true);
    expect(summary.positions[0].value).toBeNull();
    expect(summary.totalValue).toBe(0);
  });

  it("exclut une position sans prix live des totaux, sans la faire disparaître de la liste", () => {
    const summary = computePortfolioSummary({ positions: [pos({ qty: 2, invested: 100 })] }, {}, []);
    expect(summary.positions).toHaveLength(1);
    expect(summary.positions[0].value).toBeNull();
    expect(summary.totalValue).toBe(0);
    expect(summary.totalInvested).toBe(0);
  });

  it("attache le dernier verdict (verdict + raisonnement) de cet actif à sa position", () => {
    const verdicts = [
      { asset: "bitcoin", verdict: "ACHAT", issued_at: "2026-08-01T00:00:00Z", reasoning: "ancien" },
      { asset: "bitcoin", verdict: "VENTE", issued_at: "2026-08-20T00:00:00Z", reasoning: "récent" },
    ];
    const summary = computePortfolioSummary({ positions: [pos()] }, { bitcoin: { eur: 100 } }, verdicts);
    expect(summary.positions[0].verdict).toBe("VENTE");
    expect(summary.positions[0].reasoning).toBe("récent");
  });

  it("retombe sur le cgId comme ticker/nom quand l'actif n'est pas dans FAVORIS", () => {
    const summary = computePortfolioSummary({ positions: [{ cgId: "un-token-inconnu", qty: 1, invested: 10 }] }, {}, []);
    expect(summary.positions[0].ticker).toBe("un-token-inconnu");
  });

  it("attache la thèse hebdo (recommandation normalisée + conviction + constat) quand elle existe pour l'actif", () => {
    const thesis = {
      generated_at: "2026-08-31T06:00:00Z",
      positions: { bitcoin: { recommendation: "Renforcer", conviction: 8, constat: "Momentum institutionnel fort." } },
    };
    const summary = computePortfolioSummary({ positions: [pos()] }, { bitcoin: { eur: 100 } }, [], thesis);
    expect(summary.positions[0].recommendation).toBe("renforcer");
    expect(summary.positions[0].recommendationRaw).toBe("Renforcer");
    expect(summary.positions[0].conviction).toBe(8);
    expect(summary.positions[0].constat).toBe("Momentum institutionnel fort.");
    expect(summary.thesisGeneratedAt).toBe("2026-08-31T06:00:00Z");
  });

  it("normalise une recommandation accentuée/mal casée vers un slug ASCII (classe CSS), sans toucher au texte affiché", () => {
    const thesis = { positions: { bitcoin: { recommendation: " RÉDUIRE ", conviction: 3, constat: "x" } } };
    const summary = computePortfolioSummary({ positions: [pos()] }, { bitcoin: { eur: 100 } }, [], thesis);
    expect(summary.positions[0].recommendation).toBe("reduire");
    expect(summary.positions[0].recommendationRaw).toBe(" RÉDUIRE ");
  });

  it("laisse recommendation à null pour une valeur non reconnue, sans perdre le texte brut ni planter", () => {
    const thesis = { positions: { bitcoin: { recommendation: "Surpondérer fortement", conviction: 5, constat: "x" } } };
    const summary = computePortfolioSummary({ positions: [pos()] }, { bitcoin: { eur: 100 } }, [], thesis);
    expect(summary.positions[0].recommendation).toBeNull();
    expect(summary.positions[0].recommendationRaw).toBe("Surpondérer fortement");
  });

  it("n'attache aucune thèse à une position que le fichier thesis ne couvre pas encore", () => {
    const thesis = { positions: { ethereum: { recommendation: "Conserver", conviction: 6, constat: "x" } } };
    const summary = computePortfolioSummary({ positions: [pos({ cgId: "bitcoin" })] }, { bitcoin: { eur: 100 } }, [], thesis);
    expect(summary.positions[0].recommendation).toBeNull();
    expect(summary.positions[0].constat).toBeNull();
  });

  it("fonctionne normalement quand aucun fichier thesis n'existe encore (undefined)", () => {
    expect(() => computePortfolioSummary({ positions: [pos()] }, { bitcoin: { eur: 100 } }, [])).not.toThrow();
    const summary = computePortfolioSummary({ positions: [pos()] }, { bitcoin: { eur: 100 } }, []);
    expect(summary.positions[0].recommendation).toBeNull();
    expect(summary.thesisGeneratedAt).toBeNull();
  });
});

describe("portfolio.js — grille de tuiles et repli/dépli", () => {
  let dom;

  beforeEach(() => {
    dom = loadPage(["config.js", "viz.js", "prices.js", "portfolio.js", "allocation.js", "app.js"], { html: PORTFOLIO_FIXTURE_HTML });
  });

  it("rend une tuile .portfolio-tile par position, dans une grille .portfolio-tile-grid", () => {
    setGlobal(dom, "latestFavorisPrices", { bitcoin: { eur: 100 }, ethereum: { eur: 100 } });
    dom.window.renderPortfolio(
      { positions: [pos({ cgId: "bitcoin" }), pos({ cgId: "ethereum" })] },
      []
    );
    const bodyEl = dom.window.document.getElementById("portfolio-body");
    expect(bodyEl.querySelector(".portfolio-tile-grid")).not.toBeNull();
    expect(bodyEl.querySelectorAll(".portfolio-tile").length).toBe(2);
  });

  it("bascule la classe expanded (et aria-expanded) au clic sur une tuile", () => {
    setGlobal(dom, "latestFavorisPrices", { bitcoin: { eur: 100 } });
    dom.window.renderPortfolio({ positions: [pos()] }, []);
    const tile = dom.window.document.querySelector(".portfolio-tile.clickable");
    expect(tile.classList.contains("expanded")).toBe(false);
    tile.click();
    expect(tile.classList.contains("expanded")).toBe(true);
    expect(tile.getAttribute("aria-expanded")).toBe("true");
    tile.click();
    expect(tile.classList.contains("expanded")).toBe(false);
  });

  it("une tuile en attente n'est pas cliquable", () => {
    dom.window.renderPortfolio({ positions: [{ cgId: "zelcash", qty: null, invested: null, pending: true }] }, []);
    const bodyEl = dom.window.document.getElementById("portfolio-body");
    expect(bodyEl.querySelector(".portfolio-tile.clickable")).toBeNull();
    expect(bodyEl.textContent).toContain("En attente");
  });

  it("garde une tuile dépliée ouverte à travers un re-rendu déclenché par le tick de prix (régression : le innerHTML complet refermait tout au bout de 60s)", () => {
    setGlobal(dom, "latestFavorisPrices", { bitcoin: { eur: 100 } });
    dom.window.renderPortfolio({ positions: [pos()] }, []);
    const tile = () => dom.window.document.querySelector(".portfolio-tile.clickable");
    tile().click();
    expect(tile().classList.contains("expanded")).toBe(true);

    // Simule le tick de 60s : renderPortfolio() rappelé sans argument, comme le fait refreshPrices().
    setGlobal(dom, "latestFavorisPrices", { bitcoin: { eur: 150 } });
    dom.window.renderPortfolio();

    expect(tile().classList.contains("expanded")).toBe(true);
    expect(tile().getAttribute("aria-expanded")).toBe("true");
  });

  it("affiche la thèse hebdo (badge + conviction + constat) dans le détail déplié quand elle existe", () => {
    setGlobal(dom, "latestFavorisPrices", { bitcoin: { eur: 100 } });
    const thesis = { generated_at: "2026-08-31T06:00:00Z", positions: { bitcoin: { recommendation: "Renforcer", conviction: 8, constat: "Momentum institutionnel fort." } } };
    dom.window.renderPortfolio({ positions: [pos()] }, [], thesis);
    const bodyEl = dom.window.document.getElementById("portfolio-body");
    expect(bodyEl.querySelector(".badge-renforcer")).not.toBeNull();
    expect(bodyEl.textContent).toContain("Conviction 8/10");
    expect(bodyEl.textContent).toContain("Momentum institutionnel fort.");
    expect(bodyEl.textContent).toContain("Thèse hebdo");
  });

  it("n'affiche aucun bloc thèse tant qu'aucune donnée n'existe pour cette position", () => {
    setGlobal(dom, "latestFavorisPrices", { bitcoin: { eur: 100 } });
    dom.window.renderPortfolio({ positions: [pos()] }, [], null);
    const bodyEl = dom.window.document.getElementById("portfolio-body");
    expect(bodyEl.textContent).not.toContain("Thèse hebdo");
  });

  it("prévoit un conteneur de signaux techniques par tuile, avec un état de chargement avant tout dépli", () => {
    setGlobal(dom, "latestFavorisPrices", { bitcoin: { eur: 100 } });
    dom.window.renderPortfolio({ positions: [pos()] }, []);
    const container = dom.window.document.getElementById("portfolio-technical-0");
    expect(container).not.toBeNull();
    expect(container.textContent).toContain("Se charge à l'ouverture");
  });
});

// Signaux techniques (RSI/MM/corrélation/carnet d'ordres) : réutilisation de
// renderTechnicalSection (detail.js), donc detail.js chargé ici en plus — le describe
// ci-dessus s'en passe volontairement pour rester focalisé sur le repli/dépli pur.
describe("portfolio.js — signaux techniques d'une position (réutilise detail.js)", () => {
  let dom;

  function mockTechnicalFetch(dom, { coingeckoOk = true, binanceOk = true } = {}) {
    dom.window.fetch = async (url) => {
      if (url.includes("coingecko.com")) {
        if (!coingeckoOk) return { ok: false, status: 429 };
        const prices = Array.from({ length: 60 }, (_, i) => [1700000000000 + i * 86400000, 100 + i * 0.5]);
        return { ok: true, json: async () => ({ prices, total_volumes: prices.map(([t]) => [t, 1000]) }) };
      }
      if (url.includes("binance.com")) {
        if (!binanceOk) return { ok: false, status: 418 };
        return { ok: true, json: async () => ({ bids: [["100", "5"]], asks: [["101", "3"]] }) };
      }
      throw new Error(`unexpected fetch: ${url}`);
    };
  }

  beforeEach(() => {
    dom = loadPage(["config.js", "viz.js", "prices.js", "cards.js", "detail.js", "portfolio.js", "allocation.js", "app.js"], { html: PORTFOLIO_FIXTURE_HTML });
  });

  it("calcule et affiche RSI/MM20/MM50 réels (même calcul que Favoris) une fois chargé", async () => {
    mockTechnicalFetch(dom);
    setGlobal(dom, "latestFavorisPrices", { bitcoin: { eur: 100 } });
    dom.window.renderPortfolio({ positions: [pos()] }, []);
    const container = dom.window.document.getElementById("portfolio-technical-0");

    const ok = await dom.window.loadPortfolioTechnical(container, { cgId: "bitcoin", ticker: "BTC", tvSymbol: "BINANCE:BTCUSDT" });

    expect(ok).toBe(true);
    expect(container.textContent).toContain("RSI (14)");
    expect(container.textContent).toContain("MM20");
    expect(container.textContent).not.toContain("Se charge à l'ouverture");
    // Utilité du token (FAVORIS[].utility, config.js) et fenêtres de volume 24h/7j/14j/30j :
    // mêmes ajouts que côté Favoris, doivent aussi apparaître ici (même renderTechnicalSection).
    expect(container.textContent).toContain("Utilité du token");
    expect(container.textContent).toContain("réserve de valeur");
    expect(container.textContent).toContain("Volume (moyennes journalières)");
    expect(container.textContent).toContain("Moy. 7j");
  });

  it("affiche aussi le contexte élargi (concurrent/thèse long terme/TVL/on-chain) déjà utilisé par Favoris, quand il existe", () => {
    mockTechnicalFetch(dom);
    setGlobal(dom, "latestFavorisPrices", { bitcoin: { eur: 100 } });
    setGlobal(dom, "latestFavorisContext", {
      assets: {
        BTC: {
          last_computed_at: "2026-08-18T08:24:00Z",
          competitor: { ticker: "XAU", name: "Or", comparison_note: "Comparaison BTC/or." },
          long_term_thesis: { bull: "Adoption institutionnelle.", base: "Croissance modérée.", bear: "Risque réglementaire.", assumptions_note: "Hypothèses de la thèse." },
        },
      },
    });
    dom.window.renderPortfolio({ positions: [pos()] }, []);
    const bodyEl = dom.window.document.getElementById("portfolio-body");
    expect(bodyEl.textContent).toContain("Contexte élargi");
    expect(bodyEl.textContent).toContain("Comparaison BTC/or.");
    expect(bodyEl.textContent).toContain("Adoption institutionnelle.");
  });

  it("surligne les repères Bull/Base/Bear et les chiffres-clés dans le bloc Thèse long terme/Contexte élargi (regression : c'est ce bloc, pas portfolio-thesis.json, qui produit le texte 'Thèse long terme — Bull : ... Base : ... Bear : ...' signalé difficile à scanner)", () => {
    mockTechnicalFetch(dom);
    setGlobal(dom, "latestFavorisPrices", { bitcoin: { eur: 100 } });
    setGlobal(dom, "latestFavorisContext", {
      assets: {
        BTC: {
          last_computed_at: "2026-08-18T08:24:00Z",
          competitor: { ticker: "XAU", name: "Or", comparison_note: "Écart de coût de 12 775 dollars par an." },
          long_term_thesis: { bull: "Part de marché de 50 %.", base: "Croissance modérée.", bear: "Risque de 9,9 % de dilution.", assumptions_note: "Hypothèses de la thèse." },
        },
      },
    });
    dom.window.renderPortfolio({ positions: [pos()] }, []);
    const bodyEl = dom.window.document.getElementById("portfolio-body");
    expect(bodyEl.innerHTML).toContain('<span class="hl-scenario hl-bull">Bull :</span>');
    expect(bodyEl.innerHTML).toContain('<span class="hl-scenario hl-base">Base :</span>');
    expect(bodyEl.innerHTML).toContain('<span class="hl-scenario hl-bear">Bear :</span>');
    expect(bodyEl.innerHTML).toContain('<mark class="hl-stat">50 %</mark>');
    expect(bodyEl.innerHTML).toContain('<mark class="hl-stat">12 775 dollars</mark>');
    // Jamais de <strong> pour ces repères : .detail-opinion/.detail-context stylent déjà tout
    // <strong> en label de bloc (display:block) ailleurs sur le site — voir highlightKeyInfo.
    expect(bodyEl.innerHTML).not.toContain("<strong>Bull");
  });

  it("montre un état honnête 'pas encore calculé' (jamais une section vide trompeuse) quand favoris-context.json n'a pas encore d'entrée pour cette position", () => {
    mockTechnicalFetch(dom);
    setGlobal(dom, "latestFavorisPrices", { bitcoin: { eur: 100 } });
    setGlobal(dom, "latestFavorisContext", { assets: {} }); // fichier chargé, mais BTC pas encore couvert par la rotation
    expect(() => dom.window.renderPortfolio({ positions: [pos()] }, [])).not.toThrow();
    const bodyEl = dom.window.document.getElementById("portfolio-body");
    expect(bodyEl.textContent).toContain("pas encore calculé");
  });

  it("ne casse rien et n'affiche rien de plus si latestFavorisContext n'existe même pas encore (app.js pas chargé dans cette page)", () => {
    mockTechnicalFetch(dom);
    setGlobal(dom, "latestFavorisPrices", { bitcoin: { eur: 100 } });
    expect(() => dom.window.renderPortfolio({ positions: [pos()] }, [])).not.toThrow();
    const bodyEl = dom.window.document.getElementById("portfolio-body");
    expect(bodyEl.textContent).not.toContain("Contexte élargi");
  });

  it("affiche un message d'indisponibilité (jamais une erreur brute ni un blocage) si le fetch échoue", async () => {
    mockTechnicalFetch(dom, { coingeckoOk: false });
    setGlobal(dom, "latestFavorisPrices", { bitcoin: { eur: 100 } });
    dom.window.renderPortfolio({ positions: [pos()] }, []);
    const container = dom.window.document.getElementById("portfolio-technical-0");

    const ok = await dom.window.loadPortfolioTechnical(container, { cgId: "bitcoin", ticker: "BTC", tvSymbol: "BINANCE:BTCUSDT" });

    expect(ok).toBe(false);
    expect(container.textContent).toContain("indisponibles");
  });

  it("déclenche le chargement des signaux techniques automatiquement au premier dépli de la tuile", async () => {
    mockTechnicalFetch(dom);
    setGlobal(dom, "latestFavorisPrices", { bitcoin: { eur: 100 } });
    dom.window.renderPortfolio({ positions: [pos()] }, []);
    const tile = dom.window.document.querySelector(".portfolio-tile.clickable");
    const container = dom.window.document.getElementById("portfolio-technical-0");

    tile.click();
    // Laisse la chaîne de promesses (fetch -> json -> calculs -> rendu) se résoudre.
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(container.textContent).not.toContain("Se charge à l'ouverture");
    expect(container.textContent).toContain("RSI (14)");
  });
});

describe("portfolio.js — computeTransactionResult (calculette achat/vente, coût moyen pondéré)", () => {
  const dom = loadPage(["config.js", "viz.js", "prices.js", "portfolio.js", "allocation.js", "app.js"]);
  const { computeTransactionResult } = dom.window;

  it("achat : ajoute la quantité et le coût à une position existante", () => {
    expect(computeTransactionResult(2, 100, "achat", 60, 1)).toEqual({ newQty: 3, newInvested: 160 });
  });

  it("achat : fonctionne depuis zéro (premier achat sur une position)", () => {
    expect(computeTransactionResult(0, 0, "achat", 50, 2)).toEqual({ newQty: 2, newInvested: 100 });
  });

  it("vente : retire le coût moyen (pas le prix de vente) de la part vendue", () => {
    // coût moyen = 100/10 = 10 par unité ; vendre 4 -> investi -= 4*10 = 40
    expect(computeTransactionResult(10, 100, "vente", 999, 4)).toEqual({ newQty: 6, newInvested: 60 });
  });

  it("vente : tout vendre ramène qty et investi à zéro", () => {
    expect(computeTransactionResult(5, 250, "vente", 40, 5)).toEqual({ newQty: 0, newInvested: 0 });
  });

  it("vente : refuse de vendre plus que la position actuelle", () => {
    const result = computeTransactionResult(3, 90, "vente", 40, 5);
    expect(result.error).toMatch(/position actuelle/);
    expect(result.newQty).toBeUndefined();
  });

  it("vente : refuse quand il n'y a aucune position actuelle", () => {
    const result = computeTransactionResult(0, 0, "vente", 40, 1);
    expect(result.error).toMatch(/Aucune position/);
  });

  it("refuse un prix non strictement positif", () => {
    expect(computeTransactionResult(2, 100, "achat", 0, 1).error).toBeDefined();
    expect(computeTransactionResult(2, 100, "achat", -5, 1).error).toBeDefined();
  });

  it("refuse une quantité non strictement positive", () => {
    expect(computeTransactionResult(2, 100, "achat", 10, 0).error).toBeDefined();
  });

  it("achat : utilise le montant investi fourni plutôt que prix × quantité si présent (ex: frais)", () => {
    expect(computeTransactionResult(2, 100, "achat", 60, 1, 65)).toEqual({ newQty: 3, newInvested: 165 });
  });

  it("achat : retombe sur prix × quantité quand aucun montant investi optionnel n'est fourni", () => {
    expect(computeTransactionResult(2, 100, "achat", 60, 1, undefined)).toEqual({ newQty: 3, newInvested: 160 });
  });

  it("achat : accepte un montant investi optionnel à zéro (ex: airdrop)", () => {
    expect(computeTransactionResult(0, 0, "achat", 60, 1, 0)).toEqual({ newQty: 1, newInvested: 0 });
  });

  it("refuse un montant investi optionnel négatif", () => {
    expect(computeTransactionResult(2, 100, "achat", 60, 1, -5).error).toBeDefined();
  });

  it("vente : un montant investi optionnel remplace le retrait proportionnel (ex: frais, lot à coût différent)", () => {
    expect(computeTransactionResult(10, 100, "vente", 999, 4, 25)).toEqual({ newQty: 6, newInvested: 75 });
  });

  it("vente : refuse un montant investi retiré supérieur à l'investi actuel", () => {
    expect(computeTransactionResult(10, 100, "vente", 999, 4, 150).error).toMatch(/dépasser l'investi actuel/);
  });

  it("correction : applique directement qty/investi tapés, sans coût moyen ni prix (cas réel arbitrum du 07/09)", () => {
    expect(computeTransactionResult(1714.42, 148.65, "correction", undefined, 848.08, 65.3)).toEqual({ newQty: 848.08, newInvested: 65.3 });
  });

  it("correction : accepte une quantité et un montant investi à zéro (position soldée)", () => {
    expect(computeTransactionResult(10, 100, "correction", undefined, 0, 0)).toEqual({ newQty: 0, newInvested: 0 });
  });

  it("correction : refuse une quantité négative", () => {
    expect(computeTransactionResult(10, 100, "correction", undefined, -1, 50).error).toBeDefined();
  });

  it("correction : refuse un montant investi manquant ou négatif", () => {
    expect(computeTransactionResult(10, 100, "correction", undefined, 5, undefined).error).toBeDefined();
    expect(computeTransactionResult(10, 100, "correction", undefined, 5, -1).error).toBeDefined();
  });
});

describe("portfolio.js — renderTransactionCalculator", () => {
  let dom;

  beforeEach(() => {
    dom = loadPage(["config.js", "viz.js", "prices.js", "portfolio.js", "allocation.js", "app.js"], { html: PORTFOLIO_FIXTURE_HTML });
  });

  it("peuple le menu déroulant avec les 16 favoris", () => {
    dom.window.renderTransactionCalculator();
    const options = dom.window.document.querySelectorAll("#tx-asset option");
    expect(options.length).toBe(16);
    expect(Array.from(options).some((o) => o.value === "bitcoin" && o.textContent.includes("BTC"))).toBe(true);
  });

  it("calcule et affiche le nouveau qty/investi pour un achat, à partir de la position déjà chargée", () => {
    setGlobal(dom, "PORTFOLIO_WRITE_URL", "REMPLACE-MOI-URL-du-worker/transaction");
    dom.window.renderPortfolio({ positions: [pos({ cgId: "bitcoin", qty: 2, invested: 200 })] }, []);
    dom.window.renderTransactionCalculator();

    dom.window.document.getElementById("tx-asset").value = "bitcoin";
    dom.window.document.getElementById("tx-type").value = "achat";
    dom.window.document.getElementById("tx-price").value = "100";
    dom.window.document.getElementById("tx-qty").value = "1";
    dom.window.document.getElementById("tx-calc-btn").click();

    const text = dom.window.document.getElementById("tx-result").textContent;
    expect(text).toContain("300,00");
    expect(text).toContain('"qty": 3');
    expect(text).toContain('"invested": 300');
  });

  it("calcule un premier achat quand l'actif n'a encore aucune position enregistrée", () => {
    setGlobal(dom, "PORTFOLIO_WRITE_URL", "REMPLACE-MOI-URL-du-worker/transaction");
    dom.window.renderPortfolio({ positions: [] }, []);
    dom.window.renderTransactionCalculator();

    dom.window.document.getElementById("tx-asset").value = "ethereum";
    dom.window.document.getElementById("tx-type").value = "achat";
    dom.window.document.getElementById("tx-price").value = "200";
    dom.window.document.getElementById("tx-qty").value = "1";
    dom.window.document.getElementById("tx-calc-btn").click();

    expect(dom.window.document.getElementById("tx-result").textContent).toContain('"qty": 1');
  });

  it("affiche une erreur claire au lieu de calculer une vente impossible", () => {
    dom.window.renderPortfolio({ positions: [pos({ cgId: "bitcoin", qty: 1, invested: 100 })] }, []);
    dom.window.renderTransactionCalculator();

    dom.window.document.getElementById("tx-asset").value = "bitcoin";
    dom.window.document.getElementById("tx-type").value = "vente";
    dom.window.document.getElementById("tx-price").value = "100";
    dom.window.document.getElementById("tx-qty").value = "5";
    dom.window.document.getElementById("tx-calc-btn").click();

    const resultEl = dom.window.document.getElementById("tx-result");
    expect(resultEl.textContent).toMatch(/position actuelle/);
    expect(resultEl.querySelector("pre")).toBeNull();
  });

  it("reste en mode calcul (bouton 'Calculer', champ code masqué) quand PORTFOLIO_WRITE_URL n'est pas configuré", () => {
    setGlobal(dom, "PORTFOLIO_WRITE_URL", "REMPLACE-MOI-URL-du-worker/transaction");
    dom.window.renderTransactionCalculator();
    expect(dom.window.document.getElementById("tx-calc-btn").textContent).toBe("Calculer");
    expect(dom.window.document.getElementById("tx-secret-field").hidden).toBe(true);
  });

  it("passe en mode enregistrement (bouton 'Enregistrer', champ code visible) quand PORTFOLIO_WRITE_URL est configuré", () => {
    setGlobal(dom, "PORTFOLIO_WRITE_URL", "https://example.test/transaction");
    dom.window.renderTransactionCalculator();
    expect(dom.window.document.getElementById("tx-calc-btn").textContent).toBe("Enregistrer");
    expect(dom.window.document.getElementById("tx-secret-field").hidden).toBe(false);
  });

  it("montre le champ 'montant investi' à l'achat ET à la vente (override optionnel du calcul automatique dans les deux cas)", () => {
    dom.window.renderTransactionCalculator();
    const typeSelect = dom.window.document.getElementById("tx-type");
    const investedInput = dom.window.document.getElementById("tx-invested-override");
    const field = investedInput.closest(".tx-field");
    expect(field.hidden).toBe(false); // "achat" sélectionné par défaut
    expect(investedInput.required).toBe(false);

    typeSelect.value = "vente";
    typeSelect.dispatchEvent(new dom.window.Event("change"));
    expect(field.hidden).toBe(false);
    expect(investedInput.required).toBe(false); // reste optionnel à la vente, contrairement à la correction

    typeSelect.value = "achat";
    typeSelect.dispatchEvent(new dom.window.Event("change"));
    expect(field.hidden).toBe(false);
  });

  it("vente : le montant investi tapé remplace le retrait proportionnel dans le résultat affiché", () => {
    setGlobal(dom, "PORTFOLIO_WRITE_URL", "REMPLACE-MOI-URL-du-worker/transaction");
    dom.window.renderPortfolio({ positions: [pos({ cgId: "bitcoin", qty: 10, invested: 100 })] }, []);
    dom.window.renderTransactionCalculator();

    dom.window.document.getElementById("tx-asset").value = "bitcoin";
    dom.window.document.getElementById("tx-type").value = "vente";
    dom.window.document.getElementById("tx-price").value = "999";
    dom.window.document.getElementById("tx-qty").value = "4";
    dom.window.document.getElementById("tx-invested-override").value = "25";
    dom.window.document.getElementById("tx-calc-btn").click();

    const text = dom.window.document.getElementById("tx-result").textContent;
    expect(text).toContain('"qty": 6');
    expect(text).toContain('"invested": 75');
  });

  it("en mode Correction : le prix devient inutile (non requis), le montant investi devient obligatoire", () => {
    dom.window.renderTransactionCalculator();
    const typeSelect = dom.window.document.getElementById("tx-type");
    const priceInput = dom.window.document.getElementById("tx-price");
    const investedInput = dom.window.document.getElementById("tx-invested-override");
    const investedField = investedInput.closest(".tx-field");

    typeSelect.value = "correction";
    typeSelect.dispatchEvent(new dom.window.Event("change"));
    expect(priceInput.required).toBe(false);
    expect(investedField.hidden).toBe(false);
    expect(investedInput.required).toBe(true);

    typeSelect.value = "achat";
    typeSelect.dispatchEvent(new dom.window.Event("change"));
    expect(priceInput.required).toBe(true);
    expect(investedInput.required).toBe(false);
  });

  it("mode Correction : écrase qty/investi tapés tels quels, indépendamment de la position actuelle en mémoire (répare une saisie erronée sans deviner d'achat/vente compensatoire)", () => {
    setGlobal(dom, "PORTFOLIO_WRITE_URL", "REMPLACE-MOI-URL-du-worker/transaction");
    dom.window.renderPortfolio({ positions: [pos({ cgId: "arbitrum", qty: 1714.42, invested: 148.65 })] }, []);
    dom.window.renderTransactionCalculator();

    const typeSelect = dom.window.document.getElementById("tx-type");
    dom.window.document.getElementById("tx-asset").value = "arbitrum";
    typeSelect.value = "correction";
    typeSelect.dispatchEvent(new dom.window.Event("change"));
    dom.window.document.getElementById("tx-qty").value = "848.08";
    dom.window.document.getElementById("tx-invested-override").value = "65.3";
    dom.window.document.getElementById("tx-calc-btn").click();

    const text = dom.window.document.getElementById("tx-result").textContent;
    expect(text).toContain('"qty": 848.08');
    expect(text).toContain('"invested": 65.3');
  });

  it("enregistre directement via le Worker configuré (en-tête secret inclus) et confirme le succès", async () => {
    setGlobal(dom, "PORTFOLIO_WRITE_URL", "https://example.test/transaction");
    dom.window.renderPortfolio({ positions: [pos({ cgId: "bitcoin", qty: 2, invested: 200 })] }, []);
    dom.window.renderTransactionCalculator();

    let capturedRequest = null;
    dom.window.fetch = async (url, options) => {
      capturedRequest = { url, options };
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    };

    dom.window.document.getElementById("tx-asset").value = "bitcoin";
    dom.window.document.getElementById("tx-type").value = "achat";
    dom.window.document.getElementById("tx-price").value = "100";
    dom.window.document.getElementById("tx-qty").value = "1";
    dom.window.document.getElementById("tx-secret").value = "mon-code-secret";
    dom.window.document.getElementById("tx-calc-btn").click();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(capturedRequest.url).toBe("https://example.test/transaction");
    expect(capturedRequest.options.headers["X-Portfolio-Secret"]).toBe("mon-code-secret");
    expect(JSON.parse(capturedRequest.options.body)).toEqual({ cgId: "bitcoin", qty: 3, invested: 300 });
    expect(dom.window.document.getElementById("tx-result").textContent).toContain("Enregistré");
  });

  it("retient le code d'écriture en sessionStorage d'un rendu à l'autre, jamais écrit dans le code source", async () => {
    setGlobal(dom, "PORTFOLIO_WRITE_URL", "https://example.test/transaction");
    dom.window.renderPortfolio({ positions: [pos({ cgId: "bitcoin", qty: 2, invested: 200 })] }, []);
    dom.window.renderTransactionCalculator();
    dom.window.fetch = async () => ({ ok: true, status: 200, json: async () => ({ ok: true }) });

    dom.window.document.getElementById("tx-asset").value = "bitcoin";
    dom.window.document.getElementById("tx-price").value = "100";
    dom.window.document.getElementById("tx-qty").value = "1";
    dom.window.document.getElementById("tx-secret").value = "code-a-retenir";
    dom.window.document.getElementById("tx-calc-btn").click();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(dom.window.sessionStorage.getItem("aguilaradar_tx_secret")).toBe("code-a-retenir");

    // Un nouveau rendu (ex: réouverture de l'accordéon) doit repré-remplir le champ depuis sessionStorage.
    dom.window.renderTransactionCalculator();
    expect(dom.window.document.getElementById("tx-secret").value).toBe("code-a-retenir");
  });

  it("affiche un message clair et ne prétend rien avoir modifié quand le Worker refuse le code d'écriture (401)", async () => {
    setGlobal(dom, "PORTFOLIO_WRITE_URL", "https://example.test/transaction");
    dom.window.renderPortfolio({ positions: [pos({ cgId: "bitcoin", qty: 2, invested: 200 })] }, []);
    dom.window.renderTransactionCalculator();
    dom.window.fetch = async () => ({ ok: false, status: 401 });

    dom.window.document.getElementById("tx-asset").value = "bitcoin";
    dom.window.document.getElementById("tx-price").value = "100";
    dom.window.document.getElementById("tx-qty").value = "1";
    dom.window.document.getElementById("tx-secret").value = "mauvais-code";
    dom.window.document.getElementById("tx-calc-btn").click();
    await new Promise((resolve) => setTimeout(resolve, 0));

    const text = dom.window.document.getElementById("tx-result").textContent;
    expect(text).toContain("Code d'écriture incorrect");
    expect(text).toContain("Rien n'a été modifié");
  });

  it("affiche un message honnête (jamais une erreur brute) quand le réseau échoue pendant l'enregistrement", async () => {
    setGlobal(dom, "PORTFOLIO_WRITE_URL", "https://example.test/transaction");
    dom.window.renderPortfolio({ positions: [pos({ cgId: "bitcoin", qty: 2, invested: 200 })] }, []);
    dom.window.renderTransactionCalculator();
    dom.window.fetch = async () => {
      throw new Error("offline");
    };

    dom.window.document.getElementById("tx-asset").value = "bitcoin";
    dom.window.document.getElementById("tx-price").value = "100";
    dom.window.document.getElementById("tx-qty").value = "1";
    dom.window.document.getElementById("tx-calc-btn").click();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(dom.window.document.getElementById("tx-result").textContent).toContain("réseau indisponible");
  });
});

describe("portfolio.js — historique des transactions (reconstruit depuis les commits git, jamais un journal séparé)", () => {
  let dom;

  beforeEach(() => {
    dom = loadPage(["config.js", "viz.js", "prices.js", "portfolio.js", "allocation.js", "app.js"], { html: PORTFOLIO_FIXTURE_HTML });
  });

  function b64(obj) {
    return Buffer.from(JSON.stringify(obj), "utf-8").toString("base64");
  }

  function mockGithubFetch({ commits, contentBySha }) {
    return async (url) => {
      if (String(url).includes("/commits?path=")) {
        return { ok: true, status: 200, json: async () => commits };
      }
      const sha = String(url).match(/ref=([^&]+)/)[1];
      const content = contentBySha[sha];
      if (!content) return { ok: false, status: 404 };
      return { ok: true, status: 200, json: async () => ({ content: b64(content) }) };
    };
  }

  const commitsFixture = [
    { sha: "sha1", commit: { author: { date: "2026-09-01T10:00:00Z" }, message: "Transaction portefeuille : bitcoin" } },
    { sha: "sha2", commit: { author: { date: "2026-09-02T10:00:00Z" }, message: "Transaction portefeuille : ethereum" } },
    { sha: "sha3", commit: { author: { date: "2026-09-03T10:00:00Z" }, message: "Transaction portefeuille : bitcoin" } },
    { sha: "sha4", commit: { author: { date: "2026-09-04T10:00:00Z" }, message: "Cycle du 04/09 : rien de nouveau" } },
  ];
  const contentBySha = {
    sha1: { positions: [{ cgId: "bitcoin", qty: 1, invested: 100 }] },
    sha2: { positions: [{ cgId: "bitcoin", qty: 1, invested: 100 }, { cgId: "ethereum", qty: 2, invested: 200 }] },
    sha3: { positions: [{ cgId: "bitcoin", qty: 1.5, invested: 130 }, { cgId: "ethereum", qty: 2, invested: 200 }] },
  };

  it("fetchTransactionHistory : ignore les commits qui ne sont pas des transactions, calcule le delta contre le dernier commit connu du MÊME actif", async () => {
    dom.window.fetch = mockGithubFetch({ commits: commitsFixture, contentBySha });
    const entries = await dom.window.fetchTransactionHistory();

    expect(entries).toHaveLength(3); // sha4 (pas "Transaction portefeuille :") exclu
    expect(entries[0]).toMatchObject({ cgId: "bitcoin", qty: 1.5, invested: 130, deltaQty: 0.5, deltaInvested: 30 }); // sha3, le plus récent en premier
    expect(entries[1]).toMatchObject({ cgId: "ethereum", qty: 2, invested: 200, deltaQty: null, deltaInvested: null }); // sha2, 1re transaction connue pour ETH
    expect(entries[2]).toMatchObject({ cgId: "bitcoin", qty: 1, invested: 100, deltaQty: null, deltaInvested: null }); // sha1, 1re transaction connue pour BTC
  });

  it("renderTransactionHistory : affiche le ticker et le delta signé, 'premier point suivi' quand il n'y a rien à comparer", () => {
    dom.window.renderTransactionHistory([
      { date: "2026-09-03T10:00:00Z", cgId: "bitcoin", qty: 1.5, invested: 130, deltaQty: 0.5, deltaInvested: 30 },
      { date: "2026-09-01T10:00:00Z", cgId: "bitcoin", qty: 1, invested: 100, deltaQty: null, deltaInvested: null },
    ]);
    const html = dom.window.document.getElementById("tx-history-body").innerHTML;
    expect(html).toContain("BTC");
    expect(html).toContain("+0.5");
    expect(html).toContain("premier point suivi");
  });

  it("renderTransactionHistory : message honnête quand aucune transaction n'est encore enregistrée", () => {
    dom.window.renderTransactionHistory([]);
    expect(dom.window.document.getElementById("tx-history-body").textContent).toMatch(/Aucune transaction/);
  });

  it("ne charge l'historique qu'à la première ouverture de l'accordéon, jamais au rendu initial (évite de payer l'API GitHub pour rien)", () => {
    let fetchCalled = false;
    dom.window.fetch = async (...args) => {
      fetchCalled = true;
      return mockGithubFetch({ commits: commitsFixture, contentBySha })(...args);
    };
    dom.window.renderTransactionCalculator();
    expect(fetchCalled).toBe(false);

    const details = dom.window.document.getElementById("tx-history-section");
    details.open = true;
    details.dispatchEvent(new dom.window.Event("toggle"));
    expect(fetchCalled).toBe(true);
  });

  it("affiche un message honnête (jamais une erreur brute) quand l'API GitHub échoue", async () => {
    dom.window.renderTransactionCalculator();
    dom.window.fetch = async () => ({ ok: false, status: 403 });

    const details = dom.window.document.getElementById("tx-history-section");
    details.open = true;
    details.dispatchEvent(new dom.window.Event("toggle"));
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(dom.window.document.getElementById("tx-history-body").textContent).toMatch(/indisponible/);
  });
});

function summaryPos(overrides) {
  return { cgId: "bitcoin", ticker: "BTC", sectorColor: "#f7931a", pending: false, value: 1000, pnl: 200, pnlPct: 25, ...overrides };
}

describe("portfolio.js — renderPortfolioAllocationChart", () => {
  let dom;
  beforeEach(() => {
    dom = loadPage(["config.js", "viz.js", "prices.js", "cards.js", "portfolio.js", "allocation.js", "app.js"]);
  });

  it("returns an empty string when no position has a usable value (all pending)", () => {
    const html = dom.window.renderPortfolioAllocationChart([summaryPos({ pending: true, value: null })]);
    expect(html).toBe("");
  });

  it("shows every valued position with its share of the total, sorted from largest to smallest", () => {
    const positions = [summaryPos({ ticker: "BTC", value: 300 }), summaryPos({ ticker: "ETH", value: 700 })];
    const html = dom.window.renderPortfolioAllocationChart(positions);
    expect(html).toContain("BTC");
    expect(html).toContain("ETH");
    expect(html).toContain("70%");
    expect(html).toContain("30%");
    // ETH (la plus grosse part) doit apparaître avant BTC dans le HTML (tri décroissant).
    expect(html.indexOf("ETH")).toBeLessThan(html.indexOf("BTC"));
  });

  it("uses the position's sector color to drive the bar fill", () => {
    const html = dom.window.renderPortfolioAllocationChart([summaryPos({ sectorColor: "#123456" })]);
    expect(html).toContain("--sector-color:#123456");
  });
});

describe("portfolio.js — renderPortfolioPerformanceChart", () => {
  let dom;
  beforeEach(() => {
    dom = loadPage(["config.js", "viz.js", "prices.js", "cards.js", "portfolio.js", "allocation.js", "app.js"]);
  });

  it("returns an empty string when no position has a computed P&L%", () => {
    const html = dom.window.renderPortfolioPerformanceChart([summaryPos({ pending: true, pnlPct: null })]);
    expect(html).toBe("");
  });

  it("sorts positions from best to worst performer and signs the percentage", () => {
    const positions = [summaryPos({ ticker: "LOSER", pnlPct: -40 }), summaryPos({ ticker: "WINNER", pnlPct: 60 })];
    const html = dom.window.renderPortfolioPerformanceChart(positions);
    expect(html).toContain("+60.0%");
    expect(html).toContain("-40.0%");
    expect(html.indexOf("WINNER")).toBeLessThan(html.indexOf("LOSER"));
  });

  it("colors a losing position with the loss variable, not the gain one", () => {
    const html = dom.window.renderPortfolioPerformanceChart([summaryPos({ pnlPct: -12 })]);
    expect(html).toContain("--sector-color:var(--loss)");
    expect(html).not.toContain("--sector-color:var(--gain)");
  });
});

describe("portfolio.js — renderPortfolioConcentration (concentration réelle pondérée en €, pas un simple nombre de positions)", () => {
  let dom;
  beforeEach(() => {
    dom = loadPage(["config.js", "viz.js", "prices.js", "cards.js", "portfolio.js", "allocation.js", "app.js"]);
  });

  it("returns an empty string when no position has a usable value", () => {
    const html = dom.window.renderPortfolioConcentration([summaryPos({ pending: true, value: null })]);
    expect(html).toBe("");
  });

  it("warns when a single position exceeds the concentration threshold (30% par défaut)", () => {
    const positions = [summaryPos({ cgId: "fetch-ai", ticker: "FET", value: 900 }), summaryPos({ cgId: "bitcoin", ticker: "BTC", value: 100 })];
    const html = dom.window.renderPortfolioConcentration(positions);
    expect(html).toContain("FET représente à lui seul 90%");
    // Famille "IA" à un seul membre ici (FET seul) : pas de 2e avertissement redondant sur le même fait.
    expect(html).not.toContain("Le thème");
  });

  it("does not warn when value is spread reasonably across positions and themes (4 familles distinctes, 25% chacune)", () => {
    const positions = [
      summaryPos({ cgId: "bitcoin", ticker: "BTC", value: 250 }), // Réserve de valeur
      summaryPos({ cgId: "ethereum", ticker: "ETH", value: 250 }), // Infra L1/L2/DeFi
      summaryPos({ cgId: "fetch-ai", ticker: "FET", value: 250 }), // IA
      summaryPos({ cgId: "ondo-finance", ticker: "ONDO", value: 250 }), // Oracle / RWA / DEX
    ];
    const html = dom.window.renderPortfolioConcentration(positions);
    expect(html).toContain("Pas de concentration excessive");
  });

  it("warns on a shared theme even when no single position alone crosses the threshold (FET/GRT/LPT = famille IA, SECTOR_FAMILIES)", () => {
    const positions = [
      summaryPos({ cgId: "fetch-ai", ticker: "FET", value: 300 }),
      summaryPos({ cgId: "the-graph", ticker: "GRT", value: 300 }),
      summaryPos({ cgId: "livepeer", ticker: "LPT", value: 100 }),
      summaryPos({ cgId: "bitcoin", ticker: "BTC", value: 300 }),
    ];
    const html = dom.window.renderPortfolioConcentration(positions);
    expect(html).toContain('Le thème "IA" concentre 70%');
    expect(html).not.toContain("représente à lui seul");
  });
});

describe("portfolio.js — renderPortfolioSignalConflicts (verdict technique vs thèse hebdo)", () => {
  let dom;
  beforeEach(() => {
    dom = loadPage(["config.js", "viz.js", "prices.js", "cards.js", "portfolio.js", "allocation.js", "app.js"]);
  });

  it("returns an empty string when no position has both a verdict and a thesis recommendation yet", () => {
    const html = dom.window.renderPortfolioSignalConflicts([summaryPos({ verdict: "ACHAT", recommendation: null })]);
    expect(html).toBe("");
  });

  it("shows a reassuring message when no strict conflict exists among comparable positions", () => {
    const positions = [
      summaryPos({ ticker: "BTC", verdict: "ACHAT", recommendation: "renforcer", recommendationRaw: "Renforcer" }),
      summaryPos({ ticker: "ETH", verdict: "ATTENTE", recommendation: "conserver", recommendationRaw: "Conserver" }),
    ];
    const html = dom.window.renderPortfolioSignalConflicts(positions);
    expect(html).toContain("Aucune contradiction franche");
    expect(html).toContain("2 position(s) comparables");
  });

  it("flags a position where a bullish technical verdict meets a bearish thesis (ACHAT + Réduire)", () => {
    const positions = [summaryPos({ ticker: "FET", verdict: "ACHAT", recommendation: "reduire", recommendationRaw: "Réduire" })];
    const html = dom.window.renderPortfolioSignalConflicts(positions);
    expect(html).toContain("1 désaccord(s)");
    expect(html).toContain("FET");
    expect(html).toContain('<span class="badge badge-achat">ACHAT</span>');
    expect(html).toContain('<span class="badge badge-reduire">Réduire</span>');
  });

  it("flags a position where a bearish technical verdict meets a bullish thesis (VENTE + Renforcer)", () => {
    const positions = [summaryPos({ ticker: "TIA", verdict: "VENTE", recommendation: "renforcer", recommendationRaw: "Renforcer" })];
    const html = dom.window.renderPortfolioSignalConflicts(positions);
    expect(html).toContain("1 désaccord(s)");
    expect(html).toContain("TIA");
  });

  it("does not flag a milder mismatch (ACHAT + Attendre) as a strict conflict", () => {
    const positions = [summaryPos({ ticker: "GRT", verdict: "ACHAT", recommendation: "attendre", recommendationRaw: "Attendre" })];
    const html = dom.window.renderPortfolioSignalConflicts(positions);
    expect(html).toContain("Aucune contradiction franche");
  });

  it("escapes the thesis label before displaying it (no HTML injection)", () => {
    const payload = "<img src=x onerror=alert(1)>";
    const positions = [summaryPos({ ticker: "FET", verdict: "ACHAT", recommendation: "reduire", recommendationRaw: payload })];
    const html = dom.window.renderPortfolioSignalConflicts(positions);
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
  });
});

describe("portfolio.js — renderPortfolioHistoryChart", () => {
  let dom;
  beforeEach(() => {
    dom = loadPage(["config.js", "viz.js", "prices.js", "cards.js", "portfolio.js", "allocation.js", "app.js"]);
  });

  it("shows a waiting message instead of a chart when fewer than 2 real snapshots exist", () => {
    expect(dom.window.renderPortfolioHistoryChart(null)).toContain("en cours de constitution");
    expect(dom.window.renderPortfolioHistoryChart({ snapshots: [] })).toContain("en cours de constitution");
    expect(dom.window.renderPortfolioHistoryChart({ snapshots: [{ date: "2026-08-30", total_value_eur: 1000 }] })).toContain("en cours de constitution");
  });

  it("never fabricates a chart from a single point — no <svg> rendered below 2 snapshots", () => {
    const html = dom.window.renderPortfolioHistoryChart({ snapshots: [{ date: "2026-08-30", total_value_eur: 1000 }] });
    expect(html).not.toContain("<svg");
  });

  it("draws a real chart from 2+ genuine snapshots and reports the true evolution between first and last", () => {
    const html = dom.window.renderPortfolioHistoryChart({
      snapshots: [
        { date: "2026-08-29", total_value_eur: 1000 },
        { date: "2026-08-30", total_value_eur: 1100 },
        { date: "2026-08-31", total_value_eur: 1200 },
      ],
    });
    expect(html).toContain("<svg");
    expect(html).toContain("3 points réels");
    expect(html).toContain("+20.0 %"); // (1200-1000)/1000 * 100
    expect(html).toContain("positive");
  });

  it("sorts out-of-order snapshots by date before computing the evolution", () => {
    const html = dom.window.renderPortfolioHistoryChart({
      snapshots: [
        { date: "2026-08-31", total_value_eur: 900 },
        { date: "2026-08-29", total_value_eur: 1000 },
      ],
    });
    expect(html).toContain("-10.0 %");
    expect(html).toContain("negative");
  });

  it("places points by date, so a gap in the history shows as a gap", () => {
    const html = dom.window.renderPortfolioHistoryChart({
      snapshots: [
        { date: "2026-09-01", total_value_eur: 1000 },
        { date: "2026-09-02", total_value_eur: 1100 },
        { date: "2026-09-11", total_value_eur: 1200 },
      ],
    });
    expect(html).toContain('cx="38.4"'); // jour 1 sur 10 (marge de 8 sur 320), pas le milieu (index 1/2)
  });

  it("says when the last point is old instead of passing it off as current", () => {
    const html = dom.window.renderPortfolioHistoryChart({
      snapshots: [
        { date: "2020-01-01", total_value_eur: 1000 },
        { date: "2020-01-02", total_value_eur: 1100 },
      ],
    });
    expect(html).toContain("n'a pas été mis à jour");
  });

  it("separates new deposits from performance when total_invested changed", () => {
    const html = dom.window.renderPortfolioHistoryChart({
      snapshots: [
        { date: "2026-09-01", total_value_eur: 1000, total_invested_eur: 2000 },
        { date: "2026-09-02", total_value_eur: 1200, total_invested_eur: 2100 },
      ],
    });
    expect(html).toContain("apports nets");
    expect(html).toContain("+10.0 %"); // (1200-1000-100)/1000
  });
});

describe("portfolio.js — renderPortfolioCharts (assembly)", () => {
  let dom;
  beforeEach(() => {
    dom = loadPage(["config.js", "viz.js", "prices.js", "cards.js", "portfolio.js", "allocation.js", "app.js"]);
  });

  it("always includes the history block (even as a waiting message) and wraps allocation+performance in .portfolio-charts", () => {
    const html = dom.window.renderPortfolioCharts([summaryPos()], null);
    expect(html).toContain("en cours de constitution");
    expect(html).toContain('class="portfolio-charts"');
  });

  it("omits the .portfolio-charts grid entirely when there are no positions to chart", () => {
    const html = dom.window.renderPortfolioCharts([], null);
    expect(html).not.toContain('class="portfolio-charts"');
  });
});

describe("portfolio.js — renderPortfolio wires the charts container", () => {
  // detail.js chargé ici (en plus de la liste minimale utilisée par les autres describe de ce
  // fichier) : ces deux tests passent un vrai historique à 2+ points, ce qui déclenche désormais
  // loadPortfolioBenchmark (comparatif BTC/ETH) — lui-même dépendant de fetchHistoricalCloses,
  // définie dans detail.js. Même raison que le describe "signaux techniques" plus haut.
  it("renders allocation/performance/history charts into #portfolio-charts", () => {
    const dom = loadPage(["config.js", "viz.js", "prices.js", "cards.js", "detail.js", "portfolio.js", "allocation.js", "app.js"], { html: PORTFOLIO_FIXTURE_HTML });
    setGlobal(dom, "latestFavorisPrices", { bitcoin: { eur: 100 }, ethereum: { eur: 50 } });
    dom.window.renderPortfolio(
      { positions: [pos({ cgId: "bitcoin", qty: 2, invested: 100 }), pos({ cgId: "ethereum", qty: 1, invested: 100 })] },
      [],
      null,
      { snapshots: [{ date: "2026-08-30", total_value_eur: 250 }, { date: "2026-08-31", total_value_eur: 250 }] }
    );
    const chartsHtml = dom.window.document.getElementById("portfolio-charts").innerHTML;
    expect(chartsHtml).toContain("portfolio-chart-card");
    expect(chartsHtml).toContain("<svg");
  });

  it("leaves the charts container untouched on a price-only refresh (no history arg) rather than wiping it", () => {
    const dom = loadPage(["config.js", "viz.js", "prices.js", "cards.js", "detail.js", "portfolio.js", "allocation.js", "app.js"], { html: PORTFOLIO_FIXTURE_HTML });
    setGlobal(dom, "latestFavorisPrices", { bitcoin: { eur: 100 } });
    dom.window.renderPortfolio({ positions: [pos({ qty: 1, invested: 50 })] }, [], null, { snapshots: [{ date: "2026-08-30", total_value_eur: 100 }, { date: "2026-08-31", total_value_eur: 100 }] });
    const beforeRefresh = dom.window.document.getElementById("portfolio-charts").innerHTML;
    dom.window.renderPortfolio(); // tick de prix, comme refreshPrices() toutes les 60s
    const afterRefresh = dom.window.document.getElementById("portfolio-charts").innerHTML;
    expect(afterRefresh).toBe(beforeRefresh);
  });
});

// Comparaison à un hold BTC/ETH (loadPortfolioBenchmark) : réutilise fetchHistoricalCloses de
// detail.js, donc detail.js chargé ici en plus — même raison que le describe "signaux
// techniques" plus haut. Passe systématiquement par renderPortfolio(..., history) (jamais
// loadPortfolioBenchmark appelée directement en double) pour ne pas faire courir un 2e
// chargement en parallèle de celui que renderPortfolio déclenche déjà lui-même — flush avec le
// même `await new Promise(setTimeout)` que le describe "signaux techniques" pour laisser la
// chaîne fetch -> json -> calcul -> rendu se résoudre.
describe("portfolio.js — comparaison à un hold BTC/ETH (loadPortfolioBenchmark)", () => {
  let dom;

  function mockBenchmarkFetch(dom, { btcPrices, ethPrices, btcOk = true, ethOk = true } = {}) {
    dom.window.fetch = async (url) => {
      if (url.includes("coingecko.com") && url.includes("/bitcoin/")) {
        if (!btcOk) return { ok: false, status: 429 };
        return { ok: true, json: async () => ({ prices: (btcPrices || [100, 110]).map((p, i) => [1700000000000 + i * 86400000, p]) }) };
      }
      if (url.includes("coingecko.com") && url.includes("/ethereum/")) {
        if (!ethOk) return { ok: false, status: 429 };
        return { ok: true, json: async () => ({ prices: (ethPrices || [50, 55]).map((p, i) => [1700000000000 + i * 86400000, p]) }) };
      }
      throw new Error(`unexpected fetch: ${url}`);
    };
  }

  beforeEach(() => {
    dom = loadPage(["config.js", "viz.js", "prices.js", "cards.js", "detail.js", "portfolio.js", "allocation.js", "app.js"], { html: PORTFOLIO_FIXTURE_HTML });
  });

  it("shows a waiting message and fetches nothing when fewer than 2 history snapshots exist", () => {
    dom.window.renderPortfolio({ positions: [pos()] }, [], null, { snapshots: [{ date: "2026-08-31", total_value_eur: 100 }] });
    const chartsHtml = dom.window.document.getElementById("portfolio-charts").innerHTML;
    expect(chartsHtml).toContain("Comparaison disponible dès que l'historique");
    expect(dom.window.document.getElementById("portfolio-benchmark-body")).toBeNull();
  });

  it("computes the portfolio's real return alongside a same-window BTC/ETH hold return", async () => {
    mockBenchmarkFetch(dom, { btcPrices: [100, 120], ethPrices: [50, 40] });
    const history = { snapshots: [{ date: "2026-08-31", total_value_eur: 1000 }, { date: "2026-09-01", total_value_eur: 1100 }] };
    dom.window.renderPortfolio({ positions: [pos()] }, [], null, history);
    await new Promise((resolve) => setTimeout(resolve, 0));

    const body = dom.window.document.getElementById("portfolio-benchmark-body").textContent;
    expect(body).toContain("+10.0%"); // portefeuille : (1100-1000)/1000
    expect(body).toContain("+20.0%"); // BTC : (120-100)/100
    expect(body).toContain("-20.0%"); // ETH : (40-50)/50
  });

  it("shows a dash for a leg whose fetch failed, without losing the rest", async () => {
    mockBenchmarkFetch(dom, { btcOk: false, ethPrices: [50, 60] });
    const history = { snapshots: [{ date: "2026-08-31", total_value_eur: 1000 }, { date: "2026-09-01", total_value_eur: 1100 }] };
    dom.window.renderPortfolio({ positions: [pos()] }, [], null, history);
    await new Promise((resolve) => setTimeout(resolve, 0));

    const body = dom.window.document.getElementById("portfolio-benchmark-body").textContent;
    expect(body).toContain("+10.0%"); // portefeuille, toujours calculable
    expect(body).toContain("+20.0%"); // ETH : (60-50)/50
    expect(body).toContain("—"); // BTC indisponible
  });

  it("does not refetch on a price-only refresh right after (no history arg, cache untouched)", async () => {
    let fetchCalls = 0;
    dom.window.fetch = async (url) => {
      fetchCalls++;
      if (url.includes("/bitcoin/")) return { ok: true, json: async () => ({ prices: [[1, 100], [2, 110]] }) };
      if (url.includes("/ethereum/")) return { ok: true, json: async () => ({ prices: [[1, 50], [2, 55]] }) };
      throw new Error(`unexpected fetch: ${url}`);
    };
    const history = { snapshots: [{ date: "2026-08-31", total_value_eur: 1000 }, { date: "2026-09-01", total_value_eur: 1100 }] };
    dom.window.renderPortfolio({ positions: [pos()] }, [], null, history);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(fetchCalls).toBe(2); // BTC + ETH

    dom.window.renderPortfolio(); // tick de prix (60s) : history redevient undefined, pas un nouveau chargement de données
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(fetchCalls).toBe(2); // toujours 2 : un tick de prix seul ne redéclenche jamais loadPortfolioBenchmark
  });

  it("fetches again when the window shifts to different dates even with the same day-count (régression : cache jadis clé sur le nombre de jours, pas les dates exactes)", async () => {
    let fetchCalls = 0;
    dom.window.fetch = async (url) => {
      fetchCalls++;
      if (url.includes("/bitcoin/")) return { ok: true, json: async () => ({ prices: [[1, 100], [2, 110]] }) };
      if (url.includes("/ethereum/")) return { ok: true, json: async () => ({ prices: [[1, 50], [2, 55]] }) };
      throw new Error(`unexpected fetch: ${url}`);
    };

    const historyA = { snapshots: [{ date: "2026-08-30", total_value_eur: 1000 }, { date: "2026-08-31", total_value_eur: 1000 }] };
    dom.window.renderPortfolio({ positions: [pos()] }, [], null, historyA);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(fetchCalls).toBe(2); // BTC + ETH

    // Même durée (2 jours), mais fenêtre décalée d'un jour : doit redéclencher un vrai fetch,
    // jamais réutiliser à tort le cache de la fenêtre précédente.
    const historyB = { snapshots: [{ date: "2026-08-31", total_value_eur: 1000 }, { date: "2026-09-01", total_value_eur: 1100 }] };
    dom.window.renderPortfolio({ positions: [pos()] }, [], null, historyB);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(fetchCalls).toBe(4); // 2 de plus : un vrai nouveau fetch, pas un cache réutilisé à tort
  });
});

describe("portfolio.js — renderPortfolioAttractivenessRanking (\"Où placer ma prochaine recharge ?\")", () => {
  let dom;
  beforeEach(() => {
    dom = loadPage(["config.js", "viz.js", "prices.js", "portfolio.js", "allocation.js", "app.js"], { html: PORTFOLIO_FIXTURE_HTML });
  });

  it("renders a ranked position, its tier badge and confidence — never a raw numeric score in the DOM", () => {
    setGlobal(dom, "latestFavorisPrices", { bitcoin: { eur: 100 } });
    const verdicts = [{ asset: "bitcoin", verdict: "ACHAT", confidence_pct: 70, issued_at: "2026-09-01T00:00:00Z" }];
    const thesis = { positions: { bitcoin: { recommendation: "Renforcer", conviction: 8, constat: "x" } } };
    dom.window.renderPortfolio({ positions: [pos({ qty: 1, invested: 100 })] }, verdicts, thesis);
    const card = dom.window.document.getElementById("portfolio-allocation-card");
    expect(card).not.toBeNull();
    expect(card.textContent).toContain("BTC");
    expect(card.textContent).toContain("Très attractive");
    expect(card.textContent).not.toMatch(/\d+\/100/);
  });

  it("hides the card entirely when there is nothing to rank, instead of showing an empty shell", () => {
    dom.window.renderPortfolio({ positions: [] }, [], null);
    expect(dom.window.document.getElementById("portfolio-allocation-card")).toBeNull();
  });

  it("shows the top 5 positions directly and folds the rest behind a <details> toggle, correctly numbered", () => {
    setGlobal(
      dom,
      "latestFavorisPrices",
      Object.fromEntries(["bitcoin", "ethereum", "chainlink", "arbitrum", "celestia", "cartesi", "livepeer"].map((id) => [id, { eur: 100 }]))
    );
    const positions = ["bitcoin", "ethereum", "chainlink", "arbitrum", "celestia", "cartesi", "livepeer"].map((cgId) => pos({ cgId, qty: 1, invested: 100 }));
    dom.window.renderPortfolio({ positions }, [], null);
    const card = dom.window.document.getElementById("portfolio-allocation-card");
    const visibleList = card.querySelector(".alloc-rank-list");
    const more = card.querySelector("details.alloc-more");
    expect(visibleList.querySelectorAll(".alloc-rank-row")).toHaveLength(5);
    expect(visibleList.textContent).toContain("#1");
    expect(visibleList.textContent).toContain("#5");
    expect(more).not.toBeNull();
    expect(more.querySelectorAll(".alloc-rank-row")).toHaveLength(2);
    // Rang réel (6, 7), jamais recommencé à #1 dans la section repliée.
    expect(more.textContent).toContain("#6");
    expect(more.textContent).toContain("#7");
    expect(more.querySelector("summary").textContent).toContain("2 autres positions");
  });

  it("shows no fold-out toggle when there are 5 or fewer positions to rank", () => {
    setGlobal(dom, "latestFavorisPrices", { bitcoin: { eur: 100 }, ethereum: { eur: 100 } });
    const positions = [pos({ cgId: "bitcoin", qty: 1, invested: 100 }), pos({ cgId: "ethereum", qty: 1, invested: 100 })];
    dom.window.renderPortfolio({ positions }, [], null);
    const card = dom.window.document.getElementById("portfolio-allocation-card");
    expect(card.querySelector("details.alloc-more")).toBeNull();
    expect(card.querySelectorAll(".alloc-rank-row")).toHaveLength(2);
  });

  it("clicking an amount chip switches to the Assistant tab and submits a question grounded in the real ranking", () => {
    setGlobal(dom, "latestFavorisPrices", { bitcoin: { eur: 100 } });
    dom.window.renderPortfolio({ positions: [pos({ qty: 1, invested: 100 })] }, [], null);
    runScript(
      dom,
      `window.__switchTabCalls = []; function switchTab(id) { window.__switchTabCalls.push(id); }
       window.__submitChatQuestionCalls = []; function submitChatQuestion(q) { window.__submitChatQuestionCalls.push(q); }`
    );
    const btn = dom.window.document.querySelector('[data-alloc-amount="100"]');
    expect(btn).not.toBeNull();
    btn.click();
    expect(dom.window.__switchTabCalls).toEqual(["assistant"]);
    expect(dom.window.__submitChatQuestionCalls).toHaveLength(1);
    expect(dom.window.__submitChatQuestionCalls[0]).toContain("100 €");
    expect(dom.window.__submitChatQuestionCalls[0]).toContain("BTC");
  });

  it("the custom-amount field requires a positive number before asking the Assistant anything", () => {
    setGlobal(dom, "latestFavorisPrices", { bitcoin: { eur: 100 } });
    dom.window.renderPortfolio({ positions: [pos({ qty: 1, invested: 100 })] }, [], null);
    runScript(dom, `window.__submitChatQuestionCalls = []; function submitChatQuestion(q) { window.__submitChatQuestionCalls.push(q); }`);
    dom.window.document.getElementById("alloc-custom-amount").value = "0";
    dom.window.document.querySelector('[data-alloc-amount="custom"]').click();
    expect(dom.window.__submitChatQuestionCalls).toHaveLength(0);
  });
});
