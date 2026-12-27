# L'équipe d'AguilaRadar — 14 robots gratuits, zéro quota Claude

Chaque robot a un prénom : « dis à Camille de… », « demande un rapport à Théo », « Victor, où en est l'équipe ? ».
Tous tournent sur GitHub Actions (le nom du workflow sur GitHub commence par leurs prénoms). Aucun n'invente :
une source injoignable = donnée absente + erreur consignée. **Victor est le chef** : il lit l'état de tous les autres.

Comment l'utiliser : donne-moi un prénom + ce que tu veux. Pour un rapport, je lis `data/equipe-status.json`
(état de chaque robot, mis à jour chaque nuit par Victor) et le fichier de données du robot concerné.

| Prénom | Objectif | Travail concret | Script / workflow | Fréquence | Données écrites |
|---|---|---|---|---|---|
| **Victor** (chef) | Que toute l'équipe tourne et s'améliore | Vérifie la fraîcheur de la donnée de chaque robot et le dernier résultat de son workflow ; notification (1/jour max) s'il y a un problème ; liste « à améliorer » (problème ≥ 2 jours = à corriger) | `chef.mjs` / nuit | nuit | `equipe-status.json`, `alerts.json` |
| **Léa** | Te prévenir à temps | Alertes de seuil des verdicts, mouvements 24 h (BTC/ETH ±5 %, autres ±10 %), peur/cupidité extrême (1×/7 j), jauges (peur/cupidité, dominance, or, stablecoins) | `price-alerts.mjs`, `move-alerts.mjs`, `market-gauges.mjs` / price-alerts | 4×/jour | `alerts.json`, `market-gauges.json` |
| **Noé** | Ce que disent les médias | Fil des titres crypto citant un favori ou un événement de marché, 7 jours glissants | `news-feed` | 30 min | `news-feed.json` |
| **Paul** | Valeur du portefeuille | 1 point par jour (valeur, investi, P&L) | `portfolio-snapshot.mjs` | 4×/jour (rafraîchi) | `portfolio-history.json` |
| **Inès** | Vérité des verdicts | Résout verdicts, horizons des opportunités et groupe témoin à l'échéance, avec le prix de l'heure | `resolve-due.mjs` | horaire (GitHub : 3-4 lancés/jour) | `verdicts.json`, `engine-history.json`… |
| **Max** | Analyse et moteurs | Technique des favoris, laboratoire du moteur (règles, calibration, retournements), moteur long terme (ACCUMULER/CONSERVER/ALLÉGER, santé des projets) | `technical-favoris.mjs`, `engine-lab.mjs`, `long-term.mjs` / technical-daily | nuit | `technical-favoris.json`, `engine-lab.json`, `long-term.json` |
| **Éva** | Flux ETF | Entrées/sorties nettes quotidiennes ETF bitcoin et ether (Farside) | `etf-flows.mjs` | nuit | `etf-flows.json` |
| **Théo** | Comprendre les mouvements brutaux | Funding, open interest, liquidations (OKX) → short squeeze, longs liquidés, vendeurs nombreux ; notification si squeeze/longs liquidés. Signal indirect, jamais une certitude | `derivatives.mjs` | nuit | `derivatives.json` |
| **Pia** | Savoir ce que les parieurs anticipent | Polymarket (API publique) : probabilités implicites sur Fed, récession, géopolitique (Cuba, Iran…), bitcoin, régulation ; variation suivie d'un relevé à l'autre ; lu par Victor comme CONTEXTE, jamais comme règle de verdict |
| **Sophie** | Comprendre pourquoi le marché bouge | Analyste IA gratuite (GitHub Models, modèle OpenAI via le jeton GitHub, pas Claude) : reçoit les faits mesurés par les autres robots + 10 titres de presse, écrit 1 à 2 phrases d'explication, 3 catalyseurs, un point à surveiller, un niveau de certitude. Réponse REJETÉE si elle cite un nombre absent des faits. Marquée « rédigée par une IA, non vérifiée » | `analyste-ia.mjs` / nuit | nuit | `analyse-ia.json` |
| **Alice** | La consigne du jour | Avis du jour court : patience, achats par tranches, plafond altcoins, explication du moteur court terme, dérivés | `daily-avis.mjs` | nuit | `alerts.json` (type avis_du_jour) |
| **Camille** | Données de contexte à jour | Remet à jour ETF, or, stablecoins, taux, Fed (via Fabien), digest et actualités sélectionnées. Applique les règles automatiques (confiance du site, position de la Fed, emploi) ; ne réécrit jamais les textes explicatifs | `refresh-static.mjs` | nuit | `market-context.json`, `digest.json`, `news.json` |
| **Fabien** | Fed et macro | Fourchette des taux directeurs, taux 2 et 10 ans, courbe 2s10s (FRED), communiqués de politique monétaire (flux officiel de la Fed), titres de presse sur la Fed ; notification pour un nouveau communiqué | `macro-fed.mjs` / price-alerts | 4×/jour | `macro-fed.json`, `alerts.json` |
| **Clara** | Te tenir informé sans que tu ouvres l'app | Demande son compte rendu à Victor, reprend l'essentiel (marché, portefeuille, avis du jour, long terme, alertes 24 h, ETF, dérivés, Fed, analyse de Sophie), crée une page mise en page (`rapports/latest.html`) et l'envoie par e-mail (Resend si clé fournie, sinon issue GitHub fermée aussitôt = e-mail de notification GitHub) | `rapport.mjs` | nuit | `rapports/` |
| **Gaspard** | Le code ne casse pas | 890+ tests à chaque modification | `tests` | chaque push | — |

Hors équipe : le Worker Cloudflare `aguilaradar-assistant-ia` envoie les notifications push (cron 15 min, dépôt de
déploiement `aguilaradar-assistant-ia`). Calculés par règle (plus manuels) : emploi US (FRED, Fabien), position de la Fed (variation des taux sur 6 mois), confiance du site (réussite des verdicts vs repère naïf, Camille). Les textes de la Fed (`resume`, `note`) sont générés par règle à partir des chiffres.

Règles de l'équipe : une donnée est toujours jugée sur SA date réelle (pas sur l'heure d'écriture du fichier) et affichée avec un avertissement visible si elle est en retard (26/12 : ETF BTC bloqué au 22/12 sans alerte) ; jamais de chiffre inventé ; une panne se voit (Victor) ; un robot n'en modifie jamais un autre ;
les améliorations de code se décident avec toi (je les fais quand tu le demandes, sur la base du rapport de Victor).
Limite de Théo : les liquidations OKX ne sont qu'un échantillon des plus récentes.
Source de vérité du registre : `scripts/lib/equipe.mjs` (un test vérifie que cette liste et le registre concordent).

Limite de Pia : une probabilité Polymarket est l'avis de parieurs, pas une prévision ; marchés de moins de 50 000 $ de volume exclus ; aucune validation sur nos données, donc aucun poids dans les verdicts.
