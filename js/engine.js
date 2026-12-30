// Onglet "Performance du moteur" — matrice de confusion et métriques calculées EN DIRECT
// à partir des verdicts bruts (jamais une valeur juste affirmée dans un JSON opaque).
// Seule la comparaison "buy & hold BTC" vient d'engine-history.json (calculée par le
// cycle profond, qui a accès à l'historique de prix nécessaire).

const CLASSES = ["ACHAT", "ATTENTE", "VENTE"];

// Sous ce nombre de verdicts vérifiés, l'écart vs référence peut sauter à ±100 points sur un
// seul cas juste/faux (ex. 1 vérifié = 0 % ou 100 % d'exactitude) sans rien dire de la vraie
// performance du moteur. Même seuil que paper_portfolio_stats.min_resolved_required côté serveur,
// pour rester cohérent avec la seule autre section du site qui gate déjà un jugement global.
const MIN_RESOLVED_FOR_SELF_ASSESSMENT = 10;

// Journal de corrections : historique permanent, potentiellement long — n'affiche que les plus
// récentes d'entrée de jeu, le reste derrière un <details> (voir renderEngineTab), même logique
// que ALLOC_RANKING_VISIBLE_COUNT (portfolio.js) pour la même raison (liste non bornée).
const ENGINE_LOG_VISIBLE_COUNT = 5;

function classifyActualMove(pctChange, thresholdPct) {
  if (pctChange === null || pctChange === undefined) return null;
  if (pctChange > thresholdPct) return "ACHAT";
  if (pctChange < -thresholdPct) return "VENTE";
  return "ATTENTE";
}

function computeConfusionMatrix(resolvedVerdicts) {
  const matrix = {};
  CLASSES.forEach((p) => {
    matrix[p] = {};
    CLASSES.forEach((a) => (matrix[p][a] = 0));
  });
  resolvedVerdicts.forEach((v) => {
    const predicted = v.verdict;
    const actual = v.outcome && v.outcome.actual_direction;
    if (CLASSES.includes(predicted) && CLASSES.includes(actual)) {
      matrix[predicted][actual] += 1;
    }
  });
  return matrix;
}

function computeClassMetrics(matrix) {
  const metrics = {};
  CLASSES.forEach((c) => {
    const truePos = matrix[c][c];
    const predictedTotal = CLASSES.reduce((sum, a) => sum + matrix[c][a], 0);
    const actualTotal = CLASSES.reduce((sum, p) => sum + matrix[p][c], 0);
    const precision = predictedTotal > 0 ? truePos / predictedTotal : null;
    const recall = actualTotal > 0 ? truePos / actualTotal : null;
    const f1 =
      precision !== null && recall !== null && precision + recall > 0
        ? (2 * precision * recall) / (precision + recall)
        : null;
    metrics[c] = { precision, recall, f1, predictedTotal, actualTotal };
  });
  return metrics;
}

function computeEngineStats(resolvedVerdicts) {
  if (resolvedVerdicts.length === 0) return null;

  const matrix = computeConfusionMatrix(resolvedVerdicts);
  const perClass = computeClassMetrics(matrix);

  const total = resolvedVerdicts.length;
  const correct = CLASSES.reduce((sum, c) => sum + matrix[c][c], 0);
  const accuracyPct = (correct / total) * 100;

  const nonAttenteCalls = resolvedVerdicts.filter((v) => v.verdict !== "ATTENTE").length;
  const coveragePct = (nonAttenteCalls / total) * 100;

  const actualCounts = { ACHAT: 0, ATTENTE: 0, VENTE: 0 };
  resolvedVerdicts.forEach((v) => {
    const actual = v.outcome && v.outcome.actual_direction;
    if (actual in actualCounts) actualCounts[actual] += 1;
  });
  const majorityClassCount = Math.max(...Object.values(actualCounts));
  const baselineMajorityPct = (majorityClassCount / total) * 100;

  const f1Values = CLASSES.map((c) => perClass[c].f1).filter((v) => v !== null);
  const f1Macro = f1Values.length ? (f1Values.reduce((a, b) => a + b, 0) / f1Values.length) * 100 : null;

  return { matrix, perClass, total, correct, accuracyPct, coveragePct, baselineMajorityPct, f1Macro };
}

