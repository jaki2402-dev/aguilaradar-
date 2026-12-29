// Assistant : répond aux questions à partir des données déjà calculées par les routines
// (résumé, verdicts, opportunités, alertes, contexte marché).
//
// Deux familles de réponses, dans cet ordre de priorité :
//
// 1. Données FACTUELLES SOURCÉES — toujours vérifiées avant tout le reste, jamais remplacées
//    par une reformulation IA qui pourrait déformer un chiffre : un actif suivi nommément
//    (favori ou opportunité, verdict + raisonnement du cycle profond), une définition de
//    glossaire, ou une recherche CoinGecko EN DIRECT pour un actif nommé mais non suivi (voir
//    extractAssetQuery/fetchLiveSearchAnswer — mêmes fonctions que search.js). Pour un actif
//    suivi, la réponse ajoute aussi un bloc d'indicateurs techniques calculés EN DIRECT (RSI,
//    tendance, volume — mêmes fonctions pures que detail.js) ; best-effort, un échec réseau
//    fait juste disparaître ce bloc plutôt que toute la réponse (fetchLiveTechnicalSummary).
//
// 2. Tout le reste (question générale, analytique, conversationnelle) — passe par le relais IA
//    (fetchLiveAiFallback, cloudflare-worker/) EN PREMIER, quelle que soit la longueur de la
//    question. Bug réel corrigé ici : un mot-clé isolé (CHAT_INTENTS) répondait "automatiquement"
//    à la place d'une vraie lecture de la question — ex. "bullrun" ne matchait aucun mot-clé et
//    tombait sur le message générique, ou pire, un mot-clé approximatif matchait AVANT que l'IA
//    ait la moindre chance de vraiment lire une phrase nuancée. Le mot-clé (CHAT_INTENTS) ne
//    sert plus que de filet de secours si l'IA est indisponible (AI_RELAY_URL non configuré,
//    placeholder par défaut — voir fetchLiveAiFallback) ou échoue (réseau, timeout) : dans ce
//    cas seulement, le site retombe sur une réponse plus fruste plutôt que rien.
//
// Renforcé le 09/09/2026 (demande explicite : l'assistant doit raisonner comme un analyste, pas
// juste reformuler des données) : un actif HORS RADAR (ni favori ni opportunité, ex. "tu connais
// Worldcoin ?") recevait jusqu'ici SEULEMENT le prix/rang CoinGecko en direct, sans jamais passer
// par l'IA — voir fetchUntrackedAssetAiOpinion, qui ajoute désormais un vrai avis d'analyste
// PAR-DESSUS ce prix (même principe que fetchAssetAiOpinion pour un actif suivi : la donnée
// factuelle reste toujours affichée intégralement, l'avis IA vient seulement en plus, jamais à sa
// place, et disparaît silencieusement si le relais est indisponible). detectResponseMode gagne
// aussi un mode "portfolio" (question sur la santé globale du portefeuille, qui tombait avant
// dans le gabarit "quick" du relais — 5 phrases maximum, bien trop court pour une vraie analyse
// de concentration/qualité fondamentale) — voir cloudflare-worker/worker.js pour le contenu de
// chaque format.
//
// 2e passe le même jour, à partir de captures d'écran réelles du site : un mode "market" en plus
// pour une question sur le marché DANS SON ENSEMBLE ("pourquoi le marché baisse ?"), qui tombait
// aussi dans "quick" et se faisait couper en plein mot par le plafond de tokens en prod — voir
// isMarketWideQuestion.

let chatData = null;
// Victor (chef d'équipe) : compte rendu de l'équipe de robots (data/equipe-status.json, écrit par scripts/chef.mjs).
let chatEquipe = null;
async function ensureEquipe() {
  if (chatEquipe) return chatEquipe;
  try { chatEquipe = await loadJson(DATA_URLS.equipeStatus); } catch (e) { chatEquipe = null; }
  return chatEquipe;
}
// Détecte une question SUR L'ÉQUIPE de robots, rien d'autre : "rapport risque/rendement", "à jour",
// "max" (maximum) ou un prénom courant ne suffisent jamais (ça détournerait de vraies questions
// d'investissement vers le compte rendu des robots).
const EQUIPE_STRONG_RE = /(?<![\p{L}])(équipe|equipe|robots?|victor|sophie|théo|theo|camille|fabien|clara|gaspard)(?![\p{L}])/iu;
const EQUIPE_SHORTNAME_RE = /(?<![\p{L}])(léa|lea|noé|noe|paul|inès|ines|max|éva|eva|alice)(?![\p{L}])/iu;
const EQUIPE_STATE_RE = /(en retard|en panne|souci|problème|probleme|bug|tout est ok|tout va bien|à jour|a jour|fonctionne|marche)/iu;
function isTeamQuestion(question) {
  if (EQUIPE_STRONG_RE.test(question)) return true;
  return EQUIPE_SHORTNAME_RE.test(question) && EQUIPE_STATE_RE.test(question) && /(?<![\p{L}])(robot|équipe|equipe|souci|retard|panne|statut|état|etat)(?![\p{L}])/iu.test(question);
}

// Réponse locale sourcée sur l'état de l'équipe : jamais inventée, lue telle quelle dans equipe-status.json.
function answerTeamQuestion(question) {
  const e = chatEquipe;
  if (!e || !Array.isArray(e.robots)) return null;
  const norm = question.toLowerCase();
  const named = e.robots.filter((r) => norm.includes(String(r.prenom).toLowerCase()));
  const lines = (r) => `${r.prenom} (${r.role}) : ${r.statut === "ok" ? "OK" : "⚠ " + (r.details || []).join(" ; ")}${r.derniere_donnee ? " — dernière donnée " + r.derniere_donnee.slice(0, 16).replace("T", " ") + " UTC" : ""}`;
  if (named.length) return named.map(lines).join("\n");
  const bad = e.robots.filter((r) => r.statut !== "ok");
  const head = `Compte rendu de l'équipe (${String(e.updated_at || "").slice(0, 16).replace("T", " ")} UTC) : ${e.resume || ""}`;
  return bad.length ? `${head}\n${bad.map(lines).join("\n")}` : head;
}

let chatDataLoading = null;

async function ensureChatData() {
  if (window.aguilaradarData && window.aguilaradarData.verdicts !== undefined) {
    chatData = window.aguilaradarData;
    return chatData;
  }
  if (chatDataLoading) return chatDataLoading;
  chatDataLoading = Promise.all([
    loadJson(DATA_URLS.verdicts),
    loadJson(DATA_URLS.opportunities),
    loadJson(DATA_URLS.alerts),
    loadJson(DATA_URLS.news),
    loadJson(DATA_URLS.engineHistory),
    loadJson(DATA_URLS.marketContext),
    loadJson(DATA_URLS.digest),
    loadJson(DATA_URLS.portfolio),
    loadJson(DATA_URLS.portfolioThesis),
    loadJson(DATA_URLS.favorisContext),
    loadJson(DATA_URLS.marketGauges),
    loadJson(DATA_URLS.cryptoGlobal),
    loadJson(DATA_URLS.cmcFavoris),
    loadJson(DATA_URLS.technicalFavoris),
    loadJson(DATA_URLS.newsFeed),
    loadJson(DATA_URLS.polymarket),
    loadJson(DATA_URLS.macroFed),
  ]).then(([verdicts, opportunities, alerts, news, engineHistory, marketContext, digest, portfolio, portfolioThesis, favorisContext, marketGauges, cryptoGlobal, cmcFavoris, technicalFavoris, newsFeed, polymarket, macroFed]) => {
    chatData = { verdicts, opportunities, alerts, news, engineHistory, marketContext, digest, portfolio, portfolioThesis, favorisContext, marketGauges, cryptoGlobal, cmcFavoris, technicalFavoris, newsFeed, polymarket, macroFed };
    return chatData;
  });
  return chatDataLoading;
}

