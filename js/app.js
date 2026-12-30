// Orchestration : navigation par onglets, chargement des données JSON, rendu.

const TABS = ["overview", "portfolio", "favoris", "opportunities", "journal", "engine", "notifications", "assistant"];
let pricesIntervalStarted = false;
let latestFavorisContext = null;
let latestOnchainHistory = null;
let latestFavorisSupply = {};

function switchTab(tabId) {
  function applyTab() {
    TABS.forEach((id) => {
      document.getElementById(`tab-${id}`).classList.toggle("active", id === tabId);
      document.querySelector(`[data-tab="${id}"]`).classList.toggle("active", id === tabId);
    });
    if (window.notifyTabActive) notifyTabActive(tabId);
    if (tabId === "notifications" && window.clearNotifBellBadge) clearNotifBellBadge();
  }

  // Effet de découpe (View Transitions API) qui part du bouton de l'onglet de destination —
  // dégradation gratuite vers la bascule instantanée si l'API est absente ou mouvement réduit
  // demandé, même garde inline que prefersReducedMotion ailleurs dans ce fichier (pas de nouvel
  // helper partagé, aucun n'existait déjà).
  const reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!document.startViewTransition || reduceMotion) {
    applyTab();
    return;
  }

  const btn = document.querySelector(`[data-tab="${tabId}"]`);
  const rect = btn ? btn.getBoundingClientRect() : null;
  const x = rect ? rect.left + rect.width / 2 : window.innerWidth / 2;
  const y = rect ? rect.top + rect.height / 2 : window.innerHeight / 2;
  document.documentElement.style.setProperty("--vt-x", `${x}px`);
  document.documentElement.style.setProperty("--vt-y", `${y}px`);
  document.startViewTransition(applyTab);
}

async function loadJson(url) {
  try {
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) throw new Error(`${url} ${res.status}`);
    return await res.json();
  } catch (err) {
    console.error("Chargement impossible :", url, err);
    return null;
  }
}

// Grille dense (esprit Coin360 : l'essentiel, peu de défilement) — nom/secteur complets
// disponibles au survol (title) et dans la fiche détaillée au clic, pas sur la tuile elle-même
// pour rester épuré. Classe .favori-tile volontairement DISTINCTE de .favori-card (toujours
// utilisée telle quelle par search.js pour un résultat de recherche isolé, hors grille) — pas
// de dépendance partagée entre les deux, un changement ici ne peut pas casser l'autre.
function renderFavorisGrid() {
  const grid = document.getElementById("favoris-grid");
  grid.innerHTML = FAVORIS.map(
    (f) => `
    <div class="favori-tile clickable" data-detail-target="detail-fav-${f.ticker}" style="--sector-color:${SECTOR_COLORS[f.cgId] || "var(--border)"}" title="${escapeHtml(f.name)} — ${escapeHtml(SECTORS[f.cgId] || "")}">
      <div class="favori-tile-head">
        <span class="favori-tile-tick">${f.ticker}</span>
        <span class="favori-tile-badge" id="verdict-${f.ticker}"></span>
      </div>
      <div class="favori-tile-price skeleton" id="price-${f.ticker}">0 000 €</div>
      <div class="favori-tile-change chip skeleton" id="change-${f.ticker}">▲ 0,00 %</div>
      <div class="expand-hint">Détail <span class="chevron">▾</span></div>
      <div class="detail-panel" id="detail-fav-${f.ticker}"></div>
    </div>`
  ).join("");

  // Graphique TradingView chargé au tap (dans le panneau de détail), plus au chargement de
  // la page : 15 widgets simultanés étaient la principale cause du défilement lourd de cet
  // onglet — voir renderDetailPanel (detail.js) pour le montage effectif.
  document.querySelectorAll("#favoris-grid .favori-tile.clickable").forEach((cardEl, i) => {
    const f = FAVORIS[i];
    attachDetailToggle(cardEl, `detail-fav-${f.ticker}`, {
      cgId: f.cgId,
      tvSymbol: f.tvSymbol,
      ticker: f.ticker,
      athChangePct: null,
      reasoning: null,
      showChart: true,
    });
  });
}

function updateFavorisVerdicts(verdicts) {
  FAVORIS.forEach((f) => {
    const chipEl = document.getElementById(`verdict-${f.ticker}`);
    if (!chipEl) return;
    const latest = (verdicts || [])
      .filter((v) => v.asset === f.cgId)
      .sort((a, b) => new Date(b.issued_at) - new Date(a.issued_at))[0];
    if (!latest) return;
    chipEl.innerHTML = `<span class="badge badge-${latest.verdict.toLowerCase()}">${latest.verdict}</span>`;
    const cardEl = chipEl.closest(".favori-tile");
    if (cardEl) {
      cardEl.dataset.reasoning = latest.reasoning;
      cardEl.dataset.verdict = latest.verdict;
    }
  });
}

// Résumé "Achat/Vente/Attente/pas encore" sur les 15 favoris — absent jusqu'ici (l'Accueil
// montre un total global de verdicts émis, jamais cette répartition propre aux favoris). Même
// calcul "dernier verdict par actif" que updateFavorisVerdicts juste au-dessus (une seule
// source de vérité), pour ne jamais afficher un chiffre qui contredirait les badges déjà
// visibles sur les tuiles.
// Honnêteté d'affichage : ces verdicts sont un repère de TIMING à court terme, pas une consigne. On affiche leur
// exactitude mesurée (même calcul en direct que l'onglet Moteur) et on renvoie vers la stratégie long terme.
function favorisCaveat(verdicts) {
  const resolved = (verdicts || []).filter((v) => v.status === "resolved");
  const st = typeof computeEngineStats === "function" && resolved.length ? computeEngineStats(resolved) : null;
  const acc = st && Number.isFinite(st.accuracyPct) ? ` Exactitude mesurée : ${st.accuracyPct.toFixed(0)} % sur ${st.total} verdicts vérifiés.` : "";
  return `Repères de timing, pas des ordres.${acc} Pour décider : Stratégie long terme (Portefeuille).`;
}

function renderFavorisSummary(verdicts) {
  const el = document.getElementById("favoris-summary");
  if (!el) return;
  const counts = { ACHAT: 0, VENTE: 0, ATTENTE: 0 };
  let unanalyzed = 0;
  FAVORIS.forEach((f) => {
    const latest = (verdicts || [])
      .filter((v) => v.asset === f.cgId)
      .sort((a, b) => new Date(b.issued_at) - new Date(a.issued_at))[0];
    if (!latest || !(latest.verdict in counts)) {
      unanalyzed += 1;
      return;
    }
    counts[latest.verdict] += 1;
  });
  const uniform = FAVORIS.length > 1 && [counts.ACHAT, counts.VENTE, counts.ATTENTE].some((c) => c === FAVORIS.length - unanalyzed && c > 1);
  el.innerHTML = `
    ${vizSplitBar([{ label: "Achat", value: counts.ACHAT, color: VIZ_COLORS.ACHAT }, { label: "Vente", value: counts.VENTE, color: VIZ_COLORS.VENTE }, { label: "Attente", value: counts.ATTENTE, color: VIZ_COLORS.ATTENTE }, { label: "Pas encore analysé", value: unanalyzed, color: VIZ_COLORS.AUTRE }], { aria: "Répartition des verdicts des favoris" })}
    <p class="muted verdict-caveat">${uniform ? `<strong>Tous les favoris ont le même verdict : c'est le régime de marché, pas un tri entre projets.</strong> ` : ""}${favorisCaveat(verdicts)}</p>`;
}

const HEAT_TIER_CLASSES = ["heat-pos-1", "heat-pos-2", "heat-pos-3", "heat-neg-1", "heat-neg-2", "heat-neg-3"];

