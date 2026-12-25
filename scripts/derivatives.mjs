// Robot « Théo » — dérivés BTC/ETH (gratuit, zéro quota Claude) : funding, open interest, liquidations récentes (OKX,
// API publique sans clé). Sert à repérer short squeeze / liquidations de longs. SIGNAL INDIRECT : jamais présenté
// comme une certitude, jamais de chiffre inventé (erreur réseau = point absent + erreur consignée).
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { fetchRetry } from "./lib/fetch-retry.mjs";

const PATH = "data/derivatives.json";
const ALERTS = "data/alerts.json";
const KEEP = 90;
const ASSETS = [{ t: "BTC", inst: "BTC-USDT-SWAP", fam: "BTC-USDT", ctVal: 0.01 }, { t: "ETH", inst: "ETH-USDT-SWAP", fam: "ETH-USDT", ctVal: 0.1 }];
const r2 = (n) => Math.round(n * 100) / 100;

// Fonction pure (testée). cur/prev = { price, change24h, funding_pct, oi_usd, liq_short_usd, liq_long_usd }.
export function classify(cur, prev) {
  if (!cur || !Number.isFinite(cur.price)) return { label: "donnée indisponible", code: "na", reasons: [] };
  const reasons = [];
  const oiChg = prev && Number.isFinite(prev.oi_usd) && prev.oi_usd > 0 && Number.isFinite(cur.oi_usd) ? ((cur.oi_usd / prev.oi_usd) - 1) * 100 : null;
  const f = cur.funding_pct, c = cur.change24h;
  const shortsLiq = cur.liq_short_usd || 0, longsLiq = cur.liq_long_usd || 0;
  if (Number.isFinite(f) && f < 0) reasons.push(`funding négatif (${r2(f)} % par 8 h : les vendeurs à découvert paient)`);
  if (Number.isFinite(c) && c >= 3) reasons.push(`prix ${r2(c)} % en 24 h`);
  if (oiChg !== null && oiChg <= -2) reasons.push(`open interest ${r2(oiChg)} % depuis le relevé précédent (positions fermées)`);
  if (shortsLiq >= 5e6 && shortsLiq > 2 * longsLiq) reasons.push(`liquidations de vendeurs à découvert dominantes (≈ ${r2(shortsLiq / 1e6)} M$ vs ${r2(longsLiq / 1e6)} M$ de longs, échantillon OKX)`);
  const sq = (reasons.length >= 3) || (shortsLiq >= 5e6 && shortsLiq > 2 * longsLiq && Number.isFinite(c) && c >= 3);
  if (sq) return { label: "Short squeeze probable (vendeurs à découvert fermés de force)", code: "squeeze", reasons };
  const lr = [];
  if (Number.isFinite(f) && f > 0.03) lr.push(`funding très positif (${r2(f)} % par 8 h : longs surchargés)`);
  if (Number.isFinite(c) && c <= -3) lr.push(`prix ${r2(c)} % en 24 h`);
  if (longsLiq >= 5e6 && longsLiq > 2 * shortsLiq) lr.push(`liquidations de longs dominantes (≈ ${r2(longsLiq / 1e6)} M$, échantillon OKX)`);
  if (lr.length >= 2) return { label: "Longs liquidés (vente forcée)", code: "long_flush", reasons: lr };
  if (Number.isFinite(f) && f <= -0.02) return { label: "Vendeurs à découvert nombreux : un rebond violent est possible", code: "crowded_short", reasons: [`funding ${r2(f)} % par 8 h`] };
  return { label: "Rien d'anormal", code: "calme", reasons: [] };
}

const j = async (url) => { const r = await fetchRetry(url, { headers: { accept: "application/json" } }); if (!r.ok) throw new Error(`HTTP ${r.status}`); const b = await r.json(); if (b.code && b.code !== "0") throw new Error(`OKX ${b.code}`); return b.data; };

