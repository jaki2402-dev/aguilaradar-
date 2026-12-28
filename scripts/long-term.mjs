// Moteur LONG TERME (créé le 21/12/2026, demande de l'utilisateur : investisseur patient, pas trader)
// → data/long-term.json. Zéro quota Claude, lancé par technical-daily.
// Il ne prédit pas le prochain mouvement : il applique des règles d'investisseur patient —
//  1. qualité d'abord : on n'ajoute jamais d'argent à une thèse affaiblie (ne pas « moyenner à la baisse »
//     un actif qui ne reviendra peut-être jamais : la grande majorité des altcoins des cycles passés
//     est restée à -90 %) ;
//  2. prix ensuite : repli depuis le plus haut, valorisation, peur du marché (la peur extrême est un
//     signal d'achat PROGRESSIF, l'euphorie un signal de prudence) ;
//  3. taille : poids plafonné par altcoin, cœur BTC/ETH, achats par tranches jamais en une fois ;
//  4. patience : un verdict ne change pas avant 14 jours (hystérésis) ; évalué à 3, 6 et 12 mois.
// Verdicts : ACCUMULER / CONSERVER / ALLÉGER. Jamais de chiffre inventé : donnée absente = règle non appliquée.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const CORE = ["BTC", "ETH"];
export const SATELLITE_CAP_PCT = 8;
// Plafond de l'ENSEMBLE des altcoins (choix de prudence, pas une vérité mesurée) : tant que les
// satellites pèsent plus, aucun argent neuf ne va dans un satellite — il va au cœur (BTC/ETH).
export const TOTAL_SATELLITE_CAP_PCT = 30;
const RULE_VERSION = 2;
export const MIN_DAYS_BETWEEN_CHANGES = 14;
const HORIZONS = { m3: 90, m6: 180, m12: 365 };
const ACCEPTED = ["conserver", "accumuler", "renforcer", "accumuler progressivement"];

const addDays = (iso, d) => new Date(new Date(iso).getTime() + d * 86400000).toISOString().replace(/\.\d{3}Z$/, "Z");
const daysBetween = (a, b) => (new Date(b).getTime() - new Date(a).getTime()) / 86400000;
const r1 = (n) => (Number.isFinite(n) ? Math.round(n * 10) / 10 : null);

// Attractivité du prix, 0-9 : profondeur du repli (0-4) + valorisation (0-2) + écart MM200 (0-1) + peur du marché (-2..+2).
export function zoneScore(t, fearGreed) {
  let s = 0;
  const parts = [];
  const dd = t.drawdown_from_365d_high_pct;
  if (Number.isFinite(dd)) {
    const p = dd <= -60 ? 4 : dd <= -40 ? 3 : dd <= -25 ? 2 : dd <= -10 ? 1 : 0;
    s += p; parts.push(`repli de ${r1(Math.abs(dd))} % depuis le plus haut 1 an (+${p})`);
  }
  const vs = t.valuation && t.valuation.score;
  if (Number.isFinite(vs)) { const p = Math.round((vs / 10) * 2); s += p; parts.push(`valorisation relative ${vs}/10 (+${p})`); }
  const gap = t.sma200_gap_pct;
  if (Number.isFinite(gap) && gap <= -30) { s += 1; parts.push(`${r1(Math.abs(gap))} % sous la moyenne 200 j (+1)`); }
  if (Number.isFinite(fearGreed)) {
    const p = fearGreed <= 25 ? 2 : fearGreed <= 45 ? 1 : fearGreed >= 75 ? -2 : fearGreed >= 60 ? -1 : 0;
    s += p; parts.push(`peur/cupidité ${fearGreed} (${p >= 0 ? "+" : ""}${p})`);
  }
  return { score: Math.max(0, s), parts };
}

// Qualité : le cœur (BTC/ETH) passe sauf thèse « Réduire » ; un satellite exige une thèse acceptée ET une
// conviction ≥ 4/10. Sans thèse : non validé (jamais deviné).
export function quality(ticker, thesis) {
  const rec = thesis && String(thesis.recommendation || "").toLowerCase();
  const conv = thesis && Number.isFinite(thesis.conviction) ? thesis.conviction : null;
  if (!thesis) return { ok: false, label: "thèse absente", conviction: null, recommendation: null };
  if (/r[ée]duire|all[ée]ger|vendre/.test(rec)) return { ok: false, label: "thèse en recul", conviction: conv, recommendation: thesis.recommendation, broken: true };
  if (CORE.includes(ticker)) return { ok: true, label: "cœur du portefeuille", conviction: conv, recommendation: thesis.recommendation };
  if (ACCEPTED.includes(rec) && conv !== null && conv >= 4) return { ok: true, label: "thèse validée", conviction: conv, recommendation: thesis.recommendation };
  return { ok: false, label: conv !== null && conv <= 2 ? "thèse faible" : "thèse non validée", conviction: conv, recommendation: thesis.recommendation, weak: conv !== null && conv <= 2 };
}