const CALIBRATION_BUCKETS = [
  { label: "40-50 %", min: 40, max: 50 },
  { label: "50-60 %", min: 50, max: 60 },
  { label: "60-70 %", min: 60, max: 70 },
  { label: "70-80 %", min: 70, max: 80 },
  { label: "80-100 %", min: 80, max: 101 },
];

function computeCalibrationBuckets(resolvedVerdicts) {
  return CALIBRATION_BUCKETS.map((b) => {
    const inBucket = resolvedVerdicts.filter((v) => v.confidence_pct >= b.min && v.confidence_pct < b.max);
    if (inBucket.length === 0) return null;
    const correct = inBucket.filter((v) => v.outcome && v.outcome.verdict_correct).length;
    return { label: b.label, count: inBucket.length, correct, accuracyPct: (correct / inBucket.length) * 100 };
  }).filter(Boolean);
}

function renderCalibrationByBucket(resolved) {
  const el = document.getElementById("engine-calibration");
  if (!el) return;
  const buckets = computeCalibrationBuckets(resolved);
  if (buckets.length === 0) {
    el.innerHTML = `<p class="empty-state">Pas encore assez de verdicts vérifiés pour évaluer la calibration — se remplit dès que plusieurs verdicts auront atteint leur horizon, aucun chiffre inventé avant ça.</p>`;
    return;
  }
  el.innerHTML = `
    <table class="classes-table">
      <thead><tr><th>Confiance annoncée</th><th>Verdicts</th><th>Corrects</th><th>Exactitude réelle</th></tr></thead>
      <tbody>
        ${buckets
          .map(
            (b) => `<tr><td>${b.label}</td><td>${b.count}</td><td>${b.correct}</td><td>${b.accuracyPct.toFixed(0)} %</td></tr>`
          )
          .join("")}
      </tbody>
    </table>
    <p class="hint">Une tranche bien calibrée affiche une exactitude réelle proche de la confiance annoncée. Si "70-80 %" n'est correct que 30% du temps, la confiance est surestimée pour ces cas — un signal pour ajuster, pas juste une statistique.</p>`;
}

function computeAccuracyByRegime(resolvedVerdicts) {
  const byRegime = {};
  resolvedVerdicts.forEach((v) => {
    const regime = v.regime_at_issue;
    if (!regime) return;
    if (!byRegime[regime]) byRegime[regime] = [];
    byRegime[regime].push(v);
  });
  const trackedCount = Object.values(byRegime).reduce((sum, list) => sum + list.length, 0);
  const withoutRegime = resolvedVerdicts.length - trackedCount;
  const rows = Object.entries(byRegime).map(([regime, list]) => {
    const correct = list.filter((v) => v.outcome && v.outcome.verdict_correct).length;
    return { regime, count: list.length, correct, accuracyPct: (correct / list.length) * 100 };
  });
  return { rows, withoutRegime };
}

function renderAccuracyByRegime(resolved) {
  const el = document.getElementById("engine-regime-accuracy");
  if (!el) return;
  const { rows, withoutRegime } = computeAccuracyByRegime(resolved);
  if (rows.length === 0) {
    el.innerHTML = `<p class="empty-state">Pas encore de verdict vérifié avec un régime enregistré à l'émission — ce suivi a démarré le 11/08, se remplit avec les nouveaux verdicts au fil du temps.</p>`;
    return;
  }
  el.innerHTML = `
    <table class="classes-table">
      <thead><tr><th>Régime à l'émission</th><th>Verdicts</th><th>Exactitude</th></tr></thead>
      <tbody>
        ${rows
          .map(
            (r) =>
              `<tr><td>${(typeof REGIME_LABELS !== "undefined" && REGIME_LABELS[r.regime]) || r.regime}</td><td>${r.count}</td><td>${r.accuracyPct.toFixed(0)} %</td></tr>`
          )
          .join("")}
      </tbody>
    </table>
    ${withoutRegime > 0 ? `<p class="hint">${withoutRegime} verdict(s) vérifié(s) sans régime enregistré (émis avant le 11/08) — exclu(s) de ce tableau, jamais estimé rétroactivement.</p>` : ""}`;
}

