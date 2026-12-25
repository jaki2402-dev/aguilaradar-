// Robot « Camille » — remet à jour, sans quota Claude, les fichiers que les anciennes routines payantes écrivaient :
// market-context.json (champs MESURABLES seulement : ETF, or, stablecoins, taux 10 ans), digest.json et news.json.
// Ne touche jamais aux champs de jugement (Fed, emploi, confiance du site) : ils restent tels qu'écrits.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const nb = (n, d = 1) => n.toLocaleString("fr-FR", { minimumFractionDigits: d, maximumFractionDigits: d }).replace(/[\u202f\u00a0]/g, " ");
const dFr = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

export function siteConfidence(stats, nowIso) {
  if (!stats || !Number.isFinite(stats.accuracy_strict_pct) || !Number.isFinite(stats.baseline_majority_class_pct) || !(stats.total_verdicts_resolved > 0)) return null;
  const a = stats.accuracy_strict_pct, b = stats.baseline_majority_class_pct;
  const level = a >= b + 5 ? "élevée" : a >= b - 5 ? "moyenne" : "faible";
  return { last_computed_at: nowIso, level, note: `Règle automatique : réussite stricte ${nb(a, 1)} % sur ${stats.total_verdicts_resolved} verdicts résolus, repère de la classe majoritaire ${nb(b, 1)} % (élevée ≥ repère + 5 pts, faible < repère − 5 pts).`, resume: `Confiance du site ${level} : ${nb(a, 1)} % de réussite stricte sur ${stats.total_verdicts_resolved} verdicts résolus, contre ${nb(b, 1)} % pour le repère naïf.` };
}

export function mergeContext(ctx, { gauges, etf, macro, stats, nowIso }) {
  const out = JSON.parse(JSON.stringify(ctx || {}));
  const g = gauges || {};
  if (g.stablecoins && Number.isFinite(g.stablecoins.total_usd)) {
    const t = g.stablecoins.total_usd, c = g.stablecoins.change_7d_pct;
    out.stablecoins = { ...(out.stablecoins || {}), total_market_cap_usd: t, supply_trend_7d_pct: Number.isFinite(c) ? c : null, source: "data/market-gauges.json (DefiLlama /stablecoincharts/all)",
      note: `Relevé automatique du ${dFr(nowIso)}/${nowIso.slice(0, 4)} (robot market-gauges).`,
      resume: `Les stablecoins pèsent environ ${nb(t / 1e9)} Md$${Number.isFinite(c) ? `, ${c < 0 ? "en recul" : "en hausse"} de ${nb(Math.abs(c), 2)} % sur 7 jours` : ""}.` };
  }
  if (g.gold && Number.isFinite(g.gold.usd_per_oz)) {
    out.gold = { ...(out.gold || {}), spot_usd_per_oz: g.gold.usd_per_oz, source: g.gold.source,
      note: `${dFr(nowIso)}/${nowIso.slice(0, 4)} : approximation du cours de l'or (moyenne de deux jetons adossés, écart ${nb(g.gold.spread_pct ?? 0, 2)} %), pas le cours au comptant officiel.`,
      resume: `L'or se situe à environ ${nb(g.gold.usd_per_oz, 0)} $ l'once (approximation).` };
  }
  if (g.treasury_10y && Number.isFinite(g.treasury_10y.pct)) {
    out.fed_policy = { ...(out.fed_policy || {}), treasury_yield_10y_pct: g.treasury_10y.pct };
  }
  if (macro && macro.fed_funds && macro.fed_funds.range) {
    out.fed_policy = { ...(out.fed_policy || {}), funds_rate_range: macro.fed_funds.range,
      ...(macro.treasury_2y ? { treasury_yield_2y_pct: macro.treasury_2y.pct } : {}), ...(macro.treasury_10y ? { treasury_yield_10y_pct: macro.treasury_10y.pct } : {}),
      ...(Number.isFinite(macro.curve_2s10s_pts) ? { curve_2s10s_pts: macro.curve_2s10s_pts } : {}), rates_source: "FRED via data/macro-fed.json (robot Fabien)" };
  }
  if (macro && macro.fed_funds && macro.fed_funds.stance_auto) out.fed_policy = { ...(out.fed_policy || {}), stance: macro.fed_funds.stance_auto, stance_source: "règle automatique : variation du taux directeur sur 6 mois (hausse = hawkish, baisse = dovish)" };
  if (macro && macro.fed_funds && macro.fed_funds.range) {
    const f = macro.fed_funds, st = f.stance_auto;
    const cadre = st === "hawkish" ? "cadre restrictif, plutôt défavorable aux actifs risqués" : st === "dovish" ? "cadre d'assouplissement, plutôt favorable aux actifs risqués" : "taux stables, cadre neutre";
    const chg = Number.isFinite(f.change_6m_pts) ? `${f.change_6m_pts > 0 ? "+" : ""}${nb(f.change_6m_pts, 2)} pt sur 6 mois` : "variation sur 6 mois indisponible";
    const lastP = macro.fed_press && macro.fed_press[0];
    const y = [macro.treasury_10y ? `10 ans ${nb(macro.treasury_10y.pct, 2)} %` : null, macro.treasury_2y ? `2 ans ${nb(macro.treasury_2y.pct, 2)} %` : null, Number.isFinite(macro.curve_2s10s_pts) ? `écart 10 ans - 2 ans ${macro.curve_2s10s_pts > 0 ? "+" : ""}${nb(macro.curve_2s10s_pts, 2)} pt` : null].filter(Boolean).join(", ");
    out.fed_policy = { ...(out.fed_policy || {}),
      resume: `Taux directeur de la Fed à ${f.range.replace(/(\d\.\d+)%/g, (m, n) => nb(Number(n), 2) + " %")} (${chg}) : ${cadre}.`,
      note: `Relevé automatique du ${dFr(nowIso)}/${nowIso.slice(0, 4)} (FRED, robot Fabien). ${y ? y + ". " : ""}${lastP ? `Dernier communiqué de politique monétaire : « ${lastP.title} »${lastP.date ? " (" + dFr(lastP.date + "T00:00:00Z") + ")" : ""}.` : ""} Texte généré par règle à partir des chiffres : aucune analyse de ce qui est attendu par les marchés.` };
  }
  const e = macro && macro.employment_us;
  if (e && Number.isFinite(e.unemployment_rate_pct)) {
    const cur = out.employment_us || {};
    const same = cur.unemployment_rate_pct === e.unemployment_rate_pct && cur.nonfarm_payrolls_change_k === e.nonfarm_payrolls_change_k;
    if (!same) out.employment_us = { reference_month: e.reference_month, unemployment_rate_pct: e.unemployment_rate_pct, nonfarm_payrolls_change_k: e.nonfarm_payrolls_change_k, market_reaction_note: `Chiffres FRED du mois ${e.reference_month} (relevé automatique ; réaction des marchés non analysée).`, source: e.source };
  }
  const sc = siteConfidence(stats, nowIso);
  if (sc) out.site_confidence = sc;
  if (macro && Array.isArray(macro.fed_press) && macro.fed_press.length) out.fed_press = macro.fed_press.slice(0, 5);
  const bl = etf && Array.isArray(etf.btc) ? etf.btc.slice(-1)[0] : null;
  const el = etf && Array.isArray(etf.eth) ? etf.eth.slice(-1)[0] : null;
  if (bl) {
    const last5 = etf.btc.slice(-5).reduce((a, x) => a + x.net_musd, 0);
    out.etf_flows = { ...(out.etf_flows || {}), period: `Bitcoin : séance du ${bl.date}${el ? ` ; ether : séance du ${el.date}` : ""}`, btc_etf_net_flow_usd: Math.round(bl.net_musd * 1e6), eth_etf_net_flow_usd: el ? Math.round(el.net_musd * 1e6) : null,
      source: "Farside Investors (data/etf-flows.json)", note: `Relevé automatique : somme BTC des 5 dernières séances ${last5 > 0 ? "+" : ""}${nb(last5)} M$.`,
      resume: `ETF bitcoin : ${bl.net_musd > 0 ? "+" : ""}${nb(bl.net_musd)} M$ le ${dFr(bl.date + "T00:00:00Z")} ; ${last5 > 0 ? "+" : ""}${nb(last5, 0)} M$ sur 5 séances.` };
  }
  out.last_computed_at = nowIso;
  return out;
}

