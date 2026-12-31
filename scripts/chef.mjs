// Robot « Victor » — chef d'équipe (gratuit). Lit l'état de TOUS les robots (fraîcheur de leur donnée + dernier résultat
// de leur workflow GitHub), écrit data/equipe-status.json, et n'alerte (= notification) que s'il y a un vrai problème,
// 1 fois par jour. Il détecte et PROPOSE ; il ne modifie jamais le code des autres : les améliorations se font quand
// l'utilisateur les demande (« Victor propose X » → on le fait en session). Aucun diagnostic inventé.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { ROBOTS } from "./lib/equipe.mjs";

const H = 3600000;
export function evaluate(robots, now, readJson, runsByWorkflow, previous) {
  const prevBy = Object.fromEntries(((previous && previous.robots) || []).map((r) => [r.prenom, r]));
  return robots.map((r) => {
    const out = { prenom: r.prenom, role: r.role, workflow: r.workflow, statut: "ok", details: [] };
    if (r.file && r.maxAgeH && r.prenom !== "Victor") {
      const d = readJson(r.file);
      const ts = d ? (r.at ? r.at(d) : d.updated_at || d.last_computed_at) : null;
      const t = ts ? Date.parse(ts) : NaN;
      if (!d || !Number.isFinite(t)) { out.statut = "donnee_absente"; out.details.push(`fichier ${r.file} illisible ou sans horodatage`); }
      else {
        out.derniere_donnee = ts;
        const age = (now - t) / H;
        out.age_h = Math.round(age * 10) / 10;
        if (age > r.maxAgeH) { out.statut = "en_retard"; out.details.push(`dernière donnée il y a ${Math.round(age)} h (tolérance ${r.maxAgeH} h)`); }
      }
    }
    const runs = runsByWorkflow && runsByWorkflow[r.workflow];
    // Robot sans fichier de données (Inès) : sa fraîcheur = l'âge de son dernier passage de workflow.
    if (r.maxRunAgeH && runs && runs.length) {
      const runAge = (now - Date.parse(runs[0].createdAt)) / H;
      if (Number.isFinite(runAge) && runAge > r.maxRunAgeH) { out.statut = "en_retard"; out.details.push(`aucun passage du workflow ${r.workflow} depuis ${Math.round(runAge)} h (tolérance ${r.maxRunAgeH} h)`); }
    }
    if (runs && runs.length) {
      out.dernier_passage = { conclusion: runs[0].conclusion, at: runs[0].createdAt };
      const fails = runs.slice(0, 5).filter((x) => x.conclusion === "failure").length;
      if (runs[0].conclusion === "failure") { out.statut = "erreur"; out.details.push(`dernier passage du workflow ${r.workflow} en échec`); }
      else if (fails >= 3) { out.statut = out.statut === "ok" ? "instable" : out.statut; out.details.push(`${fails} échecs sur les 5 derniers passages`); }
    }
    const prev = prevBy[r.prenom];
    out.jours_de_probleme = out.statut === "ok" ? 0 : ((prev && prev.jours_de_probleme) || 0) + (prev && prev.jour === now.toISOString?.().slice(0, 10) ? 0 : 1);
    out.jour = new Date(now).toISOString().slice(0, 10);
    return out;
  });
}

export function suggestions(list) {
  const s = [];
  for (const r of list) {
    if (r.statut === "ok") continue;
    if (r.jours_de_probleme >= 2) s.push(`${r.prenom} : problème depuis ${r.jours_de_probleme} jours (${r.details.join(" ; ")}). À corriger : dis-moi « corrige ${r.prenom} ».`);
    else s.push(`${r.prenom} : ${r.details.join(" ; ")}. À surveiller (1er jour).`);
  }
  return s;
}

const readJson = (p) => { try { const t = readFileSync(p, "utf8"); return p.endsWith(".html") ? { _raw: t } : JSON.parse(t); } catch { return null; } };
function fetchRuns() {
  const out = {};
  if (!process.env.GH_TOKEN) return out;
  for (const wf of [...new Set(ROBOTS.map((r) => r.workflow))]) {
    try { out[wf] = JSON.parse(execFileSync("gh", ["run", "list", "--workflow", wf, "--limit", "5", "--json", "conclusion,createdAt,status"], { encoding: "utf8", timeout: 30000 })).filter((x) => x.status === "completed"); } catch { /* inconnu : jamais inventé */ }
  }
  return out;
}

function main() {
  const now = new Date();
  const nowIso = now.toISOString().replace(/\.\d{3}Z$/, "Z");
  const previous = readJson("data/equipe-status.json");
  const list = evaluate(ROBOTS, now, readJson, fetchRuns(), previous);
  const problems = list.filter((r) => r.statut !== "ok");
  const status = { updated_at: nowIso, resume: problems.length ? `${problems.length} robot(s) à surveiller sur ${list.length} : ${problems.map((p) => p.prenom).join(", ")}.` : `Les ${list.length} robots sont à jour.`, robots: list, a_ameliorer: suggestions(list) };
  writeFileSync("data/equipe-status.json", JSON.stringify(status, null, 2) + "\n");
  if (problems.length) {
    const alerts = readJson("data/alerts.json") || [];
    const id = `alert-${nowIso.slice(0, 10).replace(/-/g, "")}-equipe`;
    // Pas de rappel quotidien identique : on notifie un nouveau problème (liste de robots différente) ou,
    // pour un problème qui dure, un rappel tous les 3 jours seulement.
    const names = problems.map((p) => p.prenom).sort().join(",");
    const lastRep = alerts.filter((a) => a.type === "rapport_equipe").pop();
    const sameAsLast = lastRep && lastRep.robots === names && Date.parse(nowIso) - Date.parse(lastRep.triggered_at) < 72 * 3600000;
    if (!alerts.some((a) => a.id === id) && !sameAsLast) {
      alerts.push({ id, ticker_ou_theme: "ÉQUIPE", type: "rapport_equipe", robots: names, triggered_at: nowIso, sentiment: "négatif", message: `Victor : ${status.resume} ${status.a_ameliorer[0] || ""}`.trim(), source: "data/equipe-status.json (robot Victor)" });
      writeFileSync("data/alerts.json", JSON.stringify(alerts, null, 2) + "\n");
    }
  }
  console.log(status.resume);
}
if (process.argv[1] === fileURLToPath(import.meta.url)) main();