// Depuis la migration multi-horizons, chaque opportunité est vérifiée à 5 échéances
// indépendantes (horizons.j1/j3/j7/j14/m6) — il n'y a plus de status/outcome au niveau
// racine de l'opportunité. j14 sert de référence pour ces stats agrégées : c'est le même
// horizon fixe utilisé pour le groupe témoin (comparaison équitable, seuil identique
// partout ailleurs sur le site). Les 4 autres horizons restent visibles par pépite dans
// la fiche détaillée (voir detail.js renderOpportunityHorizonsSection).
function computeOpportunitiesStats(opportunities) {
  const resolved = (opportunities || []).filter((o) => o.horizons && o.horizons.j14 && o.horizons.j14.status === "resolved");
  if (resolved.length === 0) return null;
  const validatedCount = resolved.filter((o) => o.horizons.j14.outcome && o.horizons.j14.outcome.validated).length;
  const moves = resolved.map((o) => o.horizons.j14.outcome.move_pct).filter((m) => m !== null && m !== undefined);
  const avgMove = moves.length ? moves.reduce((a, b) => a + b, 0) / moves.length : null;
  return {
    total: resolved.length,
    validatedPct: (validatedCount / resolved.length) * 100,
    avgMovePct: avgMove,
  };
}

function renderOpportunitiesEngineSection(opportunitiesData) {
  const el = document.getElementById("engine-opportunities");
  if (!el) return;
  const items = (opportunitiesData && opportunitiesData.opportunities) || [];
  const pending = items.filter((o) => !o.horizons || !o.horizons.j14 || o.horizons.j14.status === "pending").length;
  const stats = computeOpportunitiesStats(items);

  let html = `<p>${items.length} opportunité(s) signalée(s) au total — ${items.length - pending} vérifiée(s) à 14 jours, ${pending} en attente de leur échéance.</p>`;

  if (!stats) {
    html += `<p class="empty-state">Aucune opportunité vérifiée pour l'instant — chaque pépite signalée est revérifiée 14 jours après (seuil ±${THRESHOLDS.directionalMovePct} %), aucun taux de réussite avant ça.</p>`;
  } else {
    html += `
      <div class="stat-row">
        <div class="stat-card accent-gold"><div class="stat-label">Taux de validation</div><div class="stat-value">${stats.validatedPct.toFixed(0)} %</div></div>
        <div class="stat-card accent-teal"><div class="stat-label">Mouvement moyen</div><div class="stat-value">${stats.avgMovePct !== null ? (stats.avgMovePct >= 0 ? "+" : "") + stats.avgMovePct.toFixed(1) + " %" : "—"}</div></div>
      </div>
      <p class="hint">Une opportunité est "validée" si son prix a progressé de plus de ${THRESHOLDS.directionalMovePct} % dans les 14 jours suivant le signalement — même seuil que partout ailleurs sur le site.</p>`;
  }
  el.innerHTML = html;
}

function renderControlGroupComparison(opportunitiesData, controlGroup) {
  const el = document.getElementById("engine-control-group");
  if (!el) return;
  const oppStats = computeOpportunitiesStats((opportunitiesData && opportunitiesData.opportunities) || []);
  const cgStats = controlGroup && controlGroup.stats;
  const cgItems = (controlGroup && controlGroup.items) || [];

  if (!oppStats || !cgStats || cgStats.validated_pct === null || cgStats.validated_pct === undefined) {
    if (cgItems.length > 0) {
      const pending = cgItems.filter((i) => i.status === "pending");
      const nextResolveDate = pending
        .map((i) => i.resolves_at)
        .filter(Boolean)
        .sort()[0];
      el.innerHTML = `<p class="empty-state">${cgItems.length} actif(s) échantillonné(s) au hasard pour le groupe témoin${
        pending.length ? `, ${pending.length} en attente de leur échéance` : ""
      }${
        nextResolveDate ? ` (premier résultat le ${new Date(nextResolveDate).toLocaleDateString("fr-FR")})` : ""
      } — la comparaison chiffrée s'affichera dès la première résolution, jamais un pourcentage inventé avant ça.</p>`;
    } else {
      el.innerHTML = `<p class="empty-state">Pas encore assez de données pour comparer le criblage à un échantillon aléatoire — se remplit avec le temps, des deux côtés à la fois.</p>`;
    }
    return;
  }
  const edge = oppStats.validatedPct - cgStats.validated_pct;
  el.innerHTML = `
    <div class="stat-row">
      <div class="stat-card accent-teal"><div class="stat-label">Mes pépites (validées)</div><div class="stat-value">${oppStats.validatedPct.toFixed(0)} %</div></div>
      <div class="stat-card accent-gray"><div class="stat-label">Échantillon aléatoire</div><div class="stat-value">${cgStats.validated_pct.toFixed(0)} %</div></div>
      <div class="stat-card ${edge >= 0 ? "accent-teal" : "accent-gray"}"><div class="stat-label">Écart réel</div><div class="stat-value ${edge >= 0 ? "positive" : "negative"}">${edge >= 0 ? "+" : ""}${edge.toFixed(0)} pts</div></div>
    </div>
    <p class="hint">${highlightKeyInfo(cgStats.note)}</p>`;
}