export function decide({ ticker, weightPct, q, zone, satTotalPct = 0 }) {
  const core = CORE.includes(ticker);
  const reasons = [];
  if (q.broken) return { verdict: "ALLÉGER", reasons: [`thèse hebdo en recul (${q.recommendation})`, "décision sur la thèse, pas sur le P&L : ne pas vendre par panique"] };
  if (!core && q.weak) return { verdict: "ALLÉGER", reasons: [`thèse faible (${q.conviction}/10) : un poids ne se justifie que sur une conviction`, "redéployer progressivement vers le cœur, sans vendre d'un coup"] };
  if (!core && weightPct > SATELLITE_CAP_PCT * 1.5) return { verdict: "ALLÉGER", reasons: [`poids ${r1(weightPct)} % au-dessus de 1,5 × le plafond de ${SATELLITE_CAP_PCT} % par altcoin`] };
  if (!core && satTotalPct > TOTAL_SATELLITE_CAP_PCT && q.ok && zone.score >= 5) {
    return { verdict: "CONSERVER", reasons: [`les altcoins pèsent ${r1(satTotalPct)} % du portefeuille (plafond ${TOTAL_SATELLITE_CAP_PCT} %) : l'argent neuf va au cœur BTC/ETH, pas ici`] };
  }
  if (q.ok && zone.score >= 5 && (core || weightPct < SATELLITE_CAP_PCT)) {
    return { verdict: "ACCUMULER", reasons: [...zone.parts, core ? "cœur du portefeuille : zone d'achat progressif" : `poids ${r1(weightPct)} % sous le plafond de ${SATELLITE_CAP_PCT} %`], tranche: "1/3 de la mise prévue, puis réévaluer dans 30 jours (jamais tout d'un coup)" };
  }
  if (!q.ok) reasons.push(`pas de nouvel argent : ${q.label}${q.conviction !== null ? ` (${q.conviction}/10)` : ""}`);
  else if (zone.score < 5) reasons.push(`prix pas assez attractif (score ${zone.score}/9, seuil 5)`);
  else reasons.push(`poids ${r1(weightPct)} % déjà au plafond de ${SATELLITE_CAP_PCT} %`);
  return { verdict: "CONSERVER", reasons };
}

// « Santé du projet » : uniquement des mesures gratuites et vérifiables. Une baisse de prix SEULE
// n'est pas une preuve qu'un projet est mauvais ; on compte des signaux indépendants du prix brut.
export function health(t, btcT) {
  const sig = [];
  const c90 = t.change_pct && t.change_pct["90d"];
  const b90 = btcT && btcT.change_pct && btcT.change_pct["90d"];
  if (Number.isFinite(c90) && Number.isFinite(b90) && c90 - b90 < -20) sig.push(`fait ${r1(c90 - b90)} points de moins que le bitcoin sur 90 jours`);
  const sp = t.supply || {};
  if (sp.market_cap_usd && sp.fdv_usd && sp.fdv_usd / sp.market_cap_usd >= 1.5) sig.push(`valeur totale ${r1(sp.fdv_usd / sp.market_cap_usd)} × la capitalisation : beaucoup de jetons restent à débloquer (dilution)`);
  if (sp.market_cap_usd && sp.volume_24h_usd && (sp.volume_24h_usd / sp.market_cap_usd) * 100 < 1) sig.push(`échanges quasi inexistants (${r1((sp.volume_24h_usd / sp.market_cap_usd) * 100)} % de la capitalisation par jour)`);
  if (Number.isFinite(t.drawdown_from_365d_high_pct) && t.drawdown_from_365d_high_pct <= -80) sig.push(`${r1(t.drawdown_from_365d_high_pct)} % depuis le plus haut sur un an`);
  const level = sig.length >= 3 ? "PREUVES CUMULÉES" : sig.length === 2 ? "À SURVEILLER" : "RIEN DE GRAVE";
  return { level, signals: sig, note: "La baisse du prix seule n'est pas une preuve. Ces signaux ne remplacent pas l'étude du projet (équipe, usage réel, revenus)." };
}

function resolveHorizons(entry, price, btcPrice, btcAtIssue, nowIso) {
  for (const [k, h] of Object.entries(entry.horizons)) {
    if (h.status !== "pending" || nowIso < h.check_at || !Number.isFinite(price)) continue;
    const move = r1(((price - entry.price_at_issue) / entry.price_at_issue) * 100);
    const btcMove = Number.isFinite(btcPrice) && Number.isFinite(btcAtIssue) ? r1(((btcPrice - btcAtIssue) / btcAtIssue) * 100) : null;
    h.status = "resolved";
    h.outcome = { price_at_check: price, move_pct: move, btc_move_pct: btcMove, validated: entry.verdict === "ACCUMULER" ? move > 0 : entry.verdict === "ALLÉGER" ? move < 0 : null, checked_at: nowIso };
  }
}