// Fond légèrement teinté vert/rouge selon l'intensité de la variation 24h (esprit Coin360 :
// la couleur porte l'essentiel de l'information avant même de lire le chiffre). Paliers basés
// sur THRESHOLDS.directionalMovePct (config.js) — le même seuil "mouvement significatif" que
// le reste du site, pas un nombre réinventé ici.
function applyHeatTint(tileEl, changePct) {
  if (!tileEl) return;
  tileEl.classList.remove(...HEAT_TIER_CLASSES);
  const half = THRESHOLDS.directionalMovePct / 2;
  const mag = Math.abs(changePct);
  const tier = mag >= THRESHOLDS.directionalMovePct ? 3 : mag >= half ? 2 : 1;
  tileEl.classList.add(changePct >= 0 ? `heat-pos-${tier}` : `heat-neg-${tier}`);
}

// Flash bref vert/rouge sur le prix qui vient de bouger — reflow forcé (offsetWidth) pour que
// l'animation puisse rejouer sur des tics consécutifs, pas seulement le premier (sans ça,
// réappliquer la même classe sans reflow ne relance pas une animation CSS déjà terminée).
function flashPriceUpdate(el, direction) {
  if (!el) return;
  if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  el.classList.remove("price-flash-up", "price-flash-down");
  void el.offsetWidth;
  el.classList.add(direction === "up" ? "price-flash-up" : "price-flash-down");
}

async function refreshPrices() {
  try {
    const prices = await fetchFavorisPrices();
    const previousPrices = latestFavorisPrices;
    latestFavorisPrices = prices;
    FAVORIS.forEach((f) => {
      const p = prices[f.cgId];
      const priceEl = document.getElementById(`price-${f.ticker}`);
      const changeEl = document.getElementById(`change-${f.ticker}`);
      if (!p || !priceEl || !changeEl) return;
      const previous = previousPrices[f.cgId];
      priceEl.textContent = formatPrice(p.eur, "EUR");
      priceEl.classList.remove("skeleton");
      const change = p.eur_24h_change;
      changeEl.textContent = formatChangePct(change);
      changeEl.className = "chip skeleton-off " + (change >= 0 ? "positive" : "negative");
      changeEl.classList.remove("skeleton");
      applyHeatTint(changeEl.closest(".favori-tile"), change);
      // Jamais au tout premier affichage (previous absent) : le passage hors-skeleton suffit
      // déjà comme repère visuel, un flash n'aurait rien de "ça vient de changer" à montrer.
      if (previous && previous.eur !== undefined && previous.eur !== p.eur) {
        flashPriceUpdate(priceEl, p.eur > previous.eur ? "up" : "down");
      }
    });
    // Recalcule valeur/P&L de l'onglet Portefeuille sur ce même tick de prix (60s) — sans
    // argument : réutilise les positions/verdicts déjà chargés par le dernier loadAllData(),
    // voir portfolio.js.
    if (window.renderPortfolio) renderPortfolio();
    renderMarketPulse();
    document.getElementById("last-price-update").textContent =
      "Prix à l'instant : " + new Date().toLocaleTimeString("fr-FR");
  } catch (err) {
    console.error("Erreur de rafraîchissement des prix :", err);
    document.getElementById("last-price-update").textContent =
      "Prix indisponibles — nouvel essai bientôt";
  }
}

let latestOpportunityTickers = [];

function renderOpportunities(data) {
  const items = (data && data.opportunities) || [];
  latestOpportunityTickers = items.map((o) => o.ticker).filter(Boolean);
  renderOpportunityTiles("opportunities-body", items);
  renderOpportunitiesSummary("opportunities-summary", items);
  // Tuile compacte (même patron que l'onglet Opportunités), pas la carte lourde .opp-card :
  // changement du 10/09/2026, voir renderOpportunityTiles (cards.js) pour le pourquoi.
  renderOpportunityTiles("accueil-highlights", items, 3);
  if (constellationControllers.opportunities) constellationControllers.opportunities.refresh();
}

// « 2026-10-10T16:20:00Z » -> « 10/10/2026 18:20 » (heure locale du lecteur) ; texte brut si illisible.
function formatIssuedAt(iso) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? String(iso || "") : d.toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

const JOURNAL_PAGE_SIZE = 15;
let journalSorted = [];
let journalShown = JOURNAL_PAGE_SIZE;

function renderJournal(verdicts) {
  const el = document.getElementById("journal-body");
  if (verdicts.length === 0) {
    el.innerHTML = `<p class="empty-state">Aucun verdict émis pour l'instant. Dès que la routine programmée sera active, chaque verdict apparaîtra ici et y restera de façon permanente.</p>`;
    return;
  }
  // Historique permanent : meme logique de pagination que les Alertes, avant que ca devienne
  // un probleme (croissance plus lente ici, mais le meme motif finirait par se reproduire).
  journalSorted = verdicts.slice().reverse();
  journalShown = JOURNAL_PAGE_SIZE;
  renderJournalPage();
}

function renderJournalPage() {
  const el = document.getElementById("journal-body");
  const visible = journalSorted.slice(0, journalShown);
  const remaining = journalSorted.length - visible.length;
  // Résumé du dernier cycle en tête : quand tous les verdicts se ressemblent, la morale tient en une ligne
  // (le détail reste dans les cartes dessous).
  const lastDay = journalSorted.length ? String(journalSorted[0].issued_at || "").slice(0, 10) : "";
  const lastCycle = journalSorted.filter((v) => String(v.issued_at || "").slice(0, 10) === lastDay);
  const journalStrip = vizDayStrip(vizGroupByDay(journalSorted.map((v) => ({ date: v.issued_at, key: v.verdict })), [{ id: "VENTE", color: VIZ_COLORS.VENTE }, { id: "ACHAT", color: VIZ_COLORS.ACHAT }, { id: "ATTENTE", color: VIZ_COLORS.ATTENTE }], 21), { aria: "Verdicts émis par jour", caption: "Verdicts émis par jour (rouge = vente, vert = achat, orange = attente)." });
  const byVerdict = lastCycle.reduce((a, v) => ((a[v.verdict] = (a[v.verdict] || 0) + 1), a), {});
  const kinds = Object.keys(byVerdict);
  const journalSummary = lastCycle.length > 2
    ? `<p class="journal-summary"><strong>Dernier cycle (${escapeHtml(lastDay.slice(8, 10) + "/" + lastDay.slice(5, 7))}) : ${kinds.map((k) => `${byVerdict[k]} ${escapeHtml(k)}`).join(", ")}.</strong>${kinds.length === 1 ? " Même verdict partout : c'est le régime de marché, pas un tri entre projets." : ""}</p>`
    : "";
  el.innerHTML =
    journalStrip +
    journalSummary +
    visible
      .map(
        (v, i) => `
      <div class="journal-entry clickable verdict-${(v.verdict || "").toLowerCase()}" data-detail-target="detail-journal-${v.id || i}" data-cgid="${v.asset}">
        <div class="log-header">
          <span><strong>${v.ticker || v.asset}</strong> · ${escapeHtml(formatIssuedAt(v.issued_at))}</span>
          <span class="badge badge-${(v.verdict || "").toLowerCase()}">${v.verdict}</span>
        </div>
        ${renderVerdictText(v)}
        <p class="hint">Confiance ${v.confidence_pct ?? "—"} % · horizon ${v.horizon_days} j · statut ${v.status}</p>
        ${v.status === "pending" ? renderProvisionalBadge(v) : ""}
        <div class="expand-hint">Voir l'analyse détaillée <span class="chevron">▾</span></div>
        <div class="detail-panel" id="detail-journal-${v.id || i}"></div>
      </div>`
      )
      .join("") +
    (remaining > 0
      ? `<div class="expand-hint clickable" id="journal-load-more">Voir ${Math.min(remaining, JOURNAL_PAGE_SIZE)} verdict(s) de plus (${remaining} restant${remaining > 1 ? "s" : ""}) <span class="chevron">▾</span></div>`
      : "");

  wireClampToggles(el);
  const byPanelId = {};
  visible.forEach((v, i) => (byPanelId[`detail-journal-${v.id || i}`] = v));
  el.querySelectorAll(".journal-entry.clickable").forEach((entryEl) => {
    const panelId = entryEl.dataset.detailTarget;
    const cgId = entryEl.dataset.cgid;
    const v = byPanelId[panelId];
    const fav = FAVORIS.find((f) => f.cgId === cgId);
    attachDetailToggle(entryEl, panelId, {
      cgId,
      tvSymbol: fav ? fav.tvSymbol : null,
      athChangePct: null,
      reasoning: v ? v.reasoning : null,
      verdict: v ? v.verdict : null,
      // Cette carte affiche déjà son raisonnement + son badge de verdict avant même d'être
      // dépliée (voir plus haut) — "Mon avis" y répéterait la même phrase (voir le commentaire
      // sur skipOpinionBlock dans detail.js).
      skipOpinionBlock: true,
    });
  });

  const loadMoreBtn = document.getElementById("journal-load-more");
  if (loadMoreBtn) {
    makeKeyboardClickable(loadMoreBtn);
    loadMoreBtn.addEventListener("click", () => {
      journalShown += JOURNAL_PAGE_SIZE;
      renderJournalPage();
    });
  }
}

