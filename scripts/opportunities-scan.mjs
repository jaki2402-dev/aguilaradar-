// Criblage d'opportunités SANS quota Claude (plan gratuit) → data/opportunities.json.
// Remplace la routine payante `opportunites-quotidien` : CoinGecko /coins/markets (Top 200, EUR),
// exclut memecoins / stablecoins / jetons enveloppés ou tokenisés, score simple et transparent,
// déduplique contre les cgId déjà suivis (actifs + archivés), max 3 nouvelles entrées par passage.
// Le score mesure un repli récent sur un actif liquide — PAS une prédiction. Jamais de chiffre
// deviné : champ absent côté API = null. Résolution des horizons = robot resolve-due.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const PATH = "data/opportunities.json";
const MAX_NEW = 3;
const THRESHOLD_PCT = 5;
const API = "https://api.coingecko.com/api/v3/coins/markets?vs_currency=eur&order=market_cap_desc&per_page=200&page=1&sparkline=false&price_change_percentage=7d,30d";

// Règle absolue de l'utilisateur : jamais de memecoin.
const MEME = new Set(["dogecoin", "shiba-inu", "pepe", "official-trump", "bonk", "dogwifcoin", "floki", "brett", "mog-coin", "popcat", "pudgy-penguins", "fartcoin", "pengu", "turbo", "book-of-meme", "cat-in-a-dogs-world", "gigachad-2", "neiro-3", "peanut-the-squirrel", "goatseus-maximus", "moo-deng", "spx6900", "useless-coin", "dogelon-mars", "baby-doge-coin", "milady-meme-coin", "notcoin", "dogs-2", "catizen", "hamster-kombat", "memecore", "trump", "melania-meme", "sundog", "pump-fun"]);
const MEME_SYMBOLS = new Set(["doge", "shib", "pepe", "trump", "bonk", "wif", "floki", "brett", "mog", "popcat", "fartcoin", "pengu", "turbo", "neiro", "pnut", "goat", "spx", "melania", "pump"]);
const STABLE_SYMBOLS = new Set(["usdt", "usdc", "dai", "usde", "usds", "fdusd", "pyusd", "tusd", "usdd", "usdp", "gusd", "usd1", "usdg", "rlusd", "susds", "susde", "busd", "frax", "lusd", "eurc", "eurt", "usdy", "usdtb", "buidl", "usdf", "usdx"]);
const WRAPPED = /(wrapped|staked|restaked|bridged|heloc|tokenized|treasury|liquid staking|\bsteth\b|\bwbtc\b|\bweth\b|\bcbbtc\b|\bwsteth\b)/i;

export function isExcluded(c) {
  const sym = (c.symbol || "").toLowerCase();
  if (MEME.has(c.id) || MEME_SYMBOLS.has(sym)) return "meme";
  if (STABLE_SYMBOLS.has(sym)) return "stable";
  if (typeof c.current_price === "number" && c.current_price > 0.2 && c.current_price < 2 && Math.abs(c.price_change_percentage_7d_in_currency ?? 99) < 0.6 && Math.abs(c.price_change_percentage_24h ?? 99) < 0.3) return "stable";
  if (WRAPPED.test(`${c.name} ${c.id}`)) return "wrapped";
  return null;
}

// Score 0-10 : repli à 7 j (le plus fort pesant 5 pts, plafonné à -30 %), distance sous le plus
// haut historique (3 pts, plafonnée à -80 %), bonus de liquidité (rang ≤ 100 : 1 pt, rang ≤ 30 : 2 pts).
// Exclusion si volume/capitalisation > 25 % (spéculation) ou repli 24 h > 12 % (chute en cours).
export function scoreOpportunity(c) {
  const d7 = c.price_change_percentage_7d_in_currency;
  const d24 = c.price_change_percentage_24h;
  const ath = c.ath_change_percentage;
  if (typeof d7 !== "number" || typeof d24 !== "number" || typeof ath !== "number") return null;
  if (!c.market_cap || c.total_volume / c.market_cap > 0.25) return null;
  if (d7 > -8 || d7 < -35 || d24 < -12) return null;
  const s = Math.min(5, (Math.abs(d7) / 30) * 5) + Math.min(3, (Math.abs(ath) / 80) * 3) + (c.market_cap_rank <= 30 ? 2 : c.market_cap_rank <= 100 ? 1 : 0);
  return Math.round(Math.min(10, s) * 10) / 10;
}

