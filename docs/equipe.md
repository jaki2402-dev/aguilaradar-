# L'équipe d'AguilaRadar (robots gratuits, zéro quota Claude)

Chaque robot a un prénom pour qu'on puisse dire « Théo ne voit plus rien » ou « demande à Camille ».
Tous tournent sur GitHub Actions ; aucun n'invente : une source injoignable = donnée absente + erreur consignée.

| Prénom | Rôle | Script / workflow | Fréquence |
|---|---|---|---|
| Léa | Alertes de seuil + mouvements 24 h + peur/cupidité extrême (= notifications) | `price-alerts.mjs`, `move-alerts.mjs` / `price-alerts` | 4×/jour |
| Noé | Fil des médias | `news-feed` | 30 min |
| Paul | Valeur du portefeuille (1 point/jour) | `portfolio-snapshot.mjs` | quotidien |
| Inès | Résolution des verdicts échus | `resolve-due.mjs` | toutes les heures (GitHub en lance 3-4/jour) |
| Max | Analyse technique, laboratoire du moteur, moteur long terme | `technical-favoris.mjs`, `engine-lab.mjs`, `long-term.mjs` / `technical-daily` | nuit |
| Éva | Flux ETF BTC/ETH (Farside) | `etf-flows.mjs` | nuit |
| Théo | Dérivés : funding, open interest, liquidations → short squeeze / longs liquidés | `derivatives.mjs` | nuit |
| Alice | Avis du jour (consignes courtes) | `daily-avis.mjs` | nuit |
| Camille | Contexte de marché (champs mesurables), digest, actualités | `refresh-static.mjs` | nuit |
| Gaspard | Tests (886+) | `tests` | chaque push |

Hors robots : le Worker Cloudflare `aguilaradar-assistant-ia` envoie les notifications push (cron 15 min).
Les champs de jugement de `market-context.json` (Fed, emploi, confiance du site) restent manuels.
Limite connue de Théo : les liquidations OKX ne sont qu'un échantillon des ~100 plus récentes, donc un squeeze
est un signal INDIRECT (funding + prix + open interest + échantillon), jamais une certitude.
