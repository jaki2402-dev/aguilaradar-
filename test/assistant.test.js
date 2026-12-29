import { describe, it, expect, beforeEach } from "vitest";
import { loadPage, runScript, setGlobal, getGlobal } from "./helpers/loadPage.js";

describe("assistant.js — wordBoundaryMatch", () => {
  const dom = loadPage(["assistant.js"]);
  const { wordBoundaryMatch } = dom.window;

  it("does not match a ticker as a substring inside an unrelated word (régression 2d4b186)", () => {
    // Bug reel constate : "Solana maintenant ?" repondait sur ENA, parce que "ena" est un
    // sous-texte de "maintenant" (verifie : "maintenant".includes("ena") === true).
    expect(wordBoundaryMatch("solana maintenant ?", "ena")).toBe(false);
  });

  it("matches the same needle as a real standalone word", () => {
    expect(wordBoundaryMatch("regarde ENA aujourd'hui", "ena")).toBe(true); // insensible a la casse
  });

  it("matches at the very start or end of the string", () => {
    expect(wordBoundaryMatch("BTC en hausse", "btc")).toBe(true);
    expect(wordBoundaryMatch("regarde le BTC.", "btc")).toBe(true);
  });

  it("treats French accented characters as word characters, not boundaries", () => {
    // "xéory" : "or" est encadre par é et y, tous deux dans la classe "caractere de mot"
    // de la regex -> aucune frontiere reelle -> pas de match.
    expect(wordBoundaryMatch("xéory", "or")).toBe(false);
    expect(wordBoundaryMatch("xé or y", "or")).toBe(true); // avec de vraies frontieres (espaces)
  });

  it("is false for an empty/falsy needle, and never throws on regex special characters", () => {
    expect(wordBoundaryMatch("bonjour", "")).toBe(false);
    expect(() => wordBoundaryMatch("prix (BTC) en hausse", "(BTC)")).not.toThrow();
  });
});

describe("assistant.js — looksLikeUnknownAssetMention", () => {
  const dom = loadPage(["assistant.js"]);
  const { looksLikeUnknownAssetMention } = dom.window;

  it("matches a ticker-shaped all-caps token", () => {
    expect(looksLikeUnknownAssetMention("WXYZ va bien ?")).toBe(true);
  });

  it("matches asset-related keywords", () => {
    expect(looksLikeUnknownAssetMention("des news sur ce token")).toBe(true);
  });

  it("does not match plain prose with neither signal", () => {
    expect(looksLikeUnknownAssetMention("comment tu vas aujourdhui")).toBe(false);
  });
});

describe("assistant.js — extractAssetQuery", () => {
  const dom = loadPage(["assistant.js"]);
  const { extractAssetQuery } = dom.window;

  it("isole un ticker en capitales, à n'importe quelle position", () => {
    expect(extractAssetQuery("c'est quoi XRPZZZ")).toBe("XRPZZZ");
  });

  it("isole un nom propre capitalisé au milieu de la phrase", () => {
    expect(extractAssetQuery("Tu connais Worldcoin ?")).toBe("Worldcoin");
  });

  it("ignore un mot capitalisé isolé en tête de phrase (majuscule de ponctuation française, pas un nom d'actif)", () => {
    expect(extractAssetQuery("Résume-moi la semaine")).toBeNull();
    expect(extractAssetQuery("Pourquoi le marché est-il neutre ?")).toBeNull();
    expect(extractAssetQuery("Quelles sont les meilleures opportunités ?")).toBeNull();
  });

  it("accepte un groupe de plusieurs mots capitalisés même en tête de phrase (signal trop fort pour être du bruit)", () => {
    expect(extractAssetQuery("The Sandbox va bien ?")).toBe("The Sandbox");
  });

  it("renvoie null sur une phrase sans ticker ni nom propre", () => {
    expect(extractAssetQuery("bonjour comment ça va")).toBeNull();
  });

  it("ignore les sigles crypto/macro/tech courants même en capitales (régression réelle : CoinGecko renvoie de vrais résultats sans rapport pour IA/OK/NFT/DEX/DAO/ETF)", () => {
    expect(extractAssetQuery("L'IA peut-elle vraiment analyser le marché ?")).toBeNull();
    expect(extractAssetQuery("OK, et sinon quelles sont les perspectives macro ?")).toBeNull();
    expect(extractAssetQuery("C'est quoi un NFT et pourquoi tout le monde en parle ?")).toBeNull();
    expect(extractAssetQuery("On est plutôt dans un marché DAO ou centralisé ?")).toBeNull();
    expect(extractAssetQuery("Est-ce que le marché est haussier selon les ETF ?")).toBeNull();
  });
});