export function buildDigest({ avisMessage, gauges, nowIso }) {
  const lines = String(avisMessage || "").split("\n").filter(Boolean);
  const fg = gauges && gauges.fear_greed && gauges.fear_greed.value;
  const tone = Number.isFinite(fg) ? (fg <= 25 ? "baissier" : fg >= 60 ? "haussier" : "neutre") : "neutre";
  const headline = Number.isFinite(fg) ? (fg <= 25 ? "Patience : peur extrême, achats par tranches" : fg >= 75 ? "Prudence : euphorie, pas d'argent neuf" : "Marché neutre : garder le cap") : "Garder le cap";
  const tips = lines.filter((l) => /^(ACHETER|ACCUMULER|GARDER|ALLÉGER|TROP D)/.test(l)).slice(0, 3);
  return { generated_at: nowIso, headline, summary: lines.slice(0, 2).join(" "), tips, market_tone: tone };
}

export function buildNews(feed, nowIso, prev) {
  const items = (feed && Array.isArray(feed.items) ? feed.items : []).filter((x) => x && x.title && x.url).slice(0, 8).map((x) => ({ title: x.title, url: x.url, source: x.source || "" }));
  if (!items.length) return prev;
  const same = prev && JSON.stringify(prev.items) === JSON.stringify(items);
  return { ...(prev || {}), items, last_checked_at: nowIso, last_updated_at: same ? prev.last_updated_at : nowIso };
}

function main() {
  const read = (p) => { try { return JSON.parse(readFileSync(p, "utf8")); } catch { return null; } };
  const nowIso = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  const gauges = read("data/market-gauges.json");
  writeFileSync("data/market-context.json", JSON.stringify(mergeContext(read("data/market-context.json"), { gauges, etf: read("data/etf-flows.json"), macro: read("data/macro-fed.json"), stats: (read("data/engine-history.json") || {}).global_stats, nowIso }), null, 2) + "\n");
  const alerts = read("data/alerts.json") || [];
  const avis = [...alerts].reverse().find((a) => a.type === "avis_du_jour");
  if (avis) writeFileSync("data/digest.json", JSON.stringify(buildDigest({ avisMessage: avis.message, gauges, nowIso }), null, 2) + "\n");
  const news = buildNews(read("data/news-feed.json"), nowIso, read("data/news.json"));
  if (news) writeFileSync("data/news.json", JSON.stringify(news, null, 2) + "\n");
  console.log("Contexte, digest et actualités mis à jour.");
}
if (process.argv[1] === fileURLToPath(import.meta.url)) main();