const ALERT_TYPE_LABELS = {
  seuil_technique: "Seuil technique",
  signal_technique: "Signal technique",
  actualite_macro: "Actu macro",
  rapport_equipe: "Équipe",
  mouvement_jour: "Mouvement 24 h",
  fed_communique: "Fed",
  geopolitique: "Géopolitique",
  actualite_favori: "Actu favori",
  actualite_generale: "Actu crypto",
  avis_du_jour: "Avis du jour",
  opportunite: "Opportunité",
  signal_precoce: "Signal précoce",
  regime_change_impact: "Changement de régime",
};

// Sentiment (positif/négatif/neutre) : déjà calculé par la routine sur une partie des alertes
// (voir data/alerts.json) mais jamais affiché jusqu'ici — chaque alerte montrait le même badge
// ambre générique quel que soit son sens. Badge dédié, coloré comme un verdict (vert/rouge),
// pour qu'une actualité franchement bullish ou bearish saute aux yeux au lieu de se fondre
// parmi les alertes purement factuelles. Normalise la casse/les accents (comme
// normalizeRecommendation dans portfolio.js) : la valeur vient d'un modèle via une routine,
// jamais garantie caractère pour caractère.
const SENTIMENT_BADGES = {
  positif: { cls: "badge-achat", text: "▲ Haussier" },
  negatif: { cls: "badge-vente", text: "▼ Baissier" },
  neutre: { cls: "badge-neutral", text: "Neutre" },
};
// Date courte lisible (« 27/12 02:47 ») à la place de l'horodatage ISO brut.
function fmtShortDate(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso || "");
  const p = (n) => String(n).padStart(2, "0");
  return `${p(d.getDate())}/${p(d.getMonth() + 1)} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
function sentimentBadgeHtml(sentiment) {
  if (!sentiment) return "";
  const key = sentiment.trim().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
  const b = SENTIMENT_BADGES[key];
  return b ? `<span class="badge ${b.cls}">${b.text}</span>` : "";
}

// Avis du jour : la synthèse la plus récente (type "avis_du_jour", data/alerts.json, écrite au
// plus une fois par jour par la routine — voir son prompt) mise en avant tout en haut de
// l'Accueil, plutôt que noyée dans la liste complète de l'onglet Alertes. Même contenu que la
// notification push reçue au même moment (le Worker Cloudflare pousse déjà toute nouvelle
// entrée d'alerts.json sans filtrer par type, voir cloudflare-worker/worker.js) : ce bloc est
// simplement la version "je suis déjà dans l'app" de la même information.
function renderClimate(gauges, portfolioHistory) {
  const el = document.getElementById("viz-climate");
  if (!el) return;
  const fg = gauges && gauges.fear_greed;
  const dom = gauges && gauges.btc_dominance;
  const parts = [];
  if (fg && Number.isFinite(fg.value)) parts.push(`<div class="viz-climate-item"><div class="viz-climate-head"><span>Peur / cupidité</span><b>${fg.value}</b></div>${vizGauge(fg.value, "Indice peur et cupidité")}</div>`);
  if (dom && Number.isFinite(dom.pct)) parts.push(`<div class="viz-climate-item"><div class="viz-climate-head"><span>Poids du Bitcoin dans le marché</span><b>${String(dom.pct).replace(".", ",")} %</b></div>${vizSplitBar([{ label: "Bitcoin", value: dom.pct, color: "var(--c-opportunities)" }, { label: "Autres", value: 100 - dom.pct, color: "var(--bg-elevated)" }], { aria: "Dominance du Bitcoin" })}</div>`);
  const snaps = ((portfolioHistory && portfolioHistory.snapshots) || []).filter((x) => Number.isFinite(x.total_value_eur)).slice(-30);
  if (snaps.length >= 2) {
    const first = snaps[0].total_value_eur, last = snaps[snaps.length - 1].total_value_eur;
    const chg = first ? ((last - first) / first) * 100 : 0;
    const eur = Math.round(last).toLocaleString("fr-FR");
    parts.push(`<div class="viz-climate-item"><div class="viz-climate-head"><span>Mon portefeuille · ${snaps.length} jours</span><b>${eur} € <small>${chg >= 0 ? "▲" : "▼"} ${String(chg.toFixed(1)).replace(".", ",").replace("-", "")} %</small></b></div>${vizSparkline(snaps.map((x) => x.total_value_eur), { aria: "Valeur du portefeuille" })}</div>`);
  }
  el.innerHTML = parts.length ? `<div class="card viz-climate">${parts.join("")}</div>` : "";
}

function renderAvisDuJour(alerts) {
  const el = document.getElementById("avis-du-jour");
  if (!el) return;
  const avisEntries = (alerts || []).filter((a) => a.type === "avis_du_jour");
  if (avisEntries.length === 0) {
    el.innerHTML = "";
    return;
  }
  const latest = avisEntries.slice().sort((a, b) => new Date(b.triggered_at) - new Date(a.triggered_at))[0];
  const ageMs = Date.now() - new Date(latest.triggered_at).getTime();
  // >30h plutôt que >24h : marge pour un cycle qui écrit un peu tard dans la journée sans
  // déclencher un avertissement "pas d'aujourd'hui" trompeur pour un avis en réalité tout frais.
  // Au-delà de 3 jours, le dire franchement : l'avis du 14/09 est resté affiché 3 semaines en tête
  // de l'Accueil avec la seule mention "plus d'un jour" (le digest a repris son écriture le 05/10/2026).
  const ageDays = Math.floor(ageMs / 86400000);
  const staleHint =
    ageDays >= 3
      ? ` — pas renouvelé depuis ${ageDays} jours : contexte passé, pas l'avis d'aujourd'hui`
      : ageMs > 30 * 3600 * 1000
        ? ` — dernière mise à jour il y a plus d'un jour, pas forcément celui d'aujourd'hui`
        : "";
  // <div>, pas <p>, pour .avis-du-jour-text : renderClampableText produit déjà son propre <p>
  // (+ un <span> "Lire plus" quand le texte dépasse CLAMP_TEXT_THRESHOLD) — un <p> imbriqué dans
  // un <p> serait invalide. Le sélecteur ".avis-du-jour-text mark.hl-stat" (voir tests) matche
  // toujours : combinateur descendant, peu importe le niveau d'imbrication exact.
  el.innerHTML = `
    <div class="hero-card avis-du-jour-card">
      <div class="avis-du-jour-head"><span class="hint">Avis du jour</span>${sentimentBadgeHtml(latest.sentiment)}</div>
      <div class="avis-du-jour-text"><p>${highlightKeyInfo(latest.message || "").split("\n").filter((l) => l.trim()).map((l, i) => `<span class="${i === 0 ? "avis-lead" : "avis-line"}">${l}</span>`).join("")}</p></div>
      <div class="hint">${new Date(latest.triggered_at).toLocaleString("fr-FR")}${staleHint}</div>
    </div>`;
}