// Bandeau fixe (piste "priorité") : les 3 chiffres qui comptent le plus, visibles sans
// défiler ni ouvrir un panneau — le détail complet reste dans l'accordéon en dessous.
function renderEnginePin(stats) {
  const el = document.getElementById("engine-pin");
  if (!el) return;
  if (!stats) {
    el.innerHTML = `
      <div class="pin-card"><span class="pin-val">—</span><span class="pin-label">Exactitude</span></div>
      <div class="pin-card"><span class="pin-val">—</span><span class="pin-label">Couverture</span></div>
      <div class="pin-card"><span class="pin-val">—</span><span class="pin-label">Vs référence</span></div>`;
    return;
  }
  const edge = stats.accuracyPct - stats.baselineMajorityPct;
  const enoughForEdge = stats.total >= MIN_RESOLVED_FOR_SELF_ASSESSMENT;
  const edgeVal = enoughForEdge ? `${edge >= 0 ? "+" : ""}${edge.toFixed(0)} pts` : "—";
  const edgeCls = enoughForEdge ? (edge >= 0 ? "positive" : "negative") : "";
  el.innerHTML = `
    <div class="pin-card"><span class="pin-val">${stats.accuracyPct.toFixed(0)} %</span><span class="pin-label">Exactitude</span></div>
    <div class="pin-card"><span class="pin-val">${stats.coveragePct.toFixed(0)} %</span><span class="pin-label">Couverture</span></div>
    <div class="pin-card"><span class="pin-val ${edgeCls}">${edgeVal}</span><span class="pin-label">Vs référence${enoughForEdge ? "" : ` (min. ${MIN_RESOLVED_FOR_SELF_ASSESSMENT})`}</span></div>`;
}

// Champs réels écrits par la routine (voir CLAUDE.md sur engine-history.json) : id, logged_at,
// trigger, what, why, action, status ("accepted"/"rejected"), validation_score_before_pct,
// validation_score_after_pct — pas version/attempted_at/change_description/note, qui n'ont
// jamais existé côté données et laissaient donc chaque entrée s'afficher vide.
function renderCorrectionLogEntry(entry) {
  const before = entry.validation_score_before_pct;
  const after = entry.validation_score_after_pct;
  const scoreLine =
    before === undefined || before === null
      ? ""
      : `<p class="hint">Score de validation : ${before} %${
          after === undefined || after === null ? " (aucun changement appliqué)" : ` → ${after} %`
        }</p>`;
  return `
  <div class="log-entry">
    <div class="log-header">
      <span>${escapeHtml(entry.logged_at ? new Date(entry.logged_at).toLocaleString("fr-FR") : "")}</span>
      <span class="badge ${entry.status === "accepted" ? "badge-success" : "badge-neutral"}">${entry.status === "accepted" ? "Appliquée" : "Rejetée"}</span>
    </div>
    <div class="hint">${renderClampableText(entry.trigger || "")}</div>
    <div><strong>Diagnostic</strong>${renderClampableText(entry.what || "")}</div>
    <div><strong>Pourquoi</strong>${renderClampableText(entry.why || "")}</div>
    <div><strong>Décision</strong>${renderClampableText(entry.action || "")}</div>
    ${scoreLine}
  </div>`;
}