async function snapshotFor(a, errors) {
  const o = { ticker: a.t };
  try { const [t] = await j(`https://www.okx.com/api/v5/market/ticker?instId=${a.inst}`); o.price = Number(t.last); o.change24h = r2((o.price / Number(t.open24h) - 1) * 100); } catch (e) { errors.push(`${a.t} prix : ${e.message}`); }
  try { const [x] = await j(`https://www.okx.com/api/v5/public/funding-rate?instId=${a.inst}`); o.funding_pct = r2(Number(x.fundingRate) * 100 * 1000) / 1000; } catch (e) { errors.push(`${a.t} funding : ${e.message}`); }
  try { const [x] = await j(`https://www.okx.com/api/v5/public/open-interest?instType=SWAP&instId=${a.inst}`); o.oi_usd = Math.round(Number(x.oiCcy) * (o.price || 0)); } catch (e) { errors.push(`${a.t} OI : ${e.message}`); }
  try {
    const d = await j(`https://www.okx.com/api/v5/public/liquidation-orders?instType=SWAP&instFamily=${a.fam}&state=filled`);
    let s = 0, l = 0;
    for (const grp of d || []) for (const x of grp.details || []) { const usd = Number(x.sz) * a.ctVal * Number(x.bkPx); if (!Number.isFinite(usd)) continue; if (x.posSide === "short" || x.side === "buy") s += usd; else l += usd; }
    o.liq_short_usd = Math.round(s); o.liq_long_usd = Math.round(l);
  } catch (e) { errors.push(`${a.t} liquidations : ${e.message}`); }
  return o;
}

async function main() {
  const file = existsSync(PATH) ? JSON.parse(readFileSync(PATH, "utf8")) : { history: [] };
  const errors = [];
  const now = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  const assets = {};
  for (const a of ASSETS) {
    const cur = await snapshotFor(a, errors);
    const prev = [...file.history].reverse().find((h) => h.assets && h.assets[a.t] && Number.isFinite(h.assets[a.t].oi_usd));
    assets[a.t] = { ...cur, verdict: classify(cur, prev && prev.assets[a.t]) };
  }
  if (Object.values(assets).every((x) => !Number.isFinite(x.price))) { console.log("OKX injoignable : aucun relevé écrit.", errors.join(" | ")); return; }
  file.updated_at = now;
  file.source = "OKX API publique (ticker, funding-rate, open-interest, liquidation-orders) — signal indirect, échantillon des liquidations récentes";
  file.assets = assets;
  file.errors = errors;
  file.history = [...file.history, { at: now, assets: Object.fromEntries(Object.entries(assets).map(([k, v]) => [k, { price: v.price, oi_usd: v.oi_usd, funding_pct: v.funding_pct }])) }].slice(-KEEP);
  writeFileSync(PATH, JSON.stringify(file, null, 2) + "\n");
  // Alerte (= 1 notification) seulement pour un squeeze / liquidation de longs, 1 par code et par jour.
  const alerts = JSON.parse(readFileSync(ALERTS, "utf8"));
  const day = now.slice(0, 10).replace(/-/g, "");
  let n = 0;
  for (const [t, v] of Object.entries(assets)) {
    const code = v.verdict.code;
    if (code !== "squeeze" && code !== "long_flush") continue;
    const id = `alert-${day}-${t.toLowerCase()}-${code}`;
    if (alerts.some((a) => a.id === id)) continue;
    alerts.push({ id, ticker_ou_theme: t, type: code === "squeeze" ? "short_squeeze" : "longs_liquides", triggered_at: now, sentiment: code === "squeeze" ? "positif" : "négatif", message: `${t} : ${v.verdict.label}. ${v.verdict.reasons.join(" ; ")}. Signal indirect, pas une certitude : pas d'achat par euphorie.`, source: file.source });
    n++;
  }
  if (n) writeFileSync(ALERTS, JSON.stringify(alerts, null, 2) + "\n");
  console.log(Object.entries(assets).map(([t, v]) => `${t}: ${v.verdict.label}`).join(" | "), errors.length ? `(${errors.length} erreur(s))` : "");
}
if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch((e) => { console.error(e.message); process.exit(1); });
