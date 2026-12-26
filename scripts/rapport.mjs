// Robot « Clara » — rapport d'équipe quotidien (gratuit). Demande son compte rendu à Victor (data/equipe-status.json),
// reprend l'essentiel (marché, portefeuille, avis du jour, long terme, alertes des dernières 24 h, ETF, dérivés, Fed, analyse IA)
// et produit une page HTML soignée (rapports/latest.html + archive datée) + un envoi :
//  - e-mail HTML via Resend si les secrets RESEND_API_KEY et REPORT_EMAIL_TO existent ;
//  - sinon une « issue » GitHub, aussitôt fermée : GitHub envoie l'e-mail de notification au propriétaire du dépôt.
// Aucun chiffre inventé : une donnée absente est affichée « non disponible ».
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const nb = (n, d = 0) => Number.isFinite(n) ? n.toLocaleString("fr-FR", { minimumFractionDigits: d, maximumFractionDigits: d }).replace(/[\u202f\u00a0]/g, " ") : "non disponible";
const sg = (n, d = 1) => Number.isFinite(n) ? (n > 0 ? "+" : "") + nb(n, d) : "non disponible";
const dateFr = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
const C = { ink: "#0f172a", sub: "#475569", line: "#e2e8f0", bg: "#f1f5f9", card: "#ffffff", ok: "#15803d", warn: "#b45309", bad: "#b91c1c", accent: "#2563eb" };
const dot = (statut) => ({ ok: C.ok, instable: C.warn, en_retard: C.warn, donnee_absente: C.warn, erreur: C.bad }[statut] || C.sub);
const label = (statut) => ({ ok: "à jour", instable: "instable", en_retard: "en retard", donnee_absente: "donnée absente", erreur: "en échec" }[statut] || statut);

