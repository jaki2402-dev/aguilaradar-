import { etfFreshness } from "./us-market.mjs";
// Registre de l'équipe : UNE source pour Victor (chef), le test de cohérence et docs/equipe.md.
// maxAgeH = âge maximal tolérable de la donnée avant de parler de retard (marge incluse sur la cadence).
export const ROBOTS = [
  { prenom: "Léa", role: "Alertes de seuil, mouvements 24 h, peur/cupidité (notifications), jauges", workflow: "price-alerts.yml", file: "data/market-gauges.json", maxAgeH: 14 },
  { prenom: "Noé", role: "Fil des médias crypto", workflow: "news-feed.yml", file: "data/news-feed.json", maxAgeH: 8 },
  { prenom: "Paul", role: "Valeur du portefeuille (1 point par jour)", workflow: "price-alerts.yml", file: "data/portfolio-history.json", at: (d) => d.snapshots?.slice(-1)[0]?.computed_at, maxAgeH: 40 },
  { prenom: "Inès", role: "Résolution des verdicts et horizons échus", workflow: "resolve-due.yml", file: null, maxAgeH: null, maxRunAgeH: 30 },
  { prenom: "Max", role: "Analyse technique, laboratoire du moteur, moteur long terme", workflow: "technical-daily.yml", file: "data/engine-history.json", at: (d) => d.routine_health?.last_success_at, maxAgeH: 40 },
  { prenom: "Éva", role: "Flux ETF bitcoin/ether (Farside)", workflow: "technical-daily.yml", file: "data/etf-flows.json", at: (d) => etfFreshness(d), maxAgeH: 30 },
  { prenom: "Théo", role: "Dérivés : funding, open interest, liquidations, short squeeze", workflow: "technical-daily.yml", file: "data/derivatives.json", maxAgeH: 32 },
  { prenom: "Sophie", role: "Analyste IA : explique pourquoi le marché bouge (faits mesurés + titres de presse, nombres contrôlés)", workflow: "technical-daily.yml", file: "data/analyse-ia.json", maxAgeH: 32 },
  { prenom: "Pia", role: "Marchés de prédiction Polymarket : probabilités implicites (Fed, récession, géopolitique, bitcoin, régulation), suivies dans le temps", workflow: "technical-daily.yml", file: "data/polymarket.json", maxAgeH: 32 },
  { prenom: "Alice", role: "Avis du jour (consignes courtes)", workflow: "technical-daily.yml", file: "data/alerts.json", at: (d) => [...d].reverse().find((a) => a.type === "avis_du_jour")?.triggered_at, maxAgeH: 32 },
  { prenom: "Camille", role: "Contexte de marché (champs mesurables), digest, actualités", workflow: "technical-daily.yml", file: "data/market-context.json", at: (d) => d.last_computed_at, maxAgeH: 32 },
  { prenom: "Fabien", role: "Fed et macro : taux directeurs, courbe des taux, communiqués de la Fed", workflow: "price-alerts.yml", file: "data/macro-fed.json", maxAgeH: 14 },
  { prenom: "Clara", role: "Rapport d'équipe quotidien : demande son compte rendu à Victor et envoie un rapport mis en page (e-mail)", workflow: "technical-daily.yml", file: "rapports/latest.html", at: (d) => { const m = /Rapport d'équipe AguilaRadar — (\d{2})\/(\d{2})\/(\d{4})/.exec(d._raw || ""); return m ? `${m[3]}-${m[2]}-${m[1]}T23:59:00Z` : null; }, maxAgeH: 48 },
  { prenom: "Gaspard", role: "Tests automatiques du code", workflow: "tests.yml", file: null, maxAgeH: null },
  { prenom: "Victor", role: "Chef d'équipe : surveille tous les robots, signale les retards et pannes, propose les améliorations", workflow: "technical-daily.yml", file: "data/equipe-status.json", maxAgeH: 32 },
];
