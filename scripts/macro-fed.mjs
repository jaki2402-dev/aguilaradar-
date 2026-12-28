// Robot « Fabien » — Fed et macro (gratuit) : taux directeurs et courbe (FRED, CSV public sans clé), communiqués de la
// Fed (flux RSS officiel de politique monétaire) et titres de presse sur la Fed. Notification pour tout NOUVEAU communiqué
// de politique monétaire (jamais au 1er relevé). Donnée injoignable = champ absent, jamais inventé.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { fetchRetry } from "./lib/fetch-retry.mjs";

const PATH = "data/macro-fed.json";
const UA = { "user-agent": "AguilaRadar/1.0 (+https://github.com/jaki2402-dev/aguilaradar-)" };
const dec = (s) => s.replace(/<!\[CDATA\[|\]\]>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").trim();

export function parseFredCsv(csv, id) {
  const lines = String(csv || "").trim().split(/\r?\n/);
  if (lines.length < 2 || !new RegExp(id, "i").test(lines[0])) return null;
  for (let i = lines.length - 1; i > 0; i--) { const [date, v] = lines[i].split(","); const n = Number(v); if (v && v !== "." && Number.isFinite(n)) return { date, value: n }; }
  return null;
}
export function parseFredSeries(csv, id) {
  const lines = String(csv || "").trim().split(/\r?\n/);
  if (lines.length < 2 || !new RegExp(id, "i").test(lines[0])) return [];
  return lines.slice(1).map((l) => { const [date, v] = l.split(","); return { date, value: Number(v), ok: v && v !== "." && Number.isFinite(Number(v)) }; }).filter((x) => x.ok).map(({ date, value }) => ({ date, value }));
}
// Liquidité nette américaine (proxy gratuit de la « liquidité mondiale ») = bilan de la Fed (WALCL) - compte du Trésor
// (WTREGEN, TGA) - reverse repo (RRPONTSYD). Les unités FRED varient (millions/milliards) : on normalise par ordre de
// grandeur ET on refuse d'écrire un résultat hors d'une fourchette plausible (2 000-12 000 Md$) plutôt que de risquer
// une valeur fausse. Ce n'est PAS la liquidité mondiale (il manque BCE, BoJ, PBoC) et sa relation avec le bitcoin est
// instable : contexte seulement, jamais une règle de verdict.
export function buildLiquidity(walcl, tga, rrp) {
  const lastLE = (arr, d) => { let r = null; for (const x of arr) { if (x.date <= d) r = x; else break; } return r; };
  const toBn = (v, kind) => (kind === "M" ? v / 1000 : v);
  const unit = (arr, hi) => (arr.length && arr[arr.length - 1].value > hi ? "M" : "B");
  if (!walcl.length || !tga.length || !rrp.length) return null;
  const uW = unit(walcl, 50000), uT = unit(tga, 20000), uR = unit(rrp, 20000);
  const pts = [];
  for (const w of walcl) {
    const t = lastLE(tga, w.date), r = lastLE(rrp, w.date);
    if (!t || !r) continue;
    const net = toBn(w.value, uW) - toBn(t.value, uT) - toBn(r.value, uR);
    if (!(net > 2000 && net < 12000)) continue;
    pts.push({ date: w.date, net_bn: Math.round(net) });
  }
  if (pts.length < 14) return null;
  const last = pts[pts.length - 1];
  const chg = (n) => { const b = pts[pts.length - 1 - n]; return b ? Math.round(((last.net_bn / b.net_bn - 1) * 100) * 10) / 10 : null; };
  const c4 = chg(4), c13 = chg(13);
  const trend = c13 === null ? null : c13 > 1 ? "en hausse" : c13 < -1 ? "en baisse" : "stable";
  return { net_liquidity_bn: last.net_bn, date: last.date, change_4w_pct: c4, change_13w_pct: c13, trend, components_bn: { fed_assets: Math.round(toBn(walcl[walcl.length - 1].value, uW)), tga: Math.round(toBn(tga[tga.length - 1].value, uT)), rrp: Math.round(toBn(rrp[rrp.length - 1].value, uR)) }, source: "FRED : WALCL - WTREGEN - RRPONTSYD (proxy américain, pas la liquidité mondiale)" };
}

// Variation du taux directeur plafond sur la série (points de pourcentage) et position déduite : règle, pas un avis.
export function stanceFromChange(changePts) {
  if (!Number.isFinite(changePts)) return null;
  return changePts > 0 ? "hawkish" : changePts < 0 ? "dovish" : "neutre";
}
export function employmentFrom(unrate, payems) {
  if (!unrate.length || payems.length < 2) return null;
  const u = unrate[unrate.length - 1], p1 = payems[payems.length - 1], p0 = payems[payems.length - 2];
  return { reference_month: p1.date.slice(0, 7), unemployment_rate_pct: u.value, nonfarm_payrolls_change_k: Math.round(p1.value - p0.value), source: "FRED UNRATE et PAYEMS (variation du dernier mois)" };
}

export function parseRssItems(xml, limit = 5) {
  const out = [];
  for (const m of String(xml || "").matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const g = (t) => { const r = m[1].match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`)); return r ? dec(r[1]) : ""; };
    const title = g("title"), url = g("link"), pub = Date.parse(g("pubDate"));
    if (title && url) out.push({ title, url, date: Number.isFinite(pub) ? new Date(pub).toISOString().slice(0, 10) : null });
    if (out.length >= limit) break;
  }
  return out;
}
export function newPress(items, knownUrls) { return items.filter((x) => !knownUrls.includes(x.url)); }

async function text(url) { const r = await fetchRetry(url, { headers: UA }); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.text(); }

async function main() {
  const prev = existsSync(PATH) ? JSON.parse(readFileSync(PATH, "utf8")) : null;
  const errors = [];
  const nowIso = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  const since = new Date(Date.now() - 45 * 86400000).toISOString().slice(0, 10);
  const fred = async (id) => { try { return parseFredCsv(await text(`https://fred.stlouisfed.org/graph/fredgraph.csv?id=${id}&cosd=${since}`), id); } catch (e) { errors.push(`FRED ${id} : ${e.message}`); return null; } };
  const [lo, up, y2, y10] = [await fred("DFEDTARL"), await fred("DFEDTARU"), await fred("DGS2"), await fred("DGS10")];
  const series = async (id, days) => { try { return parseFredSeries(await text(`https://fred.stlouisfed.org/graph/fredgraph.csv?id=${id}&cosd=${new Date(Date.now() - days * 86400000).toISOString().slice(0, 10)}`), id); } catch (e) { errors.push(`FRED ${id} : ${e.message}`); return []; } };
  const upSeries = await series("DFEDTARU", 200), unrate = await series("UNRATE", 120), payems = await series("PAYEMS", 120);
  const change6m = upSeries.length > 1 ? Math.round((upSeries[upSeries.length - 1].value - upSeries[0].value) * 100) / 100 : null;
  let liquidity = null;
  try { liquidity = buildLiquidity(await series("WALCL", 140), await series("WTREGEN", 140), await series("RRPONTSYD", 140)); } catch (e) { errors.push(`liquidité : ${e.message}`); }
  if (!liquidity) errors.push("liquidité : séries FRED indisponibles ou hors fourchette plausible");
  let press = [];
  try { press = parseRssItems(await text("https://www.federalreserve.gov/feeds/press_monetary.xml"), 6); } catch (e) { errors.push(`Fed RSS : ${e.message}`); }
  let news = [];
  try { news = parseRssItems(await text(`https://news.google.com/rss/search?q=${encodeURIComponent("Fed taux FOMC Powell")}&hl=fr&gl=FR&ceid=FR:fr`), 5).map(({ title, url, date }) => ({ title, url, date })); } catch (e) { errors.push(`Presse Fed : ${e.message}`); }
  if (!lo && !up && !y10 && !press.length) { console.log("Aucune source Fed/FRED joignable : rien écrit.", errors.join(" | ")); return; }
  const out = {
    updated_at: nowIso,
    fed_funds: lo && up ? { lower_pct: lo.value, upper_pct: up.value, range: `${lo.value.toFixed(2)}%-${up.value.toFixed(2)}%`, date: up.date, change_6m_pts: change6m, stance_auto: stanceFromChange(change6m), source: "FRED DFEDTARL/DFEDTARU" } : (prev && prev.fed_funds) || null,
    employment_us: employmentFrom(unrate, payems) || (prev && prev.employment_us) || null,
    treasury_2y: y2 ? { pct: y2.value, date: y2.date } : (prev && prev.treasury_2y) || null,
    treasury_10y: y10 ? { pct: y10.value, date: y10.date } : (prev && prev.treasury_10y) || null,
    curve_2s10s_pts: y2 && y10 ? Math.round((y10.value - y2.value) * 100) / 100 : null,
    liquidity: liquidity || (prev && prev.liquidity) || null,
    fed_press: press.length ? press : (prev && prev.fed_press) || [],
    fed_news: news.length ? news : (prev && prev.fed_news) || [],
    source: "FRED (CSV public), federalreserve.gov (flux RSS politique monétaire), Google Actualités",
    errors,
  };
  writeFileSync(PATH, JSON.stringify(out, null, 2) + "\n");
  if (prev && prev.fed_press && prev.fed_press.length) {
    const fresh = newPress(press, prev.fed_press.map((x) => x.url));
    if (fresh.length) {
      const alerts = JSON.parse(readFileSync("data/alerts.json", "utf8"));
      const id = `alert-${nowIso.slice(0, 10).replace(/-/g, "")}-fed-${fresh.length}-${Math.abs([...fresh[0].url].reduce((a, c) => (a * 31 + c.charCodeAt(0)) | 0, 7))}`;
      if (!alerts.some((a) => a.id === id)) {
        alerts.push({ id, ticker_ou_theme: "FED", type: "fed_communique", triggered_at: nowIso, message: `Fed : ${fresh[0].title}. Impact possible sur les taux et la liquidité : lis le communiqué avant d'agir, pas de réaction à chaud.`, source: fresh[0].url });
        writeFileSync("data/alerts.json", JSON.stringify(alerts, null, 2) + "\n");
      }
    }
  }
  console.log(out.fed_funds ? `Fed ${out.fed_funds.range}, 10 ans ${out.treasury_10y ? out.treasury_10y.pct : "?"} %, 2s10s ${out.curve_2s10s_pts ?? "?"}` : "Fed : taux non disponible", errors.length ? `(${errors.length} erreur(s))` : "");
}
if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch((e) => { console.error(e.message); process.exit(1); });
