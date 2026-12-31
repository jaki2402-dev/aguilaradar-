// Fiche d'analyse détaillée par actif — ouverte au clic sur une carte. Tous les indicateurs
// sont calculés en direct à partir de données réelles (historique CoinGecko, carnet d'ordres
// Binance) — rien n'est précalculé ni inventé.

function computeRSI(closes, period) {
  if (closes.length < period + 1) return null;
  let gains = 0;
  let losses = 0;
  for (let i = closes.length - period; i < closes.length; i++) {
    const delta = closes[i] - closes[i - 1];
    if (delta >= 0) gains += delta;
    else losses += -delta;
  }
  let avgGain = gains / period;
  let avgLoss = losses / period;
  if (avgLoss === 0) return 100;
  const rs = avgGain / avgLoss;
  return 100 - 100 / (1 + rs);
}

function computeSMA(closes, period) {
  // !period couvre period=0 (et NaN/undefined) : sans ce garde-fou, un appelant passant
  // Math.min(50, closes.length) sur un historique vide finissait par diviser 0/0 -> NaN,
  // qui passe le test "!== null" côté rendu et s'affichait littéralement "NaN €".
  if (!period || closes.length < period) return null;
  const slice = closes.slice(closes.length - period);
  return slice.reduce((a, b) => a + b, 0) / period;
}

// Moyenne mobile exponentielle sur toute la série (amorcée par la moyenne simple des `period`
// premières valeurs) ; null là où elle n'est pas encore définie.
function computeEMASeries(values, period) {
  const out = new Array(values.length).fill(null);
  if (!period || values.length < period) return out;
  const k = 2 / (period + 1);
  let ema = values.slice(0, period).reduce((a, b) => a + b, 0) / period;
  out[period - 1] = ema;
  for (let i = period; i < values.length; i++) {
    ema = values[i] * k + ema * (1 - k);
    out[i] = ema;
  }
  return out;
}

// MACD standard (12, 26, 9) au dernier point : ligne = EMA12 − EMA26, signal = EMA9 de la ligne,
// histogramme = ligne − signal (> 0 : élan haussier). null si l'historique est trop court.
function computeMACD(closes, fast = 12, slow = 26, signalPeriod = 9) {
  if (!closes || closes.length < slow + signalPeriod) return null;
  const emaFast = computeEMASeries(closes, fast);
  const emaSlow = computeEMASeries(closes, slow);
  const line = closes.map((_, i) => (emaFast[i] !== null && emaSlow[i] !== null ? emaFast[i] - emaSlow[i] : null)).filter((v) => v !== null);
  const signal = computeEMASeries(line, signalPeriod);
  const last = line.length - 1;
  if (signal[last] === null) return null;
  return { line: line[last], signal: signal[last], histogram: line[last] - signal[last] };
}

function computeRSIAt(closes, period, endIndex) {
  const slice = closes.slice(0, endIndex + 1);
  return computeRSI(slice, period);
}

// Correlation de Pearson sur les rendements quotidiens (pas les prix bruts, qui donneraient
// une corrélation trompeuse à cause de la tendance commune) — mesure réelle, pas un avis.
function computeCorrelation(closesA, closesB) {
  const n = Math.min(closesA.length, closesB.length);
  if (n < 10) return null;
  const retA = [];
  const retB = [];
  for (let i = closesA.length - n + 1; i < closesA.length; i++) retA.push((closesA[i] - closesA[i - 1]) / closesA[i - 1]);
  for (let i = closesB.length - n + 1; i < closesB.length; i++) retB.push((closesB[i] - closesB[i - 1]) / closesB[i - 1]);
  const meanA = retA.reduce((a, b) => a + b, 0) / retA.length;
  const meanB = retB.reduce((a, b) => a + b, 0) / retB.length;
  let cov = 0, varA = 0, varB = 0;
  for (let i = 0; i < retA.length; i++) {
    cov += (retA[i] - meanA) * (retB[i] - meanB);
    varA += (retA[i] - meanA) ** 2;
    varB += (retB[i] - meanB) ** 2;
  }
  if (varA === 0 || varB === 0) return null;
  return cov / Math.sqrt(varA * varB);
}

// Divergence prix/RSI simplifiée et honnête : si le prix est proche de son plus haut sur la
// fenêtre ET que le RSI actuel est plus bas que le RSI d'il y a ~20 jours, c'est un signe
// classique (mais pas infaillible) que la dynamique s'essouffle malgré le nouveau sommet.
function detectDivergence(closes) {
  if (closes.length < 35) return null;
  const currentPrice = closes[closes.length - 1];
  const windowMax = Math.max(...closes.slice(-30));
  const nearHigh = currentPrice >= windowMax * 0.95;
  const rsiNow = computeRSI(closes, 14);
  const rsiPast = computeRSIAt(closes, 14, closes.length - 21);
  if (rsiNow === null || rsiPast === null) return null;
  if (nearHigh && rsiNow < rsiPast - 5) {
    return { type: "bearish", rsiNow, rsiPast };
  }
  return null;
}

// Sans timeout, une requete qui reste en attente (serveur lent, pas forcement une erreur
// franche) laisse la fiche bloquee sur "Calcul en cours..." indefiniment - fermer/rouvrir ne
// suffit alors pas a relancer, puisque le fetch precedent n'a jamais echoue pour de bon.
function fetchWithTimeout(url, ms) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  return fetch(url, { signal: controller.signal }).finally(() => clearTimeout(timer));
}

