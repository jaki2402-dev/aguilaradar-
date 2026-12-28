// Avis du jour automatique SANS quota Claude → data/alerts.json (type "avis_du_jour").
// Remplace la routine payante : une phrase construite uniquement à partir de chiffres déjà dans le
// dépôt (dernier relevé du portefeuille, jauge peur/cupidité, répartition des signaux du robot).
// Un seul avis par jour UTC, jamais réécrit. Aucune actualité, aucun conseil : des mesures.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const nb = (n, d = 0) => n.toLocaleString("fr-FR", { minimumFractionDigits: d, maximumFractionDigits: d }).replace(/[\u202f\u00a0]/g, " ");

export function buildAvis({ snapshots, gauges, technical, longTerm, etf, deriv, analyse, nowIso }) {
  const snaps = (snapshots || []).filter((s) => typeof s.total_value_eur === "number");
  if (snaps.length === 0) return null;
  const last = snaps[snaps.length - 1];
  const prev = snaps.length > 1 ? snaps[snaps.length - 2] : null;
  const day = prev ? ((last.total_value_eur - prev.total_value_eur) / prev.total_value_eur) * 100 : null;
  const fg = gauges && (gauges.fear_greed?.value ?? gauges.fear_greed_value ?? gauges.fearGreed?.value);
  const lt = (longTerm && Array.isArray(longTerm.positions) ? longTerm.positions : []);
  const by = (v) => lt.filter((p) => p.verdict === v).map((p) => p.ticker);
  const acc = by("ACCUMULER"), hold = by("CONSERVER"), trim = by("ALLÉGER");
  // Règle de l'utilisateur pour renforcer BTC/ETH : 3 séances consécutives d'entrées nettes d'ETF.
  const flows = (etf && Array.isArray(etf.btc) ? etf.btc : []).slice(-3);
  const etfOk = flows.length === 3 && flows.every((f) => f.net_musd > 0);
  const etf3 = flows.length ? flows.reduce((a, f) => a + f.net_musd, 0) : null;
  let sentiment = null;
  if (day !== null) sentiment = day > 1 ? "positif" : day < -1 ? "négatif" : null;
  const head = `PATIENCE : acheter par petites tranches, ne rien vendre dans la panique.`;
  const state = [`Portefeuille ${nb(last.total_value_eur)} € (${last.total_pnl_pct > 0 ? "+" : ""}${nb(last.total_pnl_pct, 1)} % vs investi${day !== null ? `, ${day > 0 ? "+" : ""}${nb(day, 1)} % sur 24 h` : ""})`];
  if (typeof fg === "number") state.push(`peur/cupidité ${nb(fg)}`);
  if (etf3 !== null) state.push(`ETF BTC 3 séances ${etf3 > 0 ? "+" : ""}${nb(etf3)} M$ (${etfOk ? "entrées confirmées" : "sorties : contexte, pas un blocage"})`);
  const lines = [head]; // l'action d'abord ; les chiffres d'état viennent juste après les actions (voir plus bas)
  if (lt.length) {
    const core = acc.filter((t) => t === "BTC" || t === "ETH");
    const sat = acc.filter((t) => t !== "BTC" && t !== "ETH");
    if (core.length) {
      // Logique d'investisseur long terme : en peur extrême et très loin du plus haut, on achète
      // par tranches (jamais tout d'un coup). 2e tranche : dans 30 jours OU si le prix recule de
      // 15 % de plus (on achète moins cher, pas plus haut). Les flux ETF informent, ne bloquent pas.
      const lvl = (t) => {
        const p = lt.find((x) => x.ticker === t);
        if (!p || !p.price_at_issue) return null;
        const v = p.price_at_issue * 0.85;
        const r = v >= 1000 ? Math.round(v / 100) * 100 : Math.round(v);
        return `${nb(r)} $`;
      };
      const parts = core.map((t) => { const l = lvl(t); return l ? `${t} (2e tranche sous ${l} ou dans 30 j)` : t; });
      lines.push(`ACHETER 1/3 de la mise maintenant : ${parts.join(" ; ")}.`);
    }
    if (sat.length) lines.push(`ACCUMULER en petites tranches : ${sat.join(", ")}.`);
    const sw = longTerm.portfolio && longTerm.portfolio.satellite_weight_pct;
    const sc = longTerm.portfolio && longTerm.portfolio.satellite_total_cap_pct;
    if (Number.isFinite(sw) && Number.isFinite(sc) && sw > sc) lines.push(`TROP D'ALTCOINS : ${nb(sw, 0)} % du portefeuille (plafond ${nb(sc)} %). Pas d'argent neuf dedans ; finance le cœur BTC/ETH en allégeant les plus faibles.`);
    // Le moteur court terme (14 j) suit la direction mesurée des prix : en marché baissier il dit VENTE
    // presque partout. Ce n'est pas un ordre de vente et ça ne contredit pas l'achat par tranches du long
    // terme : on l'écrit une fois, au lieu de laisser croire à deux avis opposés.
    const rv = Object.values((technical && technical.assets) || {}).map((a) => a.proposed_verdict && a.proposed_verdict.verdict).filter(Boolean);
    if (rv.length >= 5) {
      const nSell = rv.filter((v) => v === "VENTE").length;
      if (nSell / rv.length >= 0.6) lines.push(`Moteur court terme : ${nSell}/${rv.length} en VENTE = il constate la baisse en cours sur 14 j, ce n'est pas un ordre de vente. Le long terme achète par tranches parce que le prix baisse.`);
    }
    const dv = deriv && deriv.assets && deriv.assets.BTC && deriv.assets.BTC.verdict;
    if (dv && ["squeeze", "long_flush", "crowded_short"].includes(dv.code)) lines.push(`DÉRIVÉS BTC : ${dv.label}. Signal indirect : un rebond de ce type n'est pas une demande nouvelle, ne pas courir après.`);
    if (analyse && typeof analyse.explication === "string" && analyse.explication && /^20/.test(String(analyse.updated_at || "")) && nowIso.slice(0, 10) === String(analyse.updated_at).slice(0, 10)) lines.push(`POURQUOI (IA, certitude ${analyse.certitude || "faible"}) : ${analyse.explication}`);
    if (hold.length) lines.push(`GARDER sans argent neuf : ${hold.join(", ")}.`);
    if (trim.length) lines.push(`ALLÉGER si tu as besoin de liquidités : ${trim.join(", ")}.`);
  } else {
    const verdicts = Object.values((technical && technical.assets) || {}).map((a) => a.proposed_verdict && a.proposed_verdict.verdict).filter(Boolean);
    if (verdicts.length >= 5) {
      const counts = {};
      for (const v of verdicts) counts[v] = (counts[v] || 0) + 1;
      const [top, n] = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
      lines.push(`Signal du robot : ${n}/${verdicts.length} en ${top}.`);
    }
  }
  lines.push(state.join(" · ") + "."); // contexte chiffré en dernier : la morale et les actions passent avant
  const entry = { id: `avis-jour-${nowIso.slice(0, 10)}`, ticker_ou_theme: "PORTEFEUILLE", type: "avis_du_jour", triggered_at: nowIso, message: lines.join("\n") };
  if (sentiment) entry.sentiment = sentiment;
  return entry;
}

function main() {
  const alerts = JSON.parse(readFileSync("data/alerts.json", "utf8"));
  const list = Array.isArray(alerts) ? alerts : alerts.alerts;
  const nowIso = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  if (list.some((a) => a.id === `avis-jour-${nowIso.slice(0, 10)}`)) { console.log("Avis du jour déjà écrit aujourd'hui"); return; }
  const read = (p) => { try { return JSON.parse(readFileSync(p, "utf8")); } catch { return null; } };
  const hist = read("data/portfolio-history.json");
  const entry = buildAvis({ snapshots: hist && hist.snapshots, gauges: read("data/market-gauges.json"), technical: read("data/technical-favoris.json"), longTerm: read("data/long-term.json"), etf: read("data/etf-flows.json"), deriv: read("data/derivatives.json"), analyse: read("data/analyse-ia.json"), nowIso });
  if (!entry) { console.log("Pas de relevé de portefeuille : avis sauté"); return; }
  list.push(entry);
  writeFileSync("data/alerts.json", JSON.stringify(alerts, null, 2) + "\n");
  console.log("Avis du jour :", entry.message);
}
if (process.argv[1] === fileURLToPath(import.meta.url)) main();