// Correspondance sur un mot ENTIER, jamais un simple sous-texte — sans ça, un ticker court
// comme "ENA" matche à l'intérieur de "maintenant", ce qui donnait des réponses sur le
// mauvais actif (bug réel constaté : "Solana maintenant ?" répondait sur Ethena).
function wordBoundaryMatch(haystack, needle) {
  if (!needle) return false;
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^a-z0-9àâäéèêëïîôöùûüç])${escaped}($|[^a-z0-9àâäéèêëïîôöùûüç])`, "i").test(haystack);
}

function findAssetMention(text) {
  const norm = text.toLowerCase();
  // aliases (config.js) : couvre un nom populaire/historique différent du nom officiel actuel
  // (ex. FET toujours largement appelé "Fetch.ai" alors que le nom officiel a changé pour
  // "Artificial Superintelligence Alliance" ; FLUX/zelcash, piège déjà documenté dans CLAUDE.md).
  const fav = FAVORIS.find(
    (f) =>
      wordBoundaryMatch(norm, f.ticker.toLowerCase()) ||
      wordBoundaryMatch(norm, f.name.toLowerCase()) ||
      (f.aliases || []).some((a) => wordBoundaryMatch(norm, a.toLowerCase()))
  );
  if (fav) return { cgId: fav.cgId, ticker: fav.ticker, name: fav.name, tracked: "favori" };
  const opp = ((chatData.opportunities && chatData.opportunities.opportunities) || []).find(
    (o) => wordBoundaryMatch(norm, o.ticker.toLowerCase()) || wordBoundaryMatch(norm, o.name.toLowerCase())
  );
  if (opp) return { cgId: opp.cgId, ticker: opp.ticker, name: opp.name, tracked: "opportunite" };
  return null;
}

// Les favoris SUIVIS réellement nommés dans le texte — sert à détecter une vraie comparaison
// ("INJ ou LINK ?") ET à cibler le contexte long terme (favoris-context.json) sur seulement les
// actifs vraiment concernés par la question (voir longTermFundamentalsBlock plus bas), jamais à
// répondre à la place de l'IA. Limité aux favoris (pas aux opportunités, trop nombreuses et
// changeantes pour un coût de calcul par frappe) : une comparaison entre 2 favoris est de très
// loin le cas réel le plus fréquent (section 13 de la demande utilisateur — "entre FET, CTSI et ARB").
function namedFavorisMentions(text) {
  const norm = (text || "").toLowerCase();
  return FAVORIS.filter(
    (f) => wordBoundaryMatch(norm, f.ticker.toLowerCase()) || wordBoundaryMatch(norm, f.name.toLowerCase()) || (f.aliases || []).some((a) => wordBoundaryMatch(norm, a.toLowerCase()))
  );
}

// Raccourci sur namedFavorisMentions ci-dessus — jamais une 2e implémentation de la même détection.
function countDistinctAssetMentions(text) {
  return namedFavorisMentions(text).length;
}

// Choisit un FORMAT de réponse à demander au relais IA — jamais une réponse toute faite : le
// relais reste seul à raisonner, ceci ne fait que l'aiguiller vers le bon gabarit (voir
// SYSTEM_PROMPT_PREFIX, cloudflare-worker/worker.js, qui décrit les 4 formats et sait de toute
// façon les choisir seul à la lecture de la question — cette détection n'est qu'un indice en
// plus, jamais la seule source de vérité, donc un faux positif ici reste sans risque réel).
// Volontairement AVANT le routage "un seul actif nommé" de answerQuestion : une question du
// type "je devrais renforcer Cartesi avec 100€ ?" nomme un seul favori mais appelle quand même
// le format allocation, pas la simple fiche verdict.
// "achet\w*" ajouté le 06/10/2026 : absent jusqu'ici alors que c'est le verbe français le plus
// direct pour une question d'achat ("tu penses que je devrais acheter BTC ?") — et que le site
// nomme lui-même son verdict d'achat "ACHAT". Sans ce mot, une telle question ne matchait aucun
// des intents prioritaires (comparison : un seul actif nommé ; portfolio/market : hors sujet),
// tombait par défaut en mode "quick" — le SEUL mode qui utilise encore llama-3.3-70b au lieu du
// modèle de raisonnement gpt-oss-120b (voir modelForMode, cloudflare-worker/worker.js) et un
// budget de 320 tokens au lieu de 1600 (maxTokensForMode) — exactement le defaut (réponse plate,
// non comparative) déjà diagnostiqué et corrigé ailleurs le 10/09/2026 pour les autres modes, mais
// qui restait possible via cet angle mort précis. Bug réel remonté par l'utilisateur (capture
// d'écran) : "donc pour toi c'est btc qui mérite d'être acheter... il y'a pas d'autre opportunité
// plus attractive ?" a réellement pris ce chemin. CHAT_INTENTS (plus bas, filet de repli
// keyword-only) contenait déjà "acheter" — l'absence ici était une vraie incohérence entre les
// deux listes, pas un choix délibéré.
const HESITATION_RE = /(hésit\w*|hesit\w*|entre\s.+\s(et|ou)\s|plutôt que|plutot que|\bvs\b|versus|lequel|laquelle|ou bien|départager|departager|choisir entre|arbitr\w*)/iu;
const ALLOCATION_INTENT_RE = /\b(recharge\w*|renforce\w*|placer|replacer|investir|ajouter|allou\w*|mettre|achet\w*)\b/i;
const THESIS_INTENT_RE = /\bthèses?\b|\bthese\b|\bthesis\b/i;

// Question sur la santé GLOBALE du portefeuille ("comment va mon portefeuille ?", "analyse mes
// positions") plutôt que sur un placement précis — ajouté le 09/09/2026 : sans ce mode dédié, une
// telle question tombait dans le gabarit "quick" du relais IA (cloudflare-worker/worker.js, 5
// phrases/250 tokens maximum), bien trop court pour la vraie analyse de concentration/qualité
// fondamentale/gagnants-retardataires demandée explicitement par l'utilisateur (section 17).
// Mêmes intitulés que le bucket "mon portefeuille" de CHAT_INTENTS plus bas (answerPortfolio),
// jamais une 2e liste de mots-clés divergente pour la même idée.
const PORTFOLIO_INTENT_RE = /\b(mon portefeuille|mes positions|mon p&l|mon pnl|mes gains|mes pertes|ma performance|mon exposition|ma diversification|ma concentration|ma répartition)\b/i;

// Question sur le marché crypto DANS SON ENSEMBLE ("pourquoi le marché baisse ?", "on est en
// bullrun ?") plutôt que sur un actif précis — ajouté le 09/09/2026 (2e passe), constaté en prod :
// ce genre de question tombait dans "quick" (voir FORMAT_QUICK, worker.js), beaucoup trop court
// pour vraiment expliquer un mouvement de marché (plusieurs facteurs + impact portefeuille + avis),
// et le modèle débordait systématiquement du plafond de 5 phrases jusqu'à se faire couper en plein
// mot par la limite de tokens. Exige le mot "marché"/"marche" explicite (ou un terme de régime sans
// ambiguïté : bullrun/bull market/bear market/bullish/bearish) pour ne JAMAIS intercepter une
// question sur un actif précis ("Pourquoi Chainlink monte ?" ne doit jamais tomber ici — elle ne
// contient aucun de ces mots). wordBoundaryMatch, PAS un \b natif sur "marché" : même piège déjà
// documenté plus haut (findAssetMention) — un \b natif de JS ne reconnaît pas "é" comme un
// caractère de mot, donc un \bmarch[ée]\b échoue silencieusement dès que "marché" est suivi d'un
// espace (bug réel trouvé en écrivant les tests : "Comment va le marché en ce moment ?" ne
// matchait jamais).
function isMarketWideQuestion(text) {
  const norm = text || "";
  return /\b(bullrun|bull run|bull market|bear market|bullish|bearish)\b/i.test(norm) || wordBoundaryMatch(norm, "marché") || wordBoundaryMatch(norm, "marche");
}

// 2+ favoris nommés dans la même question -> presque toujours une vraie comparaison ("INJ ou
// LINK ?", "FET, CTSI et ARB") même sans mot "compare"/"vs" explicite — un mot-clé en plus
// n'aurait rien apporté ici, le nombre d'actifs cités est déjà le signal fiable. ALLOCATION avant
// PORTFOLIO : un verbe d'action explicite ("je devrais renforcer mon portefeuille") reste une
// question d'allocation, même si "portefeuille" y est aussi cité. MARKET en dernier avant le
// défaut "quick" : les cas plus spécifiques (thèse/comparaison/allocation/portefeuille) gagnent
// toujours s'ils matchent en même temps.
function detectResponseMode(question) {
  const text = question || "";
  if (THESIS_INTENT_RE.test(text)) return "thesis";
  if (countDistinctAssetMentions(text) >= 2) return "comparison";
  // Phrase d'hésitation ou de choix ("j'hésite entre X et Y", "X plutôt que Y", "lequel recharger") :
  // toujours une comparaison, même si un seul des projets est suivi par le radar — l'IA voit les 15
  // verdicts/thèses et traite l'autre projet comme un actif hors radar au lieu de l'ignorer.
  if (HESITATION_RE.test(text)) return "comparison";
  if (ALLOCATION_INTENT_RE.test(text)) return "allocation";
  if (PORTFOLIO_INTENT_RE.test(text)) return "portfolio";
  if (isMarketWideQuestion(text)) return "market";
  return "quick";
}

// Repère un mot qui ressemble à un nom de projet/ticker que la question mentionne mais que
// ni les favoris ni les opportunités ne couvrent — pour répondre "pas suivi" au lieu de
// tomber sur le message générique quand la question visait clairement un actif précis.
function looksLikeUnknownAssetMention(text) {
  return /\b[A-Z]{2,6}\b/.test(text) || /\b(bitcoin|coin|token|crypto|monnaie|actif|projet)\b/i.test(text);
}

// Mots qui ressemblent à un ticker/nom propre mais n'en sont jamais un dans une question en
// français — sans cette liste, un ticker tapé en capitales (ex. "QUE") ou un nom propre isolé
// resterait un faux positif malgré le filtre de position ci-dessous. rsi/ath/atl : sigles
// techniques en capitales (matchent la regex de ticker) mais jamais des actifs à chercher —
// bug réel constaté avant ce correctif : "c'est quoi le RSI" déclenchait une recherche
// CoinGecko sur "RSI" au lieu de répondre depuis le glossaire (voir findGlossaryTerm).
// ia/ok/nft/dex/... : mêmes piège que rsi/ath/atl mais pour des sigles crypto/macro/tech
// courants dans une phrase française normale — bug réel confirmé (recherche CoinGecko réelle) :
// "IA" renvoie "World Liberty Financial" en tête de liste, "OK" renvoie "LEO Token", "NFT"
// renvoie "AINFT" — donc "L'IA peut-elle analyser le marché ?", "OK, et les perspectives
// macro ?" ou "c'est quoi un NFT ?" partaient sur une recherche CoinGecko live sans rapport
// AVANT même que le relais IA ait la moindre chance de lire la question.
const ASSET_QUERY_STOPWORDS = new Set([
  "que", "qui", "quoi", "comment", "pourquoi", "quel", "quelle", "quels", "quelles", "résume", "resume",
  "rsi", "ath", "atl",
  "ia", "ok", "nft", "dex", "dao", "roi", "apy", "apr", "tvl", "ico", "ido", "etf", "usd", "eur",
  "fed", "bce", "pib", "ue", "usa", "api", "faq", "url", "pdf", "sms", "ceo", "cto", "gpu", "cpu",
]);

// Sous-ensemble du glossaire (GLOSSARY, config.js) utile en question directe dans le chat —
// "Backtest" et "Régime de marché" sont volontairement exclus : le moteur a déjà une réponse
// dynamique bien plus riche pour ces deux-là (answerEngine/answerMarketWhy dans CHAT_INTENTS),
// la définition statique du glossaire serait un appauvrissement, pas une aide.
const GLOSSARY_CHAT_KEYS = [
  ["rsi", "RSI"],
  ["mm20", "MM20 / MM50"],
  ["mm50", "MM20 / MM50"],
  ["moyenne mobile", "MM20 / MM50"],
  ["ath", "ATH"],
  ["all-time high", "ATH"],
  ["confiance", "Confiance"],
  ["horizon", "Horizon"],
  ["seuil directionnel", "Seuil directionnel"],
  ["dominance", "Dominance BTC"],
  ["peur et de cupidité", "Indice de peur et de cupidité"],
  ["peur et cupidité", "Indice de peur et de cupidité"],
  ["signal précoce", "Signal précoce"],
  ["verdict", "Verdict (ACHAT / ATTENTE / VENTE)"],
];

const GLOSSARY_DEFINITION_PATTERNS = [/c'est quoi/i, /qu'est-ce que/i, /que veut dire/i, /\bexplique/i, /à quoi sert/i, /ça veut dire/i, /\bdéfini/i];

// Répond aux questions de définition ("c'est quoi le RSI ?", "explique-moi l'ATH") avec le
// même texte que le glossaire débutant de l'accueil — seulement si la question a la forme
// d'une définition ET matche un terme connu, jamais un faux positif sur une mention normale
// du mot (ex. "le RSI de Bitcoin est haut" ne doit pas partir sur cette branche).
function findGlossaryTerm(text) {
  if (!GLOSSARY_DEFINITION_PATTERNS.some((re) => re.test(text))) return null;
  const norm = text.toLowerCase();
  const hit = GLOSSARY_CHAT_KEYS.find(([key]) => wordBoundaryMatch(norm, key) || norm.includes(key));
  if (!hit) return null;
  return GLOSSARY.find((g) => g.term === hit[1]) || null;
}

// Best-effort pour isoler QUOI chercher en direct sur CoinGecko dans une question libre — pas
// une vraie compréhension du langage. Deux signaux, par ordre de fiabilité :
//  1. un ticker en capitales (ex. "XRPZZZ") — fiable à n'importe quelle position ;
//  2. un Nom Propre capitalisé (1 à 3 mots), à condition de ne PAS être le premier mot isolé de
//     la phrase — en français une phrase commence presque toujours par une majuscule
//     ("Résume-moi...", "Pourquoi...", "Quelles..."), donc un seul mot capitalisé en tête de
//     phrase est du bruit grammatical, pas un nom d'actif. Un groupe de plusieurs mots
//     capitalisés reste accepté même en tête ("The Sandbox va bien ?").
function extractAssetQuery(text) {
  const trimmed = text.trim();
  const ticker = trimmed.match(/\b[A-Z]{2,6}\b/);
  if (ticker && !ASSET_QUERY_STOPWORDS.has(ticker[0].toLowerCase())) return ticker[0];

  const properNouns = trimmed.match(/\b[A-ZÀ-Ý][a-zà-ÿ']{2,}(?:\s+[A-ZÀ-Ý][a-zà-ÿ']{2,}){0,2}\b/g) || [];
  for (const candidate of properNouns) {
    if (ASSET_QUERY_STOPWORDS.has(candidate.toLowerCase())) continue;
    const isMultiWord = candidate.includes(" ");
    if (!isMultiWord && trimmed.startsWith(candidate)) continue;
    return candidate;
  }
  return null;
}

// Isolée de answerQuestion pour la même raison que fetchLiveTechnicalSummary : un échec réseau
// (limite CoinGecko, hors-ligne) doit juste faire retomber sur le message "pas suivi" existant,
// jamais planter toute la réponse. Réutilise les fonctions réseau de search.js telles quelles —
// aucune requête CoinGecko divergente propre à l'assistant.
async function fetchLiveSearchAnswer(query) {
  try {
    const matches = await searchCoinByName(query);
    if (!matches || matches.length === 0) return null;
    // La recherche CoinGecko est floue : pour une requête courte (<=3 caractères, donc pas déjà
    // écartée par ASSET_QUERY_STOPWORDS), le premier résultat peut n'avoir aucun rapport avec le
    // texte tapé (constaté : "OK" renvoie "LEO Token" en tête, dont le ticker n'est même pas
    // "OK"). N'accepte un match aussi court que s'il correspond EXACTEMENT au ticker cherché.
    if (query.length <= 3 && (matches[0].symbol || "").toLowerCase() !== query.toLowerCase()) return null;
    const coin = await fetchCoinDetail(matches[0].id);
    if (!coin) return null;
    const name = coin.name || matches[0].name;
    const ticker = (coin.symbol || matches[0].symbol || "").toUpperCase();
    return (
      `${name} (${ticker}) ne fait pas partie des ${FAVORIS.length} favoris ni des opportunités suivies par le moteur — pas de verdict ni de raisonnement dessus, mais voici ses données publiques en direct (CoinGecko) :\n\n` +
      `Prix ${formatPrice(coin.current_price, "EUR")}, ${formatChangePct(coin.price_change_percentage_24h_in_currency)} sur 24h, ${formatChangePct(coin.price_change_percentage_7d_in_currency)} sur 7 jours. Rang capitalisation #${coin.market_cap_rank ?? "—"}.\n\n` +
      `Fiche complète et graphique dans l'onglet Recherche.`
    );
  } catch (e) {
    return null;
  }
}