const NOTIFICATIONS_PAGE_SIZE = 15;
let notificationsSorted = [];
let notificationsShown = NOTIFICATIONS_PAGE_SIZE;

function renderNotifications(alerts) {
  const el = document.getElementById("notifications-body");
  if (!alerts || alerts.length === 0) {
    el.innerHTML = `<p class="empty-state">Aucune alerte active. La routine (toutes les 2h) déclenchera une notification ici pour un seuil technique franchi, une actualité macro ou sur un favori jugée significative, ou une opportunité forte — avec le signal et le pourquoi.</p>`;
    return;
  }
  // Historique permanent (jamais purge) : peut grossir indefiniment, d'ou la pagination
  // plutot qu'un rendu integral qui rendrait l'onglet ingerable au scroll a terme.
  notificationsSorted = alerts.slice().reverse();
  notificationsShown = NOTIFICATIONS_PAGE_SIZE;
  renderNotificationsPage();
}

function renderNotificationsPage() {
  const el = document.getElementById("notifications-body");
  const visible = notificationsSorted.slice(0, notificationsShown);
  const remaining = notificationsSorted.length - visible.length;
  const alertStrip = vizDayStrip(vizGroupByDay(notificationsSorted.map((a) => ({ date: a.triggered_at, key: "n" })), [{ id: "n", color: VIZ_COLORS.NEUTRE }], 21), { aria: "Alertes par jour", caption: "Alertes reçues par jour." });
  el.innerHTML =
    alertStrip +
    visible
      .map((a) => {
        // Croise le mouvement de prix avec la thèse hebdo déjà connue (allocation.js,
        // section 16B de la demande utilisateur) — null la plupart du temps (mouvement aligné
        // avec la thèse, ou pas de thèse sur cet actif), auquel cas rien n'est ajouté.
        const contextNote = typeof contextualizeAlert === "function" ? contextualizeAlert(a) : null;
        return `
      <div class="alert-entry type-${a.type || ""}">
        <div class="log-header">
          <span><strong>${a.ticker_ou_theme || a.ticker || ""}</strong> · ${fmtShortDate(a.triggered_at)}</span>
          <span class="alert-badges">${a.type === "rapport_equipe" ? "" : sentimentBadgeHtml(a.sentiment)}<span class="badge badge-warning">${ALERT_TYPE_LABELS[a.type] || a.type}</span></span>
        </div>
        ${renderClampableText(a.message)}
        ${a.source ? `<p class="hint">Source : ${escapeHtml(a.source)}</p>` : ""}
        ${contextNote ? `<p class="hint alert-context-note">${highlightKeyInfo(contextNote)}</p>` : ""}
      </div>`;
      })
      .join("") +
    (remaining > 0
      ? `<div class="expand-hint clickable" id="notifications-load-more">Voir ${Math.min(remaining, NOTIFICATIONS_PAGE_SIZE)} alerte(s) de plus (${remaining} restante${remaining > 1 ? "s" : ""}) <span class="chevron">▾</span></div>`
      : `<p class="hint" style="text-align:center; margin-top:12px;">${notificationsSorted.length} alerte(s) au total, historique permanent.</p>`);

  wireClampToggles(el);
  const loadMoreBtn = document.getElementById("notifications-load-more");
  if (loadMoreBtn) {
    makeKeyboardClickable(loadMoreBtn);
    loadMoreBtn.addEventListener("click", () => {
      notificationsShown += NOTIFICATIONS_PAGE_SIZE;
      renderNotificationsPage();
    });
  }
}

const REGIME_LABELS = { "risk-on": "Appétit pour le risque", "neutre": "Neutre", "risk-off": "Aversion au risque" };

// Au-delà, le régime (jugement du cycle-2h) est affiché comme daté, pas comme actuel : il était
// resté figé au 14/09/2026 pendant 3 semaines sans que le site le dise.
const MACRO_REGIME_STALE_DAYS = 3;

// Vue unique du contexte macro, partagée par le bandeau et l'Assistant. Régime = engine-history
// (jugement du cycle-2h, daté). Peur/cupidité et dominance BTC = data/market-gauges.json (mesures
// brutes 4×/jour, GitHub Action) si disponibles, sinon les valeurs du régime avec SA date.
function macroView(engineHistory, gauges) {
  const r = engineHistory && engineHistory.macro_regime;
  if (!r || !r.regime) return null;
  const regimeAt = r.last_computed_at || null;
  const ageDays = regimeAt ? (Date.now() - new Date(regimeAt).getTime()) / 86400000 : null;
  const fgLive = gauges && gauges.fear_greed && typeof gauges.fear_greed.value === "number" ? gauges.fear_greed : null;
  const domLive = gauges && gauges.btc_dominance && typeof gauges.btc_dominance.pct === "number" ? gauges.btc_dominance : null;
  return {
    regime: r.regime,
    regimeAt,
    stale: ageDays !== null && ageDays > MACRO_REGIME_STALE_DAYS,
    note: r.note || "",
    resume: r.resume || "",
    fearGreed: fgLive ? fgLive.value : r.fear_greed_value ?? null,
    fearGreedAt: fgLive ? fgLive.as_of || gauges.updated_at : regimeAt,
    dominance: domLive ? domLive.pct : r.btc_dominance_pct ?? null,
    dominanceAt: domLive ? domLive.as_of || gauges.updated_at : regimeAt,
  };
}

function shortDate(iso) {
  return iso ? new Date(iso).toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit" }) : "";
}

function renderMacroRegime(engineHistory, gauges) {
  const el = document.getElementById("macro-regime-banner");
  if (!el) return;
  const m = macroView(engineHistory, gauges);
  if (!m) {
    el.innerHTML = `<p class="empty-state">Régime de marché pas encore classifié — calculé au premier cycle profond (Fear &amp; Greed + dominance BTC).</p>`;
    return;
  }
  const cls = m.stale ? "" : m.regime === "risk-on" ? "positive" : m.regime === "risk-off" ? "negative" : "";
  const dated = (iso) => (iso ? ` · ${escapeHtml(shortDate(iso))}` : "");
  const noteHtml = m.stale
    ? `<div class="hint macro-regime-note" style="margin-top:10px;">Régime évalué pour la dernière fois le ${escapeHtml(shortDate(m.regimeAt))} et pas réévalué depuis — à lire comme un contexte passé, pas comme l'état actuel du marché. Les deux jauges, elles, sont relevées automatiquement.</div>`
    : m.note
      ? `<div class="hint macro-regime-note" style="margin-top:10px;">${renderSummaryFirst(m.resume, m.note)}</div>`
      : "";
  el.innerHTML = `
    <div class="hero-card">
      <div class="hint">Régime de marché${m.regimeAt ? ` (évalué le ${escapeHtml(shortDate(m.regimeAt))})` : " actuel"}${glossaryTipHtml("Régime de marché")}</div>
      <div class="hero-stats">
        <div><div class="hero-stat-value ${cls}">${REGIME_LABELS[m.regime] || escapeHtml(m.regime)}</div><div class="hero-stat-label">Contexte macro</div></div>
        <div><div class="hero-stat-value">${m.fearGreed ?? "—"}</div><div class="hero-stat-label">Fear &amp; Greed${dated(m.fearGreedAt)}${glossaryTipHtml("Indice de peur et de cupidité")}</div></div>
        <div><div class="hero-stat-value">${m.dominance !== null && m.dominance !== undefined ? m.dominance.toFixed(1) + " %" : "—"}</div><div class="hero-stat-label">Dominance BTC${dated(m.dominanceAt)}${glossaryTipHtml("Dominance BTC")}</div></div>
      </div>
      ${noteHtml}
    </div>`;
  wireClampToggles(el);
}

