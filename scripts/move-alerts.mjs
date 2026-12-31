// Alertes « mouvement_jour » : plus de notifications utiles, sans spam. Zéro quota Claude.
// - Favori qui bouge fort sur 24 h (BTC/ETH ≥ 5 %, autres ≥ 10 %, ≥ 7 % si détenu en portefeuille) : 1 alerte max par ticker et par jour.
// - Les 16 favoris de js/config.js sont tous surveillés (avant le 31/12/2026 : 13 seulement, ARB/ONDO/LPT oubliés).
// - Peur/cupidité extrême (≤ 15 ou ≥ 80) : 1 alerte max tous les 7 jours (sinon répétée chaque jour).
// - Max 3 alertes par passage (chaque alerte = 1 notification push). Aucun prix = aucune alerte.
import { fetchRetry } from "./lib/fetch-retry.mjs";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ALERTS_PATH = "data/alerts.json";
const MAX_PER_RUN = 3;
const CORE = new Set(["BTC", "ETH"]);
const CORE_PCT = 5;
const ALT_PCT = 10;
const HELD_ALT_PCT = 7;
const FG_LOW = 15;
const FG_HIGH = 80;
const nbsp = (s) => s.replace(/[\u202f\u00a0]/g, " ");
const fmtPct = (n) => nbsp((n > 0 ? "+" : "") + n.toLocaleString("fr-FR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })) + " %";
const fmtUsd = (n) => nbsp(n >= 1 ? n.toLocaleString("fr-FR", { maximumFractionDigits: 2 }) : n.toLocaleString("fr-FR", { maximumSignificantDigits: 3 })) + " $";

// Message précis : mouvement + contexte mesuré (7 j, volume, RSI, tendance de fond, poids dans le portefeuille).
// Aucune cause inventée : le « pourquoi » n'est jamais affirmé, seulement ce qui est mesuré.
export function moveMessage(m, isHeld) {
  const parts = [`${m.ticker} ${fmtPct(m.change24h)} en 24 h (${fmtUsd(m.price)})`];
  if (Number.isFinite(m.change7d)) parts[0] += `, ${fmtPct(m.change7d)} sur 7 j`;
  parts[0] += ".";
  const ctx = [];
  if (Number.isFinite(m.volume) && Number.isFinite(m.mcap) && m.mcap > 0) {
    const turn = (m.volume / m.mcap) * 100;
    ctx.push(`Volume 24 h = ${turn.toLocaleString("fr-FR", { maximumFractionDigits: 0 })} % de la capitalisation${turn >= 30 ? " (très élevé : mouvement nerveux)" : turn < 3 ? " (faible : mouvement peu confirmé)" : ""}`);
  }
  if (Number.isFinite(m.rsi)) ctx.push(`RSI 14 j ${Math.round(m.rsi)}${m.rsi >= 70 ? " (suracheté)" : m.rsi <= 30 ? " (survendu)" : ""}`);
  if (Number.isFinite(m.gap200)) ctx.push(`${m.gap200 >= 0 ? "+" : "−"}${Math.abs(m.gap200).toFixed(0)} % vs moyenne 200 j`);
  if (ctx.length) parts.push(nbsp(ctx.join(" · ")) + ".");
  if (isHeld) parts.push(`Position détenue${Number.isFinite(m.weightPct) ? ` : ${m.weightPct.toLocaleString("fr-FR", { maximumFractionDigits: 1 })} % du portefeuille` : ""}.`);
  parts.push("Mouvement mesuré, cause non vérifiée : vérifie les actualités avant d'agir.");
  return parts.join(" ");
}

// markets = [{ticker, price, change24h}] ; fearGreed = nombre|null. Fonction pure (testée).
export function buildMoveAlerts(markets, fearGreed, alerts, now = new Date(), held = new Set()) {
  const nowIso = now.toISOString().replace(/\.\d{3}Z$/, "Z");
  const day = nowIso.slice(0, 10).replace(/-/g, "");
  const used = new Set((alerts || []).map((a) => a.id));
  const cands = [];
  for (const m of markets || []) {
    if (!m || typeof m.price !== "number" || typeof m.change24h !== "number" || !Number.isFinite(m.change24h)) continue;
    const isHeld = held.has(m.ticker);
    const thr = CORE.has(m.ticker) ? CORE_PCT : isHeld ? HELD_ALT_PCT : ALT_PCT;
    if (Math.abs(m.change24h) < thr) continue;
    const id = `alert-${day}-${m.ticker.toLowerCase()}-mouvement`;
    if (used.has(id)) continue;
    const up = m.change24h > 0;
    // Pas de répétition d'un même mouvement : même ticker, même sens, déjà notifié il y a moins de 20 h
    // (TAO −12 % deux jours de suite = même information), sauf s'il s'est nettement amplifié (+5 points).
    const sinceIso = new Date(now.getTime() - 20 * 3600000).toISOString();
    const prev = (alerts || []).filter((a) => a.type === "mouvement_jour" && a.ticker_ou_theme === m.ticker && a.sentiment === (up ? "positif" : "négatif") && a.triggered_at >= sinceIso).pop();
    if (prev && !(Number.isFinite(prev.change24h) && Math.abs(m.change24h) >= Math.abs(prev.change24h) + 5)) continue;
    cands.push({
      score: Math.abs(m.change24h) / thr,
      a: {
        id, ticker_ou_theme: m.ticker, type: "mouvement_jour", triggered_at: nowIso, sentiment: up ? "positif" : "négatif",
        change24h: Math.round(m.change24h * 10) / 10,
        message: moveMessage(m, isHeld),
        source: "Calcul automatique (GitHub Action price-alerts) : CoinGecko /coins/markets, variation 24 h",
      },
    });
  }
  cands.sort((x, y) => y.score - x.score);
  const out = cands.slice(0, MAX_PER_RUN).map((c) => c.a);
  if (typeof fearGreed === "number" && out.length < MAX_PER_RUN && (fearGreed <= FG_LOW || fearGreed >= FG_HIGH)) {
    const since = new Date(now.getTime() - 7 * 86400000).toISOString();
    const recent = (alerts || []).some((a) => a.type === "sentiment_extreme" && a.triggered_at >= since);
    if (!recent) {
      const fear = fearGreed <= FG_LOW;
      out.push({
        id: `alert-${day}-sentiment-extreme`, ticker_ou_theme: "MARCHÉ", type: "sentiment_extreme", triggered_at: nowIso,
        sentiment: fear ? "négatif" : "positif",
        message: fear
          ? `Peur extrême (indice ${fearGreed}/100). Historiquement la zone où les investisseurs patients achètent par petites tranches ; jamais tout d'un coup.`
          : `Cupidité extrême (indice ${fearGreed}/100). Zone de prudence : pas d'achat par euphorie, pense à alléger si besoin de liquidités.`,
        source: "alternative.me /fng (Crypto Fear & Greed Index)",
      });
    }
  }
  return out;
}

async function fetchMarkets(favs, qty = {}, tech = {}) {
  const url = `https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&ids=${favs.map((f) => f.cgId).join(",")}&price_change_percentage=24h,7d`;
  const res = await fetchRetry(url, { headers: { accept: "application/json" } });
  if (!res.ok) throw new Error(`CoinGecko HTTP ${res.status}`);
  const byId = Object.fromEntries((await res.json()).map((c) => [c.id, c]));
  const value = (f) => (qty[f.cgId] > 0 && byId[f.cgId]?.current_price ? qty[f.cgId] * byId[f.cgId].current_price : 0);
  const total = favs.reduce((t, f) => t + value(f), 0);
  return favs.map((f) => {
    const c = byId[f.cgId] || {};
    const t = (tech.assets || tech)[f.ticker] || {};
    return {
      ticker: f.ticker, price: c.current_price,
      change24h: c.price_change_percentage_24h_in_currency ?? c.price_change_percentage_24h,
      change7d: c.price_change_percentage_7d_in_currency, volume: c.total_volume, mcap: c.market_cap,
      rsi: t.rsi14, gap200: t.sma200_gap_pct, weightPct: total > 0 && value(f) > 0 ? (value(f) / total) * 100 : null,
    };
  });
}

async function main() {
  // Les 16 favoris viennent de js/config.js (source unique) ; long-term.json n'en couvrait que 13.
  const cfg = readFileSync("js/config.js", "utf8");
  const favs = [...cfg.matchAll(/\{\s*ticker:\s*"([A-Z0-9]+)"[^}]*?cgId:\s*"([a-z0-9-]+)"/g)].map((m) => ({ ticker: m[1], cgId: m[2] }));
  if (favs.length < 10) throw new Error(`liste des favoris illisible (${favs.length})`);
  let held = new Set();
  const qty = {};
  try {
    for (const p of JSON.parse(readFileSync("data/portfolio.json", "utf8")).positions) if (p.qty > 0) qty[p.cgId] = p.qty;
    held = new Set(favs.filter((f) => qty[f.cgId]).map((f) => f.ticker));
  } catch { /* pas de portefeuille lisible : seuils standard */ }
  let tech = {};
  try { tech = JSON.parse(readFileSync("data/technical-favoris.json", "utf8")); } catch { /* contexte technique facultatif */ }
  let fg = null;
  try { fg = JSON.parse(readFileSync("data/market-gauges.json", "utf8")).fear_greed?.value ?? null; } catch { /* absent : pas d'alerte sentiment */ }
  const alertsRaw = readFileSync(ALERTS_PATH, "utf8");
  const alerts = JSON.parse(alertsRaw);
  const fresh = buildMoveAlerts(await fetchMarkets(favs, qty, tech), fg, alerts, new Date(), held);
  if (!fresh.length) return console.log("Aucun mouvement notable.");
  alerts.push(...fresh);
  writeFileSync(ALERTS_PATH, JSON.stringify(alerts, null, 2) + (alertsRaw.endsWith("\n") ? "\n" : ""));
  fresh.forEach((a) => console.log(a.message));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch((e) => { console.error(e.message); process.exit(1); });