// Isolée de answerAboutAsset comme detail.js isole renderTechnicalSection de renderDetailPanel,
// et pour la même raison : un échec réseau ici ne doit jamais faire échouer toute la réponse.
async function fetchLiveTechnicalSummary(cgId) {
  try {
    const { closes, volumes, lastPrice } = await fetchMarketChartData(cgId, VOLUME_PROFILE_DAYS);
    if (!closes || closes.length < 15) return null;
    const price = Number.isFinite(lastPrice) ? lastPrice : closes[closes.length - 1];
    const rsi = computeRSI(closes, 14);
    const sma20 = computeSMA(closes, 20);
    // Vrai MM50 (50 points exacts, voir detail.js/computeSMA) : Math.min(50, closes.length)
    // affaiblissait silencieusement la periode et pouvait produire NaN sur un historique vide.
    const sma50 = computeSMA(closes, 50);
    const signals = technicalSignalSentences(price, sma20, sma50, rsi, null);

    // Utilité du token (FAVORIS[].utility, config.js) en tête, même choix que
    // renderTechnicalSection (detail.js) : situer "à quoi sert ce jeton" avant les lectures du
    // moment. Aucun fetch ici, déjà en mémoire.
    const utility = utilitySignal(cgId);
    if (utility) signals.unshift(utility);

    const volumeProfile = computeVolumeProfile(closes, volumes, 24);
    const vpSignal = volumeProfileSignal(price, volumeProfile);
    if (vpSignal) signals.push(vpSignal);

    // Volume 24h vs moyenne 7j (computeVolumeWindows/volumeTrendSignal, detail.js) : ajouté ici
    // le même jour que sur les tuiles Portefeuille/Favoris — même donnée déjà récupérée
    // ci-dessus pour le Profil de volume, aucun appel réseau de plus.
    const volumeWindows = computeVolumeWindows(volumes);
    const volSignal = volumeTrendSignal(volumeWindows, price, sma20);
    if (volSignal) signals.push(volSignal);

    const divergence = detectDivergence(closes);
    if (divergence) {
      signals.push({
        label: "Divergence baissière prix/RSI",
        text: `RSI en baisse (${divergence.rsiNow.toFixed(0)} contre ${divergence.rsiPast.toFixed(0)} il y a ~3 semaines) alors que le prix reste proche de son plus haut récent — signal classique d'essoufflement, pas une certitude.`,
      });
    }

    if (signals.length === 0) return null;
    return (
      "Indicateurs techniques en direct (calculés à l'instant, indépendamment du dernier verdict) :\n" +
      signals.map((s) => `• ${s.label} : ${s.text}`).join("\n")
    );
  } catch (e) {
    return null;
  }
}

// Reconnaît une question sur l'auto-correction du moteur lui-même (mécanisme, pas juste
// "est-ce fiable") — distinct des mots-clés "performance/moteur" existants qui pointent déjà
// vers answerEngine, pour rester utilisable aussi bien seul ("le moteur se corrige-t-il ?")
// qu'à côté d'un actif nommé ("est-ce que fetch.ai va continuer de corriger ?").
// Racines, pas des formes conjuguées exactes : "corrig" seul couvre corrige/corrigé/corriger/
// corrigera (bug réel constaté en écrivant les tests ci-dessous : lister "corrige"/"corriger"
// sans le tronc commun ratait "corrigé", l'accent aigu n'étant pas la même lettre que "e" nu).
const CORRECTION_KEYWORDS = /\b(corrig|amélior|amelior|apprend|apprentissage|ajuste|auto-correct)/i;

// Résumé du journal des auto-corrections (correction_log, engine-history.json) — même schéma
// réel que celui rendu dans l'onglet Moteur (engine.js) depuis son correctif : id/logged_at/
// trigger/what/why/action/status ("accepted"/"rejected")/validation_score_before_pct/
// validation_score_after_pct (voir CLAUDE.md). Volontairement séparé de answerEngine pour être
// réutilisable aussi depuis answerAboutAsset (question sur un actif nommé ET sur la correction
// en même temps).
function correctionLogSummary() {
  const log = (chatData.engineHistory && chatData.engineHistory.correction_log) || [];
  if (log.length === 0) {
    return "Aucune auto-correction tentée pour l'instant — le moteur a besoin de plusieurs verdicts vérifiés avant de juger si un ajustement est justifié (rythme volontairement mesuré, pas un réglage permanent toutes les quelques minutes).";
  }
  const last = log[log.length - 1];
  const statusLabel = last.status === "accepted" ? "appliquée" : "rejetée";
  const dateLabel = last.logged_at ? new Date(last.logged_at).toLocaleDateString("fr-FR") : "date inconnue";
  return `${log.length} tentative(s) d'auto-correction enregistrée(s) à ce jour. La dernière (${dateLabel}, ${statusLabel}) : ${last.what || ""} ${last.action || ""}`.trim();
}

// Thèse fondamentale LONG TERME (favoris-context.json, recherche web réelle : bull/base/bear +
// positionnement concurrentiel) pour une petite liste de favoris CIBLÉS — jamais dumpée pour les
// 15 d'un coup dans buildAiContext (les 4 paragraphes par actif feraient largement exploser le
// budget de 20000 caractères du relais, voir worker.js), seulement pour le ou les 2-3 actifs
// RÉELLEMENT concernés par la question en cours (un avis sur un favori précis, ou une
// comparaison — voir fetchAssetAiOpinion/fetchLiveAiFallback). Sert le volet "long terme" de la
// section 7 de la demande utilisateur (fondamentaux/avantage compétitif/positionnement) qu'aucune
// des 2 dimensions déjà dans le classement d'allocation.js (verdict technique + thèse hebdo) ne
// couvre vraiment. Jamais tronqué au milieu d'une phrase : soit le paragraphe complet, soit rien.
function longTermFundamentalsBlock(favorisList) {
  const favCtx = chatData.favorisContext && chatData.favorisContext.assets;
  if (!favCtx || !favorisList || favorisList.length === 0) return "";
  const parts = favorisList
    .map((f) => {
      const ctx = favCtx[f.ticker];
      if (!ctx || !ctx.long_term_thesis) return null;
      const lt = ctx.long_term_thesis;
      const bits = [`${f.ticker} — thèse fondamentale long terme (recherche web réelle) :`];
      if (lt.bull) bits.push(`Bull : ${lt.bull}`);
      if (lt.base) bits.push(`Base : ${lt.base}`);
      if (lt.bear) bits.push(`Bear : ${lt.bear}`);
      if (ctx.competitor && ctx.competitor.comparison_note) bits.push(`Positionnement : ${ctx.competitor.comparison_note}`);
      return bits.join(" ");
    })
    .filter(Boolean);
  return parts.join("\n\n");
}

// Utilité/capture de valeur du TOKEN (FAVORIS[].utility, config.js) pour les 15 favoris — texte
// STATIQUE et factuel (comment le jeton capture de la valeur, jamais un avis), donc à coût nul
// (aucun fetch) et sans risque de dépasser le budget de 20000 caractères du relais IA (contrairement
// aux thèses bull/base/bear de favoris-context.json, ~4500 caractères PAR ACTIF, forcément ciblées
// sur 1-3 actifs nommés — voir longTermFundamentalsBlock ci-dessus). Ajouté le 09/09/2026 : sans
// ça, une question d'allocation/comparaison/portefeuille n'avait aucune base pour distinguer "bon
// projet" de "bon token" (section 5 de la demande utilisateur) — l'IA ne voyait que verdict+thèse,
// jamais ce que le jeton capture réellement. Secteur (SECTOR_FAMILIES, config.js) inclus pour la
// même raison : permet de repérer une concentration thématique (ex. FET/GRT/LPT tous "IA") sans
// dupliquer le calcul de renderPortfolioConcentration (portfolio.js) — l'IA fait elle-même le
// rapprochement à partir des tickers et des parts % déjà données par le classement plus bas.
function favorisUtilityBlock() {
  return FAVORIS.map((f) => {
    const family = (typeof SECTOR_FAMILIES !== "undefined" && SECTOR_FAMILIES[f.cgId]) || "Autre";
    return `${f.ticker} (${family}) : ${f.utility || "utilité non documentée"}`;
  }).join("\n");
}

// Commentaire IA optionnel ajouté PAR-DESSUS une réponse factuelle déjà correcte sur un actif
// suivi, jamais à la place (voir answerAboutAsset) — répond au reproche réel remonté par
// l'utilisateur : une question formulée comme une demande d'avis ("va monter ? donne-moi ton
// avis") recevait la même réponse figée qu'une simple consultation de verdict, identique au mot
// près à chaque fois puisque cette réponse est une lecture déterministe de verdicts.json, jamais
// un vrai appel IA qui varierait un minimum. Le relais reçoit la réponse factuelle déjà bâtie EN
// CONTEXTE, donc il ne peut que commenter des chiffres déjà vérifiés — jamais en inventer un
// nouveau ni glisser vers un conseil d'achat/vente (même system prompt strict que le relais
// général, voir cloudflare-worker/worker.js). Best-effort comme fetchLiveAiFallback : silencieux
// et sans effet si indisponible/échoue après le réessai — ne fait donc jamais régresser la
// réponse factuelle déjà correcte, systématiquement affichée intégralement avant cet ajout.
async function fetchAssetAiOpinion(question, factualAnswer, mention) {
  if (!AI_RELAY_URL || AI_RELAY_URL.includes("REMPLACE-MOI")) return null;
  let context = `${factualAnswer}\n\n${buildAiContext()}`;
  // mention.tracked === "favori" seulement : favoris-context.json ne couvre QUE les 15 favoris,
  // jamais les opportunités (Top 300) — pas de donnée à ajouter pour ces dernières.
  if (mention && mention.tracked === "favori") {
    const fav = FAVORIS.find((f) => f.cgId === mention.cgId);
    const ltBlock = fav ? longTermFundamentalsBlock([fav]) : "";
    if (ltBlock) context += `\n\n${ltBlock}`;
  }
  const mode = detectResponseMode(question);
  return (await requestAiRelayOnce(question, context, mode)) || (await requestAiRelayOnce(question, context, mode));
}

