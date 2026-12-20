// Avis du jour automatique SANS quota Claude → data/alerts.json (type "avis_du_jour").
// Remplace la routine payante : une phrase construite uniquement à partir de chiffres déjà dans le
// dépôt (dernier relevé du portefeuille, jauge peur/cupidité, répartition des signaux du robot).
// Un seul avis par jour UTC, jamais réécrit. Aucune actualité, aucun conseil : des mesures.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const nb = (n, d = 0) => n.toLocaleString("fr-FR", { minimumFractionDigits: d, maximumFractionDigits: d }).replace(/[\u202f\u00a0]/g, " ");

export function buildAvis({ snapshots, gauges, technical, nowIso }) {
  const snaps = (snapshots || []).filter((s) => typeof s.total_value_eur === "number");
  if (snaps.length === 0) return null;
  const last = snaps[snaps.length - 1];
  const prev = snaps.length > 1 ? snaps[snaps.length - 2] : null;
  const day = prev ? ((last.total_value_eur - prev.total_value_eur) / prev.total_value_eur) * 100 : null;
  const parts = [`Portefeuille à ${nb(last.total_value_eur)} € (${last.total_pnl_pct > 0 ? "+" : ""}${nb(last.total_pnl_pct, 1)} % vs capital investi)`];
  if (day !== null) parts[0] += `, ${day > 0 ? "+" : ""}${nb(day, 1)} % sur 24 h`;
  const fg = gauges && (gauges.fear_greed?.value ?? gauges.fear_greed_value ?? gauges.fearGreed?.value);
  if (typeof fg === "number") parts.push(`peur/cupidité à ${nb(fg)}`);
  const verdicts = Object.values((technical && technical.assets) || {}).map((a) => a.proposed_verdict && a.proposed_verdict.verdict).filter(Boolean);
  let sentiment = null;
  if (day !== null) sentiment = day > 1 ? "positif" : day < -1 ? "négatif" : null;
  let msg = parts.join(" ; ") + ".";
  if (verdicts.length >= 5) {
    const counts = {};
    for (const v of verdicts) counts[v] = (counts[v] || 0) + 1;
    const [top, n] = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
    msg += ` Signal du robot : ${n}/${verdicts.length} en ${top}`;
    msg += n / verdicts.length >= 0.8 ? " — très homogène, à croiser avec la thèse hebdo avant d'agir." : ".";
  }
  const entry = { id: `avis-jour-${nowIso.slice(0, 10)}`, ticker_ou_theme: "PORTEFEUILLE", type: "avis_du_jour", triggered_at: nowIso, message: msg };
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
  const entry = buildAvis({ snapshots: hist && hist.snapshots, gauges: read("data/market-gauges.json"), technical: read("data/technical-favoris.json"), nowIso });
  if (!entry) { console.log("Pas de relevé de portefeuille : avis sauté"); return; }
  list.push(entry);
  writeFileSync("data/alerts.json", JSON.stringify(alerts, null, 2) + "\n");
  console.log("Avis du jour :", entry.message);
}
if (process.argv[1] === fileURLToPath(import.meta.url)) main();