// Fonction pure : retourne le nouveau contenu du fichier.
// Plan d'achat par paliers (verdict ACCUMULER seulement) : RÈGLE DE PATIENCE ancrée sur le prix et la date d'émission
// du verdict (le plan ne dérive donc pas d'un jour à l'autre) — ce n'est ni une prévision ni un niveau « magique » :
// palier 1 maintenant, palier 2 si le prix recule de 15 % OU après 30 jours, palier 3 à -30 % OU 60 jours.
// Un projet dont la santé n'est plus « RIEN DE GRAVE » met le plan en pause (la baisse seule n'est pas une preuve,
// mais un signal de santé oui). `state` est calculé ici : le site n'affiche que le résultat.
export function buildPlan({ verdict, priceAtIssue, issuedAt, priceNow, healthLevel, nowIso }) {
  if (verdict !== "ACCUMULER" || !Number.isFinite(priceAtIssue) || priceAtIssue <= 0 || !issuedAt) return null;
  const steps = [
    { n: 1, share: "1/3", below_price: null, not_before: issuedAt },
    { n: 2, share: "1/3", below_price: priceAtIssue * 0.85, not_before: addDays(issuedAt, 30) },
    { n: 3, share: "1/3", below_price: priceAtIssue * 0.7, not_before: addDays(issuedAt, 60) },
  ].map((x) => {
    const byPrice = x.below_price !== null && Number.isFinite(priceNow) && priceNow <= x.below_price;
    const byDate = Date.parse(nowIso) >= Date.parse(x.not_before);
    return { n: x.n, share: x.share, below_price: x.below_price === null ? null : Number(x.below_price.toPrecision(4)), not_before: x.not_before.slice(0, 10), reached: x.n === 1 ? true : byPrice || byDate, reason: x.n === 1 ? "maintenant" : byPrice ? "prix atteint" : byDate ? "délai écoulé" : "à venir" };
  });
  const paused = healthLevel && healthLevel !== "RIEN DE GRAVE";
  return { basis: "règle de patience, pas une prévision", paused: !!paused, steps };
}