// Précision par période + comparaison à une référence honnête (ajouté le 29/12/2026).
// Le chiffre global (≈ 19 %) mélange des règles très différentes ; et une règle qui suit simplement
// l'issue dominante des 14 derniers jours (sans aucune analyse) est la vraie barre à battre dans un
// marché qui a un sens. Référence = issue la plus fréquente parmi les verdicts dont le résultat était
// DÉJÀ connu le jour de l'émission (resolved_at ≤ issued_at, ≤ 14 j avant), au moins 10 résultats.
const ENGINE_ERAS = [
  { id: "origine", label: "Avant le 11/10 (règle d'origine)", from: "0000", to: "2026-10-11" },
  { id: "achat_defaut", label: "11/10 → 22/12 (ACHAT par défaut)", from: "2026-10-11", to: "2026-12-22" },
  { id: "adaptative", label: "Depuis le 22/12 (règle qui s'adapte)", from: "2026-12-22", to: "9999" },
];
function recentRegimeBenchmark(verdict, resolved) {
  const t = Date.parse(verdict.issued_at);
  const lo = t - 14 * 86400000;
  const counts = {};
  let n = 0;
  for (const o of resolved) {
    const r = Date.parse(o.outcome && o.outcome.resolved_at);
    if (!(r <= t && r >= lo) || !o.outcome.actual_direction) continue;
    counts[o.outcome.actual_direction] = (counts[o.outcome.actual_direction] || 0) + 1;
    n++;
  }
  if (n < 10) return null;
  return Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0];
}
function computeEngineEras(resolved) {
  const rows = resolved.filter((v) => v.outcome && v.outcome.actual_direction && v.issued_at);
  return ENGINE_ERAS.map((era) => {
    const inEra = rows.filter((v) => v.issued_at.slice(0, 10) >= era.from && v.issued_at.slice(0, 10) < era.to);
    const okEngine = inEra.filter((v) => v.outcome.verdict_correct).length;
    let nb = 0, okBench = 0, okEngineOnBench = 0;
    for (const v of inEra) {
      const b = recentRegimeBenchmark(v, rows);
      if (!b) continue;
      nb++;
      if (b === v.outcome.actual_direction) okBench++;
      if (v.outcome.verdict_correct) okEngineOnBench++;
    }
    const pct = (a, n) => (n ? (a / n) * 100 : null);
    return { ...era, n: inEra.length, enginePct: pct(okEngine, inEra.length), nBench: nb, engineOnBenchPct: pct(okEngineOnBench, nb), benchPct: pct(okBench, nb) };
  });
}
function renderEngineEras(resolved) {
  const eras = computeEngineEras(resolved).filter((e) => e.n > 0);
  if (!eras.length) return "";
  const f = (v) => (v === null ? "—" : v.toFixed(0) + " %");
  const chart = vizPairBars(eras.map((e) => ({ label: `${e.label} — ${e.n} verdicts`, a: e.enginePct, b: e.nBench ? e.benchPct : null })), ["Moteur", "Référence : issue des 14 jours précédents"]);
  return `<div style="margin-top:14px;"><strong>Précision par période</strong>
    ${chart}
    <p class="hint">Le chiffre global mélange des règles différentes. La référence n'analyse rien : elle répète l'issue la plus fréquente des 14 jours d'avant. Un moteur utile doit la battre ; tant qu'il ne le fait pas, ne le suis pas à la lettre.</p></div>`;
}