const card = (title, body) => `<tr><td style="padding:0 20px 14px 20px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.card};border:1px solid ${C.line};border-radius:12px"><tr><td style="padding:16px 18px"><div style="font:700 13px/1.2 -apple-system,Segoe UI,Arial,sans-serif;letter-spacing:.06em;text-transform:uppercase;color:${C.accent};margin-bottom:10px">${esc(title)}</div>${body}</td></tr></table></td></tr>`;
const p = (t, extra = "") => `<div style="font:15px/1.5 -apple-system,Segoe UI,Arial,sans-serif;color:${C.ink};${extra}">${t}</div>`;
const kv = (k, v, color = C.ink) => `<tr><td style="padding:4px 0;font:14px/1.4 -apple-system,Segoe UI,Arial,sans-serif;color:${C.sub}">${esc(k)}</td><td align="right" style="padding:4px 0;font:600 14px/1.4 -apple-system,Segoe UI,Arial,sans-serif;color:${color}">${esc(v)}</td></tr>`;
const table = (rows) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rows.join("")}</table>`;

export function buildReport(d, nowIso) {
  const day = nowIso.slice(0, 10);
  const eq = d.equipe || {};
  const robots = eq.robots || [];
  const problems = robots.filter((r) => r.statut !== "ok");
  const snap = d.history && d.history.snapshots && d.history.snapshots.slice(-1)[0];
  const alerts24 = (d.alerts || []).filter((a) => a.triggered_at && Date.parse(nowIso) - Date.parse(a.triggered_at) <= 36 * 3600000);
  const avis = [...(d.alerts || [])].reverse().find((a) => a.type === "avis_du_jour");
  const lt = d.longTerm || {};
  const counts = (lt.portfolio && lt.portfolio.verdict_counts) || {};
  const btc = d.deriv && d.deriv.assets && d.deriv.assets.BTC, eth = d.deriv && d.deriv.assets && d.deriv.assets.ETH;
  const fg = d.gauges && d.gauges.fear_greed && d.gauges.fear_greed.value;
  const etf = d.etf && d.etf.btc ? d.etf.btc.slice(-3) : [];
  const etfSum = etf.reduce((a, x) => a + x.net_musd, 0);
  const ia = d.ia && d.ia.updated_at && d.ia.updated_at.slice(0, 10) === day ? d.ia : null;
  const fed = d.macro && d.macro.fed_funds;
  const sections = [];

  sections.push(card("Équipe — compte rendu de Victor", p(esc(eq.resume || "Compte rendu de Victor non disponible."), "font-weight:600") +
    `<div style="height:8px"></div>` + table(robots.map((r) => `<tr><td style="padding:3px 0;font:14px/1.4 -apple-system,Segoe UI,Arial,sans-serif;color:${C.ink}"><span style="display:inline-block;width:9px;height:9px;border-radius:50%;background:${dot(r.statut)};margin-right:8px"></span>${esc(r.prenom)}</td><td align="right" style="padding:3px 0;font:13px/1.4 -apple-system,Segoe UI,Arial,sans-serif;color:${dot(r.statut)}">${esc(label(r.statut))}</td></tr>`)) +
    (problems.length ? `<div style="margin-top:10px">${(eq.a_ameliorer || []).map((t) => p("• " + esc(t), `font-size:13px;color:${C.warn}`)).join("")}</div>` : "")));

  sections.push(card("Marché", table([
    kv("Bitcoin", btc ? `${nb(btc.price)} $ (${sg(btc.change24h)} % en 24 h)` : "non disponible"),
    kv("Ether", eth ? `${nb(eth.price)} $ (${sg(eth.change24h)} % en 24 h)` : "non disponible"),
    kv("Peur / cupidité", Number.isFinite(fg) ? `${fg}/100` : "non disponible", Number.isFinite(fg) && fg <= 25 ? C.bad : C.ink),
    kv("ETF bitcoin (3 séances)", etf.length ? `${sg(etfSum)} M$` : "non disponible", etfSum < 0 ? C.bad : C.ok),
    kv("Dérivés BTC", btc && btc.verdict ? btc.verdict.label : "non disponible"),
    kv("Fed", fed ? `${fed.range}${d.macro.curve_2s10s_pts !== null && d.macro.curve_2s10s_pts !== undefined ? ` · 10 ans − 2 ans ${sg(d.macro.curve_2s10s_pts, 2)} pt` : ""}` : "non disponible"),
  ])));

  sections.push(card("Portefeuille", snap ? table([
    kv("Valeur", `${nb(snap.total_value_eur)} €`),
    kv("Investi", `${nb(snap.total_invested_eur)} €`),
    kv("Résultat", `${sg(snap.total_pnl_eur, 0)} € (${sg(snap.total_pnl_pct)} %)`, snap.total_pnl_eur < 0 ? C.bad : C.ok),
    kv("Relevé", dateFr(snap.date)),
  ]) : p("Non disponible")));

  if (avis) sections.push(card("Avis du jour", String(avis.message || "").split("\n").filter(Boolean).map((l) => p("• " + esc(l), "margin-bottom:6px")).join("")));
  if (ia) sections.push(card("Pourquoi le marché bouge — Sophie (IA)", p(esc(ia.explication)) + (ia.catalyseurs || []).map((c) => p("• " + esc(c), `font-size:13px;color:${C.sub}`)).join("") + p(`Certitude ${esc(ia.certitude || "faible")} · rédigé par une IA, non vérifié par un humain.`, `font-size:12px;color:${C.sub};margin-top:6px`)));

  sections.push(card("Long terme", table([kv("Accumuler", String(counts["ACCUMULER"] ?? "non disponible")), kv("Conserver", String(counts["CONSERVER"] ?? "non disponible")), kv("Alléger", String(counts["ALLÉGER"] ?? "non disponible")), kv("Altcoins / plafond 30 %", lt.portfolio ? `${nb(lt.portfolio.satellite_weight_pct, 1)} %` : "non disponible", lt.portfolio && lt.portfolio.satellite_weight_pct > 30 ? C.warn : C.ink)])));

  sections.push(card("Alertes des dernières 24 h", alerts24.length ? alerts24.slice(-8).map((a) => p(`<b>${esc(a.ticker_ou_theme || "")}</b> · ${esc(String(a.message || "").slice(0, 160))}`, "font-size:13px;margin-bottom:6px")).join("") : p("Aucune alerte.", `color:${C.sub}`)));

  const head = `<tr><td style="background:${C.ink};padding:24px 20px;border-radius:0"><div style="font:700 22px/1.2 -apple-system,Segoe UI,Arial,sans-serif;color:#fff">AguilaRadar — rapport d'équipe</div><div style="font:14px/1.4 -apple-system,Segoe UI,Arial,sans-serif;color:#94a3b8;margin-top:4px">${esc(dateFr(day))} · par Clara, avec le compte rendu de Victor</div></td></tr><tr><td style="height:14px"></td></tr>`;
  const foot = `<tr><td style="padding:6px 20px 24px 20px;font:12px/1.5 -apple-system,Segoe UI,Arial,sans-serif;color:${C.sub}">Rapport automatique, aucun chiffre inventé : une donnée absente est écrite « non disponible ». Pas un conseil financier.</td></tr>`;
  const html = `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Rapport d'équipe AguilaRadar — ${esc(dateFr(day))}</title></head><body style="margin:0;background:${C.bg}"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.bg}"><tr><td align="center"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px">${head}${sections.join("")}${foot}</table></td></tr></table></body></html>`;

  const text = [`AguilaRadar — rapport d'équipe du ${dateFr(day)}`, eq.resume || "", snap ? `Portefeuille : ${nb(snap.total_value_eur)} € (${sg(snap.total_pnl_pct)} %)` : "", avis ? String(avis.message || "") : ""].filter(Boolean).join("\n\n");
  const subject = `AguilaRadar — rapport d'équipe du ${dateFr(day)}${problems.length ? ` (${problems.length} point(s) à surveiller)` : " (tout va bien)"}`;
  return { subject, html, text, problems: problems.length };
}