describe("assistant.js — findAssetMention / answerQuestion (bout en bout)", () => {
  // FAVORIS (config.js), computeConfidence (cards.js, utilisé par answerOpportunities), les
  // fonctions d'indicateurs techniques (detail.js, utilisées par fetchLiveTechnicalSummary) et
  // searchCoinByName/fetchCoinDetail (search.js, utilisées par fetchLiveSearchAnswer) sont des
  // dépendances réelles de assistant.js — même ordre que index.html.
  let dom;
  beforeEach(() => {
    dom = loadPage(["config.js", "viz.js", "prices.js", "cards.js", "detail.js", "search.js", "assistant.js"]);
    dom.window.aguilaradarData = {
      verdicts: [
        {
          asset: "chainlink",
          ticker: "LINK",
          verdict: "ACHAT",
          confidence_pct: 70,
          horizon_days: 14,
          issued_at: "2026-08-10T00:00:00Z",
          reasoning: "Cassure haussière confirmée.",
        },
      ],
      opportunities: {
        opportunities: [
          { cgId: "cardano", ticker: "ADA", name: "Cardano", reason: "Momentum fort", price_eur: 0.5, change_7d_pct: 12, market_cap_rank: 20, recognized: true },
        ],
      },
      alerts: [{ triggered_at: "2026-08-15T00:00:00Z", ticker_ou_theme: "BTC", message: "Seuil RSI franchi", type: "seuil_technique" }],
      news: [],
      engineHistory: {
        global_stats: { total_verdicts_issued: 16, total_verdicts_resolved: 1, accuracy_strict_pct: null },
        macro_regime: { regime: "neutre", fear_greed_value: 49, btc_dominance_pct: 56.3, note: "Stable." },
      },
      marketContext: {},
      digest: { generated_at: "2026-08-17T06:00:00Z", headline: "Marché stable", summary: "Résumé de la semaine.", tips: ["Prudence"], market_tone: "neutre" },
    };
  });

  it("answers with the real verdict for a tracked favori mentioned by name", async () => {
    const answer = await dom.window.answerQuestion("Que penses-tu de Chainlink ?");
    expect(answer).toContain("ACHAT");
    expect(answer).toContain("Cassure haussière confirmée.");
  });

  it("recognizes a favori by its popular alias, not just its official name (régression réelle : 'fetch.ai' pour FET, dont le nom officiel a changé en 'Artificial Superintelligence Alliance')", async () => {
    const answer = await dom.window.answerQuestion("Est ce que fetch.ai va continuer de corriger ?");
    expect(answer).toContain("FET");
    expect(answer).not.toContain("Essaie par exemple"); // ne doit plus tomber sur le message générique
  });

  it("recognizes the FLUX alias 'zelcash' (piège de nommage documenté dans CLAUDE.md)", async () => {
    const answer = await dom.window.answerQuestion("Que penses-tu de zelcash ?");
    expect(answer).toContain("FLUX");
  });

  it("appends the correction_log status when the question asks about the engine's self-correction for a named tracked asset (même régression que 'fetch.ai' ci-dessus : la question portait aussi sur la correction)", async () => {
    const answer = await dom.window.answerQuestion("Est-ce que Chainlink va continuer d'être corrigé par le moteur ?");
    expect(answer).toContain("Aucune auto-correction tentée");
  });

  it("reports a real correction_log entry's fields (id/logged_at/status/what/why/action/validation_score_*_pct) when present", async () => {
    // Vrai schéma écrit par la routine (voir CLAUDE.md) : id/logged_at/trigger/what/why/action/
    // status ("accepted"/"rejected")/validation_score_before_pct/validation_score_after_pct — PAS
    // version/attempted_at/change_description/note, qui n'ont jamais existé côté données (régression
    // réelle trouvée et corrigée : correctionLogSummary() lisait ces faux champs et produisait
    // littéralement "undefined" dans la réponse de l'assistant).
    dom.window.aguilaradarData.engineHistory.correction_log = [
      { id: "corr-1", logged_at: "2026-08-10T00:00:00Z", trigger: "5 résolus", status: "rejected", what: "Test ancien", why: "", action: "Aucun changement", validation_score_before_pct: 40, validation_score_after_pct: null },
      { id: "corr-2", logged_at: "2026-08-21T02:30:00Z", trigger: "6 résolus", status: "accepted", what: "Biais détecté sur les verdicts ATTENTE", why: "Confiance mal calibrée", action: "Seuil de confiance relevé pour les verdicts ATTENTE", validation_score_before_pct: 40, validation_score_after_pct: 58 },
    ];
    const answer = await dom.window.answerQuestion("Le moteur s'améliore-t-il tout seul ?");
    expect(answer).toContain("2 tentative(s)");
    expect(answer).toContain("appliquée");
    expect(answer).not.toContain("undefined");
    expect(answer).toContain("Biais détecté sur les verdicts ATTENTE");
    expect(answer).toContain("Seuil de confiance relevé pour les verdicts ATTENTE");
    expect(answer).not.toContain("Test ancien"); // seule la DERNIERE tentative est resumee
  });

  it("falls back silently to the routine verdict alone when the live price-history fetch is unavailable (no network fetch defined in this test environment, by design)", async () => {
    // Aucun dom.window.fetch defini ici : fetchMarketChartData leve, fetchLiveTechnicalSummary
    // rattrape et renvoie null - la reponse existante ne doit ni planter ni changer de forme.
    expect(dom.window.fetch).toBeUndefined();
    const answer = await dom.window.answerQuestion("Que penses-tu de Chainlink ?");
    expect(answer).toContain("ACHAT");
    expect(answer).not.toContain("Indicateurs techniques en direct");
  });

  it("adds a live technical-indicators block (RSI/tendance/volume) for a tracked asset when the price-history fetch succeeds", async () => {
    const closes = Array.from({ length: 60 }, (_, i) => 100 + i * 0.5); // hausse reguliere -> tendance haussiere et RSI eleve sans ambiguite
    const volumes = Array.from({ length: 60 }, () => 1000);
    dom.window.fetch = async () => ({
      ok: true,
      json: async () => ({
        // Un point par jour (horodatages réels CoinGecko) : la fiche ne garde qu'un point par jour UTC.
        prices: closes.map((c, i) => [i * 86400000, c]),
        total_volumes: volumes.map((v, i) => [i * 86400000, v]),
      }),
    });
    const answer = await dom.window.answerQuestion("Que penses-tu de Chainlink ?");
    expect(answer).toContain("Indicateurs techniques en direct");
    expect(answer).toContain("RSI");
    expect(answer).toContain("Alignement haussier des moyennes");
    // Ajoutés le même jour que sur les tuiles Portefeuille/Favoris (même fonctions, detail.js) :
    // utilité du token (statique, FAVORIS[].utility) et lecture du volume 24h vs moyenne 7j.
    expect(answer).toContain("Utilité du token");
    expect(answer).toContain("oracle");
    expect(answer).toContain("Volume 24h");
  });

  it("answers with the tracked opportunity when the asset is only in the screening list, not the favoris", async () => {
    const answer = await dom.window.answerQuestion("Parle-moi de Cardano");
    expect(answer).toContain("Momentum fort");
  });

  it("searches CoinGecko live for a specific but untracked asset name, and returns real public data instead of a dead end", async () => {
    dom.window.fetch = async (url) => {
      if (url.includes("/search?")) {
        return { ok: true, json: async () => ({ coins: [{ id: "worldcoin-wld", name: "Worldcoin", symbol: "wld" }] }) };
      }
      return {
        ok: true,
        json: async () => [
          {
            name: "Worldcoin",
            symbol: "wld",
            current_price: 1.23,
            price_change_percentage_24h_in_currency: 5.5,
            price_change_percentage_7d_in_currency: -2.1,
            market_cap_rank: 45,
          },
        ],
      };
    };
    const answer = await dom.window.answerQuestion("Tu connais Worldcoin ?");
    expect(answer).toContain("Worldcoin");
    expect(answer).toContain("WLD");
    expect(answer).toContain("ne fait pas partie des 16 favoris");
    expect(answer).not.toContain("Je ne trouve pas cet actif");
  });

  it("falls back to the same 'not tracked' message when the live CoinGecko search itself finds nothing", async () => {
    dom.window.fetch = async () => ({ ok: true, json: async () => ({ coins: [] }) });
    const answer = await dom.window.answerQuestion("Tu connais Zorbaxqq ?");
    expect(answer).toContain("Je ne trouve pas cet actif");
  });

  it("layers a real AI analyst opinion on top of the untracked asset's factual price, in 'project' mode, never replacing the factual data (changement demandé 09/09/2026 : 'tu connais Worldcoin ?' ne recevait avant qu'un prix CoinGecko brut, jamais un vrai avis d'analyste)", async () => {
    runScript(dom, 'AI_RELAY_URL = "https://test-relay.workers.dev";', "set AI_RELAY_URL");
    let sentBody = null;
    dom.window.fetch = async (url, opts) => {
      if (url.includes("/search?")) return { ok: true, json: async () => ({ coins: [{ id: "worldcoin-wld", name: "Worldcoin", symbol: "wld" }] }) };
      if (url.includes("test-relay.workers.dev")) {
        sentBody = JSON.parse(opts.body);
        return { ok: true, json: async () => ({ answer: "Mon avis d'investisseur : projet spéculatif, à surveiller sans se précipiter." }) };
      }
      return { ok: true, json: async () => [{ name: "Worldcoin", symbol: "wld", current_price: 1.23, market_cap_rank: 45 }] };
    };
    const answer = await dom.window.answerQuestion("Tu connais Worldcoin ?");
    expect(answer).toContain("ne fait pas partie des 16 favoris"); // la donnée factuelle reste intégrale
    expect(answer).toContain("Mon avis d'investisseur : projet spéculatif");
    expect(sentBody.responseMode).toBe("project"); // forcé, jamais deviné depuis le texte de la question
    expect(sentBody.question).toBe("Tu connais Worldcoin ?");
    expect(sentBody.context).toContain("Worldcoin"); // le prix déjà trouvé est bien repassé en contexte
  });

  it("keeps the untracked asset's factual price fully intact when the AI relay is configured but fails (zero-regression guarantee, same contract as fetchAssetAiOpinion for a tracked asset)", async () => {
    runScript(dom, 'AI_RELAY_URL = "https://test-relay.workers.dev";', "set AI_RELAY_URL");
    dom.window.fetch = async (url) => {
      if (url.includes("/search?")) return { ok: true, json: async () => ({ coins: [{ id: "worldcoin-wld", name: "Worldcoin", symbol: "wld" }] }) };
      if (url.includes("test-relay.workers.dev")) throw new Error("indisponible (comportement normal pour ce test)");
      return { ok: true, json: async () => [{ name: "Worldcoin", symbol: "wld", current_price: 1.23, market_cap_rank: 45 }] };
    };
    const answer = await dom.window.answerQuestion("Tu connais Worldcoin ?");
    expect(answer).toContain("ne fait pas partie des 16 favoris");
    expect(answer).not.toContain("undefined");
  });

  it("answers a definition question from the glossary instead of misreading the term as a ticker to search (régression : 'c'est quoi le RSI' déclenchait une recherche CoinGecko sur 'RSI')", async () => {
    const answer = await dom.window.answerQuestion("c'est quoi le RSI ?");
    expect(answer).toContain("RSI :");
    expect(answer).toContain("suracheté");
    expect(answer).not.toContain("Je ne trouve pas cet actif");
  });

  it("recognizes another glossary-style phrasing ('explique-moi X')", async () => {
    const answer = await dom.window.answerQuestion("explique-moi l'ATH");
    expect(answer).toContain("ATH :");
    expect(answer).toContain("All-Time High");
  });

  it("gives priority to a tracked asset's real analysis over a glossary definition when both are named", async () => {
    const answer = await dom.window.answerQuestion("Chainlink, c'est quoi son horizon ?");
    expect(answer).toContain("ACHAT");
    expect(answer).not.toContain("Horizon :");
  });

  it("prioritizes a live search over the generic investing disclaimer when a specific untracked asset is named", async () => {
    // "que penses-tu" est aussi un mot-clé de answerGenericInvesting (CHAT_INTENTS) - un nom
    // d'actif explicite doit gagner sur ce disclaimer générique, pas l'inverse.
    dom.window.fetch = async (url) => {
      if (url.includes("/search?")) return { ok: true, json: async () => ({ coins: [{ id: "render-token", name: "Render", symbol: "rndr" }] }) };
      return { ok: true, json: async () => [{ name: "Render", symbol: "rndr", current_price: 5, market_cap_rank: 30 }] };
    };
    const answer = await dom.window.answerQuestion("Que penses-tu de Render ?");
    expect(answer).toContain("Render");
    expect(answer).not.toContain("Aguilaradar ne donne pas de conseil");
  });

  it("routes a digest-shaped question to the periodic summary", async () => {
    const answer = await dom.window.answerQuestion("Résume-moi la semaine");
    expect(answer).toContain("Marché stable");
  });

  it("routes an opportunities-shaped question to the ranked opportunities list", async () => {
    const answer = await dom.window.answerQuestion("Quelles sont les meilleures opportunités ?");
    expect(answer).toContain("ADA");
  });

  it("routes a market-regime question using the macro_regime data", async () => {
    const answer = await dom.window.answerQuestion("Pourquoi le marché est-il neutre ?");
    expect(answer).toContain("neutre");
    expect(answer).toContain("56.3");
  });

  it("recognizes 'bullrun' as a market-regime question instead of falling through to the generic message (régression réelle rapportée par l'utilisateur)", async () => {
    const answer = await dom.window.answerQuestion("Est ce qu'on est en bullrun ?");
    expect(answer).toContain("régime de marché actuel est classé");
    expect(answer).not.toContain("Essaie par exemple");
  });

  it("recognizes other bull/bear market phrasings ('bull market', 'haussier', 'baissier', 'bearish')", async () => {
    for (const q of ["On est en bull market ?", "Le marché est haussier ou baissier ?", "C'est bearish en ce moment ?"]) {
      const answer = await dom.window.answerQuestion(q);
      expect(answer).toContain("régime de marché actuel est classé");
    }
  });

  it("routes an alerts-shaped question to the recent alerts list", async () => {
    const answer = await dom.window.answerQuestion("Quelles sont les dernières alertes ?");
    expect(answer).toContain("Seuil RSI franchi");
  });

  it("routes an engine-performance question, correctly withholding an accuracy rate that isn't measurable yet", async () => {
    const answer = await dom.window.answerQuestion("Le moteur est-il fiable ?");
    expect(answer).toContain("16");
    expect(answer).not.toMatch(/exactitude de [\d.]+ ?%/);
  });

  it("falls back to the 'not tracked' answer for an untracked asset-shaped question that doesn't collide with another intent's keywords", async () => {
    const answer = await dom.window.answerQuestion("c'est quoi XRPZZZ");
    expect(answer).toContain("Je ne trouve pas cet actif");
  });

  it("falls back to the generic help message for unrelated prose", async () => {
    const answer = await dom.window.answerQuestion("bonjour comment ça va");
    expect(answer).toContain("Essaie par exemple");
  });

  it("never attempts the AI relay while AI_RELAY_URL is still an unconfigured placeholder — no fetch call at all", async () => {
    // AI_RELAY_URL vaut désormais la vraie URL déployée (config.js) - ce test vérifie
    // explicitement le comportement placeholder plutôt que de dépendre de la config de prod.
    runScript(dom, 'AI_RELAY_URL = "https://REMPLACE-MOI.workers.dev";', "reset AI_RELAY_URL to placeholder");
    let fetchCalled = false;
    dom.window.fetch = async () => {
      fetchCalled = true;
      throw new Error("ne devrait jamais être appelé");
    };
    const answer = await dom.window.answerQuestion("raconte-moi une blague de pêcheur");
    expect(fetchCalled).toBe(false);
    expect(answer).toContain("Essaie par exemple");
  });

  it("uses the AI relay as a genuine last resort once AI_RELAY_URL is configured, for a question nothing else could answer", async () => {
    runScript(dom, 'AI_RELAY_URL = "https://test-relay.workers.dev";', "set AI_RELAY_URL");
    dom.window.fetch = async (url, opts) => {
      expect(url).toBe("https://test-relay.workers.dev");
      const sent = JSON.parse(opts.body);
      expect(sent.question).toBe("raconte-moi une blague de pêcheur");
      expect(sent.context).toContain("neutre"); // vraies données du site incluses (macro_regime)
      return { ok: true, json: async () => ({ answer: "Pourquoi le bitcoin ne se fâche jamais ? Il reste toujours volatil, mais jamais énervé." }) };
    };
    const answer = await dom.window.answerQuestion("raconte-moi une blague de pêcheur");
    expect(answer).toContain("Pourquoi le bitcoin ne se fâche jamais");
    expect(answer).toContain("Réponse générée par IA");
  });

  it("still falls back to the generic message when the AI relay is configured but fails (network error, timeout, bad response)", async () => {
    runScript(dom, 'AI_RELAY_URL = "https://test-relay.workers.dev";', "set AI_RELAY_URL");
    dom.window.fetch = async () => {
      throw new Error("panne réseau simulée");
    };
    const answer = await dom.window.answerQuestion("raconte-moi une blague de pêcheur");
    expect(answer).toContain("Essaie par exemple");
  });

  it("retries once and recovers when only the first attempt fails (cold start / rate-limit ponctuel sur l'offre gratuite Workers AI)", async () => {
    runScript(dom, 'AI_RELAY_URL = "https://test-relay.workers.dev";', "set AI_RELAY_URL");
    let calls = 0;
    dom.window.fetch = async () => {
      calls++;
      if (calls === 1) throw new Error("panne réseau simulée, ponctuelle");
      return { ok: true, json: async () => ({ answer: "Réponse obtenue au second essai." }) };
    };
    const answer = await dom.window.answerQuestion("raconte-moi une blague de pêcheur");
    expect(calls).toBe(2);
    expect(answer).toContain("Réponse obtenue au second essai");
  });

  it("gives up after exactly two failed attempts, not an unbounded retry loop", async () => {
    runScript(dom, 'AI_RELAY_URL = "https://test-relay.workers.dev";', "set AI_RELAY_URL");
    let calls = 0;
    dom.window.fetch = async () => {
      calls++;
      throw new Error("panne réseau simulée, persistante");
    };
    const answer = await dom.window.answerQuestion("raconte-moi une blague de pêcheur");
    expect(calls).toBe(2);
    expect(answer).toContain("Essaie par exemple");
  });

  it("keeps the factual verdict fully intact when the AI relay is configured but unreachable (zero-regression guarantee)", async () => {
    // Changement de comportement demandé par l'utilisateur (voir fetchAssetAiOpinion) : le relais
    // IA EST désormais tenté aussi pour une question sur un actif suivi, pour ajouter un vrai
    // commentaire par-dessus le verdict — mais seulement PAR-DESSUS, jamais à sa place. Ce test
    // vérifie donc la garantie qui compte réellement : même si l'appel échoue, le verdict sourcé
    // (ACHAT, raisonnement...) reste intégralement affiché, sans "undefined" ni trou.
    runScript(dom, 'AI_RELAY_URL = "https://test-relay.workers.dev";', "set AI_RELAY_URL");
    dom.window.fetch = async () => {
      throw new Error("indisponible (comportement normal pour ce test)");
    };
    const answer = await dom.window.answerQuestion("Que penses-tu de Chainlink ?");
    expect(answer).toContain("ACHAT");
    expect(answer).not.toContain("Réponse générée par IA");
    expect(answer).not.toContain("undefined");
  });

  it("adds a real AI-generated take on top of the factual verdict when asked for an opinion, grounded in that same verdict (régression réelle : 'Fetch.ai va monter ? Donne moi ton avis' recevait la même réponse figée à chaque fois, mot pour mot, preuve que rien n'était réellement lu)", async () => {
    runScript(dom, 'AI_RELAY_URL = "https://test-relay.workers.dev";', "set AI_RELAY_URL");
    dom.window.fetch = async (url, opts) => {
      if (url.includes("test-relay.workers.dev")) {
        const sent = JSON.parse(opts.body);
        expect(sent.question).toBe("Chainlink va monter ? Donne moi ton avis");
        expect(sent.context).toContain("ACHAT"); // le verdict deja construit est bien passe en contexte
        return { ok: true, json: async () => ({ answer: "Le verdict ACHAT s'appuie sur un signal technique net, mais reste à confirmer sur l'horizon annoncé." }) };
      }
      throw new Error("chart indisponible (comportement normal pour ce test)");
    };
    const answer = await dom.window.answerQuestion("Chainlink va monter ? Donne moi ton avis");
    expect(answer).toContain("ACHAT"); // le verdict sourcé reste present
    expect(answer).toContain("Le verdict ACHAT s'appuie sur un signal technique net");
  });

  // Bugs réels remontés par l'utilisateur : l'assistant "ne comprend pas le texte" et renvoie
  // une réponse automatique/générique — répétée même après un premier correctif ciblé sur les
  // phrases longues, l'utilisateur a explicitement demandé que TOUTE question passe par une
  // vraie lecture IA, pas seulement les longues ("je ne veux pas que tu mets juste des mots
  // clé... je veux que ça analyse"). Cause réelle des cas ci-dessous : un mot-clé isolé
  // ("monte") ou un nom propre cité en passant ("Twitter") interceptaient la question avant que
  // l'IA n'ait la moindre chance de la lire — voir tryKeywordFallback/answerQuestion.
  describe("priorité systématique à l'IA sur le mot-clé, courte ou longue phrase (comportement demandé par l'utilisateur)", () => {
    it("routes a long, nuanced question to the AI relay instead of the shallow 'monte' keyword match (régression réelle)", async () => {
      runScript(dom, 'AI_RELAY_URL = "https://test-relay.workers.dev";', "set AI_RELAY_URL");
      dom.window.fetch = async (url) => {
        expect(url).toBe("https://test-relay.workers.dev"); // jamais une recherche CoinGecko ici
        return { ok: true, json: async () => ({ answer: "La hausse reflète surtout un rebond technique après la panique de la semaine dernière, pas un vrai changement de fond." }) };
      };
      const answer = await dom.window.answerQuestion("Je ne comprends pas pourquoi ça monte alors que tout semble aller mal");
      expect(answer).toContain("rebond technique");
      expect(answer).not.toContain("régime de marché actuel est classé"); // pas le résumé générique answerMarketWhy
    });

    it("routes a long question mentioning an incidental capitalized word to the AI relay instead of dead-ending on a failed asset search (régression réelle : 'Twitter')", async () => {
      runScript(dom, 'AI_RELAY_URL = "https://test-relay.workers.dev";', "set AI_RELAY_URL");
      dom.window.fetch = async (url) => {
        if (url.includes("/search?")) return { ok: true, json: async () => ({ coins: [] }) }; // "Twitter" n'est pas un actif
        return { ok: true, json: async () => ({ answer: "Une rumeur sur un réseau social ne suffit pas à confirmer une vraie tendance de marché." }) };
      };
      const answer = await dom.window.answerQuestion("J'ai vu sur Twitter que le marché va chuter, tu en penses quoi ?");
      expect(answer).toContain("Une rumeur sur un réseau social");
      expect(answer).not.toContain("Je ne trouve pas cet actif");
    });

    it("still falls back to the shallow keyword-matched answer when the AI relay fails on a long question, rather than jumping straight to the fully generic message", async () => {
      runScript(dom, 'AI_RELAY_URL = "https://test-relay.workers.dev";', "set AI_RELAY_URL");
      dom.window.fetch = async () => { throw new Error("panne réseau simulée"); };
      const answer = await dom.window.answerQuestion("Je ne comprends pas pourquoi ça monte alors que tout semble aller mal");
      expect(answer).toContain("régime de marché actuel est classé"); // answerMarketWhy, meilleur que rien
      expect(answer).not.toContain("Essaie par exemple"); // pas le message totalement générique
    });

    it("calls the AI relay even for a short question — a short question deserves a real reading too, not just a keyword match (changement de comportement demandé explicitement par l'utilisateur)", async () => {
      runScript(dom, 'AI_RELAY_URL = "https://test-relay.workers.dev";', "set AI_RELAY_URL");
      let fetchCalled = false;
      dom.window.fetch = async () => {
        fetchCalled = true;
        return { ok: true, json: async () => ({ answer: "Le marché grimpe surtout porté par le rebond post-emploi US, pas un simple mot-clé." }) };
      };
      const answer = await dom.window.answerQuestion("Pourquoi ça monte ?"); // court : 3 mots
      expect(fetchCalled).toBe(true);
      expect(answer).toContain("Le marché grimpe surtout porté par le rebond post-emploi US");
      expect(answer).not.toContain("régime de marché actuel est classé"); // pas le résumé générique answerMarketWhy
    });

    it("still falls back to the keyword-matched answer for a short question when the AI relay itself is unreachable (filet de secours, pas le chemin par défaut)", async () => {
      runScript(dom, 'AI_RELAY_URL = "https://test-relay.workers.dev";', "set AI_RELAY_URL");
      dom.window.fetch = async () => { throw new Error("panne réseau simulée"); };
      const answer = await dom.window.answerQuestion("Pourquoi ça monte ?");
      expect(answer).toContain("régime de marché actuel est classé");
    });

    it("routes a question mentioning 'IA' to the AI relay instead of a live CoinGecko search on an unrelated coin (régression réelle : la recherche CoinGecko renvoie 'World Liberty Financial' pour la requête 'IA')", async () => {
      runScript(dom, 'AI_RELAY_URL = "https://test-relay.workers.dev";', "set AI_RELAY_URL");
      dom.window.fetch = async (url) => {
        if (url.includes("/search?")) throw new Error("ne devrait jamais chercher 'IA' comme un actif");
        expect(url).toBe("https://test-relay.workers.dev");
        return { ok: true, json: async () => ({ answer: "Je peux lire l'ensemble de la question et croiser les données du site, pas juste réagir à un mot isolé." }) };
      };
      const answer = await dom.window.answerQuestion("Comment fonctionne ton IA exactement, tu comprends vraiment mes questions ?");
      expect(answer).toContain("Je peux lire l'ensemble de la question");
      expect(answer).not.toContain("Je ne trouve pas cet actif");
    });
  });

  describe("garde-fou de pertinence sur la recherche CoinGecko live (fetchLiveSearchAnswer)", () => {
    it("n'accepte pas un premier résultat CoinGecko qui ne correspond même pas au ticker cherché, pour une requête courte (régression réelle : 'OK' renvoie 'LEO Token' en tête)", async () => {
      runScript(dom, 'AI_RELAY_URL = "https://test-relay.workers.dev";', "set AI_RELAY_URL");
      dom.window.fetch = async (url) => {
        if (url.includes("/search?")) return { ok: true, json: async () => ({ coins: [{ id: "leo-token", name: "LEO Token", symbol: "leo" }] }) };
        return { ok: true, json: async () => ({ answer: "Réponse IA de repli, la recherche live n'a rien renvoyé de pertinent." }) };
      };
      const answer = await dom.window.answerQuestion("WXY, tu en penses quoi ?");
      expect(answer).not.toContain("LEO Token");
      expect(answer).toContain("Réponse IA de repli");
    });

    it("accepte un match court quand le ticker renvoyé correspond exactement à la requête", async () => {
      dom.window.fetch = async (url) => {
        if (url.includes("/search?")) return { ok: true, json: async () => ({ coins: [{ id: "okb", name: "OKB", symbol: "okb" }] }) };
        return { ok: true, json: async () => [{ name: "OKB", symbol: "okb", current_price: 40, market_cap_rank: 41 }] };
      };
      const answer = await dom.window.answerQuestion("Tu connais OKB ?");
      expect(answer).toContain("OKB");
      expect(answer).toContain("ne fait pas partie des 16 favoris");
    });
  });

  describe("buildAiContext — enrichissement macro/verdicts envoyé au relais IA", () => {
    it("inclut le contexte macro (data/market-context.json) et le détail des verdicts quand disponibles", async () => {
      runScript(dom, 'AI_RELAY_URL = "https://test-relay.workers.dev";', "set AI_RELAY_URL");
      dom.window.aguilaradarData.marketContext = {
        stablecoins: { dominance_pct: 13.5 },
        employment_us: { unemployment_rate_pct: 4.1, nonfarm_payrolls_change_k: -23, last_report_date: "2026-08-07" },
        etf_flows: { btc_etf_net_flow_usd: 137300000, period: "17 août 2026" },
        gold: { spot_usd_per_oz: 2415.3 },
        fed_policy: { funds_rate_range: "4.25%-4.50%", stance: "hawkish", balance_sheet_trend: "réduction (QT)", treasury_yield_10y_pct: 4.28 },
      };
      dom.window.aguilaradarData.verdicts = [
        { asset: "chainlink", ticker: "LINK", verdict: "ACHAT", confidence_pct: 65, issued_at: "2026-08-20T00:00:00Z" },
        { asset: "cardano", ticker: "ADA", verdict: "ATTENTE", confidence_pct: 50, issued_at: "2026-08-21T00:00:00Z" },
      ];
      let sentContext = null;
      dom.window.fetch = async (url, opts) => {
        sentContext = JSON.parse(opts.body).context;
        return { ok: true, json: async () => ({ answer: "Réponse IA." }) };
      };
      await dom.window.answerQuestion("Quelle est ta lecture globale du marché en ce moment ?");
      expect(sentContext).toContain("Dominance stablecoins : 13.5 %");
      expect(sentContext).toContain("chômage 4.1 %");
      expect(sentContext).toContain("flux net +137.3 M$");
      expect(sentContext).toContain("Or : 2415 $/once");
      expect(sentContext).toContain("Taux Fed cible : 4.25%-4.50% (biais hawkish), bilan en réduction (QT)");
      expect(sentContext).toContain("Rendement Trésor US 10 ans : 4.28 %");
      // Chaque favori cité nommément (ticker + verdict + confiance), plus une simple répartition
      // agrégée qui empêchait l'IA de répondre sur un favori précis (régression réelle corrigée,
      // voir buildAiContext : "tout aguilaradar à disposition" demandé explicitement).
      expect(sentContext).toContain("LINK ACHAT (65 %)");
      expect(sentContext).toContain("ADA ATTENTE (50 %)");
    });

    it("inclut TOUTES les opportunités suivies (pas seulement les 3 meilleures), plus alertes et actualités récentes", async () => {
      runScript(dom, 'AI_RELAY_URL = "https://test-relay.workers.dev";', "set AI_RELAY_URL");
      dom.window.aguilaradarData.opportunities = {
        opportunities: [
          { cgId: "a", ticker: "AAA", name: "Asset A", reason: "Raison A" },
          { cgId: "b", ticker: "BBB", name: "Asset B", reason: "Raison B" },
          { cgId: "c", ticker: "CCC", name: "Asset C", reason: "Raison C" },
          { cgId: "d", ticker: "DDD", name: "Asset D", reason: "Raison D" },
        ],
      };
      dom.window.aguilaradarData.alerts = [
        { triggered_at: "2026-08-10T00:00:00Z", message: "Alerte 1" },
        { triggered_at: "2026-08-11T00:00:00Z", message: "Alerte 2" },
        { triggered_at: "2026-08-12T00:00:00Z", message: "Alerte 3" },
        { triggered_at: "2026-08-13T00:00:00Z", message: "Alerte 4" },
      ];
      dom.window.aguilaradarData.news = { items: [{ title: "Titre actu récente" }] };
      let sentContext = null;
      dom.window.fetch = async (url, opts) => {
        sentContext = JSON.parse(opts.body).context;
        return { ok: true, json: async () => ({ answer: "Réponse IA." }) };
      };
      await dom.window.answerQuestion("Quelle est ta lecture globale du marché en ce moment ?");
      expect(sentContext).toContain("AAA");
      expect(sentContext).toContain("DDD"); // la 4e opportunité n'est plus coupée (ancienne limite : 3)
      expect(sentContext).toContain("Alerte 1");
      expect(sentContext).toContain("Alerte 4"); // la 4e alerte n'est plus coupée (ancienne limite : 3)
      expect(sentContext).toContain("Titre actu récente"); // les actualités n'étaient jamais incluses avant
    });

    it("inclut l'utilité/capture de valeur du token pour les 15 favoris, même sans portefeuille ni actif nommé (section 5 de la demande utilisateur : distinguer qualité du projet et qualité du token)", async () => {
      runScript(dom, 'AI_RELAY_URL = "https://test-relay.workers.dev";', "set AI_RELAY_URL");
      let sentContext = null;
      dom.window.fetch = async (url, opts) => {
        sentContext = JSON.parse(opts.body).context;
        return { ok: true, json: async () => ({ answer: "Réponse IA." }) };
      };
      await dom.window.answerQuestion("Quelle est ta lecture globale du marché en ce moment ?");
      // ARB (gouvernance pure, gas payé en ETH) vs INJ (rachat-destruction des frais) : distinction
      // déjà documentée en dur dans FAVORIS[].utility (config.js), jamais un avis inventé ici.
      expect(sentContext).toContain("ARB (Infra L1/L2/DeFi)");
      expect(sentContext).toContain("payés en ETH, pas en ARB");
      expect(sentContext).toContain("INJ (Infra L1/L2/DeFi)");
      expect(sentContext).toContain("racheter et brûler de l'INJ");
    });
  });
});