const addIso = (iso, h) => new Date(new Date(iso).getTime() + h * 3600000).toISOString().replace(/\.\d{3}Z$/, "Z");
const horizon = (iso, h) => ({ check_at: addIso(iso, h), status: "pending", outcome: null });
const r2 = (n) => (typeof n === "number" ? Math.round(n * 100) / 100 : null);
const fmt = (n) => (n == null ? "n/d" : n.toLocaleString("fr-FR", { maximumFractionDigits: 1 }));

export function buildEntry(c, score, nowIso) {
  const d7 = r2(c.price_change_percentage_7d_in_currency);
  return {
    id: `opp-${nowIso.slice(0, 10).replace(/-/g, "")}-${c.symbol.toLowerCase()}`,
    ticker: c.symbol.toUpperCase(), name: c.name, cgId: c.id, image: c.image || null,
    price_eur: c.current_price, market_cap: c.market_cap, market_cap_rank: c.market_cap_rank,
    change_24h_pct: r2(c.price_change_percentage_24h), change_7d_pct: d7,
    change_30d_pct: r2(c.price_change_percentage_30d_in_currency), ath_change_pct: r2(c.ath_change_percentage),
    opportunity_score: score, recognized: c.market_cap_rank <= 100, sparkline: [], tags: [],
    reason: `Repli de ${fmt(d7)} % sur 7 j, à ${fmt(r2(c.ath_change_percentage))} % de son plus haut historique, rang ${c.market_cap_rank}, liquidité normale. Repère mesuré sur les cours du ${nowIso.slice(0, 10)} (CoinGecko, EUR), pas une prédiction.`,
    flagged_at: nowIso, price_at_flag: c.current_price, threshold_pct: THRESHOLD_PCT, price_refreshed_at: nowIso,
    horizons: { j1: horizon(nowIso, 24), j3: horizon(nowIso, 72), j7: horizon(nowIso, 168), j14: horizon(nowIso, 336), m6: horizon(nowIso, 4320) },
  };
}

// Fonction pure : retourne { data, added } sans toucher au disque.
export function scan(data, coins, nowIso) {
  const known = new Set([...(data.opportunities || []), ...(data.archived_opportunities || [])].map((o) => o.cgId));
  let memes = 0;
  const candidates = [];
  for (const c of coins) {
    const why = isExcluded(c);
    if (why === "meme") { memes++; continue; }
    if (why) continue;
    if (known.has(c.id)) continue;
    const s = scoreOpportunity(c);
    if (s !== null) candidates.push({ c, s });
  }
  candidates.sort((a, b) => b.s - a.s);
  const added = candidates.slice(0, MAX_NEW).map(({ c, s }) => buildEntry(c, s, nowIso));
  const out = {
    ...data,
    last_scan_at: nowIso, last_checked_at: nowIso, scanned_count: coins.length, excluded_meme_count: memes,
    methodology: `Criblage automatique du ${nowIso.slice(0, 10)} (GitHub Action, sans quota Claude) : Top ${coins.length} CoinGecko en EUR, memecoins/stablecoins/jetons enveloppés exclus, repli 7 j entre -8 % et -35 %, volume/cap ≤ 25 %, score 0-10 = repli 7 j + distance au plus haut + liquidité. ${added.length} nouvelle(s) entrée(s) (max ${MAX_NEW}). Repère de repli mesuré, jamais une prédiction.`,
    opportunities: [...added, ...(data.opportunities || [])],
  };
  return { data: out, added };
}

async function main() {
  const res = await fetch(API, { headers: { accept: "application/json" } });
  if (!res.ok) { console.log(`CoinGecko HTTP ${res.status} : criblage sauté, fichier inchangé`); return; }
  const coins = await res.json();
  if (!Array.isArray(coins) || coins.length < 50) { console.log("Réponse CoinGecko incomplète : criblage sauté"); return; }
  const data = JSON.parse(readFileSync(PATH, "utf8"));
  const nowIso = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  const { data: out, added } = scan(data, coins, nowIso);
  writeFileSync(PATH, JSON.stringify(out, null, 2) + "\n");
  console.log(`${coins.length} actifs criblés, ${added.length} nouvelle(s) opportunité(s) : ${added.map((a) => a.ticker).join(", ") || "aucune"}`);
}
if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch((e) => { console.log("Criblage en échec :", e.message); });