// Un point par jour UTC (le premier) : CoinGecko ajoute en dernier le cours « maintenant », une
// journée incomplète. Pour le RSI/les moyennes, on garde les seules clôtures quotidiennes — même
// base que le robot technique et la règle du moteur (scripts/engine-lab.mjs dailySeries). Sans ça,
// le RSI 14 j de la fiche pouvait s'écarter de 10 points et plus de celui du verdict (TIA, 12/10/2026 :
// 72 affiché contre 60 pour la règle).
function dailyPointValues(points) {
  const out = [];
  let lastDay = null;
  for (const p of points || []) {
    const day = Math.floor(p[0] / 86400000);
    if (day === lastDay) continue;
    lastDay = day;
    out.push(p[1]);
  }
  return out;
}

// opts.daily : clôtures quotidiennes seulement (corrélation avec un actif lui-même en quotidien).
// Sans : tous les points, cours du moment compris (comparatif du portefeuille jusqu'à aujourd'hui).
async function fetchHistoricalCloses(cgId, days, opts = {}) {
  const data = await cachedJson(`https://api.coingecko.com/api/v3/coins/${cgId}/market_chart?vs_currency=eur&days=${days}&interval=daily`, { ttlMs: 0, tries: 1 }).catch((e) => { throw new Error(`history ${e.status || e.message}`); });
  return opts.daily ? dailyPointValues(data.prices) : (data.prices || []).map((p) => p[1]);
}

// Source : data/favoris-context.json (clé = ticker, pas cgId — seul fichier de données dans ce
// cas, voir CLAUDE.md), affiché sous "Contexte élargi" et son sous-titre "Thèse long terme"
// (Bull/Base/Bear + note d'hypothèses). NE PAS CONFONDRE avec la "Thèse hebdo" de portfolio.js
// (data/portfolio-thesis.json, badge de recommandation + un seul `constat`) — les deux
// paragraphes voisins dans une tuile Portefeuille se ressemblent assez pour fixer le mauvais
// bloc si un utilisateur dit juste "la thèse est illisible" sans préciser laquelle (déjà arrivé
// dans ce repo, voir CLAUDE.md). Celui-ci est aussi visible sur Favoris/Opportunités, pas
// seulement Portefeuille.
function renderFavorisContextSection(ticker) {
  // typeof ... "undefined" (pas juste !latestFavorisContext) : ce `let` est déclaré dans
  // app.js, pas ici — le référencer avant que app.js ait chargé (ex: portfolio.js appelant
  // cette fonction dans une page qui ne charge pas app.js) lèverait un ReferenceError plutôt
  // que de simplement rendre "" comme prévu. Même précaution que typeof FAVORIS/SECTOR_COLORS
  // ailleurs dans ce fichier.
  if (!ticker || typeof latestFavorisContext === "undefined" || !latestFavorisContext || !latestFavorisContext.assets) return "";
  const ctx = latestFavorisContext.assets[ticker];
  if (!ctx || !ctx.last_computed_at) {
    return `<div class="detail-context"><p class="hint">Contexte élargi (concurrent, thèse long terme, dérivés, TVL) pas encore calculé pour ${ticker} — la routine couvre les favoris par rotation, quelques cycles à attendre.</p></div>`;
  }
  const comp = ctx.competitor || {};
  const thesis = ctx.long_term_thesis || {};
  const oi = ctx.open_interest || {};
  const tvl = ctx.defi_tvl || {};
  const onchain = ctx.onchain_signal || {};
  const onchainSourceUrl = onchain.source_url ? safeUrl(onchain.source_url) : null;
  // Badge de fraîcheur PAR ACTIF (data-integrity.js) : ce contexte est peuplé par rotation
  // quotidienne (voir CLAUDE.md), donc "le fichier existe" ne veut pas dire "ces chiffres
  // précis datent d'aujourd'hui" — rend explicite l'âge réel de CE favori précis plutôt que de
  // laisser croire à une fraîcheur uniforme sur les 15.
  const freshness = typeof freshnessStatusForDate === "function" ? freshnessStatusForDate(ctx.last_computed_at) : null;
  const freshnessLabel = freshness && { ok: "à jour", warning: "à vérifier", stale: "périmé" }[freshness.status];
  const freshnessChip = freshness
    ? `<span class="freshness-chip freshness-${freshness.status}" title="Dernier calcul : ${new Date(ctx.last_computed_at).toLocaleString("fr-FR")}">${freshnessLabel} · ${Math.round(freshness.ageDays)} j</span>`
    : "";
  // Deux sous-grilles plutôt qu'une liste empilée : Concurrent/Thèse long terme (prose, 2 colonnes
  // dès 720px) puis Open interest/TVL DeFi/Signal on-chain (données courtes, 3 colonnes dès
  // 640px, même carte que la rangée "Activité on-chain" juste au-dessus) — voir le commentaire
  // sur .detail-context-prose/.detail-context-grid dans style.css.
  return `<div class="detail-context">
    <strong>Contexte élargi ${freshnessChip}</strong>
    <div class="detail-context-prose">
      ${comp.name ? `<div class="hint"><strong>Concurrent (${escapeHtml(comp.ticker || "?")}) :</strong>${renderClampableText(comp.comparison_note || "—")}</div>` : `<p class="hint">Comparaison concurrent : pas encore calculée.</p>`}
      ${thesis.assumptions_note ? `<div class="hint"><strong>Thèse long terme</strong>${renderSummaryFirst(thesis.resume, `Bull : ${thesis.bull || "—"} · Base : ${thesis.base || "—"} · Bear : ${thesis.bear || "—"} — Hypothèses : ${thesis.assumptions_note}`)}</div>` : `<p class="hint">Thèse long terme : pas encore rédigée.</p>`}
    </div>
    <div class="detail-context-grid">
      <div class="detail-context-card">
        <span class="hint">Open interest</span>
        <strong>${oi.value_usd ? formatMarketCap(oi.value_usd) + (oi.funding_rate_pct !== null && oi.funding_rate_pct !== undefined ? ` · funding ${oi.funding_rate_pct.toFixed(3)}%` : "") : "—"}</strong>
        ${!oi.value_usd ? `<p class="hint">${highlightKeyInfo(oi.note || "—")}</p>` : ""}
      </div>
      <div class="detail-context-card">
        <span class="hint">TVL DeFi</span>
        <strong>${tvl.value_usd ? formatMarketCap(tvl.value_usd) : "—"}</strong>
        ${!tvl.value_usd ? `<p class="hint">${highlightKeyInfo(tvl.note || "—")}</p>` : ""}
      </div>
      <div class="detail-context-card">
        <span class="hint">Signal on-chain (opportuniste, pas systématique)</span>
        <div class="hint">${renderSummaryFirst(onchain.resume, onchain.note || (onchain.available ? "" : "aucun signal cette fois"))}${onchain.available && onchainSourceUrl ? ` <a href="${escapeHtml(onchainSourceUrl)}" target="_blank" rel="noopener">source</a>` : ""}</div>
      </div>
    </div>
  </div>`;
}