describe("assistant.js — intégration du portefeuille personnel", () => {
  let dom;

  beforeEach(() => {
    dom = loadPage(["config.js", "viz.js", "prices.js", "cards.js", "detail.js", "portfolio.js", "allocation.js", "search.js", "assistant.js"]);
    dom.window.aguilaradarData = {
      verdicts: [
        {
          asset: "chainlink",
          ticker: "LINK",
          verdict: "ACHAT",
          confidence_pct: 70,
          horizon_days: 14,
          issued_at: "2026-08-10T00:00:00Z",
          reasoning: "Cassure haussière confirmée.",
        },
      ],
      opportunities: { opportunities: [] },
      alerts: [],
      news: [],
      engineHistory: {
        global_stats: { total_verdicts_issued: 1, total_verdicts_resolved: 0, accuracy_strict_pct: null },
        macro_regime: { regime: "neutre", fear_greed_value: 50, btc_dominance_pct: 55, note: "" },
      },
      marketContext: {},
      digest: {},
      portfolio: {
        positions: [
          { cgId: "chainlink", qty: 10, invested: 100 },
          { cgId: "bitcoin", qty: 1, invested: 1000 },
          { cgId: "zelcash", qty: null, invested: null, pending: true },
        ],
      },
    };
  });

  it("inclut les vrais chiffres du portefeuille dans buildAiContext, pour que le relais IA soit toujours sourcé", async () => {
    await dom.window.ensureChatData();
    setGlobal(dom, "latestFavorisPrices", { chainlink: { eur: 20 }, bitcoin: { eur: 2000 } });
    const context = dom.window.buildAiContext();
    expect(context).toContain("Portefeuille personnel");
    expect(context).toContain("LINK");
    expect(context).toContain("BTC");
  });

  it("inclut le classement transparent (allocation.js) dans buildAiContext, jamais un score numérique nu envoyé au relais IA", async () => {
    await dom.window.ensureChatData();
    setGlobal(dom, "latestFavorisPrices", { chainlink: { eur: 20 }, bitcoin: { eur: 2000 } });
    const context = dom.window.buildAiContext();
    expect(context).toContain("Classement transparent des positions");
    expect(context).toContain("LINK");
    expect(context).not.toMatch(/\d+\/100/);
  });

  it("personnalise la réponse factuelle sur un favori suivi avec la position réellement détenue par l'utilisateur", async () => {
    setGlobal(dom, "latestFavorisPrices", { chainlink: { eur: 20 } });
    const answer = await dom.window.answerQuestion("Que penses-tu de Chainlink ?");
    expect(answer).toContain("ACHAT");
    expect(answer).toContain("Ta position");
    expect(answer).toContain("10 LINK");
  });

  it("ne mentionne aucune position personnelle pour un favori suivi que l'utilisateur ne détient pas", async () => {
    dom.window.aguilaradarData.verdicts.push({
      asset: "arbitrum",
      ticker: "ARB",
      verdict: "ATTENTE",
      confidence_pct: 50,
      horizon_days: 7,
      issued_at: "2026-08-10T00:00:00Z",
      reasoning: "Neutre.",
    });
    const answer = await dom.window.answerQuestion("Que penses-tu d'Arbitrum ?");
    expect(answer).not.toContain("Ta position");
  });

  it("répond à une question générale sur le portefeuille via le filet de mots-clés (relais IA indisponible dans cet environnement de test)", async () => {
    setGlobal(dom, "latestFavorisPrices", { chainlink: { eur: 20 }, bitcoin: { eur: 2000 } });
    const answer = await dom.window.answerQuestion("Comment va mon portefeuille ?");
    expect(answer).toContain("Valeur totale");
    expect(answer).toContain("LINK");
    expect(answer).toContain("BTC");
    expect(answer).toContain("En attente de chiffres");
    expect(answer).toContain("FLUX");
  });
});