// Position personnelle de l'utilisateur sur cet actif (data/portfolio.json), si tenue — rend la
// réponse factuelle sur un favori suivi concrète ("TA position"), pas seulement le verdict
// générique du moteur. Même calcul que computePortfolioSummary (portfolio.js), jamais dupliqué.
function personalPositionLine(cgId) {
  if (!chatData.portfolio || typeof computePortfolioSummary !== "function") return null;
  const prices = typeof latestFavorisPrices !== "undefined" ? latestFavorisPrices : {};
  const summary = computePortfolioSummary(chatData.portfolio, prices, chatData.verdicts || [], chatData.portfolioThesis);
  const p = summary.positions.find((pos) => pos.cgId === cgId && !pos.pending);
  if (!p) return null;
  let line = `Ta position : ${chatFrNum(p.qty, 4)} ${p.ticker}, ${formatPrice(p.invested, "EUR")} investis, valeur actuelle ${p.value !== null ? formatPrice(p.value, "EUR") : "—"} (${p.pnlPct !== null ? (p.pnlPct > 0 ? "▲ " : "▼ ") + chatFrPct(p.pnlPct) : "—"}).`;
  // Thèse hebdo (data/portfolio-thesis.json, recherche web réelle) : distincte du verdict
  // technique à 14 jours déjà cité au-dessus — jamais générée par le chat lui-même.
  if (p.recommendationRaw || p.constat) {
    line += ` Thèse hebdo${p.recommendationRaw ? ` (${p.recommendationRaw}${p.conviction !== null ? `, conviction ${p.conviction}/10` : ""})` : ""} : ${p.constat || "voir l'onglet Portefeuille"}.`;
  }
  return line;
}

async function answerAboutAsset(mention, question) {
  const technical = await fetchLiveTechnicalSummary(mention.cgId);
  const askedAboutCorrection = CORRECTION_KEYWORDS.test(question || "");
  const withExtras = (text) => {
    let out = text;
    const position = personalPositionLine(mention.cgId);
    if (position) out += `\n\n${position}`;
    if (technical) out += `\n\n${technical}`;
    // La correction (correction_log) est une propriété du MOTEUR dans son ensemble, jamais
    // par actif individuel — même mention quel que soit l'actif demandé, pas une donnée
    // spécifique à mention.cgId qui n'existe pas.
    if (askedAboutCorrection) out += `\n\n${correctionLogSummary()}`;
    return out;
  };
  // La partie factuelle (verdict/prix/raisonnement déjà sourcés) est TOUJOURS retournée
  // intégralement et en premier, que cet appel réussisse, échoue, ou ne soit jamais tenté — voir
  // fetchAssetAiOpinion.
  const withAiTake = async (factual) => {
    const take = await fetchAssetAiOpinion(question, factual, mention);
    return take ? `${factual}\n\n${take}` : factual;
  };

  if (mention.tracked === "favori") {
    const verdict = (chatData.verdicts || [])
      .filter((v) => v.asset === mention.cgId)
      .sort((a, b) => new Date(b.issued_at) - new Date(a.issued_at))[0];
    if (!verdict) {
      return withExtras(`${mention.name} (${mention.ticker}) fait partie des ${FAVORIS.length} favoris suivis, mais aucun verdict n'a encore été émis.`);
    }
    return withAiTake(
      withExtras(
        `Sur ${mention.name} (${mention.ticker}), le dernier verdict est ${verdict.verdict} (confiance ${verdict.confidence_pct ?? "—"} %, horizon ${verdict.horizon_days} j, émis le ${new Date(verdict.issued_at).toLocaleDateString("fr-FR")}).\n\n${verdict.reasoning || ""}\n\nDétail complet dans l'onglet Favoris.`
      )
    );
  }
  const opp = ((chatData.opportunities && chatData.opportunities.opportunities) || []).find((o) => o.cgId === mention.cgId);
  if (!opp) return `${mention.name} (${mention.ticker}) n'est pas suivi par le moteur pour l'instant — utilise la recherche de l'onglet Favoris pour un prix et une fiche d'identité en direct.`;
  return withAiTake(
    withExtras(
      `${mention.name} (${mention.ticker}) fait partie des opportunités suivies (criblage Top 300) : ${opp.reason || "pas de détail disponible"}\n\nPrix actuel ${formatPrice(opp.price_eur, "EUR")}, ${formatChangePct(opp.change_7d_pct)} sur 7 jours. Détail complet dans l'onglet Opportunités.`
    )
  );
}

function answerDigest() {
  const d = chatData.digest;
  if (!d || !d.generated_at) return "Le résumé périodique n'a pas encore été généré — reviens un peu plus tard.";
  const tips = (d.tips || []).map((t) => "• " + t).join("\n");
  return `${d.headline}\n\n${d.summary}${tips ? "\n\n" + tips : ""}\n\n(Résumé généré le ${new Date(d.generated_at).toLocaleString("fr-FR")}, ton du marché : ${d.market_tone}.)`;
}

// macroView/shortDate vivent dans app.js (chargé avant sur le site) ; ce repli garde l'Assistant
// autonome (tests, ou app.js absent) avec le comportement d'origine : régime brut, sans date.
function chatMacroView() {
  if (typeof macroView === "function") return macroView(chatData.engineHistory, chatData.marketGauges);
  const r = chatData.engineHistory && chatData.engineHistory.macro_regime;
  if (!r || !r.regime) return null;
  return { regime: r.regime, regimeAt: null, stale: false, note: r.note || "", fearGreed: r.fear_greed_value ?? null, fearGreedAt: null, dominance: r.btc_dominance_pct ?? null, dominanceAt: null };
}

function chatShortDate(iso) {
  return iso ? new Date(iso).toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit" }) : "";
}

const chatPct = (v) => (Number.isFinite(v) ? `${v > 0 ? "+" : ""}${v.toLocaleString("fr-FR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} %` : "—");
const chatDayHour = (iso) => (iso ? new Date(iso).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "?");

// Événements de tout le marché relevés par le fil des médias (piratage de plateforme, stablecoins,
// régulation…), le plus récent d'abord, titres tels que publiés.
function marketEvents(max) {
  const items = (chatData.newsFeed && chatData.newsFeed.items) || [];
  return items.filter((n) => n && n.event).slice(0, max).map((n) => `[${chatDayHour(n.published_at)}] ${n.source || "?"} — ${n.title}`);
}

// Ce qui bouge MAINTENANT : variations sur 24 h des prix en direct (computeMarketPulse, app.js) et
// événements récents du fil. Le régime de marché, lui, est un jugement de fond daté : seul, il a
// répondu « Neutre » le 30/10/2026 à « pourquoi le marché baisse ? » en pleine chute liée au
// piratage de Binance.
function liveMarketLines() {
  const lines = [];
  const prices = typeof latestFavorisPrices !== "undefined" ? latestFavorisPrices : null;
  const pulse = typeof computeMarketPulse === "function" ? computeMarketPulse(prices) : null;
  if (pulse) {
    const strong = pulse.level ? ` — mouvement ${pulse.level === "baisse" ? "de forte baisse" : "de forte hausse"} (au-delà du seuil de ${THRESHOLDS.directionalMovePct} %)` : "";
    lines.push(`En direct : bitcoin ${chatPct(pulse.btc)}, ether ${chatPct(pulse.eth)} sur 24 h ; ${pulse.down} favoris sur ${pulse.total} en baisse (médiane ${chatPct(pulse.median)})${strong}.`);
  }
  const events = marketEvents(5);
  if (events.length) lines.push(`Événements de marché récents (titres de presse datés, tels que publiés) : ${events.join(" ; ")}`);
  return lines;
}

function answerMarketWhy() {
  const m = chatMacroView();
  if (!m) return "Le régime de marché n'a pas encore été calculé — ça se fait au premier cycle profond.";
  const label = (typeof REGIME_LABELS !== "undefined" && REGIME_LABELS[m.regime]) || m.regime;
  const dominance = m.dominance !== null && m.dominance !== undefined ? m.dominance.toFixed(1) + " %" : "—";
  const regimeLine = m.stale
    ? `Dernier régime de marché évalué : "${label}", le ${chatShortDate(m.regimeAt)} — pas réévalué depuis, donc à prendre comme un contexte passé.`
    : `Le régime de marché actuel est classé "${label}"${m.regimeAt ? ` (évalué le ${chatShortDate(m.regimeAt)})` : ""}.`;
  const live = liveMarketLines();
  const liveHead = live.length ? `Ce qui bouge maintenant :\n\n${live.map((l) => `• ${l}`).join("\n\n")}\n\nContexte de fond (jugement du cycle, plus lent) : ` : "";
  let text = `${liveHead}${regimeLine} Indice de peur et de cupidité ${m.fearGreed ?? "—"}${m.fearGreedAt ? ` (au ${chatShortDate(m.fearGreedAt)})` : ""}, dominance BTC ${dominance}${m.dominanceAt ? ` (au ${chatShortDate(m.dominanceAt)})` : ""}.${m.stale || !m.note ? "" : "\n\n" + m.note}`;
  const ctx = chatData.marketContext;
  if (ctx && ctx.employment_us && ctx.employment_us.market_reaction_note) {
    text += `\n\nContexte macro complémentaire : ${ctx.employment_us.market_reaction_note}`;
  }
  return text;
}

function answerOpportunities() {
  const items = ((chatData.opportunities && chatData.opportunities.opportunities) || [])
    .slice()
    .sort((a, b) => computeConfidence(b) - computeConfidence(a))
    .slice(0, 3);
  if (items.length === 0) return "Aucune opportunité détectée pour l'instant — le criblage Top 300 se fait à chaque cycle profond.";
  const lines = items.map((o) => `• ${o.ticker} (${o.name}) — confiance ${computeConfidence(o)} % : ${o.reason}`);
  return `Les opportunités les plus solides en ce moment :\n\n${lines.join("\n")}\n\nListe complète dans l'onglet Opportunités.`;
}

// Fil des médias (data/news-feed.json, robot price-alerts) : déjà trié du plus récent au plus
// ancien. « [12/10] Média — titre (BTC, ETH) ».
function mediaHeadlines(max) {
  const items = (chatData.newsFeed && chatData.newsFeed.items) || [];
  return items.slice(0, max).map((n) => {
    const day = n.published_at ? new Date(n.published_at).toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit" }) : "?";
    const label = (n.tickers || []).length ? n.tickers.join(", ") : n.event && typeof MARKET_EVENT_LABELS !== "undefined" ? MARKET_EVENT_LABELS[n.event] : n.event;
    const tickers = label ? ` (${label})` : "";
    return `[${day}] ${n.source || "?"} — ${n.title}${tickers}`;
  });
}

function answerAlerts() {
  const recent = (chatData.alerts || []).slice(-5).reverse();
  const headlines = mediaHeadlines(3);
  const media = headlines.length ? `\n\nDerniers titres des médias :\n\n${headlines.map((h) => `• ${h}`).join("\n\n")}` : "";
  if (recent.length === 0) return `Aucune alerte enregistrée pour l'instant.${media}`;
  const lines = recent.map((a) => `• [${new Date(a.triggered_at).toLocaleDateString("fr-FR")}] ${a.ticker_ou_theme || ""} — ${a.message}`);
  return `Dernières alertes :\n\n${lines.join("\n\n")}${media}\n\nHistorique complet dans l'onglet Alertes.`;
}

// Même calcul en direct que l'onglet Moteur (computeEngineStats, engine.js) : global_stats
// n'est recalculé que par certains cycles et a été trouvé figé (10/10/2026 : 81 vérifiés et
// 25,93 % cités ici, contre 82 et 25,61 % sur l'onglet Moteur). Repli sur global_stats si
// engine.js n'est pas chargé.
function chatEngineStats() {
  const verdicts = chatData.verdicts || [];
  if (typeof computeEngineStats === "function" && verdicts.length) {
    const live = computeEngineStats(verdicts.filter((v) => v.status === "resolved"));
    return { issued: verdicts.length, resolved: live ? live.total : 0, accuracyPct: live ? live.accuracyPct : null };
  }
  const gs = chatData.engineHistory && chatData.engineHistory.global_stats;
  if (!gs) return null;
  return { issued: gs.total_verdicts_issued, resolved: gs.total_verdicts_resolved, accuracyPct: gs.accuracy_strict_pct ?? null };
}