const read = (p) => { try { return JSON.parse(readFileSync(p, "utf8")); } catch { return null; } };

async function sendEmail({ subject, html, text }) {
  const key = process.env.RESEND_API_KEY, to = process.env.REPORT_EMAIL_TO;
  if (!key || !to) return false;
  const r = await fetch("https://api.resend.com/emails", { method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" }, body: JSON.stringify({ from: "AguilaRadar <onboarding@resend.dev>", to: [to], subject, html, text }) });
  if (!r.ok) throw new Error(`Resend HTTP ${r.status}`);
  return true;
}

function sendIssue({ subject, text }, day) {
  const url = `https://jaki2402-dev.github.io/aguilaradar-/rapports/latest.html`;
  const body = `${text}\n\n**Rapport complet, mis en page :** ${url}\n\n_Issue créée puis fermée automatiquement par Clara : GitHub t'envoie l'e-mail de notification._`;
  const out = execFileSync("gh", ["issue", "create", "--title", subject, "--body", body], { encoding: "utf8", timeout: 30000 }).trim();
  try { execFileSync("gh", ["issue", "close", out.split("/").pop(), "--comment", "Rapport lu automatiquement : fermé."], { timeout: 30000 }); } catch { /* reste ouverte : sans gravité */ }
  return out;
}

async function main() {
  const nowIso = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  const data = { equipe: read("data/equipe-status.json"), history: read("data/portfolio-history.json"), alerts: read("data/alerts.json"), longTerm: read("data/long-term.json"), deriv: read("data/derivatives.json"), gauges: read("data/market-gauges.json"), etf: read("data/etf-flows.json"), macro: read("data/macro-fed.json"), ia: read("data/analyse-ia.json") };
  const rep = buildReport(data, nowIso);
  mkdirSync("rapports", { recursive: true });
  writeFileSync("rapports/latest.html", rep.html);
  writeFileSync(`rapports/${nowIso.slice(0, 10)}.html`, rep.html);
  let sent = "page seulement";
  try { if (await sendEmail(rep)) sent = "e-mail (Resend)"; else if (process.env.GH_TOKEN) sent = `issue GitHub ${sendIssue(rep, nowIso.slice(0, 10))}`; } catch (e) { sent = `envoi échoué : ${e.message}`; }
  console.log(`Rapport écrit (${rep.problems} point(s) à surveiller) — ${sent}`);
}
if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch((e) => { console.error(e.message); process.exit(1); });
