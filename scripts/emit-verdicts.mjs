// Émission automatique des verdicts, sans aucun quota Claude (plan gratuit) — remplace l'émission
// que faisait la routine cycle-2h-verdict (arrêtée le 03/11/2026 avec l'abonnement).
//
// Principe : la règle de décision est déjà mécanique. technical-favoris.mjs calcule chaque jour,
// pour chaque favori, `proposed_verdict` (règle choisie par l'auto-sélection, confiance mesurée sur
// les cas réels). Ce script ne fait que le RECOPIER dans data/verdicts.json, tel que
// checkVerdictSelectionCompliance l'exige (verdict == proposed_at_issue.verdict).
// Ce qu'il ne fait PAS : aucun jugement fondamental/actualité (champ `fondamental` = "non évalué").
// Garde-fous (CLAUDE.md) : 1 seul verdict en attente par favori, max 3 émis par passage.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const MAX_PER_RUN = 3;
export const DEFAULT_HORIZON = 14;
export const THRESHOLD_PCT = 5;

export function regimeFromFearGreed(value) {
  if (typeof value !== "number") return "neutre";
  if (value < 45) return "risk-off";
  if (value > 55) return "risk-on";
  return "neutre";
}

function fr(n, d = 1) {
  return Number(n).toFixed(d).replace(".", ",");
}

// Horizon de l'actif = dernier horizon connu dans les verdicts (même logique que technical-favoris).
export function horizonFor(verdicts, cgId) {
  let h = DEFAULT_HORIZON;
  let at = "";
  for (const v of verdicts) {
    if (v.asset === cgId && Number.isFinite(Number(v.horizon_days)) && v.issued_at > at) {
      h = Number(v.horizon_days);
      at = v.issued_at;
    }
  }
  return h;
}

export function buildVerdict({ favori, tech, ruleId, regime, horizon, nowIso }) {
  const p = tech.proposed_verdict;
  const day = nowIso.slice(0, 10).replaceAll("-", "");
  const resolvesAt = new Date(Date.parse(nowIso) + horizon * 86400000).toISOString().replace(/\.\d+Z$/, "Z");
  const technique = tech.sma200_gap_pct > 0 && tech.macd_histogram > 0 ? "haussier" : tech.sma200_gap_pct < 0 && tech.macd_histogram < 0 ? "baissier" : "neutre";
  const signals = [
    `RSI 14 j à ${fr(tech.rsi14)}`,
    `Cours ${fr(Math.abs(tech.sma200_gap_pct))} % ${tech.sma200_gap_pct >= 0 ? "au-dessus" : "sous"} la moyenne 200 jours`,
    `MACD ${tech.macd_histogram >= 0 ? "positif" : "négatif"}`,
    `Mouvement 7 j : ${fr(tech.change_pct["7d"])} % ; 30 j : ${fr(tech.change_pct["30d"])} %`,
  ];
  const conf = p.confidence_pct;
  const reasoning =
    `Verdict émis automatiquement (robot GitHub, sans IA) : règle ${ruleId}, proposition du robot ${p.verdict}` +
    (typeof conf === "number" ? `, confiance mesurée ${conf} % sur ${p.sample_n} cas` : "") +
    `. ${tech.reading || ""} Aucune actualité ni analyse fondamentale prise en compte (non évalué).`;
  return {
    id: `v-${day}-${favori.ticker.toLowerCase()}`,
    issued_at: nowIso,
    asset: favori.cgId,
    ticker: favori.ticker,
    verdict: p.verdict,
    horizon_days: horizon,
    confidence_pct: typeof conf === "number" ? conf : null,
    signals_used: signals,
    reasoning,
    resume: `Règle ${ruleId} : ${p.verdict}, RSI ${Math.round(tech.rsi14)}, ${fr(tech.sma200_gap_pct, 0)} % vs moyenne 200 j (automatique).`.slice(0, 160),
    price_at_issue: tech.price_usd,
    currency: "USD",
    resolves_at: resolvesAt,
    status: "pending",
    outcome: { price_at_resolution: null, actual_move_pct: null, actual_direction: null, verdict_correct: null, resolved_at: null },
    threshold_pct: THRESHOLD_PCT,
    regime_at_issue: regime,
    signal_consensus: { technique, fondamental: "non évalué", macro: regime === "risk-off" ? "baissier" : regime === "risk-on" ? "haussier" : "neutre", accord_count: 1 },
    decision_rule: ruleId,
    proposed_at_issue: p,
    technical_at_issue: { as_of: tech.as_of, source: "technical-favoris", rsi14: tech.rsi14, sma200_gap_pct: tech.sma200_gap_pct, macd: tech.macd_histogram < 0 ? "baissier" : "haussier" },
  };
}