function answerEngine() {
  const stats = chatEngineStats();
  if (!stats) return `Pas encore de statistiques du moteur disponibles.\n\n${correctionLogSummary()}`;
  if (stats.accuracyPct === null) {
    return `Le moteur a émis ${stats.issued} verdict(s) au total, mais aucun n'a encore atteint son échéance — impossible de mesurer un vrai taux de réussite avant ça (rien n'est inventé entre-temps).\n\n${correctionLogSummary()}\n\nDétail dans l'onglet Moteur.`;
  }
  return `Le moteur a émis ${stats.issued} verdicts, dont ${stats.resolved} vérifiés, avec une exactitude de ${stats.accuracyPct.toFixed(1)} %.\n\n${correctionLogSummary()}\n\nDétail complet dans l'onglet Moteur.`;
}

// Filet de secours (CHAT_INTENTS) pour une question générale sur LE portefeuille de l'utilisateur
// quand l'IA (qui a déjà ce même résumé via buildAiContext) est indisponible ou échoue. Même
// calcul que computePortfolioSummary (portfolio.js) — jamais de chiffre recalculé différemment.
function answerPortfolio() {
  if (!chatData.portfolio || typeof computePortfolioSummary !== "function") {
    return "Aucun portefeuille configuré pour l'instant.";
  }
  const prices = typeof latestFavorisPrices !== "undefined" ? latestFavorisPrices : {};
  const summary = computePortfolioSummary(chatData.portfolio, prices, chatData.verdicts || [], chatData.portfolioThesis);
  const active = summary.positions.filter((p) => !p.pending);
  if (active.length === 0) return "Aucune position avec des chiffres renseignés pour l'instant dans le portefeuille.";

  const lines = active
    .slice()
    .sort((a, b) => (b.pnlPct ?? -Infinity) - (a.pnlPct ?? -Infinity))
    .map(
      (p) =>
        `• ${p.ticker} : ${p.value !== null ? formatPrice(p.value, "EUR") : "—"} (${p.pnlPct !== null ? formatChangePct(p.pnlPct) : "—"})${p.verdict ? `, verdict technique (14j) ${p.verdict}` : ""}${p.recommendationRaw ? `, thèse hebdo ${p.recommendationRaw}${p.conviction !== null ? ` (${p.conviction}/10)` : ""}` : ""}`
    );
  const totalPnlSign = summary.totalPnl >= 0 ? "+" : "-";
  const totalLine = `Valeur totale ${formatPrice(summary.totalValue, "EUR")} pour ${formatPrice(summary.totalInvested, "EUR")} investis, soit ${totalPnlSign}${formatPrice(Math.abs(summary.totalPnl), "EUR")} (${summary.totalPnlPct !== null ? formatChangePct(summary.totalPnlPct) : "—"}).`;
  const pending = summary.positions.filter((p) => p.pending).map((p) => p.ticker);
  const thesisNote = summary.thesisGeneratedAt
    ? `Thèse hebdo (recherche réelle) du ${new Date(summary.thesisGeneratedAt).toLocaleDateString("fr-FR")}.`
    : "Pas encore de thèse hebdo générée — seul le verdict technique (14j) est disponible pour l'instant.";

  return (
    `${totalLine}\n\n${lines.join("\n")}` +
    (pending.length ? `\n\nEn attente de chiffres : ${pending.join(", ")}.` : "") +
    `\n\n${thesisNote}` +
    `\n\nPortefeuille fictif (simulation) — détail complet et calculette achat/vente dans l'onglet Portefeuille.`
  );
}

function answerGenericInvesting() {
  return `Aguilaradar ne donne pas de conseil en investissement réglementé — seulement de l'analyse informative. Pour un actif précis, demande-moi directement par son nom ou son ticker (ex. "que penses-tu de Chainlink ?") : s'il fait partie des 15 favoris ou des opportunités suivies, je te donne le vrai verdict du moteur avec son raisonnement. Sinon, utilise la recherche de l'onglet Favoris pour un prix et une fiche d'identité en direct.`;
}

const CHAT_INTENTS = [
  { keywords: ["résume", "resume", "résumé", "briefing", "synthèse", "synthese", "récap", "recap"], handler: answerDigest },
  { keywords: ["opportunité", "opportunites", "opportunités", "pépite", "pepite", "meilleur", "prometteur", "bon plan", "bons plans"], handler: answerOpportunities },
  { keywords: ["alerte", "actualité", "actualites", "actualités", "news", "quoi de neuf", "du nouveau", "s'est-il passé", "sest il passe"], handler: answerAlerts },
  { keywords: ["performance", "taux de réussite", "taux de reussite", "précision", "precision", "moteur", "backtest", "rétrotest", "retrotest", "fiable", "se trompe", "corrig", "amélior", "amelior", "apprend", "apprentissage"], handler: answerEngine },
  { keywords: ["pourquoi", "hausse", "baisse", "monte", "descend", "chute", "analyse du marché", "analyse le marché", "analyse-moi le marché", "état du marché", "etat du marche", "comment va le marché", "comment va le marche", "où va le marché", "ou va le marche", "régime", "regime", "tendance", "sentiment", "bullrun", "bull run", "bull market", "bear market", "haussier", "baissier", "bullish", "bearish"], handler: answerMarketWhy },
  { keywords: ["mon portefeuille", "mes positions", "mon p&l", "mon pnl", "mes gains", "mes pertes", "je suis en perte", "je suis en gain", "combien j'ai investi", "combien j'ai perdu", "combien j'ai gagné"], handler: answerPortfolio },
  { keywords: ["investir", "acheter", "vendre", "placer", "position", "que penses-tu", "quel est ton avis", "ton avis", "conseil", "conseilles"], handler: answerGenericInvesting },
];

// Une ligne compacte par favori (technicalViewFor : robot quotidien, sinon CoinMarketCap).
function technicalLines() {
  const pct = (v) => `${v > 0 ? "+" : ""}${v.toFixed(0)} %`;
  let asOf = null;
  let source = null;
  const lines = FAVORIS.map((f) => {
    const t = technicalViewFor(f.ticker, chatData.technicalFavoris, chatData.cmcFavoris);
    if (!t) return null;
    asOf = asOf || t.asOf;
    source = source || t.source;
    const bits = [];
    if (t.rsi14 !== null) bits.push(`RSI14 ${t.rsi14.toFixed(0)}${t.rsi14 >= 70 ? " (surachat)" : t.rsi14 <= 30 ? " (survente)" : ""}`);
    if (t.sma200GapPct !== null) bits.push(`${pct(t.sma200GapPct)} vs moyenne 200 j`);
    if (t.macdHistogram !== null && t.macdHistogram !== 0) bits.push(`MACD ${t.macdHistogram > 0 ? "haussier" : "baissier"}`);
    if (t.volatilityPct !== null) bits.push(`volatilité ${t.volatilityPct.toFixed(0)} %/an`);
    if (t.proposed) bits.push(`règle du moteur : ${t.proposed.verdict}${Number.isFinite(t.proposed.confidence_pct) ? ` (juste ${t.proposed.confidence_pct} % du temps)` : ""}`);
    for (const [label, v] of t.change) if (v !== null && label !== "depuis janvier") bits.push(`${label} ${pct(v)}`);
    return bits.length ? `${f.ticker} : ${bits.join(", ")}` : null;
  }).filter(Boolean);
  if (!lines.length) return "";
  const label = source === "robot" ? "Analyse technique des favoris (calcul quotidien" : "Analyse technique CoinMarketCap des favoris (relevé";
  return `${label}${asOf ? ` du ${chatShortDate(asOf)}` : ""}) : ${lines.join(" ; ")}.`;
}

// Analyse rétrospective (robot technical-daily) : ce que disaient les indicateurs le jour de chaque
// verdict vérifié, comparé à l'issue réelle — pour que l'IA dise à quel point se fier au moteur.
function backtestLine() {
  const b = chatData.technicalFavoris && chatData.technicalFavoris.backtest;
  if (!b || !b.sample || !b.engine_calls || !b.actual) return "";
  const hot = b.by_rsi_zone && b.by_rsi_zone.surachat;
  const hotPart = hot && hot.n ? ` Verdicts émis avec un RSI ≥ 70 : ${hot.n}, dont ${hot.actual.ACHAT} suivis d'une hausse et ${hot.actual.VENTE} d'une baisse.` : "";
  return `Fiabilité mesurée du moteur sur ${b.sample} verdicts vérifiés : ${b.engine_accuracy_pct} % d'exacts. Il a dit ATTENTE ${b.engine_calls.ATTENTE.n} fois alors que le marché est resté stable dans ${b.actual.ATTENTE} cas, monté nettement dans ${b.actual.ACHAT} et baissé dans ${b.actual.VENTE}.${hotPart}`;
}