// Repérage de mots-clés associés à une actualité potentiellement majeure (réglementation,
// sécurité, macro/Fed, déblocages de jetons, mouvements de prix extrêmes...) — classification
// MÉCANIQUE sur le texte réel du titre déjà collecté, jamais une évaluation de sens
// (bullish/bearish) : un même mot ("hawkish", "crackdown") peut jouer différemment selon le
// contexte complet de l'article, que seule la routine (qui lit au-delà du titre) peut vraiment
// juger — voir le champ sentiment sur data/alerts.json pour ça. Sert seulement à faire
// ressortir visuellement un titre qui mérite un coup d'œil plutôt que de laisser tout se noyer
// dans la liste, demandé explicitement par l'utilisateur ("si il y'a une grosse annonce...").
const NEWS_IMPORTANCE_KEYWORDS = [
  "sec ", "lawsuit", " ban", "banned", "crackdown", "sanction", "indict", "settlement",
  "approv", "reject", "etf ", "inflow", "outflow",
  "hack", "exploit", "breach", "stolen", "drained",
  "unlock", "airdrop", "halving",
  "fed ", "fomc", "hawkish", "dovish", "rate cut", "rate hike", "interest rate",
  "record high", "record low", "all-time high", "all-time low", " crash", "plunge", "surge",
  "bankrupt", "insolven", "delist", "acquisition", "acquire",
];
function isNewsImportant(title) {
  const t = ` ${(title || "").toLowerCase()} `;
  return NEWS_IMPORTANCE_KEYWORDS.some((kw) => t.includes(kw));
}

// Âge lisible d'un horodatage ISO : « il y a 3 h », « il y a 2 j » — null si absent/illisible.
function ageLabel(iso, now = Date.now()) {
  const t = Date.parse(iso || "");
  if (!Number.isFinite(t)) return null;
  const hours = Math.max(0, (now - t) / 3600000);
  if (hours < 1) return "il y a moins d'1 h";
  if (hours < 48) return `il y a ${Math.floor(hours)} h`;
  return `il y a ${Math.floor(hours / 24)} j`;
}

const NEWS_FEED_SHOWN = 10;
// Catégories d'événements de tout le marché (scripts/news-feed.mjs, MARKET_EVENTS).
const MARKET_EVENT_LABELS = { securite: "Sécurité", plateforme: "Plateforme", stablecoin: "Stablecoin", regulation: "Régulation", macro: "Macro", marche: "Marché", geopolitique: "Géopolitique" };
// Un incident de sécurité (piratage de plateforme…) reste épinglé en tête 48 h.
const MARKET_EVENT_PINNED_HOURS = 48;
// Au plus 4 titres sur le seul bitcoin/ether parmi ceux affichés : ils sont de loin les plus
// couverts et masqueraient sinon tous les autres favoris (constaté au 1er relevé, 12/10/2026).
const NEWS_FEED_MAJORS_SHOWN = 4;
function recentSecurityEvents(items, now = Date.now()) {
  return (items || []).filter((n) => n && n.event === "securite" && now - Date.parse(n.published_at) <= MARKET_EVENT_PINNED_HOURS * 3600000 && safeUrl(n.url));
}

function pickFeedItems(items, now = Date.now()) {
  const pinned = recentSecurityEvents(items, now).slice(0, 3);
  let majors = 0;
  const rest = items.filter((n) => {
    if (pinned.includes(n)) return false;
    const majorsOnly = !n.event && (n.tickers || []).every((t) => t === "BTC" || t === "ETH");
    if (majorsOnly && majors >= NEWS_FEED_MAJORS_SHOWN) return false;
    if (majorsOnly) majors++;
    return true;
  });
  return [...pinned, ...rest].slice(0, NEWS_FEED_SHOWN);
}
// Fil des médias (data/news-feed.json, robot price-alerts 4×/jour, aucun quota) : titres RÉELS
// publiés par les médias crypto francophones et citant un favori, datés et sourcés, le plus
// récent en premier (déjà trié par le robot). Rien n'est résumé : titre tel que publié.
// Ajouté le 12/10/2026 : la sélection du cycle (news.json) n'avait rien ajouté depuis le 05/10.
function renderNewsFeedBlock(feedData) {
  const items = ((feedData && feedData.items) || []).filter((n) => n && n.title && safeUrl(n.url));
  if (items.length === 0) return "";
  const updated = ageLabel(feedData.updated_at);
  const heading = `<p class="news-feed-heading">Fil des médias — titres publiés sur tes favoris et sur le marché${updated ? ` (relevé ${updated})` : ""}</p>`;
  const rows = pickFeedItems(items)
    .map((n) => {
      const topic = (n.tickers || []).length ? n.tickers.join(", ") : MARKET_EVENT_LABELS[n.event] || "";
      const meta = [n.source, ageLabel(n.published_at), topic].filter(Boolean).join(" · ");
      const important = n.event === "securite";
      return `
      <div class="news-item news-feed-item${important ? " important" : ""}">
        ${important ? `<span class="news-important-flag">⚡ Incident de sécurité</span>` : ""}
        <a href="${escapeHtml(safeUrl(n.url))}" target="_blank" rel="noopener noreferrer"><span>${highlightKeyInfo(n.title)}</span></a>
        <span class="hint">${escapeHtml(meta)}</span>
      </div>`;
    })
    .join("");
  return heading + rows;
}

// Pouls du marché EN DIRECT (prix du navigateur, rafraîchis toutes les 60 s) : le régime de marché
// est un jugement de fond du cycle (quelques fois par jour) — il restait « Neutre » le 29/10/2026
// pendant la chute liée au piratage de Binance, sans que rien sur le site ne signale le mouvement.
// Simple mesure des variations sur 24 h, jamais un verdict ; même seuil directionnel que partout.
function computeMarketPulse(prices) {
  const changes = FAVORIS.map((f) => prices && prices[f.cgId] && prices[f.cgId].eur_24h_change).filter((v) => Number.isFinite(v));
  if (changes.length < 5) return null;
  const sorted = changes.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  const btc = prices.bitcoin && Number.isFinite(prices.bitcoin.eur_24h_change) ? prices.bitcoin.eur_24h_change : null;
  const eth = prices.ethereum && Number.isFinite(prices.ethereum.eur_24h_change) ? prices.ethereum.eur_24h_change : null;
  const t = THRESHOLDS.directionalMovePct;
  const level = (btc !== null && btc <= -t) || median <= -t ? "baisse" : (btc !== null && btc >= t) || median >= t ? "hausse" : null;
  return { btc, eth, median, down: changes.filter((c) => c < 0).length, up: changes.filter((c) => c > 0).length, total: changes.length, level };
}

const pulsePct = (v) => (Number.isFinite(v) ? `${v > 0 ? "+" : ""}${v.toLocaleString("fr-FR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} %` : "—");

const NAMED_PLATFORM = /\b(binance|coinbase|kraken|okx|bybit|bitget|upbit|bitstamp|gemini|tether|circle)\b/i;
let latestNewsFeed = null;
let latestNewsData = null;
let latestEngineHistoryForPulse = null;