describe("assistant.js — detectResponseMode + routage d'une comparaison entre favoris", () => {
  let dom;
  beforeEach(() => {
    dom = loadPage(["config.js", "viz.js", "prices.js", "cards.js", "detail.js", "portfolio.js", "allocation.js", "search.js", "assistant.js"]);
  });

  it("détecte allocation / comparaison / thèse / portfolio / market / quick à partir du seul texte de la question", () => {
    expect(dom.window.detectResponseMode("Je devrais renforcer Cartesi ?")).toBe("allocation");
    // Régression 06/10/2026 : "acheter" était absent d'ALLOCATION_INTENT_RE alors que c'est le
    // verbe le plus direct pour ce type de question (et le nom du verdict "ACHAT" lui-même) —
    // tombait en "quick" (llama-3.3-70b, 320 tokens) au lieu de "allocation" (gpt-oss-120b, 1600
    // tokens, format comparatif) : exemple réel remonté par l'utilisateur (capture d'écran).
    expect(dom.window.detectResponseMode("Donc pour toi c'est BTC qui mérite d'être acheté malgré la hausse, il n'y a pas d'autre opportunité plus attractive ?")).toBe("allocation");
    expect(dom.window.detectResponseMode("Tu penses que je devrais acheter du Bitcoin maintenant ?")).toBe("allocation");
    expect(dom.window.detectResponseMode("INJ ou LINK, lequel recharger ?")).toBe("comparison");
    expect(dom.window.detectResponseMode("Fais-moi une thèse d'investissement sur Celestia")).toBe("thesis");
    expect(dom.window.detectResponseMode("Pourquoi ça monte ?")).toBe("quick"); // pas "marché" explicite
    // Régression 09/09/2026 : une question sur la santé globale du portefeuille tombait avant
    // dans le gabarit "quick" (5 phrases max), bien trop court pour une vraie analyse.
    expect(dom.window.detectResponseMode("Comment va mon portefeuille ?")).toBe("portfolio");
    expect(dom.window.detectResponseMode("Analyse mes positions")).toBe("portfolio");
    // Un verbe d'action explicite garde la priorité sur la simple mention "portefeuille".
    expect(dom.window.detectResponseMode("Je devrais renforcer mon portefeuille avec 100€ ?")).toBe("allocation");
    // Régression 09/09/2026 (2e passe, captures d'écran réelles) : "Comment va le marché en ce
    // moment ?" tombait dans "quick" (250 tokens) — trop court pour expliquer un mouvement de
    // marché, le modèle se faisait couper en plein mot en prod. Exemples EXACTS remontés par
    // l'utilisateur ci-dessous.
    expect(dom.window.detectResponseMode("Comment va le marché en ce moment ?")).toBe("market");
    expect(dom.window.detectResponseMode("Pourquoi le marché est en baisse aujourd'hui ?")).toBe("market");
    expect(dom.window.detectResponseMode("Pourquoi le marché est-il en baisse ?")).toBe("market");
    expect(dom.window.detectResponseMode("Est-ce qu'on est en bullrun ?")).toBe("market");
    // Une question sur UN actif précis ne doit jamais basculer sur "market" même avec un verbe
    // de mouvement de prix — seul le mot "marché" (ou un terme de régime sans ambiguïté) doit
    // déclencher ce mode, jamais "monte"/"baisse" seuls (régression que ce garde-fou évite).
    expect(dom.window.detectResponseMode("Pourquoi Chainlink monte ?")).toBe("quick");
  });

  it("une question citant 2 favoris passe par le relais IA en mode comparaison plutôt que la fiche d'un seul actif (findAssetMention ne renvoie jamais que le premier trouvé)", async () => {
    dom.window.aguilaradarData = {
      verdicts: [
        { asset: "injective-protocol", ticker: "INJ", verdict: "ACHAT", confidence_pct: 60, horizon_days: 14, issued_at: "2026-08-10T00:00:00Z", reasoning: "x" },
        { asset: "chainlink", ticker: "LINK", verdict: "ATTENTE", confidence_pct: 50, horizon_days: 14, issued_at: "2026-08-10T00:00:00Z", reasoning: "y" },
      ],
      opportunities: { opportunities: [] },
      alerts: [],
      news: [],
      engineHistory: { global_stats: {}, macro_regime: {} },
      marketContext: {},
      digest: {},
      portfolio: null,
    };
    let sentBody = null;
    dom.window.fetch = async (url, opts) => {
      sentBody = JSON.parse(opts.body);
      return { ok: true, json: async () => ({ answer: "Comparatif INJ vs LINK : deux lectures différentes." }) };
    };
    const answer = await dom.window.answerQuestion("INJ ou LINK, lequel recharger en ce moment ?");
    expect(answer).toContain("Comparatif INJ vs LINK");
    expect(sentBody.responseMode).toBe("comparison");
    expect(sentBody.context).toContain("INJ");
    expect(sentBody.context).toContain("LINK");
  });
});