const HORIZON_LABELS = { j1: "1 jour", j3: "3 jours", j7: "7 jours", j14: "14 jours", m6: "6 mois" };
const HORIZON_ORDER = ["j1", "j3", "j7", "j14", "m6"];

function renderOpportunityHorizonsSection(horizons) {
  if (!horizons) return "";
  const chips = HORIZON_ORDER.map((key) => {
    const h = horizons[key];
    if (!h) return "";
    let cls = "badge-neutral";
    let text = "en attente";
    if (h.status === "resolved" && h.outcome && h.outcome.validated !== null) {
      const pct = h.outcome.move_pct;
      const pctText = (pct >= 0 ? "+" : "") + pct.toFixed(1) + " %";
      cls = h.outcome.validated ? "badge-achat" : "badge-vente";
      text = pctText;
    }
    return `<div class="horizon-chip"><span class="hint">${HORIZON_LABELS[key]}</span><span class="badge ${cls}">${text}</span></div>`;
  }).join("");
  return `<div class="detail-horizons">
    <strong>Vérification par horizon</strong>
    <p class="hint">Chaque opportunité est revérifiée à 5 échéances indépendantes plutôt qu'un seul verdict final — vert si le mouvement a dépassé le seuil directionnel dans le bon sens, rouge sinon.</p>
    <div class="horizons-row">${chips}</div>
  </div>`;
}

function technicalSignalSentences(price, sma20, sma50, rsi, athChangePct) {
  const lines = [];
  if (sma20 !== null && sma50 !== null) {
    if (price > sma20 && sma20 > sma50) lines.push({ label: "Alignement haussier des moyennes", text: "Prix > MM20 > MM50 : structure de fond acheteuse." });
    else if (price < sma20 && sma20 < sma50) lines.push({ label: "Alignement baissier des moyennes", text: "Prix < MM20 < MM50 : structure de fond vendeuse." });
    else lines.push({ label: "Moyennes mêlées", text: "Prix, MM20 et MM50 ne sont pas alignés — phase de transition ou de range." });
  }
  if (rsi !== null) {
    if (rsi >= 70) lines.push({ label: `RSI élevé (${rsi.toFixed(0)})`, text: "Zone de surachat technique — risque de reprise de souffle à court terme." });
    else if (rsi <= 30) lines.push({ label: `RSI bas (${rsi.toFixed(0)})`, text: "Zone de survente technique — rebond possible mais peut aussi rester bas longtemps." });
    else lines.push({ label: `RSI neutre (${rsi.toFixed(0)})`, text: "Ni surachat ni survente, pas de signal extrême de ce côté." });
  }
  if (athChangePct !== null && athChangePct !== undefined) {
    if (athChangePct > -10) lines.push({ label: "Proche de son plus haut historique", text: "Peu de résistance au-dessus, mais aucune marge de sécurité si le marché se retourne." });
    else if (athChangePct < -85) lines.push({ label: "Très loin de son plus haut historique", text: `À ${athChangePct.toFixed(0)}% de son ATH — potentiel de rattrapage mais aussi possible que ce niveau ne revienne jamais.` });
  }
  return lines;
}

async function fetchMarketChartData(cgId, days) {
  const data = await cachedJson(`https://api.coingecko.com/api/v3/coins/${cgId}/market_chart?vs_currency=eur&days=${days}&interval=daily`).catch((e) => { throw new Error(`market_chart ${e.status || e.message}`); });
  const prices = data.prices || [];
  return {
    closes: dailyPointValues(prices),
    volumes: dailyPointValues(data.total_volumes),
    // Cours du moment (dernier point) : comparé aux moyennes, jamais utilisé dans le RSI.
    lastPrice: prices.length ? prices[prices.length - 1][1] : null,
  };
}

// Profil de volume, gamme fixe (l'indicateur TradingView du même nom) : où le volume s'est
// concentré par NIVEAU DE PRIX sur une periode fixe et explicite (pas un histogramme dans le
// temps, pas une fenetre qui suit le defilement du graphique) — construit a partir des
// clotures/volumes quotidiens deja recuperes pour RSI/MM (aucun appel reseau de plus).
// Gamme fixe = les VOLUME_PROFILE_DAYS derniers jours, toujours la meme regle a chaque
// calcul. Version quotidienne, pas intra-journaliere : moins fine qu'un vrai profil tick par
// tick, mais reelle, pas inventee, et suffisante pour reperer le point de controle et la
// zone de valeur sur cette gamme.
const VOLUME_PROFILE_DAYS = 60;