// Contexte compact envoyé au relais IA (cloudflare-worker/, dernier recours seulement, voir
// fetchLiveAiFallback) — jamais le JSON brut complet (trop gros, ralentirait chaque appel).
// chatData est déjà chargé par ensureChatData au moment où ceci est appelé, aucun fetch de plus.
function buildAiContext() {
  const parts = [];
  // En premier : ce qui bouge maintenant (prix en direct, événements datés), avant le régime.
  parts.push(...liveMarketLines());
  const m = chatMacroView();
  if (m) {
    parts.push(
      `Régime de marché (jugement de fond du cycle, ne reflète pas un mouvement des dernières heures) : ${m.regime}${m.regimeAt ? ` (évalué le ${chatShortDate(m.regimeAt)}${m.stale ? ", PAS réévalué depuis : contexte passé" : ""})` : ""}. Peur/cupidité ${m.fearGreed ?? "—"}${m.fearGreedAt ? ` au ${chatShortDate(m.fearGreedAt)}` : ""}, dominance BTC ${m.dominance ?? "—"} %${m.dominanceAt ? ` au ${chatShortDate(m.dominanceAt)}` : ""}.${m.stale ? "" : " " + m.note}`
    );
  }
  const d = chatData.digest;
  if (d && d.generated_at) parts.push(`Résumé du moment : ${d.headline} — ${d.summary}`);

  // Contexte macro élargi (data/market-context.json) — champs numériques compacts seulement,
  // jamais les champs "note" (paragraphes entiers) pour ne pas saturer les 6000 caractères de
  // contexte acceptés par le relais IA (voir worker.js) au détriment du reste (opportunités,
  // alertes). Sans ça, une question macro ("la Fed a annoncé quoi ?", "les ETF sont haussiers ?")
  // n'avait aucune vraie donnée à citer alors que le site les calcule déjà.
  const ctx = chatData.marketContext;
  if (ctx && ctx.stablecoins && ctx.stablecoins.dominance_pct != null) {
    parts.push(`Dominance stablecoins : ${ctx.stablecoins.dominance_pct} % de la capitalisation totale du marché crypto.`);
  }
  if (ctx && ctx.employment_us && ctx.employment_us.unemployment_rate_pct != null) {
    parts.push(`Emploi US : chômage ${ctx.employment_us.unemployment_rate_pct} %, variation non-agricole ${ctx.employment_us.nonfarm_payrolls_change_k ?? "—"}k (rapport du ${ctx.employment_us.last_report_date || "—"}).`);
  }
  if (ctx && ctx.etf_flows && ctx.etf_flows.btc_etf_net_flow_usd != null) {
    const flowM = ctx.etf_flows.btc_etf_net_flow_usd / 1e6;
    parts.push(`ETF Bitcoin spot : flux net ${flowM >= 0 ? "+" : ""}${flowM.toFixed(1)} M$ (${ctx.etf_flows.period || "période récente"}).`);
  }
  const gaugeGold = chatData.marketGauges && chatData.marketGauges.gold;
  if (ctx && ctx.gold && ctx.gold.spot_usd_per_oz != null) {
    parts.push(`Or : ${Math.round(ctx.gold.spot_usd_per_oz)} $/once.`);
  } else if (gaugeGold && Number.isFinite(gaugeGold.usd_per_oz)) {
    parts.push(`Or : environ ${Math.round(gaugeGold.usd_per_oz)} $/once (approximation via les jetons PAX Gold et Tether Gold${gaugeGold.as_of ? `, relevé le ${chatShortDate(gaugeGold.as_of)}` : ""}).`);
  }
  if (ctx && ctx.fed_policy && ctx.fed_policy.funds_rate_range) {
    parts.push(`Taux Fed cible : ${ctx.fed_policy.funds_rate_range}${ctx.fed_policy.stance ? ` (biais ${ctx.fed_policy.stance})` : ""}${ctx.fed_policy.balance_sheet_trend ? `, bilan en ${ctx.fed_policy.balance_sheet_trend}` : ""}.`);
  }
  const cg = chatData.cryptoGlobal;
  if (cg && cg.as_of) {
    const bits = [];
    if (Number.isFinite(cg.altcoin_season_index)) bits.push(`saison des altcoins ${cg.altcoin_season_index}/100`);
    if (Number.isFinite(cg.open_interest_usd)) bits.push(`positions ouvertes ${(cg.open_interest_usd / 1e9).toFixed(1)} Md$${Number.isFinite(cg.open_interest_change_7d_pct) ? ` (${cg.open_interest_change_7d_pct > 0 ? "+" : ""}${cg.open_interest_change_7d_pct} % sur 7 j)` : ""}`);
    if (Number.isFinite(cg.funding_rate_avg_pct)) bits.push(`financement moyen ${cg.funding_rate_avg_pct} %`);
    if (Number.isFinite(cg.btc_liquidations_24h_usd)) bits.push(`liquidations BTC 24 h ${(cg.btc_liquidations_24h_usd / 1e6).toFixed(1)} M$`);
    if (Number.isFinite(cg.btc_etf_aum_usd)) bits.push(`encours ETF BTC ${(cg.btc_etf_aum_usd / 1e9).toFixed(1)} Md$ (un encours, pas un flux)`);
    if (bits.length) parts.push(`Levier et rotation (CoinMarketCap, relevé le ${chatShortDate(cg.as_of)}) : ${bits.join(", ")}.`);
  }
  const g = chatData.marketGauges || {};
  if (!(ctx && ctx.fed_policy && ctx.fed_policy.treasury_yield_10y_pct != null) && g.treasury_10y && Number.isFinite(g.treasury_10y.pct)) {
    parts.push(`Rendement Trésor US 10 ans : ${g.treasury_10y.pct} % (FRED, séance du ${chatShortDate(g.treasury_10y.date)}).`);
  }
  if (g.stablecoins && Number.isFinite(g.stablecoins.change_7d_pct)) {
    parts.push(`Stablecoins en dollars en circulation : ${Math.round(g.stablecoins.total_usd / 1e9)} Md$, ${g.stablecoins.change_7d_pct > 0 ? "+" : ""}${g.stablecoins.change_7d_pct} % sur 7 jours (DefiLlama).`);
  }
  if (ctx && ctx.fed_policy && ctx.fed_policy.treasury_yield_10y_pct != null) {
    parts.push(`Rendement Trésor US 10 ans : ${ctx.fed_policy.treasury_yield_10y_pct} %.`);
  }

  // Dernier verdict de CHACUN des 15 favoris, nommément — pas juste une répartition agrégée
  // (ancien comportement) — pour qu'une question générale ("quels favoris sont à l'achat en ce
  // moment ?") puisse vraiment les citer un par un, jamais deviner lesquels. Changement demandé
  // explicitement par l'utilisateur : "tout aguilaradar à disposition" pour limiter les hallucinations.
  const verdicts = chatData.verdicts || [];
  if (verdicts.length) {
    const latestByAsset = new Map();
    verdicts.forEach((v) => {
      const prev = latestByAsset.get(v.asset);
      if (!prev || new Date(v.issued_at) > new Date(prev.issued_at)) latestByAsset.set(v.asset, v);
    });
    const lines = Array.from(latestByAsset.values()).map((v) => `${v.ticker} ${v.verdict} (${v.confidence_pct ?? "—"} %)`);
    parts.push(`Verdicts actifs sur les 15 favoris : ${lines.join(", ")}.`);
  }

  // Analyse technique des favoris (robot quotidien, sinon CoinMarketCap) : RSI, écart à la moyenne
  // 200 j, élan MACD, volatilité — ce que les verdicts du moteur n'utilisaient pas (constaté le
  // 10/10 : CTSI émis ACHAT avec un RSI 14 j à 71, en surachat, sans le mentionner).
  const techLines = technicalLines();
  if (techLines) parts.push(techLines);
  const backtest = backtestLine();
  if (backtest) parts.push(backtest);

  // Toujours inclus (voir favorisUtilityBlock ci-dessus) : coût de caractères fixe et minime,
  // contrairement aux thèses bull/base/bear ciblées uniquement sur les actifs nommés plus bas.
  parts.push(`Utilité et capture de valeur du token (fait factuel, jamais un avis) pour les 15 favoris :\n${favorisUtilityBlock()}`);

  const stats = chatEngineStats();
  if (stats && stats.accuracyPct !== null) {
    parts.push(`Fiabilité mesurée du moteur : ${stats.accuracyPct.toFixed(1)} % d'exactitude sur ${stats.resolved} verdicts vérifiés.`);
  }

  // Liste complète des opportunités suivies (pas seulement les 3 meilleures, ancien comportement)
  // et davantage d'alertes/actualités — même logique de contexte complet ci-dessus.
  const opps = (chatData.opportunities && chatData.opportunities.opportunities) || [];
  if (opps.length) parts.push("Opportunités suivies (criblage Top 300) : " + opps.map((o) => `${o.ticker} (${o.reason || "—"})`).join(" ; "));
  const alerts = (chatData.alerts || []).slice(-8);
  if (alerts.length) parts.push("Dernières alertes : " + alerts.map((a) => a.message).join(" ; "));
  const news = (chatData.news && chatData.news.items) || [];
  if (news.length) parts.push("Actualités récentes : " + news.slice(-8).map((n) => n.title).join(" ; "));
  const headlines = mediaHeadlines(10);
  if (headlines.length) parts.push("Titres publiés par les médias crypto (fil automatique, daté, titre tel que publié — jamais un avis) : " + headlines.join(" ; "));

  // Portefeuille personnel de l'utilisateur (data/portfolio.json, saisi manuellement) —
  // computePortfolioSummary (portfolio.js) est la SEULE source de cette méthode de calcul,
  // jamais dupliquée ici, pour que l'onglet Portefeuille et l'Assistant restent toujours
  // d'accord sur les mêmes chiffres. Ajouté à la demande explicite de l'utilisateur : l'IA doit
  // pouvoir vraiment analyser/donner un avis dessus plutôt que de deviner.
  if (chatData.portfolio && typeof computePortfolioSummary === "function") {
    const prices = typeof latestFavorisPrices !== "undefined" ? latestFavorisPrices : {};
    const summary = computePortfolioSummary(chatData.portfolio, prices, chatData.verdicts || [], chatData.portfolioThesis);
    const lines = summary.positions
      .filter((p) => !p.pending)
      .map(
        (p) =>
          `${p.ticker} : valeur ${p.value !== null ? formatPrice(p.value, "EUR") : "—"}, investi ${formatPrice(p.invested, "EUR")}, P&L ${p.pnlPct !== null ? formatChangePct(p.pnlPct) : "—"}${p.verdict ? `, verdict moteur (14j) ${p.verdict}` : ""}${p.recommendationRaw ? `, thèse hebdo ${p.recommendationRaw}${p.conviction !== null ? ` conviction ${p.conviction}/10` : ""}${p.constat ? ` (${p.constat})` : ""}` : ""}`
      );
    const pendingTickers = summary.positions.filter((p) => p.pending).map((p) => p.ticker);
    parts.push(
      `Portefeuille personnel de l'utilisateur (déclaré manuellement, simulation) : ${lines.join(" ; ")}. ` +
        `Total : valeur ${formatPrice(summary.totalValue, "EUR")}, investi ${formatPrice(summary.totalInvested, "EUR")}, P&L ${summary.totalPnlPct !== null ? formatChangePct(summary.totalPnlPct) : "—"}.` +
        (pendingTickers.length ? ` Positions pas encore configurées : ${pendingTickers.join(", ")}.` : "") +
        (summary.thesisGeneratedAt ? ` La thèse hebdo (recherche web réelle par la routine, distincte du verdict technique 14j) date du ${new Date(summary.thesisGeneratedAt).toLocaleDateString("fr-FR")}.` : " Aucune thèse hebdo générée pour l'instant — ne pas en inventer une, dire que cette analyse n'existe pas encore si demandée.")
    );

    // Classement transparent (allocation.js, rankPortfolioAttractiveness) — MÊME calcul que la
    // carte "Où placer ma prochaine recharge ?" du Portefeuille, jamais recalculé différemment
    // pour l'IA. Fournit à l'IA des points de comparaison DÉJÀ objectifs (verdict/thèse/
    // concentration/désaccords) plutôt que de la laisser relire seule 15 lignes de texte brut et
    // improviser son propre classement à chaque appel — c'est justement ce classement, pas l'IA,
    // qui porte la garantie "jamais halluciné" sur ces chiffres.
    if (typeof rankPortfolioAttractiveness === "function" && typeof formatAttractivenessForAiContext === "function") {
      const ranked = rankPortfolioAttractiveness(summary.positions, chatData.verdicts || [], chatData.portfolioThesis, chatData.favorisContext);
      if (ranked.length) {
        parts.push(
          "Classement transparent des positions du portefeuille par attractivité relative (verdict technique + thèse hebdo uniquement — jamais un score composite masqué, catégories qualitatives seulement) :\n" +
            formatAttractivenessForAiContext(ranked)
        );
      }
    }
  }

  // Fed et liquidité (robot Fabien) : proxy US, contexte seulement.
  const mf = chatData.macroFed;
  if (mf && mf.fed_funds) {
    const l = mf.liquidity;
    parts.push(`Macro au ${String(mf.updated_at || "").slice(0, 10)} : Fed ${mf.fed_funds.range} (${mf.fed_funds.stance_auto || "n/d"})${mf.treasury_10y ? `, 10 ans ${mf.treasury_10y.pct} %` : ""}${l && Number.isFinite(l.net_liquidity_bn) ? `. Liquidité nette US (proxy, pas mondiale) ${Math.round(l.net_liquidity_bn)} Md$ ${l.trend || ""}, ${l.change_13w_pct} % sur 13 sem.` : ". Liquidité : donnée non disponible"}`);
  }
  // Polymarket (robot Pia) : probabilités IMPLICITES des parieurs, datées, contexte seulement. Marchés minces exclus
  // par le robot ; variation = depuis le relevé précédent du robot. Jamais présentées comme une prévision.
  const pm = chatData.polymarket;
  if (pm && Array.isArray(pm.themes) && pm.themes.length) {
    const lines = pm.themes.flatMap((t) => t.markets.slice(0, 2).map((m) => `${m.question} → ${m.yes_pct} % (volume ${Math.round(m.volume_usd / 1000)} k$${m.change_pts != null ? `, ${m.change_pts > 0 ? "+" : ""}${m.change_pts} pt depuis le ${m.since}` : ""})`));
    parts.push(`Marchés de prédiction Polymarket au ${String(pm.updated_at || "").slice(0, 10)} (probabilité implicite des parieurs, PAS une prévision ; à citer avec cette réserve) : ${lines.slice(0, 8).join(" ; ")}`);
  }
  if (chatEquipe && chatEquipe.resume) {
    const bad = (chatEquipe.robots || []).filter((r) => r.statut !== "ok").map((r) => `${r.prenom} : ${(r.details || []).join(" ; ")}`);
    // En DERNIER : le relais coupe le contexte par la fin (20000 car.), la ligne équipe ne doit jamais
    // faire sortir de données de marché.
    parts.push(`Équipe de robots (compte rendu de Victor, ${String(chatEquipe.updated_at || "").slice(0, 10)}) : ${chatEquipe.resume}${bad.length ? " Problèmes : " + bad.join(" | ") : ""}`);
  }
  return parts.join("\n");
}