describe("assistant.js — thèse fondamentale long terme ciblée (favoris-context.json, section 7)", () => {
  let dom;
  beforeEach(() => {
    dom = loadPage(["config.js", "viz.js", "prices.js", "cards.js", "detail.js", "portfolio.js", "allocation.js", "search.js", "assistant.js"]);
  });

  function baseData(overrides) {
    return {
      verdicts: [],
      opportunities: { opportunities: [] },
      alerts: [],
      news: [],
      engineHistory: { global_stats: {}, macro_regime: {} },
      marketContext: {},
      digest: {},
      portfolio: null,
      favorisContext: {
        assets: {
          BTC: { long_term_thesis: { bull: "Adoption institutionnelle réelle.", base: "Range.", bear: "Choc réglementaire." }, competitor: { comparison_note: "Face à l'or." } },
        },
      },
      ...overrides,
    };
  }

  it("adds the targeted long-term thesis for a single named favori's AI opinion, never for the visible factual answer", async () => {
    dom.window.aguilaradarData = baseData({ verdicts: [{ asset: "bitcoin", ticker: "BTC", verdict: "ACHAT", confidence_pct: 60, horizon_days: 14, issued_at: "2026-08-10T00:00:00Z", reasoning: "x" }] });
    let sentBody = null;
    dom.window.fetch = async (url, opts) => {
      sentBody = JSON.parse(opts.body);
      return { ok: true, json: async () => ({ answer: "Avis IA." }) };
    };
    const answer = await dom.window.answerQuestion("Donne-moi ton avis sur Bitcoin");
    // La réponse factuelle visible ne s'alourdit jamais du pavé bull/base/bear.
    expect(answer).not.toContain("Adoption institutionnelle réelle");
    expect(sentBody.context).toContain("Adoption institutionnelle réelle");
    expect(sentBody.context).toContain("Face à l'or");
  });

  it("never adds a long-term thesis block for an untracked opportunity (favoris-context.json doesn't cover it)", async () => {
    dom.window.aguilaradarData = baseData({ opportunities: { opportunities: [{ cgId: "some-coin", ticker: "SOME", name: "SomeCoin", reason: "x", price_eur: 1, change_7d_pct: 1 }] } });
    let sentBody = null;
    dom.window.fetch = async (url, opts) => {
      sentBody = JSON.parse(opts.body);
      return { ok: true, json: async () => ({ answer: "Avis IA." }) };
    };
    await dom.window.answerQuestion("Donne-moi ton avis sur SomeCoin");
    expect(sentBody.context).not.toContain("thèse fondamentale long terme");
  });

  it("adds targeted long-term theses for the named favoris in a comparison, not the full 15", async () => {
    dom.window.aguilaradarData = baseData({
      verdicts: [
        { asset: "bitcoin", ticker: "BTC", verdict: "ACHAT", confidence_pct: 60, horizon_days: 14, issued_at: "2026-08-10T00:00:00Z", reasoning: "x" },
        { asset: "chainlink", ticker: "LINK", verdict: "ATTENTE", confidence_pct: 50, horizon_days: 14, issued_at: "2026-08-10T00:00:00Z", reasoning: "y" },
      ],
    });
    let sentBody = null;
    dom.window.fetch = async (url, opts) => {
      sentBody = JSON.parse(opts.body);
      return { ok: true, json: async () => ({ answer: "Comparatif IA." }) };
    };
    await dom.window.answerQuestion("BTC ou LINK, lequel recharger ?");
    expect(sentBody.context).toContain("BTC — thèse fondamentale long terme");
    // LINK n'a pas d'entrée dans favorisContext.assets ici -> aucun bloc inventé pour lui.
    expect(sentBody.context).not.toContain("LINK — thèse fondamentale long terme");
  });
});