function computeVolumeProfile(closes, volumes, binCount) {
  if (!closes || !volumes || closes.length < 10 || closes.length !== volumes.length) return null;
  const min = Math.min(...closes);
  const max = Math.max(...closes);
  if (min === max) return null;
  const binSize = (max - min) / binCount;
  const bins = new Array(binCount).fill(0);
  for (let i = 0; i < closes.length; i++) {
    let idx = Math.floor((closes[i] - min) / binSize);
    if (idx >= binCount) idx = binCount - 1;
    if (idx < 0) idx = 0;
    bins[idx] += volumes[i] || 0;
  }
  const totalVolume = bins.reduce((a, b) => a + b, 0);
  if (totalVolume === 0) return null;

  let pocIdx = 0;
  for (let i = 1; i < binCount; i++) if (bins[i] > bins[pocIdx]) pocIdx = i;

  // Zone de valeur : étend depuis le point de contrôle jusqu'à couvrir ~70% du volume total,
  // en ajoutant à chaque étape le côté (au-dessus ou en dessous) le plus charge en volume.
  let lo = pocIdx, hi = pocIdx;
  let included = bins[pocIdx];
  while (included / totalVolume < 0.7 && (lo > 0 || hi < binCount - 1)) {
    const volBelow = lo > 0 ? bins[lo - 1] : -1;
    const volAbove = hi < binCount - 1 ? bins[hi + 1] : -1;
    if (volAbove >= volBelow) { hi++; included += bins[hi]; }
    else { lo--; included += bins[lo]; }
  }

  return {
    poc: min + (pocIdx + 0.5) * binSize,
    val: min + lo * binSize,
    vah: min + (hi + 1) * binSize,
  };
}

function volumeProfileSignal(price, vp) {
  if (!vp || price === undefined || price === null) return null;
  const pocText = formatPrice(vp.poc, "EUR");
  const valText = formatPrice(vp.val, "EUR");
  const vahText = formatPrice(vp.vah, "EUR");
  const inValueArea = price >= vp.val && price <= vp.vah;

  const prefix = `Profil de volume, gamme fixe (${VOLUME_PROFILE_DAYS}j)`;
  if (inValueArea) {
    const nearPoc = Math.abs(price - vp.poc) <= (vp.vah - vp.val) * 0.15;
    return {
      label: nearPoc ? `${prefix} : proche du point de contrôle (${pocText})` : `${prefix} : dans la zone de valeur (${valText} – ${vahText})`,
      text: nearPoc
        ? `C'est le niveau de prix où s'est échangé le plus de volume sur les ${VOLUME_PROFILE_DAYS} derniers jours — zone d'équilibre entre acheteurs et vendeurs, souvent peu directionnelle tant que le prix y reste.`
        : `Le prix évolue dans la zone où s'est concentré l'essentiel du volume (~70%) sur les ${VOLUME_PROFILE_DAYS} derniers jours — terrain plutôt équilibré, sans forte pression dans un sens.`,
    };
  }
  const above = price > vp.vah;
  return {
    label: above ? `${prefix} : au-dessus de la zone de valeur (> ${vahText})` : `${prefix} : en dessous de la zone de valeur (< ${valText})`,
    text: above
      ? `Le prix s'est éloigné vers le haut de la zone où s'est concentré le volume sur les ${VOLUME_PROFILE_DAYS} derniers jours (point de contrôle à ${pocText}) — soit un vrai mouvement en cours, soit une extension qui peut revenir se combler vers ce niveau.`
      : `Le prix s'est éloigné vers le bas de la zone où s'est concentré le volume sur les ${VOLUME_PROFILE_DAYS} derniers jours (point de contrôle à ${pocText}) — soit une vraie pression vendeuse, soit une extension qui peut revenir se combler vers ce niveau.`,
  };
}

// Utilité du token (FAVORIS[].utility, config.js — recherche factuelle ponctuelle, voir le
// commentaire au-dessus de FAVORIS) : présentée comme un signal de plus dans la même grille,
// pour situer tout de suite "à quoi sert ce jeton" à côté des lectures techniques du moment.
// Aucun fetch ici (déjà en mémoire) — placé en premier dans la liste par renderTechnicalSection
// pour donner ce contexte avant les signaux du jour.
function utilitySignal(cgId) {
  const fav = typeof FAVORIS !== "undefined" ? FAVORIS.find((f) => f.cgId === cgId) : null;
  if (!fav || !fav.utility) return null;
  return { label: "Utilité du token", text: fav.utility };
}

// Volume 24h/7j/14j/30j : moyennes journalières glissantes construites depuis les volumes déjà
// récupérés pour le Profil de volume ci-dessus (aucun appel réseau de plus). Sert à distinguer
// un mouvement de prix confirmé par une vraie hausse de participation d'un mouvement sur volume
// faible, moins fiable — lecture classique d'analyse technique ("le volume confirme la
// tendance"), demandée explicitement pour mieux juger la pression achat/vente de chaque actif.
function computeVolumeWindows(volumes) {
  if (!volumes || volumes.length === 0) return null;
  const avgLastN = (n) => {
    const slice = volumes.slice(Math.max(0, volumes.length - n));
    return slice.reduce((a, b) => a + b, 0) / slice.length;
  };
  return {
    vol24h: volumes[volumes.length - 1],
    avg7d: volumes.length >= 7 ? avgLastN(7) : null,
    avg14d: volumes.length >= 14 ? avgLastN(14) : null,
    avg30d: volumes.length >= 30 ? avgLastN(30) : null,
  };
}

