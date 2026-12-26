// Robot « Sophie » — analyste IA (gratuit : GitHub Models via le GITHUB_TOKEN du workflow, permission models: read).
// Elle explique POURQUOI le marché bouge, à partir de faits déjà mesurés par les autres robots + titres de presse.
// Garde-fous : (1) le modèle ne reçoit que ces faits ; (2) sa réponse est REJETÉE si elle contient un nombre absent des
// faits fournis ; (3) étiquetée « rédigée par un modèle automatique, non vérifiée » ; (4) échec = rien d'écrit, jamais d'invention.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { fetchRetry } from "./lib/fetch-retry.mjs";

// [point d'accès, modèle] : API actuelle puis ancienne API (noms de modèles sans préfixe).
const TRIES = [["https://models.github.ai/inference/chat/completions", "openai/gpt-4.1-mini"], ["https://models.github.ai/inference/chat/completions", "openai/gpt-4o-mini"], ["https://models.inference.ai.azure.com/chat/completions", "gpt-4o-mini"]];
const read = (p) => { try { return JSON.parse(readFileSync(p, "utf8")); } catch { return null; } };

export function buildFacts({ deriv, gauges, etf, macro, feed }) {
  const f = [];
  for (const t of ["BTC", "ETH"]) { const a = deriv && deriv.assets && deriv.assets[t]; if (a && Number.isFinite(a.price)) f.push(`${t} : ${a.price} $, ${a.change24h} % sur 24 h, funding ${a.funding_pct} %, dérivés : ${a.verdict && a.verdict.label}`); }
  if (gauges && gauges.fear_greed) f.push(`Indice peur/cupidité : ${gauges.fear_greed.value}/100`);
  if (gauges && gauges.btc_dominance) f.push(`Dominance BTC : ${gauges.btc_dominance.pct} %`);
  if (etf && Array.isArray(etf.btc)) f.push("Flux ETF bitcoin (M$) : " + etf.btc.slice(-4).map((x) => `${x.date} ${x.net_musd}`).join(" ; "));
  if (macro && macro.fed_funds) f.push(`Fed : taux ${macro.fed_funds.range}, variation 6 mois ${macro.fed_funds.change_6m_pts} pt`);
  if (macro && macro.treasury_10y) f.push(`Taux 10 ans US : ${macro.treasury_10y.pct} %`);
  if (macro && Array.isArray(macro.fed_press) && macro.fed_press[0]) f.push(`Dernier communiqué Fed : ${macro.fed_press[0].title} (${macro.fed_press[0].date})`);
  const titles = ((feed && feed.items) || []).slice(0, 10).map((x) => x.title);
  titles.forEach((t, i) => f.push(`Titre [${i + 1}] : ${t}`));
  return f;
}

const norm = (s) => String(s).replace(/[\u202f\u00a0\s]/g, "").replace(/,/g, ".");
const nums = (s) => (String(s).replace(/\[\d+\]/g, " ").match(/\d[\d\s\u202f\u00a0]*(?:[.,]\d+)?/g) || []).map(norm).filter(Boolean);
// true si TOUS les nombres de la réponse figurent dans les faits (sinon : rejet).
export function numbersGrounded(answerText, facts) {
  // Les dates des faits (AAAA-MM-JJ) ne comptent pas comme nombres autorisés : sinon « 12 % » passerait grâce à « décembre ».
  const factNums = new Set(nums(facts.join(" | ").replace(/\d{4}-\d{2}-\d{2}/g, " ")));
  return nums(answerText).every((n) => factNums.has(n) || /^20(2[5-9])$/.test(n));
}
export function validate(obj, facts) {
  if (!obj || typeof obj.explication !== "string" || !obj.explication.trim()) return null;
  const cat = ["faible", "moyenne", "élevée"].includes(obj.certitude) ? obj.certitude : "faible";
  const out = { explication: obj.explication.trim().slice(0, 420), catalyseurs: (Array.isArray(obj.catalyseurs) ? obj.catalyseurs : []).filter((x) => typeof x === "string").slice(0, 3).map((x) => x.trim().slice(0, 200)), a_surveiller: typeof obj.a_surveiller === "string" ? obj.a_surveiller.trim().slice(0, 200) : "", certitude: cat };
  return numbersGrounded([out.explication, ...out.catalyseurs, out.a_surveiller].join(" "), facts) ? out : null;
}