describe("assistant.js — thèse hebdomadaire (data/portfolio-thesis.json)", () => {
  let dom;

  beforeEach(() => {
    dom = loadPage(["config.js", "viz.js", "prices.js", "cards.js", "detail.js", "portfolio.js", "allocation.js", "search.js", "assistant.js"]);
    dom.window.aguilaradarData = {
      verdicts: [
        {
          asset: "chainlink",
          ticker: "LINK",
          verdict: "ACHAT",
          confidence_pct: 70,
          horizon_days: 14,
          issued_at: "2026-08-10T00:00:00Z",
          reasoning: "Cassure haussière confirmée.",
        },
      ],
      opportunities: { opportunities: [] },
      alerts: [],
      news: [],
      engineHistory: {
        global_stats: { total_verdicts_issued: 1, total_verdicts_resolved: 0, accuracy_strict_pct: null },
        macro_regime: { regime: "neutre", fear_greed_value: 50, btc_dominance_pct: 55, note: "" },
      },
      marketContext: {},
      digest: {},
      portfolio: { positions: [{ cgId: "chainlink", qty: 10, invested: 100 }] },
      portfolioThesis: {
        generated_at: "2026-08-31T06:00:00Z",
        positions: { chainlink: { recommendation: "Conserver", conviction: 6, constat: "Adoption CCIP stable, pas de catalyseur imminent." } },
      },
    };
  });

  it("inclut la thèse hebdo réelle dans buildAiContext, distincte du verdict technique", async () => {
    await dom.window.ensureChatData();
    setGlobal(dom, "latestFavorisPrices", { chainlink: { eur: 20 } });
    const context = dom.window.buildAiContext();
    expect(context).toContain("thèse hebdo Conserver");
    expect(context).toContain("Adoption CCIP stable");
    expect(context).toContain("verdict moteur (14j) ACHAT");
  });

  it("dit explicitement qu'aucune thèse n'existe encore quand le fichier est absent, pour empêcher l'IA d'en inventer une", async () => {
    dom.window.aguilaradarData.portfolioThesis = null;
    await dom.window.ensureChatData();
    setGlobal(dom, "latestFavorisPrices", { chainlink: { eur: 20 } });
    const context = dom.window.buildAiContext();
    expect(context).toContain("Aucune thèse hebdo générée pour l'instant");
    expect(context).not.toContain("thèse hebdo Conserver");
  });

  it("ajoute la thèse hebdo à la position personnelle citée pour un favori détenu", async () => {
    setGlobal(dom, "latestFavorisPrices", { chainlink: { eur: 20 } });
    const answer = await dom.window.answerQuestion("Que penses-tu de Chainlink ?");
    expect(answer).toContain("Ta position");
    expect(answer).toContain("Thèse hebdo (Conserver");
    expect(answer).toContain("Adoption CCIP stable");
  });

  it("inclut la thèse hebdo dans la réponse générale sur le portefeuille (filet de mots-clés)", async () => {
    setGlobal(dom, "latestFavorisPrices", { chainlink: { eur: 20 } });
    const answer = await dom.window.answerQuestion("Comment va mon portefeuille ?");
    expect(answer).toContain("thèse hebdo Conserver");
    expect(answer).toContain("Thèse hebdo (recherche réelle) du");
  });
});