// Combine le ratio volume 24h / moyenne 7j avec la position du prix par rapport à sa MM20
// (déjà calculée juste au-dessus) : un volume en forte hausse confirme la direction du prix
// (accumulation ou distribution réelle) ; un volume faible affaiblit la fiabilité d'un
// mouvement de prix, quel que soit son sens. Toujours formulé en "cohérent avec"/"mérite
// prudence", jamais en certitude — un pattern, pas une prédiction.
function volumeTrendSignal(vw, price, sma20) {
  if (!vw || !vw.avg7d) return null;
  const ratio = vw.vol24h / vw.avg7d;
  const trendUp = price !== null && sma20 !== null ? price > sma20 : null;
  const ratioText = ratio >= 1 ? `×${ratio.toFixed(1)}` : `${(ratio * 100).toFixed(0)} %`;
  let text;
  if (ratio >= 1.5) {
    text = trendUp === true
      ? "Volume nettement au-dessus de sa moyenne des 7 derniers jours pendant que le prix évolue au-dessus de sa MM20 — cohérent avec de l'accumulation réelle plutôt que du bruit."
      : trendUp === false
        ? "Volume nettement au-dessus de sa moyenne des 7 derniers jours pendant que le prix évolue sous sa MM20 — cohérent avec une vraie pression vendeuse plutôt que du bruit."
        : "Volume nettement au-dessus de sa moyenne des 7 derniers jours — intérêt inhabituel sur cet actif en ce moment, à confirmer par la direction du prix.";
  } else if (ratio <= 0.5) {
    text = "Volume nettement en dessous de sa moyenne des 7 derniers jours — peu de conviction actuellement, un mouvement de prix sur un volume aussi faible mérite d'être pris avec prudence.";
  } else {
    text = "Volume dans sa fourchette normale des 7 derniers jours — rien d'inhabituel côté participation en ce moment.";
  }
  return { label: `Volume 24h : ${ratioText} de la moyenne 7j`, text };
}

// Section "indicateurs techniques" : seule partie qui dépend d'un fetch réseau (historique
// de prix pour RSI/MM/corrélation/Volume Profile + carnet d'ordres). Isolée dans sa propre
// fonction pour qu'un échec réseau (limite API, hors-ligne) ne fasse jamais disparaître le
// reste de la fiche (avis, horizons, contexte favori) qui sont déjà en mémoire, sans requête.
async function renderTechnicalSection(asset) {
  const isBtc = asset.cgId === "bitcoin";
  const [assetChart, btcCloses] = await Promise.all([
    fetchMarketChartData(asset.cgId, VOLUME_PROFILE_DAYS),
    isBtc ? Promise.resolve(null) : fetchHistoricalCloses("bitcoin", 60, { daily: true }).catch(() => null),
  ]);
  const closes = assetChart.closes;
  const rsi = computeRSI(closes, 14);
  const sma20 = computeSMA(closes, 20);
  // Vrai MM50 (50 points exacts, comme sma20 juste au-dessus) : Math.min(50, closes.length)
  // affaiblissait silencieusement la periode a ce qui etait disponible et affichait le
  // resultat sous l'etiquette trompeuse "MM50" au lieu d'un "-" honnete faute de donnees.
  const sma50 = computeSMA(closes, 50);
  const price = Number.isFinite(assetChart.lastPrice) ? assetChart.lastPrice : closes[closes.length - 1];
  const signals = technicalSignalSentences(price, sma20, sma50, rsi, asset.athChangePct);

  const utility = utilitySignal(asset.cgId);
  if (utility) signals.unshift(utility);

  const volumeProfile = computeVolumeProfile(closes, assetChart.volumes, 24);
  const vpSignal = volumeProfileSignal(price, volumeProfile);
  if (vpSignal) signals.push(vpSignal);

  const volumeWindows = computeVolumeWindows(assetChart.volumes);
  const volSignal = volumeTrendSignal(volumeWindows, price, sma20);
  if (volSignal) signals.push(volSignal);

  const correlation = btcCloses ? computeCorrelation(closes, btcCloses) : null;
  if (correlation !== null) {
    const level = Math.abs(correlation) >= 0.7 ? "forte" : Math.abs(correlation) >= 0.4 ? "modérée" : "faible";
    signals.push({
      label: `Corrélation à BTC : ${level} (${correlation.toFixed(2)})`,
      text: Math.abs(correlation) >= 0.7
        ? "Cet actif suit largement les mouvements de BTC — un verdict propre positif compte moins si BTC casse un support."
        : "Cet actif se comporte assez indépendamment de BTC en ce moment — ses propres signaux pèsent davantage.",
    });
  }

  const divergence = detectDivergence(closes);
  if (divergence) {
    signals.push({
      label: "Divergence baissière prix/RSI détectée",
      text: `Prix proche de son plus haut récent mais RSI en baisse (${divergence.rsiNow.toFixed(0)} contre ${divergence.rsiPast.toFixed(0)} il y a ~3 semaines) — signal classique d'essoufflement, pas une certitude.`,
    });
  }

  // Données de repli du robot quotidien (CoinGecko) : MM200 et plus haut 1 an, jamais vides si le robot a l'actif.
  const robot = typeof technicalViewFor === "function" && typeof window !== "undefined" && window.aguilaradarData ? technicalViewFor(asset.ticker, window.aguilaradarData.technicalFavoris, window.aguilaradarData.cmcFavoris) : null;
  const gapTxt = robot && robot.sma200GapPct !== null ? `${robot.sma200GapPct >= 0 ? "+" : "−"}${Math.abs(robot.sma200GapPct).toFixed(0)} %` : "—";
  const athTxt = asset.athChangePct !== undefined && asset.athChangePct !== null ? `${asset.athChangePct.toFixed(1)} %` : robot && robot.drawdownPct !== null ? `${robot.drawdownPct.toFixed(1)} % (1 an)` : "—";
  const chartId = `tv-detail-${asset.ticker}`;

  const html = `
    ${asset.showChart && asset.tvSymbol ? `<div class="tv-chart" id="${chartId}"></div>` : ""}
    <div class="detail-grid">
      ${signals
        .map(
          (s) => `<div class="detail-signal">
            <strong>${s.label}</strong>
            <p class="hint">${highlightKeyInfo(s.text)}</p>
          </div>`
        )
        .join("")}
    </div>
    <div class="detail-stats">
      <div class="detail-stat"><span class="hint">RSI (14)${glossaryTipHtml("RSI")}</span><strong>${rsi !== null ? rsi.toFixed(0) : "—"}</strong></div>
      <div class="detail-stat"><span class="hint">MM20${glossaryTipHtml("MM20 / MM50")}</span><strong>${sma20 !== null ? formatPrice(sma20, "EUR") : "—"}</strong></div>
      <div class="detail-stat"><span class="hint">MM50${glossaryTipHtml("MM20 / MM50")}</span><strong>${sma50 !== null ? formatPrice(sma50, "EUR") : "—"}</strong></div>
      <div class="detail-stat"><span class="hint">vs plus haut${glossaryTipHtml("ATH")}</span><strong>${athTxt}</strong></div>
      <div class="detail-stat"><span class="hint">Écart MM200${glossaryTipHtml("Moyenne 200 jours")}</span><strong>${gapTxt}</strong></div>
    </div>
    ${
      volumeWindows
        ? `<div class="detail-stats-label"><span class="hint">Volume (moyennes journalières)</span></div>
    <div class="detail-stats">
      <div class="detail-stat"><span class="hint">24h</span><strong>${formatMarketCap(volumeWindows.vol24h)}</strong></div>
      <div class="detail-stat"><span class="hint">Moy. 7j</span><strong>${volumeWindows.avg7d !== null ? formatMarketCap(volumeWindows.avg7d) : "—"}</strong></div>
      <div class="detail-stat"><span class="hint">Moy. 14j</span><strong>${volumeWindows.avg14d !== null ? formatMarketCap(volumeWindows.avg14d) : "—"}</strong></div>
      <div class="detail-stat"><span class="hint">Moy. 30j</span><strong>${volumeWindows.avg30d !== null ? formatMarketCap(volumeWindows.avg30d) : "—"}</strong></div>
    </div>`
        : ""
    }`;

  return { html, chartId: asset.showChart && asset.tvSymbol ? chartId : null };
}