export function build({ favoris, portfolio, technical, thesis, gauges, previous, nowIso }) {
  const fg = gauges && gauges.fear_greed && Number.isFinite(gauges.fear_greed.value) ? gauges.fear_greed.value : null;
  const held = (portfolio.positions || []).filter((p) => p.qty > 0);
  const rows = [];
  let totalUsd = 0;
  for (const p of held) {
    const f = favoris.find((x) => x.cgId === p.cgId);
    const t = f && technical.assets[f.ticker];
    if (!f || !t || !Number.isFinite(t.price_usd)) continue;
    const usd = p.qty * t.price_usd;
    totalUsd += usd;
    rows.push({ f, t, p, usd });
  }
  const prevBy = new Map(((previous && previous.positions) || []).map((x) => [x.ticker, x]));
  const btcNow = technical.assets.BTC && technical.assets.BTC.price_usd;
  const satTotalPct = totalUsd ? (rows.filter((r) => !CORE.includes(r.f.ticker)).reduce((a, r) => a + r.usd, 0) / totalUsd) * 100 : 0;
  const positions = rows.map(({ f, t, usd }) => {
    const weightPct = totalUsd ? (usd / totalUsd) * 100 : 0;
    const th = thesis && thesis.positions ? thesis.positions[f.cgId] : null;
    const q = quality(f.ticker, th);
    const zone = zoneScore(t, fg);
    const d = decide({ ticker: f.ticker, weightPct, q, zone, satTotalPct });
    const prev = prevBy.get(f.ticker);
    let { verdict, reasons, tranche } = d;
    let issued_at = nowIso, price_at_issue = t.price_usd, horizons, btc_at_issue = btcNow;
    let held_back = false;
    if (prev && prev.issued_at) {
      const age = daysBetween(prev.issued_at, nowIso);
      // rule_v : un changement de RÈGLE (v2 = plafond total des altcoins, 23/12/2026) s'applique tout de suite ;
      // le délai de 14 jours ne protège que des allers-retours dus au prix.
      if (prev.verdict !== verdict && age < MIN_DAYS_BETWEEN_CHANGES && prev.rule_v === RULE_VERSION) {
        held_back = true; verdict = prev.verdict; reasons = [...(prev.reasons || [])]; tranche = prev.tranche;
        reasons.push(`signal du jour : ${d.verdict} — non appliqué avant ${MIN_DAYS_BETWEEN_CHANGES} jours (patience)`);
      }
      if (prev.verdict === verdict) { issued_at = prev.issued_at; price_at_issue = prev.price_at_issue; horizons = prev.horizons; btc_at_issue = prev.btc_at_issue; }
    }
    if (!horizons) horizons = Object.fromEntries(Object.entries(HORIZONS).map(([k, h]) => [k, { check_at: addDays(nowIso, h), status: "pending", outcome: null }]));
    const entry = { health: health(t, technical.assets.BTC), ticker: f.ticker, cgId: f.cgId, role: CORE.includes(f.ticker) ? "cœur" : "satellite", weight_pct: r1(weightPct), verdict, reasons, ...(tranche ? { tranche } : {}),
      rule_v: RULE_VERSION, quality: q.label, conviction: q.conviction, zone_score: zone.score,
      measures: { drawdown_365d_pct: t.drawdown_from_365d_high_pct ?? null, sma200_gap_pct: t.sma200_gap_pct ?? null, valuation_score: t.valuation ? t.valuation.score : null, fear_greed: fg },
      issued_at, price_at_issue, btc_at_issue, held_back, horizons };
    entry.plan = buildPlan({ verdict, priceAtIssue: price_at_issue, issuedAt: issued_at, priceNow: t.price_usd, healthLevel: entry.health && entry.health.level, nowIso });
    resolveHorizons(entry, t.price_usd, btcNow, btc_at_issue, nowIso);
    return entry;
  });
  const core = positions.filter((p) => p.role === "cœur").reduce((a, p) => a + p.weight_pct, 0);
  const counts = positions.reduce((a, p) => ((a[p.verdict] = (a[p.verdict] || 0) + 1), a), {});
  return {
    updated_at: nowIso,
    method: "Moteur long terme : qualité de la thèse d'abord, prix ensuite, taille enfin ; verdict stable 14 jours minimum ; évalué à 3, 6 et 12 mois. Ce n'est pas une prévision de cours ni un conseil en investissement.",
    market: { fear_greed: fg, note: fg === null ? "Peur/cupidité indisponible : composante non appliquée." : fg <= 25 ? "Peur extrême : historiquement les acheteurs patients s'y renforcent par tranches, jamais en une fois." : fg >= 75 ? "Euphorie : prudence sur les nouveaux achats." : "Sentiment intermédiaire." },
    portfolio: { core_weight_pct: r1(core), satellite_weight_pct: r1(satTotalPct), satellite_cap_pct: SATELLITE_CAP_PCT, satellite_total_cap_pct: TOTAL_SATELLITE_CAP_PCT, verdict_counts: counts },
    evidence: [
      { claim: "Environ 73 à 81 % des nouveaux investisseurs particuliers en bitcoin ont perdu de l'argent entre 2015 et 2022, car ils achetaient surtout quand le prix était déjà haut ; pendant ce temps les très gros porteurs vendaient (étude de la BRI, 2022). Le chiffre « 99 % » n'est PAS établi.", source: "BRI, « Crypto trading and Bitcoin prices » (2022), relayé par Bloomberg/The Register" },
      { claim: "Les très gros porteurs (≥ 10 000 BTC) ont accumulé pendant des replis alors que les petits porteurs vendaient (Glassnode, début 2026) ; des analystes de Santiment notent que cela a « souvent » précédé des hausses durables. C'est une tendance observée, pas une garantie.", source: "CoinDesk/Yahoo Finance (Glassnode), BeInCrypto (Santiment)" },
      { claim: "Près des deux tiers des 100 premiers altcoins de 2021 ont perdu plus de 90 % ; 83 % des cryptos au sommet de 2018 étaient encore à -90 % : « acheter ce qui a beaucoup baissé » ne protège pas, d'où le filtre de qualité avant tout renfort.", source: "Fortune/CoinMarketCap (06/11/2026), Cointelegraph/Messari" },
    ],
    positions,
    // Bilan des ventes passées : saisi à la main, jamais effacé par le recalcul du soir.
    ...(previous && previous.past_decisions ? { past_decisions: previous.past_decisions } : {}),
  };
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
  const read = (p) => (existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : null);
  const nowIso = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  const technical = read("data/technical-favoris.json");
  const portfolio = read("data/portfolio.json");
  if (!technical || !portfolio) { console.log("Données techniques ou portefeuille absentes : moteur long terme sauté"); return; }
  const out = build({ favoris: loadFavoris(), portfolio, technical, thesis: read("data/portfolio-thesis.json"), gauges: read("data/market-gauges.json"), previous: read("data/long-term.json"), nowIso });
  writeFileSync("data/long-term.json", JSON.stringify(out, null, 2) + "\n");
  console.log("Long terme :", JSON.stringify(out.portfolio.verdict_counts));
}
if (process.argv[1] === fileURLToPath(import.meta.url)) main();