function renderMarketPulse(now = Date.now()) {
  const el = document.getElementById("market-pulse");
  if (!el) return;
  const pulse = computeMarketPulse(typeof latestFavorisPrices !== "undefined" ? latestFavorisPrices : null);
  // Les titres qui nomment la plateforme touchée d'abord (« Binance confirms major hack » plutôt que
  // « Who Pays When A Crypto Exchange Gets Hacked? »), puis le plus récent ; deux au plus.
  const named = (n) => (NAMED_PLATFORM.test(n.title) ? 0 : 1);
  const events = recentSecurityEvents((latestNewsFeed && latestNewsFeed.items) || [], now)
    .map((n, i) => ({ n, i }))
    .sort((a, b) => named(a.n) - named(b.n) || a.i - b.i)
    .slice(0, 2)
    .map((x) => x.n);
  const event = events[0] || null;
  if (!(pulse && pulse.level) && !event) {
    el.innerHTML = "";
    return;
  }
  const title = pulse && pulse.level === "baisse" ? "Marché en forte baisse" : pulse && pulse.level === "hausse" ? "Marché en forte hausse" : "Événement de marché à surveiller";
  const moves = pulse
    ? `<p class="market-pulse-moves">Bitcoin ${pulsePct(pulse.btc)} · Ether ${pulsePct(pulse.eth)} sur 24 h — ${pulse.level === "hausse" ? `${pulse.up} favoris sur ${pulse.total} en hausse` : `${pulse.down} favoris sur ${pulse.total} en baisse`} (médiane ${pulsePct(pulse.median)}).</p>`
    : "";
  const eventHtml = events
    .map((e) => `<p class="market-pulse-event">⚡ <a href="${escapeHtml(safeUrl(e.url))}" target="_blank" rel="noopener noreferrer">${escapeHtml(e.title)}</a> <span class="hint">— ${escapeHtml([e.source, ageLabel(e.published_at, now)].filter(Boolean).join(", "))}</span></p>`)
    .join("");
  const r = latestEngineHistoryForPulse && latestEngineHistoryForPulse.macro_regime;
  const regimeNote = pulse && pulse.level && r && r.last_computed_at
    ? `<p class="hint">Le régime de marché (« ${escapeHtml(REGIME_LABELS[r.regime] || r.regime || "")} », évalué le ${escapeHtml(shortDate(r.last_computed_at))}) est un jugement de fond réévalué par le cycle : il ne reflète pas encore ce mouvement.</p>`
    : "";
  el.innerHTML = `<div class="market-pulse ${pulse && pulse.level === "hausse" ? "up" : "down"}" role="status">
      <strong>${title}</strong>
      ${moves}${eventHtml}${regimeNote}
    </div>`;
}

function renderNews(newsData, feedData) {
  const el = document.getElementById("news-body");
  if (!el) return;
  const items = (newsData && newsData.items) || [];
  const feedHtml = renderNewsFeedBlock(feedData);
  const curatedHeading = feedHtml ? `<p class="news-feed-heading">Sélection du cycle profond</p>` : "";
  if (items.length === 0) {
    el.innerHTML = feedHtml + curatedHeading + `<p class="empty-state">Aucune actualité récupérée pour l'instant — alimenté par la routine à chaque cycle profond.</p>`;
    return;
  }
  // items est en ajout (le plus récent en dernier, comme correction_log/alerts ailleurs sur le
  // site) — jamais le bon ordre d'affichage tel quel, sinon le plus ancien item reste en tête
  // indéfiniment. Trouvé le 09/10/2026 : un hack du 24/09 restait affiché en premier alors que
  // last_updated_at avait bien avancé au 05/10 — même idiome que renderNotifications ci-dessous.
  const ordered = items.slice().reverse();
  const updatedAt = newsData && newsData.last_updated_at;
  const ageDays = updatedAt ? Math.floor((Date.now() - new Date(updatedAt).getTime()) / 86400000) : null;
  // Même seuil que renderAvisDuJour (3 jours) : la veille ne touche items que sur une actualité
  // jugée vraiment significative, pas à chaque cycle — rester correct plusieurs jours est normal,
  // mais le dire plutôt que laisser croire que la liste vient d'être renouvelée aujourd'hui.
  const staleHint =
    ageDays !== null && ageDays >= 3
      ? `<p class="hint" style="margin-bottom:8px;">Dernière actualité réellement nouvelle ajoutée il y a ${ageDays} jours — la liste reste correcte, juste pas forcément celle d'aujourd'hui.</p>`
      : "";
  el.innerHTML =
    feedHtml +
    curatedHeading +
    staleHint +
    ordered
      .map((n) => {
        const url = safeUrl(n.url);
        const important = isNewsImportant(n.title);
        // Une « actualité » fait souvent 500+ caractères : 2 lignes + « Lire plus », le début
        // porte déjà l'essentiel (le lien reste sur le texte, le bouton est hors du lien).
        // Avec un `resume` (une phrase écrite par la routine) : lui seul dans le lien, texte complet
        // replié dessous. Sans : aperçu de 2 lignes du texte complet.
        const hasResume = typeof n.resume === "string" && n.resume.trim();
        const long = !hasResume && (n.title || "").length > CLAMP_TEXT_THRESHOLD;
        const id = long ? `clamp-text-${++clampTextUid}` : "";
        const title = hasResume ? `<span>${highlightKeyInfo(n.resume)}</span>` : `<span${long ? ` class="clamp-text clamp-2" id="${id}"` : ""}>${highlightKeyInfo(n.title)}</span>`;
        return `
      <div class="news-item${important ? " important" : ""}">
        ${important ? `<span class="news-important-flag" title="Contient un mot-clé associé à une actualité potentiellement majeure">⚡ À surveiller</span>` : ""}
        ${url ? `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${title}</a>` : title}
        ${hasResume && n.title && n.title !== n.resume ? hiddenFullText(n.title, "Lire plus") : ""}
        ${long ? `<span class="expand-hint expand-hint-inline clickable" data-clamp-target="${id}">Lire plus <span class="chevron">▾</span></span>` : ""}
        <span class="hint">${escapeHtml(n.source || "")}</span>
      </div>`;
      })
      .join("");
  wireClampToggles(el);
}

// Anime un chiffre de sa valeur affichée actuelle vers sa nouvelle valeur, plutôt qu'un
// remplacement sec — repli immédiat sur la valeur finale sans animation si requestAnimationFrame
// est absent (jsdom en test) ou si l'utilisateur préfère moins de mouvement.
function animateCountUp(el, target, duration = 700) {
  if (!el) return;
  const prefersReduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!window.requestAnimationFrame || prefersReduced) {
    el.textContent = target;
    return;
  }
  const start = parseInt(el.textContent, 10) || 0;
  if (start === target) {
    el.textContent = target;
    return;
  }
  const startTime = performance.now();
  function tick(now) {
    const progress = Math.min((now - startTime) / duration, 1);
    const eased = 1 - Math.pow(1 - progress, 3);
    el.textContent = Math.round(start + (target - start) * eased);
    if (progress < 1) requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
}

function updateHeroStats(verdicts, alerts) {
  const verdictsEl = document.getElementById("hero-verdicts");
  const alertsEl = document.getElementById("hero-alerts");
  if (verdictsEl) animateCountUp(verdictsEl, verdicts.length);
  if (alertsEl) animateCountUp(alertsEl, (alerts || []).length);
}