function renderShortTrack(st) {
  if (!st || !st.stats) return "";
  const s = st.stats;
  const r = st.rule || {};
  const pct = (v) => (Number.isFinite(v) ? String(v.toFixed(0)) + " %" : "—");
  const chart = s.resolved >= 5 ? vizPairBars([{ label: `${s.resolved} appels résolus`, a: s.pct, b: s.baseline_pct }], ["Moteur 3 jours", "Référence : issue la plus fréquente"]) : "";
  const verdict = s.resolved < 30 ? "Trop tôt pour conclure : il faut au moins 30 appels résolus." : s.pct > s.baseline_pct ? "Il bat la référence sur ces appels." : "Il ne bat pas encore la référence : ne pas le suivre.";
  return `<div style="margin-top:14px;"><strong>Court terme (3 jours) : un appel par favori chaque jour</strong>
    <p class="hint">Résultat connu en 3 jours au lieu de 7 à 14 : le moteur apprend plus vite. Seuil ±${escapeHtml(String(st.threshold_pct).replace(".", ","))} %. ${s.pending} en attente.</p>
    ${chart}
    <p class="hint"><b>${escapeHtml(verdict)}</b>${r.name ? ` Règle : ${escapeHtml(r.name)} (test sur l'historique : ${pct(r.lab_valid)} contre ${pct(r.lab_baseline)} pour la référence).` : ""}</p></div>`;
}

function renderEngineTab(verdicts, engineHistory, opportunitiesData, controlGroup) {
  const resolved = verdicts.filter((v) => v.status === "resolved");
  const pending = verdicts.filter((v) => v.status === "pending");
  const stats = computeEngineStats(resolved);
  renderEnginePin(stats);

  const summaryEl = document.getElementById("engine-summary");
  const matrixEl = document.getElementById("engine-matrix");
  // La matrice de confusion vit dans son propre conteneur, séparé du reste de matrixEl (auto-
  // évaluation + 5 cartes stat) : #engine-matrix-table et #engine-classes sont rangés côte à côte
  // par .engine-tables-row (index.html/style.css) — les regrouper dans un seul matrixEl les
  // aurait empêchés d'être mis en grille indépendamment de l'auto-évaluation au-dessus.
  const matrixTableEl = document.getElementById("engine-matrix-table");
  const classesEl = document.getElementById("engine-classes");
  const logEl = document.getElementById("engine-log");

  summaryEl.innerHTML = `<p>${verdicts.length} verdict(s) émis au total — ${resolved.length} vérifié(s), ${pending.length} en attente de leur horizon.</p>`;

  if (!stats) {
    matrixEl.innerHTML = `<p class="empty-state">Aucun verdict vérifié pour l'instant. La matrice de confusion et les scores d'exactitude apparaîtront dès que les premiers verdicts auront atteint leur horizon annoncé — aucun chiffre n'est inventé avant ça.</p>`;
    matrixTableEl.innerHTML = "";
    classesEl.innerHTML = "";
  } else {
    const buyHoldBtc = computeBtcBuyHoldPct(verdicts);
    const edge = stats.accuracyPct - stats.baselineMajorityPct;
    const enoughForVerdict = stats.total >= MIN_RESOLVED_FOR_SELF_ASSESSMENT;
    const selfAssessment = !enoughForVerdict
      ? `Encore trop peu de verdicts vérifiés (${stats.total} sur un minimum de ${MIN_RESOLVED_FOR_SELF_ASSESSMENT} recommandé) pour juger la performance du moteur. Avec un échantillon aussi petit, un seul verdict faux ou juste fait basculer l'exactitude entre 0 % et 100 % sans que ça reflète une vraie tendance — les chiffres bruts ci-dessous restent exacts et affichés en toute transparence, mais aucun jugement global ("bat la référence", "pire que le hasard"...) n'est fiable avant ce seuil.`
      : edge > 15
        ? `Le moteur bat nettement la référence (${edge.toFixed(0)} points). À confirmer dans la durée.`
        : edge > 3
        ? `Le moteur bat la référence de ${edge.toFixed(0)} points : avantage modeste.`
        : edge > -3
        ? `Le moteur ne fait pas mieux qu'une supposition naïve (écart de ${edge.toFixed(0)} points). Ne suis pas ses verdicts à la lettre.`
        : `Le moteur fait moins bien que le hasard (${edge.toFixed(0)} points). Ne te fie pas à ses verdicts courts ; il se corrige.`;
    const selfAssessmentBlock = !enoughForVerdict
      ? `<div class="empty-state">${renderClampableText(selfAssessment)}</div>`
      : `<div class="detail-opinion" style="margin-bottom:16px;">
        <strong>Verdict du moteur sur lui-même</strong>
        ${renderClampableText(selfAssessment)}
      </div>`;
    matrixEl.innerHTML = `
      ${selfAssessmentBlock}
      <div class="stat-row">
        <div class="stat-card accent-teal"><div class="stat-label">Exactitude stricte</div><div class="stat-value">${stats.accuracyPct.toFixed(0)} %</div></div>
        <div class="stat-card accent-gray"><div class="stat-label">Baseline "classe majoritaire"</div><div class="stat-value">${stats.baselineMajorityPct.toFixed(0)} %</div></div>
        <div class="stat-card accent-gold"><div class="stat-label">Baseline buy&amp;hold BTC</div><div class="stat-value">${buyHoldBtc !== undefined && buyHoldBtc !== null ? buyHoldBtc.toFixed(0) + " %" : "—"}</div></div>
        <div class="stat-card accent-indigo"><div class="stat-label">Taux de couverture</div><div class="stat-value">${stats.coveragePct.toFixed(0)} %</div></div>
        <div class="stat-card accent-violet"><div class="stat-label">F1 macro</div><div class="stat-value">${stats.f1Macro !== null ? stats.f1Macro.toFixed(0) : "—"}</div></div>
      </div>
      <p class="hint">Couverture = part des verdicts qui tranchent (Achat/Vente) au lieu d'attendre.</p>
      ${renderEngineEras(resolved)}
      ${renderShortTrack(window.aguilaradarData && window.aguilaradarData.shortTerm)}`;
    wireClampToggles(matrixEl);

    matrixTableEl.innerHTML = `
      <table class="matrix-table">
        <thead><tr><th>Prédit \\ Réel</th>${CLASSES.map((c) => `<th>${c}</th>`).join("")}<th>Total</th></tr></thead>
        <tbody>
          ${CLASSES.map((p) => {
            const rowTotal = CLASSES.reduce((sum, a) => sum + stats.matrix[p][a], 0);
            return `<tr><th>${p}</th>${CLASSES.map((a) => {
              const n = stats.matrix[p][a];
              const pct = rowTotal > 0 ? Math.round((n / rowTotal) * 100) : 0;
              const cls = p === a ? "cell-correct" : "cell-wrong";
              return `<td class="${cls}">${n} <span class="cell-pct">${pct}%</span></td>`;
            }).join("")}<td>${rowTotal}</td></tr>`;
          }).join("")}
        </tbody>
      </table>`;

    classesEl.innerHTML = `
      <table class="classes-table">
        <thead><tr><th>Classe</th><th>Précision</th><th>Rappel</th><th>F1</th><th>Cas réels</th><th>Prédits</th></tr></thead>
        <tbody>
          ${CLASSES.map((c) => {
            const m = stats.perClass[c];
            return `<tr>
              <td>${c}</td>
              <td>${m.precision !== null ? (m.precision * 100).toFixed(0) + " %" : "—"}</td>
              <td>${m.recall !== null ? (m.recall * 100).toFixed(0) + " %" : "—"}</td>
              <td>${m.f1 !== null ? (m.f1 * 100).toFixed(0) : "—"}</td>
              <td>${m.actualTotal}</td>
              <td>${m.predictedTotal}</td>
            </tr>`;
          }).join("")}
        </tbody>
      </table>
      <p class="hint">Précision = verdicts justes quand il parle. Rappel = mouvements réels repérés. F1 = équilibre (0 à 100).</p>`;
  }

  const log = (engineHistory && engineHistory.correction_log) || [];
  if (log.length === 0) {
    logEl.innerHTML = `<p class="empty-state">Aucune correction tentée pour l'instant — le moteur a besoin de plusieurs verdicts vérifiés avant sa première auto-évaluation.</p>`;
  } else {
    const chronological = log.slice().reverse();
    const visible = chronological.slice(0, ENGINE_LOG_VISIBLE_COUNT).map(renderCorrectionLogEntry).join("");
    const rest = chronological.slice(ENGINE_LOG_VISIBLE_COUNT);
    // <details> natif, même patron que .alloc-more (portfolio.js, renderPortfolioAttractivenessRanking) —
    // pas de nouveau composant, juste réutilisé ici pour ne plus afficher un journal illimité d'un coup.
    const restHtml = rest.length
      ? `<details class="alloc-more"><summary>Voir les ${rest.length} correction(s) précédente(s)</summary>${rest.map(renderCorrectionLogEntry).join("")}</details>`
      : "";
    logEl.innerHTML = visible + restHtml;
    wireClampToggles(logEl);
  }

  renderCalibrationByBucket(resolved);
  renderAccuracyByRegime(resolved);
  renderOpportunitiesEngineSection(opportunitiesData);
  renderPaperPortfolio(computePaperPortfolio(verdicts));
  renderControlGroupComparison(opportunitiesData, controlGroup);
}

// Portefeuille fictif et référence « garder du BTC », calculés EN DIRECT (comme l'exactitude) au
// lieu d'être lus dans engine-history.json : la routine ne les recalculait plus depuis le 13/09/2026
// (allègement du cycle) et le site affichait des chiffres figés comme actuels. Formule de la
// routine, retrouvée et vérifiée le 04/10/2026 sur ses propres valeurs publiées (-3,24 % au 06/09
// sur 31 verdicts, -5,10 % au 13/09 sur 41) : position par verdict résolu, taille proportionnelle à
// confidence_pct, sens ACHAT +1 / VENTE -1 / ATTENTE 0 → Σ(confiance × sens × mouvement) / Σ confiance.
const PAPER_PORTFOLIO_MIN_RESOLVED = 10;
const PAPER_DIRECTION = { ACHAT: 1, VENTE: -1, ATTENTE: 0 };

// Depuis le tout premier verdict BTC du moteur jusqu'au prix actuel, dans la devise de ce verdict
// (verdictCurrency, insights.js). Prix actuel indisponible = null, jamais estimé.
function computeBtcBuyHoldPct(verdicts) {
  const btc = (verdicts || []).filter((v) => v.asset === "bitcoin" && typeof v.price_at_issue === "number" && v.issued_at);
  if (btc.length === 0) return null;
  const first = btc.reduce((a, b) => (a.issued_at <= b.issued_at ? a : b));
  const cur = typeof verdictCurrency === "function" ? verdictCurrency(first) : "eur";
  const live = typeof latestFavorisPrices !== "undefined" && latestFavorisPrices.bitcoin ? latestFavorisPrices.bitcoin[cur] : undefined;
  if (typeof live !== "number" || !first.price_at_issue) return null;
  return ((live - first.price_at_issue) / first.price_at_issue) * 100;
}

function computePaperPortfolio(verdicts) {
  const resolved = (verdicts || []).filter(
    (v) => v.status === "resolved" && v.outcome && typeof v.outcome.actual_move_pct === "number" && v.verdict in PAPER_DIRECTION && typeof v.confidence_pct === "number"
  );
  if (resolved.length < PAPER_PORTFOLIO_MIN_RESOLVED) {
    return { min_resolved_required: PAPER_PORTFOLIO_MIN_RESOLVED, cumulative_return_pct: null };
  }
  const totalWeight = resolved.reduce((s, v) => s + v.confidence_pct, 0);
  if (!totalWeight) return { min_resolved_required: PAPER_PORTFOLIO_MIN_RESOLVED, cumulative_return_pct: null };
  const cumulative = resolved.reduce((s, v) => s + v.confidence_pct * PAPER_DIRECTION[v.verdict] * v.outcome.actual_move_pct, 0) / totalWeight;
  const buyHold = computeBtcBuyHoldPct(verdicts);
  return {
    min_resolved_required: PAPER_PORTFOLIO_MIN_RESOLVED,
    cumulative_return_pct: cumulative,
    btc_buy_hold_return_pct: buyHold,
    edge_pct: buyHold === null ? null : cumulative - buyHold,
    method: `Calculé en direct sur les ${resolved.length} verdicts résolus : une position fictive par verdict, taille proportionnelle à sa confiance (ACHAT = achat, VENTE = vente à découvert, ATTENTE = rien), ouverte au prix d'émission et fermée au prix de résolution. « Juste garder du BTC » : du premier verdict BTC du moteur jusqu'au prix actuel.`,
  };
}

// Prix BTC actuel pas encore chargé → "—" plutôt qu'un chiffre deviné.
function fmtSigned(n, unit) {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—";
  return (n >= 0 ? "+" : "") + n.toFixed(1) + unit;
}

function renderPaperPortfolio(stats) {
  const el = document.getElementById("engine-paper-portfolio");
  if (!el) return;
  if (!stats || stats.cumulative_return_pct === null || stats.cumulative_return_pct === undefined) {
    const need = stats ? stats.min_resolved_required : 10;
    el.innerHTML = `<p class="empty-state">Pas encore assez de verdicts résolus pour simuler un portefeuille fictif (minimum ${need}) — se remplit avec le temps, jamais un chiffre inventé avant ça.</p>`;
    return;
  }
  const edge = stats.edge_pct;
  el.innerHTML = `
    <div class="stat-row">
      <div class="stat-card accent-teal"><div class="stat-label">Portefeuille fictif (suit mes verdicts)</div><div class="stat-value">${stats.cumulative_return_pct >= 0 ? "+" : ""}${stats.cumulative_return_pct.toFixed(1)} %</div></div>
      <div class="stat-card accent-gold"><div class="stat-label">Juste garder du BTC</div><div class="stat-value">${fmtSigned(stats.btc_buy_hold_return_pct, " %")}</div></div>
      <div class="stat-card ${edge !== null && edge >= 0 ? "accent-teal" : "accent-gray"}"><div class="stat-label">Écart</div><div class="stat-value ${edge === null ? "" : edge >= 0 ? "positive" : "negative"}">${fmtSigned(edge, " pts")}</div></div>
    </div>
    <p class="hint">${highlightKeyInfo(stats.method)}</p>`;
}