export function selectEmissions({ verdicts, technical, favoris, regime, nowIso, max = MAX_PER_RUN }) {
  const pending = new Set(verdicts.filter((v) => v.status === "pending").map((v) => v.asset));
  const lastIssue = {};
  for (const v of verdicts) if (!lastIssue[v.asset] || v.issued_at > lastIssue[v.asset]) lastIssue[v.asset] = v.issued_at;
  const ruleId = technical.engine_rule && technical.engine_rule.id;
  const techAt = (technical.updated_at || "").slice(0, 10);
  const today = nowIso.slice(0, 10);
  // Données techniques trop anciennes (> 2 jours) : on n'émet rien plutôt que d'émettre sur du périmé.
  if (!ruleId || !techAt || (Date.parse(today) - Date.parse(techAt)) / 86400000 > 2) return [];
  const candidates = favoris
    .filter((f) => !pending.has(f.cgId))
    .filter((f) => {
      const t = technical.assets[f.ticker];
      return t && t.proposed_verdict && ["ACHAT", "ATTENTE", "VENTE"].includes(t.proposed_verdict.verdict) && t.proposed_verdict.verdict !== "ATTENTE" && t.price_usd > 0 && typeof t.rsi14 === "number";
    })
    .sort((a, b) => (lastIssue[a.cgId] || "").localeCompare(lastIssue[b.cgId] || "")); // le plus ancien d'abord
  return candidates.slice(0, max).map((f) =>
    buildVerdict({ favori: f, tech: technical.assets[f.ticker], ruleId, regime, horizon: horizonFor(verdicts, f.cgId), nowIso }),
  );
}

function loadFavoris() {
  const src = readFileSync("js/config.js", "utf8");
  const m = src.match(/const FAVORIS = \[([\s\S]*?)\n\];/);
  const out = [];
  for (const line of m[1].split("\n")) {
    const t = line.match(/ticker:\s*"([^"]+)".*?cgId:\s*"([^"]+)"/);
    if (t) out.push({ ticker: t[1], cgId: t[2] });
  }
  return out;
}

function main() {
  const nowIso = new Date().toISOString().replace(/\.\d+Z$/, "Z");
  const verdicts = JSON.parse(readFileSync("data/verdicts.json", "utf8"));
  const technical = JSON.parse(readFileSync("data/technical-favoris.json", "utf8"));
  let gauges = {};
  try { gauges = JSON.parse(readFileSync("data/market-gauges.json", "utf8")); } catch { /* optionnel */ }
  const regime = regimeFromFearGreed(gauges.fear_greed && gauges.fear_greed.value);
  const fresh = selectEmissions({ verdicts, technical, favoris: loadFavoris(), regime, nowIso });
  // Un id ne doit jamais exister deux fois (relance le même jour).
  const ids = new Set(verdicts.map((v) => v.id));
  const toAdd = fresh.filter((v) => !ids.has(v.id));
  if (toAdd.length) writeFileSync("data/verdicts.json", JSON.stringify([...verdicts, ...toAdd], null, 2) + "\n");
  // routine_health : « dernier cycle réussi » = ce robot (le site s'en sert pour la fraîcheur).
  const hist = JSON.parse(readFileSync("data/engine-history.json", "utf8"));
  hist.routine_health = { ...(hist.routine_health || {}), last_success_at: nowIso, consecutive_failures: 0, last_failure_reason: `Émission automatique (GitHub Action emit-verdicts, sans IA) : ${toAdd.length ? `${toAdd.length} verdict(s) émis (${toAdd.map((v) => v.ticker).join(", ")})` : "aucun verdict à émettre ce soir (chaque favori attend l'échéance de son verdict en cours)"}.` };
  writeFileSync("data/engine-history.json", JSON.stringify(hist, null, 2) + "\n");
  console.log(`Émis : ${toAdd.map((v) => `${v.ticker} ${v.verdict}`).join(", ")}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