describe("assistant.js — appendChatMessage (surlignage des chiffres-clés dans les réponses, jamais dans le message de l'utilisateur)", () => {
  function chatDom() {
    return loadPage(["config.js", "assistant.js"], { html: `<!doctype html><html><body><div id="chat-log"></div></body></html>` });
  }

  it("highlights key figures in an assistant message via innerHTML", () => {
    const dom = chatDom();
    dom.window.appendChatMessage("assistant", "Le marché a progressé de 50 % cette semaine.");
    const p = dom.window.document.querySelector("#chat-log .chat-msg--assistant p");
    expect(p.innerHTML).toContain('<mark class="hl-stat">50 %</mark>');
  });

  it("never interprets a user message as HTML — plain textContent, exactly as before, even if it looks like markup", () => {
    const dom = chatDom();
    dom.window.appendChatMessage("user", "Et si on a <b>50 %</b> de gain ?");
    const p = dom.window.document.querySelector("#chat-log .chat-msg--user p");
    expect(p.textContent).toBe("Et si on a <b>50 %</b> de gain ?");
    expect(p.querySelector("b")).toBeNull();
    expect(p.querySelector("mark")).toBeNull();
  });

  it("still neutralizes an HTML/script injection attempt inside an assistant message — escapeHtml runs first even through innerHTML", () => {
    const dom = chatDom();
    dom.window.appendChatMessage("assistant", `<img src=x onerror=alert(1)> 50%`);
    const p = dom.window.document.querySelector("#chat-log .chat-msg--assistant p");
    expect(p.querySelector("img")).toBeNull();
    expect(p.textContent).toContain("<img src=x onerror=alert(1)>");
    expect(p.innerHTML).toContain('<mark class="hl-stat">50%</mark>');
  });
});