// Analyse technique du jour (technicalViewFor : robot technical-daily, sinon relevé CoinMarketCap) :
// complète les indicateurs calculés en direct ci-dessus (tendance de fond 200 j, MACD, volatilité,
// évolutions longues) et reste affichée quand le calcul en direct échoue (limite CoinGecko).
// Mêmes seuils RSI que technicalSignalSentences (70 / 30). Rien si aucune source n'a l'actif.
function renderDailyTechnicalSection(ticker) {
  const data = typeof window !== "undefined" && window.aguilaradarData ? window.aguilaradarData : {};
  const t = technicalViewFor(ticker, data.technicalFavoris, data.cmcFavoris);
  if (!t) return "";
  const pct = (v) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(0)} %`;
  const rows = [];
  if (t.sma200GapPct !== null) {
    const cross = t.sma50AboveSma200 === null ? "" : t.sma50AboveSma200 ? " · MM50 au-dessus de la MM200" : " · MM50 sous la MM200";
    rows.push([`Cours / moyenne 200 j${glossaryTipHtml("Moyenne 200 jours")}`, `${pct(t.sma200GapPct)} (${t.sma200GapPct >= 0 ? "au-dessus" : "en dessous"})${cross}`]);
  }
  if (t.rsi14 !== null) rows.push([`RSI 14 j${glossaryTipHtml("RSI")}`, `${t.rsi14.toFixed(0)} — ${t.rsi14 >= 70 ? "zone de surachat" : t.rsi14 <= 30 ? "zone de survente" : "zone neutre"}`]);
  if (t.macdHistogram !== null && t.macdHistogram !== 0) rows.push([`MACD${glossaryTipHtml("MACD")}`, t.macdHistogram > 0 ? "élan haussier" : "élan baissier"]);
  if (t.volatilityPct !== null) rows.push([`Volatilité 30 j${glossaryTipHtml("Volatilité")}`, `${t.volatilityPct.toFixed(0)} % par an`]);
  if (t.drawdownPct !== null) rows.push(["Depuis le plus haut sur 1 an", pct(t.drawdownPct)]);
  // Tokenomics (CoinGecko via le robot) : offre, dilution, rotation du volume.
  const sp = t.supply;
  if (sp && Number.isFinite(sp.circulating_supply) && Number.isFinite(sp.max_supply) && sp.max_supply > 0) rows.push(["Offre en circulation", `${((sp.circulating_supply / sp.max_supply) * 100).toFixed(0)} % de l'offre maximale${sp.circulating_supply / sp.max_supply < 0.6 ? " — déblocages à venir : pression vendeuse possible" : ""}`]);
  else if (sp && Number.isFinite(sp.circulating_supply)) rows.push(["Offre", "non plafonnée : l'offre peut continuer d'augmenter"]);
  if (sp && Number.isFinite(sp.fdv_usd) && Number.isFinite(sp.market_cap_usd) && sp.market_cap_usd > 0) rows.push(["Valorisation totale / actuelle", `${(sp.fdv_usd / sp.market_cap_usd).toFixed(2).replace(".", ",")} × (FDV ÷ capitalisation)`]);
  if (sp && Number.isFinite(sp.volume_24h_usd) && Number.isFinite(sp.market_cap_usd) && sp.market_cap_usd > 0) {
    const turn = (sp.volume_24h_usd / sp.market_cap_usd) * 100;
    rows.push(["Volume 24 h / capitalisation", `${turn.toFixed(1).replace(".", ",")} %${turn >= 30 ? " — rotation très élevée : mouvement nerveux" : turn < 2 ? " — marché très peu actif" : ""}`]);
  }
  const perf = t.change.filter(([, v]) => v !== null).map(([l, v]) => `${l} ${pct(v)}`);
  if (perf.length) rows.push(["Évolution", perf.join(" · ")]);
  // Règle du moteur appliquée aujourd'hui (pas un verdict enregistré : le cycle l'émet à son passage).
  const p = t.proposed;
  if (p) {
    const measured = Number.isFinite(p.confidence_pct) ? ` — confiance mesurée ${p.confidence_pct} %${p.context ? ` (${p.context})` : ""}, sur ${p.sample_n} cas passés` : "";
    rows.unshift(["Règle du moteur aujourd'hui", `${p.verdict}${measured}`]);
    if (Array.isArray(p.vigilance) && p.vigilance.length) rows.splice(1, 0, ["Vigilance", p.vigilance.join(" ; ")]);
  }
  // Recoupement CoinMarketCap (robot, si la clé gratuite est configurée) : concordance ou écarts.
  const cc = data.technicalFavoris && data.technicalFavoris.cross_check && data.technicalFavoris.cross_check.assets ? data.technicalFavoris.cross_check.assets[ticker] : null;
  if (cc) rows.push(["Recoupé avec CoinMarketCap", cc.agreed ? "concordant (cours et offre)" : cc.notes.join(" ; ")]);
  if (!rows.length) return "";
  const asOf = t.asOf ? new Date(t.asOf).toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit" }) : null;
  const origin = t.source === "robot" ? "calcul quotidien sur 1 an d'historique" : "relevé CoinMarketCap";
  return `<div class="detail-cmc"><strong>Analyse technique du jour</strong> <span class="hint">${origin}${asOf ? ` du ${escapeHtml(asOf)}` : ""}</span>
    ${t.reading ? `<p class="text-resume">${highlightKeyInfo(t.reading)}</p>` : ""}
    <ul class="cmc-rows">${rows.map(([label, value]) => `<li><span class="hint">${label}</span><span>${escapeHtml(value)}</span></li>`).join("")}</ul></div>`;
}