// Un seul essai d'appel au relais IA — voir fetchLiveAiFallback pour pourquoi ça vaut la peine
// de réessayer une fois avant d'abandonner (Workers AI gratuit : cold start / rate-limit ponctuel
// bien plus fréquents qu'une vraie panne durable).
async function requestAiRelayOnce(question, context, responseMode) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetch(AI_RELAY_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question, context, responseMode }),
      signal: controller.signal,
    });
    // Échec silencieux voulu pour l'UTILISATEUR (repli factuel/mot-clé déjà correct, voir
    // fetchLiveAiFallback) — mais totalement invisible aussi pour nous jusqu'ici, y compris en
    // console : un relais qui échoue systématiquement (mauvais déploiement, modèle qui refuse,
    // réponse hors format) ne laissait AUCUNE trace pour diagnostiquer "l'IA ne répond jamais
    // vraiment" après coup. console.warn seul (jamais throw/jamais changer la valeur renvoyée) :
    // ne doit rien changer au comportement utilisateur, juste rendre l'échec observable.
    if (!res.ok) {
      console.warn(`Relais IA : HTTP ${res.status} (mode ${responseMode})`);
      return null;
    }
    const data = await res.json();
    if (!data || !data.answer) {
      console.warn(`Relais IA : réponse sans champ "answer" (mode ${responseMode})`, data);
      return null;
    }
    return data.answer;
  } catch (e) {
    console.warn(`Relais IA : requête échouée (mode ${responseMode}) —`, e);
    return null;
  } finally {
    clearTimeout(timeoutId);
  }
}

// Dernier recours absolu quand rien d'autre (actif suivi, glossaire, recherche live, intentions)
// n'a répondu — appelle le relais IA gratuit (cloudflare-worker/, Cloudflare Workers AI, voir
// AI_RELAY_URL dans config.js) avec les vraies données du site en contexte. Best-effort comme
// fetchLiveTechnicalSummary/fetchLiveSearchAnswer : tant que AI_RELAY_URL n'est pas configuré
// (placeholder par défaut), ou si les deux essais échouent/traînent, retombe silencieusement sur
// le message générique existant — ne peut donc jamais faire régresser un cas qui marchait déjà.
// Un seul réessai (pas de boucle) : Workers AI en offre gratuite peut ponctuellement rejeter ou
// traîner (limite de requêtes, cold start) sans que le service soit réellement en panne — un
// deuxième essai immédiat rattrape ce cas fréquent sans faire attendre indéfiniment pour autant.
async function fetchLiveAiFallback(question) {
  if (!AI_RELAY_URL || AI_RELAY_URL.includes("REMPLACE-MOI")) return null;
  let context = buildAiContext();
  const mode = detectResponseMode(question);
  // Comparaison entre favoris nommés : ajoute LEUR thèse fondamentale long terme (favoris-
  // context.json), sinon l'IA ne peut comparer que sur verdict+thèse hebdo déjà dans le contexte
  // général — insuffisant pour juger un "avantage compétitif"/"positionnement stratégique" (volet
  // long terme, section 7 de la demande utilisateur). Seulement pour les 2-3 actifs concernés,
  // jamais les 15 (voir longTermFundamentalsBlock).
  if (mode === "comparison") {
    const ltBlock = longTermFundamentalsBlock(namedFavorisMentions(question));
    if (ltBlock) context += `\n\n${ltBlock}`;
  }
  const answer = (await requestAiRelayOnce(question, context, mode)) || (await requestAiRelayOnce(question, context, mode));
  if (!answer) return null;
  return `${answer}\n\n(Réponse générée par IA à partir des données du site — pas un verdict vérifié du moteur.)`;
}

// Recherche en direct d'un actif nommé mais non suivi (ni favori ni opportunité) — une donnée
// factuelle sourcée (CoinGecko), jamais une supposition. Reste prioritaire sur l'IA générale
// pour la même raison qu'un actif suivi ou une définition de glossaire : buildAiContext() ne
// contient PAS cette donnée, donc l'IA ne pourrait que deviner ou refuser de répondre, alors
// qu'une vraie recherche CoinGecko donne un chiffre exact. "approximatif" au sens propre : un
// nom propre capitalisé peut apparaître dans une phrase sans rapport (ex. "Twitter" cité en
// passant) — d'où rememberAssetCandidate, réutilisé par answerQuestion pour le message final
// "pas suivi" seulement si rien d'autre (y compris l'IA) n'a pu répondre.
// Avis d'analyste PAR-DESSUS le prix/rang factuel d'un actif HORS RADAR, jamais à la place — même
// principe que fetchAssetAiOpinion pour un actif suivi (voir plus haut), étendu le 09/09/2026 au
// cas non couvert jusqu'ici : "tu connais Worldcoin ?" ne recevait qu'un prix CoinGecko brut, sans
// jamais interroger l'IA, alors que c'est exactement l'exemple donné par l'utilisateur pour "une
// vraie analyse de projet" (ce qu'il fait, tokenomics, concurrence, avis — voir FORMAT_PROJECT,
// cloudflare-worker/worker.js). mode="project" forcé (jamais detectResponseMode(question)) : on
// SAIT déjà, à cet endroit précis de l'appel, qu'aucun favori/opportunité n'est nommé (sinon
// answerQuestion aurait déjà répondu plus tôt via answerAboutAsset) — deviner à nouveau depuis le
// texte serait une 2e détection redondante et moins fiable que ce que le code sait déjà.
// Best-effort comme fetchAssetAiOpinion : silencieux et sans effet si indisponible/échoue, la
// réponse factuelle déjà correcte reste alors affichée seule, intégralement.
async function fetchUntrackedAssetAiOpinion(question, factualAnswer) {
  if (!AI_RELAY_URL || AI_RELAY_URL.includes("REMPLACE-MOI")) return null;
  const context =
    `${factualAnswer}\n\n(Cet actif n'est pas suivi par le moteur AguilaRadar — pas de verdict ni ` +
    `de thèse dessus, seulement le prix/rang en direct ci-dessus — voir FORMAT_PROJECT.)\n\n${buildAiContext()}`;
  return (await requestAiRelayOnce(question, context, "project")) || (await requestAiRelayOnce(question, context, "project"));
}

async function tryLiveAssetSearch(question, rememberAssetCandidate) {
  const assetQuery = extractAssetQuery(question);
  if (!assetQuery) return null;
  rememberAssetCandidate(assetQuery);
  const factual = await fetchLiveSearchAnswer(assetQuery);
  if (!factual) return null;
  const take = await fetchUntrackedAssetAiOpinion(question, factual);
  return take ? `${factual}\n\n${take}` : factual;
}

// Dernier filet, seulement si l'IA est indisponible (AI_RELAY_URL non configuré) ou échoue
// (réseau, timeout) — voir answerQuestion. Un mot-clé isolé reste préférable à rien, mais ne
// doit JAMAIS passer avant une vraie lecture par l'IA : c'est exactement le bug remonté par
// l'utilisateur ("il répond automatiquement sans rien analyser") — un mot-clé matchait (ou,
// pire, aucun ne matchait, ex. "bullrun") avant que la question ait la moindre chance d'être
// vraiment comprise.
function tryKeywordFallback(norm) {
  const intent = CHAT_INTENTS.find((i) => i.keywords.some((k) => norm.includes(k)));
  return intent ? intent.handler() : null;
}


// ---- Mémoire de conversation + réponses long terme (ajouté le 29/12/2026) ----
// Avant : chaque question était traitée seule. « Tu le garderais ? » ne savait pas qu'on parlait de
// FLUX, et « Pourquoi ? » partait à l'IA sans rien — réponse « il manque des informations ».
let lastAssetMention = null;
let convoMemory = []; // [{q, a}] — les 3 derniers échanges seulement (économie de tokens)
const chatFrNum = (v, d = 1) => (Number.isFinite(v) ? v.toLocaleString("fr-FR", { minimumFractionDigits: 0, maximumFractionDigits: d }) : "—");
const chatFrPct = (v) => (Number.isFinite(v) ? `${v > 0 ? "+" : ""}${v.toLocaleString("fr-FR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} %` : "—");
const LONG_TERM_RE = /(long terme|long-terme|garder|garderais|garde\b|conserver|conserverais|réalloue|realoue|réallouer|reallouer|réalouer|realouer|alléger|alleger|vendre|vendrais|mérite|merite|à terme|a terme|plusieurs années|plusieurs annees|investir sur)/i;
const FOLLOWUP_RE = /(pourquoi|sur quoi|qu'?est[- ]ce qui|qu'?es qui|tu te bases|et si|et lui|et elle|le garder|la garder|tu le|tu la|oui ou non|juste oui|ta raison|justifie|explique|détaille|detaille|alors|donc|et à long|et a long|vraiment)/i;

let chatLongTerm;
async function ensureLongTerm() {
  if (chatLongTerm !== undefined) return chatLongTerm;
  try { chatLongTerm = await loadJson(DATA_URLS.longTerm); } catch (e) { chatLongTerm = null; }
  return chatLongTerm;
}

function isFollowUp(question) {
  const words = question.trim().split(/\s+/).length;
  return !!lastAssetMention && words <= 20 && FOLLOWUP_RE.test(question);
}