export function buildMessages(facts) {
  return [
    { role: "system", content: "Tu es un analyste crypto prudent. Tu écris en français, simple, pour un investisseur long terme. Tu utilises UNIQUEMENT les faits fournis : interdit d'inventer un chiffre, une date, un événement ou une cause qui n'y figure pas. Si les faits ne permettent pas d'expliquer le mouvement, dis-le et mets certitude \"faible\". Réponds uniquement en JSON : {\"explication\": \"1 à 2 phrases : pourquoi le marché bouge aujourd'hui\", \"catalyseurs\": [\"jusqu'à 3 éléments tirés des faits, avec la référence [n] du titre quand elle existe\"], \"a_surveiller\": \"1 phrase\", \"certitude\": \"faible|moyenne|élevée\"}. Ne cite que des nombres présents dans les faits." },
    { role: "user", content: "Faits du jour :\n" + facts.join("\n") },
  ];
}

async function ask(token, url, model, messages) {
  // token = clé d'API du fournisseur (GitHub ou Gemini) ; les en-têtes GitHub sont inoffensifs chez Gemini
  const r = await fetchRetry(url, { method: "POST", headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}), accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28" }, body: JSON.stringify({ model, messages, temperature: 0.2, max_tokens: 500, response_format: { type: "json_object" } }) });
  if (!r.ok) throw new Error(`${model} HTTP ${r.status}`);
  const ct = r.headers.get("content-type") || "";
  const txt = await r.text();
  let b;
  try { b = JSON.parse(txt); } catch { throw new Error(`${model} réponse non JSON (${r.status} ${ct.slice(0, 30)}) : ${txt.slice(0, 80).replace(/\s+/g, " ")}`); }
  return JSON.parse(b.choices[0].message.content);
}

async function main() {
  const token = process.env.GITHUB_TOKEN;
  if (!token) { console.log("Pas de GITHUB_TOKEN : analyse IA sautée."); return; }
  const facts = buildFacts({ deriv: read("data/derivatives.json"), gauges: read("data/market-gauges.json"), etf: read("data/etf-flows.json"), macro: read("data/macro-fed.json"), feed: read("data/news-feed.json") });
  if (facts.length < 4) { console.log("Trop peu de faits : analyse IA sautée."); return; }
  const errors = [];
  const gem = process.env.GEMINI_API_KEY;
  const tries = [...TRIES.map(([u, m]) => [u, m, token]), ...(gem ? [["https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", "gemini-2.0-flash", gem]] : []), ["https://text.pollinations.ai/openai", "openai", null]];
  for (const [url, model, key] of tries) {
    try {
      const msgs = buildMessages(facts);
      let raw = await ask(key, url, model, msgs);
      let ok = validate(raw, facts);
      if (!ok && raw && typeof raw.explication === "string") {
        // 2e chance : on cite les nombres refusés et on demande de réécrire sans aucun nombre hors faits.
        const fn = new Set(nums(facts.join(" | ").replace(/\d{4}-\d{2}-\d{2}/g, " ")));
        const bad = nums([raw.explication, ...(raw.catalyseurs || []), raw.a_surveiller].join(" ")).filter((n) => !fn.has(n) && !/^20(2[5-9])$/.test(n));
        msgs.push({ role: "assistant", content: JSON.stringify(raw) }, { role: "user", content: `Ta réponse contient des nombres absents des faits (${bad.join(", ")}). Réécris la même analyse en JSON sans aucun nombre, date ou « points de base » qui ne soit pas recopié tel quel des faits.` });
        raw = await ask(key, url, model, msgs);
        ok = validate(raw, facts);
        if (!ok) { const bad2 = nums([raw && raw.explication, ...((raw && raw.catalyseurs) || []), raw && raw.a_surveiller].join(" ")).filter((n) => !fn.has(n) && !/^20(2[5-9])$/.test(n)); errors.push(`${model} : rejetée 2 fois (nombres hors faits : ${bad2.slice(0, 6).join(",")})`); continue; }
      } else if (!ok) { errors.push(`${model} : réponse rejetée (format)`); continue; }
      const nowIso = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
      writeFileSync("data/analyse-ia.json", JSON.stringify({ updated_at: nowIso, modele: model, avertissement: "Rédigé par un modèle d'IA automatique à partir de faits mesurés par les robots ; non vérifié par un humain. Les nombres cités sont contrôlés, pas le raisonnement.", ...ok, faits_utilises: facts.length, errors }, null, 2) + "\n");
      console.log(`Analyse IA (${model}) : ${ok.explication}`);
      return;
    } catch (e) { errors.push(String(e.message || e).slice(0, 150)); }
  }
  try { const c = await fetch("https://models.github.ai/catalog/models", { headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28" } }); const t = await c.text(); errors.push(`catalogue ${c.status} ${t.slice(0, 120).replace(/\s+/g, " ")}`); } catch (e) { errors.push(`catalogue : ${e.message}`); }
  console.log("Analyse IA non produite :", errors.join(" | "), gem ? "" : "(pas de clé GEMINI_API_KEY : repli indisponible)");
}
if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch((e) => { console.error(e.message); process.exit(1); });