async function renderDetailPanel(panelEl, asset) {
  panelEl.innerHTML = `<p class="empty-state">Calcul des indicateurs en cours…</p>`;

  let technicalHtml = "";
  let chartId = null;
  let technicalOk = true;
  try {
    const result = await renderTechnicalSection(asset);
    technicalHtml = result.html;
    chartId = result.chartId;
  } catch (err) {
    console.error("Erreur indicateurs techniques:", err);
    technicalOk = false;
    technicalHtml = `<p class="empty-state">Indicateurs techniques indisponibles pour l'instant (limite API probable) — referme et rouvre la fiche pour réessayer.</p>`;
  }

  // Activité on-chain : volontairement PAS dans renderTechnicalSection ci-dessus — son
  // Promise.all échoue globalement si le graphique de prix échoue (source réseau totalement
  // différente), ce qui ferait disparaître aussi l'on-chain sans raison. Même isolation que le
  // commentaire au-dessus de renderTechnicalSection le documente déjà pour le reste de la fiche.
  let onchainHtml = "";
  let onchainLive = null;
  if (typeof renderOnchainSection === "function") {
    try {
      if (asset.cgId === "bitcoin" && typeof fetchBtcOnchainLive === "function") {
        onchainLive = await fetchBtcOnchainLive();
      }
      onchainHtml = renderOnchainSection(asset.cgId, onchainLive, typeof latestOnchainHistory !== "undefined" ? latestOnchainHistory : null);
    } catch (err) {
      console.error("Erreur activité on-chain:", err);
      onchainHtml = `<div class="detail-onchain"><strong>Activité on-chain</strong><p class="hint">Indisponible pour l'instant — referme et rouvre la fiche pour réessayer.</p></div>`;
    }
  }

  // Décomposition du verdict (docs/verdict-methodology.md) : uniquement des données déjà en
  // mémoire (verdict complet via latestVerdictFor, pas juste la string asset.verdict ; thèse
  // portefeuille ; prix/marketcap déjà chargés ; TVL live si la section on-chain ci-dessus l'a
  // obtenue ce cycle) — aucun fetch de plus. try/catch par prudence seulement : chaque fonction
  // de score est déjà défensive sur des entrées manquantes/mal formées.
  let breakdownHtml = "";
  if (typeof computeVerdictBreakdown === "function" && typeof renderVerdictBreakdown === "function") {
    try {
      const allData = window.aguilaradarData || {};
      const fullVerdict = typeof latestVerdictFor === "function" ? latestVerdictFor(asset.cgId, allData.verdicts || []) : null;
      const thesisEntry = allData.portfolioThesis && allData.portfolioThesis.positions ? allData.portfolioThesis.positions[asset.cgId] : null;
      const priceEntry = typeof latestFavorisPrices !== "undefined" ? latestFavorisPrices[asset.cgId] : null;
      const marketCapUsd = priceEntry ? priceEntry.usd_market_cap : null;
      const assetSnapshots = allData.onchainHistory && allData.onchainHistory.assets && allData.onchainHistory.assets[asset.cgId] ? allData.onchainHistory.assets[asset.cgId].snapshots : [];
      const lastSnapshotTvl = assetSnapshots.length ? assetSnapshots[assetSnapshots.length - 1].tvl_usd : null;
      const tvlUsd = onchainLive && onchainLive.tvl ? onchainLive.tvl.valueUsd : lastSnapshotTvl;
      const supplyEntry = typeof latestFavorisSupply !== "undefined" ? latestFavorisSupply[asset.cgId] : null;
      const technical = typeof technicalViewFor === "function" ? technicalViewFor(asset.ticker, allData.technicalFavoris, allData.cmcFavoris) : null;
      const breakdown = computeVerdictBreakdown({ verdict: fullVerdict, thesisEntry, marketCapUsd, tvlUsd, supplyEntry, technical });
      breakdownHtml = renderVerdictBreakdown(breakdown);
    } catch (err) {
      console.error("Erreur décomposition du verdict:", err);
    }
  }

  // Le reste (avis, horizons, contexte favori) est déjà en mémoire (aucun fetch requis) :
  // s'affiche toujours, meme si la section technique ci-dessus a échoué.
  // Ordre voulu par la demande utilisateur (section 3) : Marché → On-chain → Fondamentaux →
  // Interprétation/Verdict. "Contexte élargi" (thèse long terme, fondamentaux) passe donc AVANT
  // "Mon avis" — inversé par rapport à l'ordre historique, qui plaçait le verdict avant les
  // fondamentaux qui le motivent.
  // skipOpinionBlock (posé par renderJournalPage, app.js) : une .journal-entry affiche déjà son
  // raisonnement complet ET son badge de verdict en permanence, avant même d'être dépliée (voir
  // le commentaire au-dessus de attachDetailToggle dans ce fichier) — répéter "Mon avis" ici
  // dupliquerait mot pour mot un texte déjà visible, trouvé en ouvrant réellement une fiche
  // Journal dans un navigateur (pas détecté par les tests jsdom, qui n'exercent jamais les deux
  // rendus l'un après l'autre). Favoris/Opportunités/Portefeuille n'affichent rien de tel avant
  // dépliage, donc gardent "Mon avis" normalement.
  panelEl.innerHTML = `
    ${technicalHtml}
    ${renderDailyTechnicalSection(asset.ticker)}
    ${onchainHtml}
    ${renderFavorisContextSection(asset.ticker)}
    ${asset.skipOpinionBlock ? "" : `<div class="detail-opinion">
      <strong>Mon avis</strong>
      ${asset.reasoning ? renderReasoningFor(asset.cgId, asset.reasoning) : renderClampableText(asset.reason || "Analyse pas encore disponible pour cet actif — en attente du prochain cycle.")}
      ${asset.verdict ? `<p class="hint">Verdict actuel : <span class="badge badge-${asset.verdict.toLowerCase()}">${asset.verdict}</span> — vérifié automatiquement à son échéance, jamais avant.</p>` : ""}
    </div>`}
    ${breakdownHtml}
    ${asset.horizons ? renderOpportunityHorizonsSection(asset.horizons) : ""}`;
  wireClampToggles(panelEl);
  if (typeof wireOnchainSection === "function") {
    wireOnchainSection(panelEl.querySelector(".detail-onchain"), asset.cgId, typeof latestOnchainHistory !== "undefined" ? latestOnchainHistory : null);
  }

  if (technicalOk && chartId) mountTradingViewChart(chartId, asset.tvSymbol);
  return technicalOk;
}