// Réponse long terme sourcée sur un favori : lue telle quelle dans data/long-term.json (moteur
// long terme), jamais inventée. null si pas de donnée (l'appelant retombe sur le verdict 14 j).
function answerLongTermAsset(mention, question) {
  const lt = chatLongTerm;
  const pos = lt && Array.isArray(lt.positions) ? lt.positions.find((x) => x.cgId === mention.cgId) : null;
  if (!pos) return null;
  const yn = /(oui ou non|juste oui|réponds? (juste )?oui|reponds? (juste )?oui)/i.test(question);
  const bad = pos.verdict === "ALLÉGER";
  const good = pos.verdict === "ACCUMULER" || pos.verdict === "CONSERVER";
  const m = pos.measures || {};
  let out = "";
  if (yn) out += bad ? "Non, pas en l'état." : good ? "Oui." : "Ça dépend.";
  out += `${out ? "\n\n" : ""}Long terme sur ${mention.name} (${mention.ticker}) : le moteur long terme dit ${pos.verdict}${pos.quality ? ` (${pos.quality}` : ""}${Number.isFinite(pos.conviction) ? `, conviction ${pos.conviction}/10` : ""}${pos.quality ? ")" : ""}${Number.isFinite(pos.weight_pct) ? `, ${chatFrNum(pos.weight_pct)} % du portefeuille` : ""}.`;
  if (Array.isArray(pos.reasons) && pos.reasons.length) out += `\n\nPourquoi : ${pos.reasons.join(" ; ")}.`;
  const bits = [];
  if (Number.isFinite(m.drawdown_365d_pct)) bits.push(`repli sur 1 an ${chatFrPct(m.drawdown_365d_pct)}`);
  if (Number.isFinite(m.sma200_gap_pct)) bits.push(`écart à la moyenne 200 j ${chatFrPct(m.sma200_gap_pct)}`);
  if (Number.isFinite(m.valuation_score)) bits.push(`valorisation relative ${m.valuation_score}/10`);
  if (bits.length) out += `\nMesures : ${bits.join(", ")}.`;
  if (bad) out += `\n\nLa baisse du prix seule n'est pas la raison : c'est la faiblesse de la thèse qui pèse. L'idée du moteur : redéployer progressivement vers le cœur du portefeuille, sans vendre d'un coup.`;
  else if (pos.verdict === "ACCUMULER") out += `\n\nZone d'achat progressif : par tranches, jamais en une fois.`;
  if (pos.plan && Array.isArray(pos.plan.steps) && pos.plan.steps.length && !pos.plan.paused) out += `\nPlan : ${pos.plan.steps.slice(0, 3).map((st) => `${st.share} ${st.reached ? "maintenant" : st.below_price ? "sous " + chatFrNum(st.below_price, 2) + " $" : "après le " + st.not_before}`).join(" → ")}.`;
  out += `\n\nC'est une règle de patience, pas une prévision de cours. Détail dans l'onglet Portefeuille.`;
  const position = personalPositionLine(mention.cgId);
  if (position) out += `\n\n${position}`;
  return out;
}

// Contexte de conversation ajouté devant la question envoyée à l'IA (les relais n'ont pas d'historique).
function questionWithConvo(question) {
  if (!convoMemory.length) return question;
  const recap = convoMemory.slice(-2).map((t) => `Q : ${t.q.slice(0, 160)}\nR : ${t.a.slice(0, 280)}`).join("\n");
  return `[Échanges précédents de cette conversation — la nouvelle question s'y rapporte peut-être]\n${recap}\n[Nouvelle question] ${question}`;
}

async function answerQuestion(question) {
  const answer = await answerQuestionCore(question);
  if (answer) {
    convoMemory.push({ q: question, a: String(answer).replace(/\s+/g, " ") });
    if (convoMemory.length > 3) convoMemory.shift();
  }
  return answer;
}

async function answerQuestionCore(question) {
  await ensureChatData();
  await ensureLongTerm();
  await ensureEquipe();
  const norm = question.toLowerCase();

  // Questions sur l'équipe de robots : Victor répond depuis son compte rendu, sans passer par l'IA.
  if (isTeamQuestion(question) && !findAssetMention(question)) {
    const team = answerTeamQuestion(question);
    if (team) return team;
  }

  // Comparaison entre 2+ favoris nommés ("INJ ou LINK ?") : DOIT passer avant le routage
  // "un seul actif nommé" juste en dessous — findAssetMention() ne renvoie jamais que LE PREMIER
  // actif trouvé, donc sans ce court-circuit une vraie question comparative recevait la fiche
  // d'un seul des deux actifs, jamais un comparatif (bug qu'aurait gardé la réorganisation du
  // 24/08 si elle n'avait traité que le cas "un seul actif"). buildAiContext liste déjà les 15
  // verdicts+thèses : l'IA a tout ce qu'il faut pour comparer sans context dédié.
  if (detectResponseMode(question) === "comparison") {
    const comparisonAnswer = await fetchLiveAiFallback(question);
    if (comparisonAnswer) return comparisonAnswer;
    // Relais IA indisponible : retombe sur le comportement normal ci-dessous (fiche d'un seul
    // des actifs plutôt que rien).
  }

  // Actif suivi nommément, définition de glossaire, ou recherche CoinGecko en direct sur un nom
  // d'actif repéré : trois cas où une vraie donnée sourcée existe, à privilégier sur une réponse
  // IA générale qui n'y a pas accès (voir buildAiContext). Inchangé par la réorganisation ci-dessous.
  const explicitMention = findAssetMention(question);
  const mention = explicitMention || (isFollowUp(question) ? lastAssetMention : null);
  if (mention) {
    lastAssetMention = mention;
    // Question long terme / « tu le garderais ? » sur un favori : on répond d'abord avec le moteur long terme.
    if (mention.tracked === "favori" && (LONG_TERM_RE.test(question) || (!explicitMention && /pourquoi|sur quoi|te bases|explique|justifie/i.test(question)))) {
      const lt = answerLongTermAsset(mention, question);
      if (lt) return lt;
    }
    return await answerAboutAsset(mention, question);
  }

  const glossaryHit = findGlossaryTerm(question);
  if (glossaryHit) return `${glossaryHit.term} : ${glossaryHit.definition}`;

  let assetCandidate = null;
  const liveSearch = await tryLiveAssetSearch(question, (q) => { assetCandidate = q; });
  if (liveSearch) return liveSearch;

  // Pour tout le reste — question générale, analytique, conversationnelle ("on est en bullrun ?",
  // "pourquoi ça monte", une phrase longue et nuancée... ) — l'IA passe TOUJOURS en premier,
  // quelle que soit la longueur de la question : un texte court mérite une vraie lecture autant
  // qu'un texte long. Le mot-clé (CHAT_INTENTS) ne sert plus que de filet si l'IA est
  // indisponible ou échoue (voir fetchLiveAiFallback, qui reste silencieux et sans coût tant
  // qu'AI_RELAY_URL n'est pas configuré — aucune régression du comportement "site autonome").
  const aiAnswer = await fetchLiveAiFallback(questionWithConvo(question));
  if (aiAnswer) return aiAnswer;

  const keywordAnswer = tryKeywordFallback(norm);
  if (keywordAnswer) return keywordAnswer;

  if (assetCandidate || looksLikeUnknownAssetMention(question)) {
    return `Je ne trouve pas cet actif parmi les 15 favoris ou les opportunités suivies, donc pas de verdict du moteur dessus. Utilise la recherche de l'onglet Favoris pour son prix et sa fiche d'identité en direct — tape simplement son nom.`;
  }

  return `Je réponds à partir de ce que le radar a déjà analysé : le résumé du moment, un actif suivi (favori ou opportunité), les meilleures opportunités, les dernières alertes, ou la performance du moteur.\n\nEssaie par exemple : "résume-moi la semaine", "pourquoi le marché est neutre", ou "que penses-tu de Chainlink".`;
}

// role === "assistant" seulement : le message de l'utilisateur reste en textContent pur (jamais
// interprété, jamais "amélioré") — highlightKeyInfo échappe toujours en premier (voir config.js),
// donc appliquer le surlignage aux réponses de l'assistant (le résumé du site, un verdict, une
// réponse de l'IA du relais — voir CLAUDE.md, toutes déjà traitées comme non fiables pour le
// rendu) ne change rien à la sécurité, juste à la lisibilité des réponses longues.
function appendChatMessage(role, text) {
  const log = document.getElementById("chat-log");
  if (!log) return null;
  const el = document.createElement("div");
  el.className = `chat-msg chat-msg--${role}`;
  const p = document.createElement("p");
  if (role === "assistant") {
    p.innerHTML = highlightKeyInfo(text);
  } else {
    p.textContent = text;
  }
  el.appendChild(p);
  log.appendChild(el);
  log.scrollTop = log.scrollHeight;
  return el;
}

// Trois points qui pulsent l'un après l'autre plutôt qu'un simple "…" statique — l'assistant
// peut vraiment prendre plusieurs secondes le temps d'un appel IA (voir fetchLiveAiFallback),
// un indicateur immobile donnait l'impression d'une réponse instantanée toute faite même quand
// ce n'était pas le cas.
function appendTypingIndicator() {
  const log = document.getElementById("chat-log");
  if (!log) return null;
  const el = document.createElement("div");
  el.className = "chat-msg chat-msg--assistant chat-msg--typing";
  el.innerHTML = `<p><span class="chat-typing-dots"><span></span><span></span><span></span></span></p>`;
  log.appendChild(el);
  log.scrollTop = log.scrollHeight;
  return el;
}


// Suggestions : courtes, franches et tirées des vraies données du moment (équipe, dernière alerte,
// peur/cupidité, fiabilité du moteur). Un petit lot tourne chaque jour pour ne pas rester figé.
const CHAT_SUGGESTION_POOL = [
  "Quel est le plus gros risque aujourd'hui ?",
  "Que surveiller cette semaine ?",
  "Où je me trompe dans mon portefeuille ?",
  "Quelle position me pèse le plus ?",
  "Qu'est-ce que personne ne regarde ?",
  "Les ETF achètent ou vendent ?",
];

function buildSmartSuggestions(now = new Date()) {
  const out = [];
  try {
    const e = chatEquipe;
    if (e && Array.isArray(e.robots)) {
      const bad = e.robots.filter((r) => r.statut !== "ok");
      out.push(bad.length ? `${bad[0].prenom} a un souci ?` : "Équipe : tout est à jour ?");
    }
    const alerts = (chatData && chatData.alerts) || [];
    const recent = alerts.slice().reverse().find((a) => a && a.type === "mouvement_jour" && Date.parse(a.triggered_at) > now.getTime() - 48 * 3600 * 1000);
    if (recent && recent.ticker_ou_theme) out.push(`Pourquoi ${recent.ticker_ou_theme} bouge ?`);
    const fg = chatData && chatData.marketGauges && chatData.marketGauges.fear_greed;
    if (fg && typeof fg.value === "number") {
      out.push(fg.value <= 25 ? "Peur extrême : j'achète ou j'attends ?" : fg.value >= 75 ? "Euphorie : je prends mes gains ?" : "On est où dans le cycle ?");
    }
    const gs = chatData && chatData.engineHistory && chatData.engineHistory.global_stats;
    if (gs && typeof gs.accuracy_strict_pct === "number") {
      out.push(typeof gs.baseline_majority_class_pct === "number" && gs.accuracy_strict_pct < gs.baseline_majority_class_pct ? "Le moteur se trompe : à quel point ?" : "Le moteur est-il fiable ?");
    }
  } catch (err) { /* suggestions de secours ci-dessous */ }
  const day = Math.floor(now.getTime() / 86400000);
  for (let i = 0; out.length < 6 && i < CHAT_SUGGESTION_POOL.length; i++) {
    const q = CHAT_SUGGESTION_POOL[(day + i) % CHAT_SUGGESTION_POOL.length];
    if (!out.includes(q)) out.push(q);
  }
  return out.slice(0, 6);
}

function renderChatSuggestions() {
  const el = document.getElementById("chat-suggestions");
  if (!el) return;
  const list = buildSmartSuggestions();
  el.innerHTML = list.map((q) => `<button type="button" class="chat-suggestion-chip">${escapeHtml(q)}</button>`).join("");
  el.querySelectorAll(".chat-suggestion-chip").forEach((btn) => {
    btn.addEventListener("click", () => submitChatQuestion(btn.textContent));
  });
}

let chatBusy = false;
async function submitChatQuestion(question) {
  if (!question || !question.trim() || chatBusy) return;
  chatBusy = true;
  appendChatMessage("user", question);
  const input = document.getElementById("chat-input");
  if (input) input.value = "";
  const typingEl = appendTypingIndicator();
  try {
    const answer = await answerQuestion(question);
    if (typingEl) typingEl.remove();
    appendChatMessage("assistant", answer);
  } catch (err) {
    console.error("Erreur assistant :", err);
    if (typingEl) typingEl.remove();
    appendChatMessage("assistant", "Une erreur empêche de répondre pour l'instant — réessaie dans un instant.");
  } finally {
    chatBusy = false;
  }
}

let assistantInitDone = false;
function initAssistant() {
  const form = document.getElementById("chat-form");
  const input = document.getElementById("chat-input");
  if (!form || assistantInitDone) return;
  assistantInitDone = true;
  renderChatSuggestions();
  // Une fois les données chargées, remplace les suggestions de secours par celles du moment.
  Promise.all([ensureChatData(), ensureEquipe()]).then(renderChatSuggestions).catch(() => {});
  appendChatMessage(
    "assistant",
    "Salut, c'est Victor, le chef d'équipe des robots du radar. Je réponds à partir des dernières analyses calculées par le radar (mises à jour toutes les 8 h) — pose une question sur le marché, un actif suivi, les opportunités ou les dernières alertes. Sur un actif précis, j'ajoute aussi des indicateurs techniques (RSI, tendance, volume) calculés en direct, pas seulement le dernier verdict. Et si tu nommes un actif que je ne suis pas, je vais quand même chercher son prix en direct sur CoinGecko plutôt que de te renvoyer vers la recherche. Je peux aussi analyser ton portefeuille (valeur, P&L, avis par position) — demande-moi \"comment va mon portefeuille ?\"."
  );
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    submitChatQuestion(input.value);
  });
}