async function loadAllData() {
  const [verdicts, engineHistory, opportunities, alerts, news, newsFeed, controlGroup, marketContext, favorisContext, healthLog, digest, portfolio, portfolioThesis, portfolioHistory, onchainHistory, marketGauges, cryptoGlobal, cmcFavoris, technicalFavoris, engineLab, shortTerm] = await Promise.all([
    loadJson(DATA_URLS.verdicts),
    loadJson(DATA_URLS.engineHistory),
    loadJson(DATA_URLS.opportunities),
    loadJson(DATA_URLS.alerts),
    loadJson(DATA_URLS.news),
    loadJson(DATA_URLS.newsFeed),
    loadJson(DATA_URLS.controlGroup),
    loadJson(DATA_URLS.marketContext),
    loadJson(DATA_URLS.favorisContext),
    loadJson(DATA_URLS.healthLog),
    loadJson(DATA_URLS.digest),
    loadJson(DATA_URLS.portfolio),
    loadJson(DATA_URLS.portfolioThesis),
    loadJson(DATA_URLS.portfolioHistory),
    loadJson(DATA_URLS.onchainHistory),
    loadJson(DATA_URLS.marketGauges),
    loadJson(DATA_URLS.cryptoGlobal),
    loadJson(DATA_URLS.cmcFavoris),
    loadJson(DATA_URLS.technicalFavoris),
    loadJson(DATA_URLS.engineLab),
    loadJson(DATA_URLS.shortTerm),
  ]);
  latestFavorisContext = favorisContext;
  // data/onchain-history.json est neuf (voir docs/routines/favoris-quotidien-onchain-history.md) :
  // loadJson renvoie déjà null proprement si le fichier n'existe pas encore (404), mais un objet
  // sans .assets casserait quand même onchain.js plus loin — normalisé ici une seule fois.
  latestOnchainHistory = onchainHistory && onchainHistory.assets ? onchainHistory : { assets: {} };
  // Expose les données déjà chargées pour que d'autres fonctionnalités (l'Assistant) les
  // réutilisent sans refaire les mêmes fetch — toujours les données du dernier rafraîchissement.
  window.aguilaradarData = { verdicts, engineHistory, opportunities, alerts, news, newsFeed, controlGroup, marketContext, favorisContext, healthLog, digest, portfolio, portfolioThesis, portfolioHistory, onchainHistory: latestOnchainHistory, marketGauges, cryptoGlobal, cmcFavoris, technicalFavoris, engineLab, shortTerm };
  if (window.renderDigestPanel) renderDigestPanel(digest);

  renderEngineTab(verdicts || [], engineHistory, opportunities, controlGroup);
  renderOpportunities(opportunities);
  renderJournal(verdicts || []);
  renderNotifications(alerts);
  renderAvisDuJour(alerts);
  if (window.updateNotifBellFromAlerts) updateNotifBellFromAlerts(alerts);
  latestNewsFeed = newsFeed;
  latestNewsData = news;
  latestEngineHistoryForPulse = engineHistory;
  renderNews(news, newsFeed);
  renderMarketPulse();
  renderMacroRegime(engineHistory, marketGauges);
  renderMarketContext(marketContext, marketGauges, cryptoGlobal);
  // Fed + liquidité (robot Fabien) : fetch isolé, un échec ne touche pas le reste.
  loadJson(DATA_URLS.macroFed).then((m) => { if (typeof renderMacroFed === "function") renderMacroFed(m); }).catch(() => {});
  renderFavorisTechnical(technicalFavoris);
  renderTechnicalBacktest(technicalFavoris);
  renderEngineLab(engineLab);
  renderHealthStatus(healthLog, favorisContext, verdicts || []);
  renderSectorBreakdown(verdicts || []);
  renderConfidenceHistory(verdicts || []);
  renderWeeklyDigest(verdicts || [], opportunities, alerts || []);
  renderProvisionalOverview(verdicts || []);
  initDayReplay({ verdicts: verdicts || [], opportunities, alerts: alerts || [] });
  updateHeroStats(verdicts || [], alerts);
  updateFavorisVerdicts(verdicts || []);
  renderFavorisSummary(verdicts || []);
  if (window.renderPortfolio) renderPortfolio(portfolio, verdicts || [], portfolioThesis, portfolioHistory);

  try { renderClimate(marketGauges, portfolioHistory); } catch (e) { /* visuel facultatif : jamais bloquant */ }
  updateFreshnessIndicator(engineHistory, opportunities, news, portfolioHistory, marketGauges, newsFeed);
}

// Sources suivies par l'indicateur de fraîcheur, chacune à SON PROPRE rythme attendu.
// opportunities.last_scan_at est passé à un rythme hebdomadaire le 17/08 (routine dédiée
// aguilaradar-opportunites-hebdo) — seuils en jours, pas en heures, pour ce champ précis.
const FRESHNESS_SOURCES = [
  // Dérivé de la cadence réelle : "warning" = un cycle en retard, "stale" = deux cycles manqués.
  { key: "routine", label: "Cycle profond", warnHours: REFRESH.deepCycleHours + 2, staleHours: REFRESH.deepCycleHours * 2 + 2 },
  // news.json (sélection de la routine payante, arrêtée le 03/11/2026) n'est plus un critère : le fil
  // des médias (newsFeed, robot gratuit toutes les 30 min) couvre les actualités.
  { key: "opportunities", label: "Criblage opportunités", warnHours: 24 * 8, staleHours: 24 * 10 },
  // GitHub Action quotidienne (portfolio-snapshot) : resté figé 20 jours sans que rien ne le
  // signale avant le 04/10/2026. Un jour sauté (prix manquant) = "en retard", deux = bloqué.
  // Rafraîchi à chaque passage du robot des alertes (4×/jour) + sa propre tâche, chacun pouvant
  // démarrer 3 à 5 h en retard : au-delà de 14 h sans relevé, quelque chose cloche.
  { key: "portfolioHistory", label: "Historique portefeuille", warnHours: 14, staleHours: 30 },
  // GitHub Action price-alerts, 4×/jour (jauges peur/cupidité + dominance BTC).
  { key: "marketGauges", label: "Jauges de marché", warnHours: 14, staleHours: 26 },
  // updated_at n'avance que si au moins un flux a répondu.
  // Robot news-feed toutes les 30 min, relevé publié au moins toutes les 3 h.
  { key: "newsFeed", label: "Fil des médias", warnHours: 8, staleHours: 16 },
];

// Indicateur de fraîcheur bien visible : plusieurs routines à cadences différentes
// alimentent le site, donc un écart anormal sur N'IMPORTE LAQUELLE (routine bloquée,
// silencieuse) doit se voir d'un coup d'oeil ici plutôt que de se découvrir des jours plus
// tard en remarquant que les actualités ou les opportunités sont figées. Régression du
// 17/08 : prendre le timestamp le PLUS RÉCENT des trois masquait indéfiniment une source
// bloquée tant qu'une autre tournait normalement (ex: routine_health frais toutes les 2h
// pendant qu'opportunities.last_scan_at restait figé 10 jours) — chaque source est donc
// désormais jugée indépendamment contre son propre rythme, et on affiche la pire.
function updateFreshnessIndicator(engineHistory, opportunities, news, portfolioHistory, marketGauges, newsFeed) {
  const snapshots = (portfolioHistory && portfolioHistory.snapshots) || [];
  const timestampsByKey = {
    marketGauges: marketGauges && marketGauges.updated_at,
    newsFeed: newsFeed && newsFeed.updated_at,
    portfolioHistory: snapshots.map((s) => s.computed_at).filter(Boolean).sort().pop(),
    routine: engineHistory && engineHistory.routine_health && engineHistory.routine_health.last_success_at,
    opportunities: opportunities && opportunities.last_scan_at,
  };

  const lastDeepCycle = document.getElementById("last-deep-cycle");
  if (!lastDeepCycle) return;
  lastDeepCycle.classList.remove("freshness-ok", "freshness-warning", "freshness-stale");

  const evaluated = FRESHNESS_SOURCES.map((source) => ({ ...source, at: timestampsByKey[source.key] }))
    .filter((source) => source.at)
    .map((source) => {
      const hoursSince = (Date.now() - new Date(source.at).getTime()) / 3600000;
      const status = hoursSince > source.staleHours ? "stale" : hoursSince > source.warnHours ? "warning" : "ok";
      return { ...source, hoursSince, status };
    });

  if (evaluated.length === 0) {
    lastDeepCycle.textContent = "Automatisation pas encore activée — routine programmée à configurer.";
    return;
  }

  const severity = { ok: 0, warning: 1, stale: 2 };
  const worst = evaluated.reduce((a, b) => (severity[b.status] > severity[a.status] ? b : a));
  const formatted = new Date(worst.at).toLocaleString("fr-FR");
  const elapsed = worst.hoursSince >= 48 ? Math.round(worst.hoursSince / 24) + " j" : worst.hoursSince.toFixed(0) + " h";

  lastDeepCycle.classList.add("freshness-" + worst.status);
  if (worst.status === "ok") {
    lastDeepCycle.textContent = worst.label + " : " + formatted + " — à jour";
  } else {
    const tail = worst.status === "stale" ? "la routine semble bloquée" : "un peu en retard";
    lastDeepCycle.textContent =
      (worst.status === "stale" ? "⚠ " : "") + worst.label + " : " + formatted + " (il y a " + elapsed + " — " + tail + ")";
  }
}