describe("assistant.js — statistiques du moteur : même calcul en direct que l'onglet Moteur", () => {
  // Régression réelle (10/10/2026) : l'Assistant citait engine-history.global_stats, figé au
  // 05/10 (81 vérifiés, 25,93 %), alors que l'onglet Moteur calcule en direct depuis verdicts.json
  // (82 vérifiés, 25,61 %). Les deux doivent désormais dire la même chose.
  const resolved = (verdict, actual) => ({ status: "resolved", verdict, outcome: { actual_direction: actual, verdict_correct: verdict === actual } });
  const staleGlobalStats = { total_verdicts_issued: 2, total_verdicts_resolved: 1, accuracy_strict_pct: 99.9 };

  async function setup(scripts, verdicts) {
    const dom = loadPage(scripts);
    dom.window.aguilaradarData = { verdicts, engineHistory: { global_stats: staleGlobalStats } };
    await dom.window.ensureChatData();
    return dom;
  }

  it("cite le calcul en direct (computeEngineStats) et ignore un global_stats figé", async () => {
    const verdicts = [resolved("ACHAT", "ACHAT"), resolved("ACHAT", "VENTE"), resolved("ATTENTE", "ATTENTE"), resolved("VENTE", "ACHAT"), { status: "pending", verdict: "ACHAT" }];
    const dom = await setup(["config.js", "engine.js", "assistant.js"], verdicts);
    const answer = dom.window.answerEngine();
    expect(answer).toContain("a émis 5 verdicts, dont 4 vérifiés, avec une exactitude de 50.0 %");
    expect(answer).not.toContain("99.9");
    expect(dom.window.buildAiContext()).toContain("50.0 % d'exactitude sur 4 verdicts vérifiés");
  });

  it("aucun verdict encore résolu : ne donne pas de taux, même si global_stats en contient un", async () => {
    const dom = await setup(["config.js", "engine.js", "assistant.js"], [{ status: "pending", verdict: "ACHAT" }]);
    const answer = dom.window.answerEngine();
    expect(answer).toContain("a émis 1 verdict(s) au total, mais aucun n'a encore atteint son échéance");
    expect(answer).not.toMatch(/exactitude de/);
  });

  it("repli sur global_stats quand engine.js n'est pas chargé", async () => {
    const dom = await setup(["config.js", "assistant.js"], [resolved("ACHAT", "ACHAT")]);
    expect(dom.window.answerEngine()).toContain("a émis 2 verdicts, dont 1 vérifiés, avec une exactitude de 99.9 %");
  });
});

describe("assistant.js — or : relevé du robot en repli quand la routine n'a pas de cours", () => {
  async function contextWith(marketContext, marketGauges) {
    const dom = loadPage(["config.js", "assistant.js"]);
    dom.window.aguilaradarData = { verdicts: [], engineHistory: {}, marketContext, marketGauges };
    await dom.window.ensureChatData();
    return dom.window.buildAiContext();
  }

  it("utilise les jetons or, présentés comme une approximation", async () => {
    const ctx = await contextWith({ gold: { spot_usd_per_oz: null } }, { gold: { usd_per_oz: 4182.45, as_of: "2026-10-10T15:56:00Z" } });
    expect(ctx).toContain("Or : environ 4182 $/once (approximation via les jetons PAX Gold et Tether Gold, relevé le 10/10)");
  });

  it("garde le cours de la routine quand il existe", async () => {
    const ctx = await contextWith({ gold: { spot_usd_per_oz: 4150 } }, { gold: { usd_per_oz: 4182.45 } });
    expect(ctx).toContain("Or : 4150 $/once.");
    expect(ctx).not.toContain("approximation via les jetons");
  });
});

describe("assistant.js — levier/rotation CoinMarketCap dans le contexte de l'IA", () => {
  async function contextWith(cryptoGlobal) {
    const dom = loadPage(["config.js", "assistant.js"]);
    dom.window.aguilaradarData = { verdicts: [], engineHistory: {}, marketContext: {}, cryptoGlobal };
    await dom.window.ensureChatData();
    return dom.window.buildAiContext();
  }

  it("transmet les chiffres de data/crypto-global.json, l'encours ETF étiqueté comme encours et non flux", async () => {
    const ctx = await contextWith({ as_of: "2026-10-10T22:30:00Z", altcoin_season_index: 64, open_interest_usd: 378.07e9, open_interest_change_7d_pct: -12.34, funding_rate_avg_pct: 0.0042474, btc_liquidations_24h_usd: 3.67e6, btc_etf_aum_usd: 108.82e9 });
    expect(ctx).toContain("Levier et rotation (CoinMarketCap, relevé le 10/10) : saison des altcoins 64/100, positions ouvertes 378.1 Md$ (-12.34 % sur 7 j), financement moyen 0.0042474 %, liquidations BTC 24 h 3.7 M$, encours ETF BTC 108.8 Md$ (un encours, pas un flux).");
  });

  it("rien quand le fichier est absent", async () => {
    expect(await contextWith(null)).not.toContain("CoinMarketCap");
  });
});

describe("assistant.js — fil des médias dans le contexte de l'IA", () => {
  it("transmet les titres datés et sourcés, présentés comme des titres publiés et non un avis", async () => {
    const dom = loadPage(["config.js", "assistant.js"]);
    dom.window.aguilaradarData = {
      verdicts: [],
      engineHistory: {},
      marketContext: {},
      newsFeed: { items: [{ title: "Chainlink étend CCIP", source: "Cointribune", published_at: "2026-10-11T18:12:00Z", tickers: ["LINK"] }] },
    };
    await dom.window.ensureChatData();
    const ctx = dom.window.buildAiContext();
    expect(ctx).toContain("Titres publiés par les médias crypto (fil automatique, daté, titre tel que publié — jamais un avis) : [11/10] Cointribune — Chainlink étend CCIP (LINK)");
  });
});

describe("assistant.js — « pourquoi le marché baisse ? » : ce qui bouge maintenant avant le régime (30/10/2026)", () => {
  const HACK = { title: "Binance pauses withdrawals as hackers suspected of stealing billions in crypto", url: "https://techcrunch.com/x", source: "TechCrunch", published_at: "2026-10-29T18:00:00Z", tickers: [], event: "securite" };
  function setup() {
    const dom = loadPage(["config.js", "viz.js", "prices.js", "app.js", "assistant.js"]);
    const p = { bitcoin: { eur: 1, eur_24h_change: -6.2 }, ethereum: { eur: 1, eur_24h_change: -8 } };
    getGlobal(dom, "FAVORIS").slice(2, 7).forEach((f) => (p[f.cgId] = { eur: 1, eur_24h_change: -8 }));
    setGlobal(dom, "latestFavorisPrices", p);
    dom.window.aguilaradarData = { verdicts: [], engineHistory: { macro_regime: { regime: "neutre", last_computed_at: "2026-10-28T08:15:00Z", note: "" } }, marketContext: {}, newsFeed: { items: [HACK] } };
    return dom;
  }

  it("réponse de secours : mouvement en direct et incident daté d'abord, régime présenté comme contexte de fond", async () => {
    const dom = setup();
    await dom.window.ensureChatData();
    const a = dom.window.answerMarketWhy();
    expect(a.startsWith("Ce qui bouge maintenant")).toBe(true);
    expect(a).toContain("bitcoin -6,2 %, ether -8,0 % sur 24 h ; 7 favoris sur 7 en baisse");
    expect(a).toContain("mouvement de forte baisse");
    expect(a).toContain("TechCrunch — Binance pauses withdrawals");
    expect(a).toContain("Contexte de fond (jugement du cycle, plus lent)");
  });

  it("contexte de l'IA : les mêmes lignes en tête, avant le régime", async () => {
    const dom = setup();
    await dom.window.ensureChatData();
    const ctx = dom.window.buildAiContext();
    expect(ctx.indexOf("En direct : bitcoin -6,2 %")).toBe(0);
    expect(ctx.indexOf("Événements de marché récents")).toBeLessThan(ctx.indexOf("Régime de marché"));
    expect(ctx).toContain("(Sécurité)");
  });
});
