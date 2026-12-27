// Robot « Pia » — marchés de prédiction Polymarket (API publique Gamma, sans clé, zéro quota Claude).
// Ce que c'est : la probabilité IMPLICITE que des parieurs donnent à un événement (Fed, récession, frappe sur Cuba,
// prix du bitcoin, régulation…). Ce n'est PAS une prévision fiable : marchés parfois minces, biais de parieurs,
// jamais utilisé comme règle de verdict (aucune validation possible sur nos données) — lu par Victor comme CONTEXTE
// et suivi dans le temps (variation depuis le relevé précédent) pour voir si le consensus bouge.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { fetchRetry } from "./lib/fetch-retry.mjs";

const PATH = "data/polymarket.json";
const API = "https://gamma-api.polymarket.com/markets";
const MIN_VOLUME_USD = 50000; // en dessous : marché trop mince pour qu'un pourcentage veuille dire quelque chose
const PER_THEME = 3;
const KEEP_POINTS = 60;
export const THEMES = [
  ["fed", "Fed et taux", /\b(fed|fomc|rate cut|rate hike|interest rate|powell)\b/i],
  ["recession", "Récession et économie US", /\b(recession|unemployment|inflation|cpi|gdp)\b/i],
  ["bitcoin", "Prix du bitcoin", /\b(bitcoin|btc)\b/i],
  ["ethereum", "Prix de l'ether", /\b(ethereum|ether|eth)\b/i],
  ["regulation", "Crypto : régulation et ETF", /\b(sec|etf|stablecoin|clarity act|crypto (bill|market structure)|tether|coinbase|binance)\b/i],
  ["geopolitique", "Géopolitique", /\b(cuba|venezuela|iran|israel|ukraine|russia|china|taiwan|nato)\b.*\b(strike|war|invade|invasion|attack|ceasefire|military|clash|regime)\b|\b(strike|war|invade|invasion|attack|ceasefire|military|clash)\b.*\b(cuba|venezuela|iran|israel|ukraine|russia|china|taiwan)\b/i],
  ["tarifs", "Droits de douane", /\b(tariffs?)\b/i],
];

const num = (x) => { const n = Number(x); return Number.isFinite(n) ? n : null; };
const r1 = (n) => Math.round(n * 10) / 10;

// Un marché Gamma → { id, question, yes_pct, volume_usd, end_date, url } ou null (pas binaire Oui/Non, pas de prix…).
export function normalize(m) {
  try {
    const outcomes = typeof m.outcomes === "string" ? JSON.parse(m.outcomes) : m.outcomes;
    const prices = typeof m.outcomePrices === "string" ? JSON.parse(m.outcomePrices) : m.outcomePrices;
    if (!Array.isArray(outcomes) || outcomes.length !== 2 || !Array.isArray(prices)) return null;
    const yesIdx = outcomes.findIndex((o) => String(o).toLowerCase() === "yes");
    const p = yesIdx >= 0 ? num(prices[yesIdx]) : null;
    const vol = num(m.volumeNum ?? m.volume);
    if (p === null || p < 0 || p > 1 || vol === null || !m.question || !m.slug || m.closed) return null;
    return { id: String(m.id), question: String(m.question), yes_pct: r1(p * 100), volume_usd: Math.round(vol), end_date: m.endDate ? String(m.endDate).slice(0, 10) : null, url: `https://polymarket.com/market/${m.slug}` };
  } catch { return null; }
}

// Classe les marchés par thème (premier thème qui correspond), garde les plus échangés, ajoute la variation depuis
// l'historique propre au robot (jamais une variation inventée : absente tant qu'on n'a pas 2 relevés).
export function buildThemes(markets, history, today) {
  const hist = history || {};
  const by = Object.fromEntries(THEMES.map(([k]) => [k, []]));
  for (const raw of markets) {
    const m = normalize(raw);
    if (!m || m.volume_usd < MIN_VOLUME_USD) continue;
    const t = THEMES.find(([, , re]) => re.test(m.question));
    if (t) by[t[0]].push(m);
  }
  const themes = [];
  const newHist = { ...hist };
  for (const [key, label] of THEMES) {
    const picked = by[key].sort((a, b) => b.volume_usd - a.volume_usd).slice(0, PER_THEME).map((m) => {
      const pts = (hist[m.id] || []).filter((x) => x.d !== today);
      const prev = pts.length ? pts[pts.length - 1] : null;
      newHist[m.id] = [...pts, { d: today, p: m.yes_pct }].slice(-KEEP_POINTS);
      return { ...m, change_pts: prev ? r1(m.yes_pct - prev.p) : null, since: prev ? prev.d : null };
    });
    if (picked.length) themes.push({ key, label, markets: picked });
  }
  return { themes, history: newHist };
}

async function main() {
  const now = new Date();
  const today = now.toISOString().slice(0, 10);
  let previous = null;
  try { previous = JSON.parse(readFileSync(PATH, "utf-8")); } catch { previous = null; }
  const all = [];
  const errors = [];
  for (const offset of [0, 500]) {
    try {
      const res = await fetchRetry(`${API}?active=true&closed=false&limit=500&offset=${offset}&order=volume24hr&ascending=false`, { headers: { accept: "application/json", "user-agent": "AguilaRadar/1.0" } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const page = await res.json();
      if (!Array.isArray(page)) throw new Error("réponse inattendue");
      all.push(...page);
    } catch (e) { errors.push(`offset ${offset} : ${e.message}`); }
  }
  if (!all.length) { console.error("Polymarket injoignable, fichier laissé tel quel :", errors.join(" ; ")); return; }
  const { themes, history } = buildThemes(all, previous && previous.history, today);
  const out = { updated_at: now.toISOString().replace(/\.\d{3}Z$/, "Z"), source: "Polymarket (API publique Gamma)", note: "Probabilité implicite des parieurs, pas une prévision. Marchés < 50 000 $ de volume exclus.", themes, history, errors };
  writeFileSync(PATH, JSON.stringify(out, null, 2) + "\n");
  console.log(`${themes.map((t) => `${t.label} (${t.markets.length})`).join(", ") || "aucun thème"}${errors.length ? ` ; erreurs : ${errors.join(" ; ")}` : ""}`);
}
if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch((e) => { console.error(e.message); process.exit(1); });