async function refreshNewsFeed() {
  const feed = await loadJson(DATA_URLS.newsFeed);
  if (!feed) return;
  latestNewsFeed = feed;
  if (window.aguilaradarData) window.aguilaradarData.newsFeed = feed;
  renderNews(latestNewsData, feed);
  renderMarketPulse();
}

let refreshInFlight = false;
async function refreshAll(indicatorEl) {
  if (refreshInFlight) return;
  refreshInFlight = true;
  if (indicatorEl) indicatorEl.classList.add("spinning");
  try {
    // Sequentiel, pas Promise.all : le journal/moteur ont besoin des prix deja en memoire
    // (latestFavorisPrices) pour calculer la tendance provisoire au moment ou ils se dessinent.
    await refreshPrices();
    await loadAllData();
    // Blocs qui ont leur propre chargement (hors loadAllData) : sans ceci le bouton ne les
    // rafraîchissait pas (ex. carte « Long terme »). Chacun isolé : un échec n'arrête pas les autres.
    const extras = [
      typeof loadLongTerm === "function" ? loadLongTerm() : null,
      typeof loadEtfFlows === "function" ? loadEtfFlows() : null,
      typeof fetchFavorisSupply === "function" ? fetchFavorisSupply().then((sp) => { latestFavorisSupply = sp; }) : null,
      typeof initPushSection === "function" ? initPushSection() : null,
    ].filter(Boolean);
    await Promise.allSettled(extras);
    const stamp = document.getElementById("last-price-update");
    if (stamp) stamp.textContent = "Tout actualisé à " + new Date().toLocaleTimeString("fr-FR");
  } finally {
    if (indicatorEl) {
      setTimeout(() => indicatorEl.classList.remove("spinning"), 300);
    }
    refreshInFlight = false;
  }
}

function initPullToRefresh() {
  const indicator = document.getElementById("pull-indicator");
  const threshold = 70;
  let startY = 0;
  let pulling = false;
  let triggered = false;

  document.addEventListener(
    "touchstart",
    (e) => {
      if (window.scrollY === 0) {
        startY = e.touches[0].clientY;
        pulling = true;
        triggered = false;
      }
    },
    { passive: true }
  );

  document.addEventListener(
    "touchmove",
    (e) => {
      if (!pulling) return;
      const dy = e.touches[0].clientY - startY;
      if (dy > 0 && window.scrollY === 0) {
        const dist = Math.min(dy, 110);
        indicator.style.opacity = Math.min(dist / threshold, 1);
        indicator.style.transform = `translateX(-50%) translateY(${dist - 34}px) rotate(${dist * 2}deg)`;
        triggered = dist > threshold;
      }
    },
    { passive: true }
  );

  document.addEventListener("touchend", () => {
    if (pulling && triggered) refreshAll(indicator);
    pulling = false;
    indicator.style.opacity = "0";
    indicator.style.transform = "translateX(-50%) translateY(-40px)";
  });
}

// Accordéon exclusif de l'onglet Moteur (piste "priorité") : un seul panneau ouvert à la
// fois, transition gérée en JS (comme .detail-panel) plutôt qu'un <details> natif, pour
// garder l'ouverture/fermeture fluide au lieu du repli instantané du navigateur.
function initExclusiveAccordion(container) {
  if (!container) return;
  const accs = Array.from(container.querySelectorAll(".engine-acc"));
  accs.forEach((acc) => {
    const btn = acc.querySelector(".engine-acc-summary");
    const body = acc.querySelector(".engine-acc-body");
    btn.addEventListener("click", () => {
      const wasOpen = body.classList.contains("open");
      accs.forEach((other) => {
        other.querySelector(".engine-acc-body").classList.remove("open");
        other.querySelector(".engine-acc-summary").setAttribute("aria-expanded", "false");
      });
      if (!wasOpen) {
        body.classList.add("open");
        btn.setAttribute("aria-expanded", "true");
      }
    });
  });
}

async function initApp() {
  document.querySelectorAll("nav button[data-tab]").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });
  initExclusiveAccordion(document.getElementById("engine-accordion"));
  if (window.initThemeSwitcher) initThemeSwitcher();
  if (window.initLayoutSwitcher) initLayoutSwitcher();
  if (window.initCacheClearButton) initCacheClearButton();
  if (window.renderNotifPermissionCard) renderNotifPermissionCard();

  const refreshBtn = document.getElementById("refresh-btn");
  refreshBtn.addEventListener("click", () => refreshAll(refreshBtn));

  const bellBtn = document.getElementById("notif-bell-btn");
  if (bellBtn) bellBtn.addEventListener("click", () => switchTab("notifications"));
  initPullToRefresh();
  initSearch();
  if (window.initAssistant) initAssistant();

  if (window.initCardTilt) initCardTilt();
  if (window.registerConstellation) {
    registerConstellation("favoris", createConstellationController("favoris-constellation-canvas", () => FAVORIS.map((f) => f.ticker)));
    registerConstellation("opportunities", createConstellationController("opp-constellation-canvas", () => latestOpportunityTickers));
  }

  renderFavorisGrid();
  if (window.renderTransactionCalculator) renderTransactionCalculator();
  await refreshPrices();
  if (!pricesIntervalStarted) {
    // Onglet masqué = aucun appel (CoinGecko gratuit limite par IP) ; au retour on rafraîchit d'un coup.
    setInterval(() => { if (!document.hidden) refreshPrices(); }, 60000);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) refreshPrices(); });
    // Fil des médias relu toutes les 10 min sans recharger le reste de la page (cartes dépliées
    // conservées) : le robot news-feed le met à jour toutes les 30 min.
    setInterval(() => { if (!document.hidden) refreshNewsFeed(); }, 10 * 60000);
    pricesIntervalStarted = true;
  }
  // Isolé (son propre try/catch, jamais dans un Promise.all partagé) : un échec ici ne doit
  // jamais entraîner un fetch voisin sans rapport avec lui — même piège déjà documenté sur
  // l'activité on-chain (CLAUDE.md). Une fois au chargement seulement, pas sur le tick 60s.
  if (typeof fetchFavorisSupply === "function") {
    fetchFavorisSupply()
      .then((supply) => { latestFavorisSupply = supply; })
      .catch((err) => console.error("Erreur de récupération de l'offre en circulation (tokenomics) :", err));
  }

  await loadAllData();
}

window.initApp = initApp;