function attachDetailToggle(cardEl, panelId, baseAsset) {
  let loaded = false;
  cardEl.setAttribute("tabindex", "0");
  cardEl.setAttribute("role", "button");
  cardEl.setAttribute("aria-expanded", "false");

  function toggle(e) {
    if (e.target.closest("a")) return;
    const panel = document.getElementById(panelId);
    if (!panel) return;
    const isOpen = panel.classList.toggle("open");
    cardEl.classList.toggle("expanded", isOpen);
    cardEl.setAttribute("aria-expanded", String(isOpen));
    if (!isOpen) {
      // Efface la hauteur posée en ligne (voir plus bas) pour que la fermeture s'anime depuis
      // la vraie valeur courante plutôt que de rester bloquée dessus.
      panel.style.maxHeight = "";
      return;
    }
    // Jamais un plafond CSS deviné à l'avance (ex. l'ancien max-height:2400px, qui coupait
    // net un contenu réel plus long sans aucun moyen de défiler pour voir la suite — repéré le
    // 15/09 sur la fiche BTC) : toujours la vraie hauteur du contenu, posée en ligne.
    if (loaded) {
      // Contenu déjà chargé lors d'une ouverture précédente (déjà la vraie hauteur finale,
      // pas un placeholder) : pas de refetch, juste remesurer ce qui est déjà là.
      panel.style.maxHeight = panel.scrollHeight + "px";
      return;
    }
    loaded = true;
    // Relit les données réelles (verdict/raisonnement) au moment du clic, pas à l'attache
    // du gestionnaire — les verdicts arrivent souvent après le rendu initial des cartes.
    const asset = Object.assign({}, baseAsset, {
      reasoning: cardEl.dataset.reasoning || baseAsset.reasoning,
      verdict: cardEl.dataset.verdict || baseAsset.verdict,
    });
    // renderDetailPanel pose "Calcul en cours…" de façon SYNCHRONE (avant son premier await,
    // voir son tout début) : on l'appelle d'abord, puis on mesure dans la foulée (même tick)
    // pour capturer ce placeholder — pas un panneau encore vide (piège réel trouvé le 15/09 en
    // vérifiant ce correctif : mesurer avant l'appel donnait 0px, panneau invisible).
    const pending = renderDetailPanel(panel, asset);
    panel.style.maxHeight = panel.scrollHeight + "px";
    pending.then((success) => {
      // Remesure TOUJOURS, succès ou échec : même le message d'erreur (pas juste le contenu
      // réel) a une hauteur différente du placeholder mesuré plus haut — sauter la remesure en
      // cas d'échec recrée exactement le bug initial, juste déclenché par une panne réseau
      // plutôt que par un contenu long (trouvé le 15/09 via un vrai test réseau coupé).
      if (!success) loaded = false;
      if (panel.classList.contains("open")) panel.style.maxHeight = panel.scrollHeight + "px";
    });
  }

  cardEl.addEventListener("click", toggle);
  cardEl.addEventListener("keydown", (e) => {
    if (e.target.closest("a")) return;
    if (e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault();
    toggle(e);
  });
}
