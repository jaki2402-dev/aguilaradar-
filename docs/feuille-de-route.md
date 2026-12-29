# Feuille de route AguilaRadar — tableau de bord unique

Un seul endroit pour savoir **ce qui marche, ce qui est cassé, et qui doit agir**. Remplace les
listes éparpillées dans les résumés de session.

## Mode d'emploi

- **Toi (décideur)** : lis la colonne « Qui » — seules les lignes marquées **Toi** t'attendent.
- **Session interactive (le responsable)** : lire ce fichier en début de session ; en fin de
  session, mettre à jour les statuts et ajouter 2-3 lignes au journal en bas.
- **Routines automatiques** : ne lisent pas ce fichier (coût en tokens, voir `CLAUDE.md`).
- **Règle anti-hallucination** : une ligne n'entre ici qu'avec une **preuve vérifiée sur une
  source réelle** (`origin/main`, test, commande) et sa date. Ce qui n'a pas pu être vérifié est
  écrit « non vérifié », jamais supposé. Le détail technique va dans `docs/journal-technique.md`.

## État vérifié — 12/10/2026 22h50 UTC

Horodatages lus dans les fichiers `data/*.json` sur `origin/main`.

| Brique | Dernière mise à jour | État |
|---|---|---|
| Cycle des verdicts | 12/10 16h17 | OK — 12 en attente ; dernier verdict émis le 10/10 16h20 (les 15 places étaient prises). 3 places libérées le 12/10 19h59 (TIA, GRT, PEAQ résolus) → premiers verdicts de la nouvelle règle attendus au cycle du 13/10 00h15 (P14) |
| Résumé périodique | 12/10 18h06 | OK pour le texte — notifications : voir P1 |
| Opportunités | 12/10 04h10 | OK |
| Contexte marché | 12/10 08h50 | OK — taux 10 ans et stablecoins fournis par le robot GitHub en secours |
| Jauges peur/cupidité, dominance (Action GitHub) | 12/10 22h48 | OK |
| Contexte des favoris | 12/10 08h25 | OK — rotation, plus ancien au 08/10 |
| Santé + fraîcheur | 12/10 09h16 | OK — mais liste de fichiers incomplète (P6) |
| Photo du portefeuille (Action GitHub) | 12/10 22h46 | OK — 21 points ; le point du jour est désormais rafraîchi 4×/jour (36 h sans valeur avant le correctif) |
| Thèse hebdo du portefeuille | 12/10 05h04 | OK |
| Groupe témoin | 04/10 | OK — objectif 8 en attente atteint |
| Actualités (sélection du cycle) | vérifiées 12/10 16h17, contenu inchangé depuis le 05/10 | P2 — compensé par le fil des médias |
| Fil des médias (Action GitHub, `news-feed.json`) | 12/10 22h50 | OK — 4 flux lus sans erreur, 33 titres réels datés, 7 favoris couverts (BTC, ETH, LINK, INJ, TIA, ARB, FET), aucun faux positif |
| Vérification des échéances (Action GitHub `resolve-due`, toutes les heures) | 12/10 20h00 | OK — TIA juste (+23,08 %), GRT faux (−9,4 %), PEAQ faux (−2,55 %) |
| Analyse technique + laboratoire (Action GitHub `technical-daily`) | 12/10 02h32 | OK |
| On-chain du bitcoin (Action GitHub) | jour complet du 11/10 | OK |
| Tests (`npm test`) | 12/10 | 826/826 |

## Problèmes ouverts

| # | Constat (preuve) | Qui | Prochaine action |
|---|---|---|---|
| P1 | **Push du digest 2×/jour mort depuis le 12/08**, pas juste « une clé » : la routine `digest-6h` garde sa propre copie figée de clés VAPID + d'un abonnement, jamais resynchronisée (un abonnement push est verrouillé à la clé publique utilisée à sa création — diagnostic complet le 23/10, lecture du prompt entier via `get_trigger`). Alertes/opportunités non touchées : pipeline séparé (Worker Cloudflare), confirmé toujours actif par toi le 23/10. Fix prêt et testé : route `POST /send-digest` (réutilise les secrets déjà configurés, la routine n'aura plus sa propre copie) + route `POST /subscribe` (23/10, gratuit, vérif d'Origin + limite de fréquence) qui capture automatiquement tout futur abonnement régénéré — plus de copier-coller manuel dans `PUSH_SUBSCRIPTION_JSON` après ce déploiement. 11 tests ajoutés côté Worker. | **Toi** | 1) Poser le secret Cloudflare `DIGEST_PUSH_SECRET` (valeur dans le fichier prêt, scratchpad de la session — `/subscribe` n'a besoin d'aucun secret). 2) Coller le nouveau prompt de la routine (même fichier) dans `claude.ai/code/routines/trig_01PieLv3mQo3T9K3CskGpSd4`. 3) Déployer le Worker mis à jour (copier `cloudflare-worker/` vers `aguilaradar-assistant-ia` + push — demande confirmation à la session, ça touche un dépôt en production). 4) Une fois déployé, un clic sur « Régénérer le code » (onglet Alertes) suffit à réactiver le push du digest. Puis re-vérifier avec `get_trigger`. |
| P2 | **Alertes d'actualité arrêtées depuis le 13/09** (`actualite_*`), et aucune nouvelle actualité ajoutée par le cycle depuis le 05/10. Arrêt volontaire lors de l'allègement du 14-15/09 pour économiser le quota. **Compensé le 12/10** : le robot GitHub relève 4×/jour les titres réels des médias crypto citant un favori (« Fil des médias », sans quota). | **Toi** | Rien d'urgent. Décider plus tard si les alertes d'actualité doivent revenir (coûte du quota). |
| P3 | **Taux 10 ans US et flux ETF vides** dans `market-context.json` depuis au moins le 08/10 : la routine ne trouve pas de chiffre daté par recherche web. **Or : corrigé le 10/10** (voir journal). | Session + **Toi** | 10 ans : tester une source officielle gratuite (Trésor US, FRED) depuis le robot GitHub — injoignables depuis la session du 10/10. CoinMarketCap fournit les deux (taux 10 ans, flux nets ETF) mais via des analyses **facturées à chaque exécution** : à toi de décider (voir `docs/coinmarketcap.md`). |
| P6 | **Le contrôle de santé ne vérifie que 9 des 15 fichiers de données**, reconfirmé le 23/10 en lisant le prompt réel (`list_triggers`, `updated_at` = 06/09, jamais retouché depuis). Non couverts : `digest`, `market-gauges`, `onchain-history`, `portfolio`, `portfolio-history`, `portfolio-thesis` (liste exacte dans `docs/routines/sante-quotidien.md`, écrit le 23/10). | Session avec l'outil routines + **Toi** | Mettre à jour la liste du point (b) dans le prompt `sante-quotidien` (`update_trigger`, à confirmer avec toi). |
| P7 | **3 routines gardent toute leur mémoire d'une exécution à l'autre** (verif-fraicheur, opportunités, briefing-email) : 274 k à 491 k tokens de contexte mesurés le 06/10, bien plus coûteux qu'une session neuve. | Session avec l'outil routines + **Toi** | Convertir une par une, en vérifiant après chaque conversion. |
| P9 | **Mail du matin** : prompt relu en entier le 23/10 (`list_triggers`) — `updated_at` = 17/10, donc retouché après le correctif du 05/10 évoqué ici à l'origine, et construit pour tirer les métriques marché en direct (CoinMarketCap/CoinGecko), pas depuis un fichier local qui pourrait rester périmé. Quasi certainement non concerné par le problème d'origine, mais le contenu exact du correctif du 05/10 n'a pas été comparé ligne à ligne. | **Toi**, si un doute réapparaît | Rien d'urgent sans nouveau signe concret (ex. un chiffre visiblement faux dans un mail reçu). |
| P16 | **CoinMarketCap automatique (facultatif)** : le robot sait recouper chaque jour cours et offre des 15 favoris avec CoinMarketCap (code prêt et testé, 11/10). Il faut une clé gratuite. | **Toi**, si tu veux | 1) Créer un compte gratuit sur pro.coinmarketcap.com (plan Basic) et copier la clé API. 2) Sur GitHub : dépôt `aguilaradar-` → Settings → Secrets and variables → Actions → New repository secret, nom `CMC_API_KEY`, valeur = la clé. Rien d'autre : le robot l'utilise dès le soir suivant. |
| P15 | **Routine `horizons-6h` devenue inutile** : le robot `resolve-due` fait son travail sans quota (essai réel réussi le 11/10). Une session ne peut pas la désactiver (refus du système). | **Toi** | Désactiver `aguilaradar-horizons-6h` : claude.ai/code/routines/trig_012L3zXByo7gQXCfAYQsrWhn. Sans urgence : elle ne trouve plus rien à faire. |
| P10 | **CoinMarketCap : routine dédiée facultative.** Depuis le 11/10, l'analyse technique des favoris vient du robot GitHub (sans quota). CoinMarketCap n'apporterait plus que le levier, le financement, les liquidations et la saison des altcoins. | **Toi**, si tu le souhaites | Créer `aguilaradar-coinmarketcap-quotidien` avec le texte de `docs/routines/coinmarketcap-quotidien.md`. Rien ne casse sans elle. |
## Rendez-vous

Aucun rendez-vous programmé actuellement. Le suivi de la performance du moteur est désormais
natif (colonne « Test réel », onglet Moteur) — voir P14 dans « Résolu » pour le pourquoi.

## Ce qu'une session ne peut pas faire seule

- Modifier le prompt d'une routine : il faut ton accord, et souvent que tu colles toi-même le texte
  dans claude.ai (l'outil le refuse depuis une autre session). **Sauf** cycle des verdicts, marché et
  favoris : leur prompt renvoie à `docs/routines/*.md` sur main, qu'une session peut modifier directement.
- Vérifier ce qui tourne réellement sur Cloudflare : connecteur à autoriser par toi.
- Compter les routines en direct : seulement depuis une session qui a l'outil routines
  (`list_triggers`).

## Résolu

| Date | Problème | Preuve |
|---|---|---|
| 23/10 | P8 : seuls 4 routines sur 14 avaient leur prompt recopié dans `docs/routines/` (invisible pour une session sans l'outil routines). Inventaire complet par `list_triggers` (14 routines réelles, pas ~11 estimé) : 9 nouveaux fichiers de référence écrits (copies fidèles, secrets exclus — `digest-6h`, `sante-quotidien`, `briefing-email-quotidien`, `horizons-6h`, `opportunites-quotidien`, `these-portefeuille-hebdo`, `groupe-temoin-hebdo`, `alerte-crypto-quotidienne-cloud`, `briefing-crypto-hebdo-cloud`). Watchdog (désactivé) volontairement sans fichier. Trouvé au passage : `crypto-global.json`/`cmc-favoris.json` n'existent pas (CLAUDE.md affirmait le contraire, corrigé). | `docs/routines/*.md` (9 nouveaux fichiers), CLAUDE.md corrigé. |
| 20/10 | P14 : rendez-vous du 20/10 tenu — ancienne règle (21/09) définitivement close, nouvelle règle (11/10) vérifiée conforme. Ancienne règle : dernier lot réel (10 cas où le mécanisme s'est exercé), 1 correct (TIA) = 10,0 %, contre 60 % de baseline — nettement pire, clôturée. Cause isolée au passage : les 10 cas avaient `fondamental`/`macro` à "neutre", comptés à tort comme un accord à part entière. Nouvelle règle (retour à la moyenne RSI) : `checkVerdictSelectionCompliance` confirme 0 violation sur ses 15 premiers verdicts, tous encore en attente (trop tôt pour juger sa propre exactitude). | `engine-history.json.correction_log` (`corr-20260921-biais-attente-asymetrique`, `validation_score_after_pct=10.0`), PR #11 fusionnée (`f5e22f9`). Détail : `docs/journal-technique.md`, 20/10/2026. |
| 11/10 | On-chain du bitcoin figé depuis le 04/10 (la routine ne pouvait pas joindre blockchain.info ni DefiLlama). | Robot `onchain-btc` (GitHub Action price-alerts) : dernier jour complet, sans doublon ; spec favoris-quotidien : bitcoin retiré. Tests. |
| 11/10 | Trésor US 10 ans vide sur le site, tendance 7 j des stablecoins vide. | Robot market-gauges : FRED DGS10 (CSV public) et DefiLlama, affichés en secours quand la routine n'a rien de daté. Tests. |
| 11/10 | Décimales à l'anglaise dans le contexte marché (« 4.14 % »). | Format français partout dans ces cases. |
| 11/10 | P5 : correctif du relais IA non vérifié sur Cloudflare. | `workers_list` : worker `aguilaradar-assistant-ia` modifié le 10/10 à 22h17 UTC, juste après l'envoi du correctif. |
| 11/10 | Historique du portefeuille « en retard » : dernier point daté 10/10 (en fait la valeur du 09 au soir), 05/10 et 10/10 manquants. Cause : tâche GitHub du soir lancée 3-5 h en retard, après minuit, donc datée du lendemain ; le passage suivant trouvait la date prise et n'ajoutait rien (run #8 du 10/10 à 23h47 : succès mais aucun point). | Date = jour représenté (passage avant 6 h UTC → veille), tâche avancée à 18h17 UTC, seuil d'alerte du site 36 h / 60 h. Tests avec les heures réelles des passages. Point du 11/10 ajouté. |
| 11/10 | Les verdicts n'utilisaient aucun indicateur technique (CTSI émis ACHAT avec un RSI à 71, non signalé). | Robot GitHub quotidien sans quota (`technical-favoris.json`, 15/15 au 1er passage réel). Le cycle lit sa spec sur main (vérifié par `list_triggers`) : il enregistre `technical_at_issue` et signale les contradictions dès le 11/10 08h15. Fiche, comparatif des 15, onglet Moteur, Assistant. 18 tests, vérifié à 390 px. |
| 11/10 | Résumés d'une phrase « à coller » jamais actifs. | Inutile de coller : les 3 routines lisent leur spec sur main. Sections rendues actives le 10/10 à 23h10 ; à confirmer : un `resume` sur `origin/main` après le prochain passage. |
| 10/10 | L'Assistant citait des stats du moteur figées au 05/10 (25,93 % sur 81) au lieu du calcul en direct de l'onglet Moteur. | Même calcul partagé ; sur les données réelles l'Assistant dit « 97 émis, 82 vérifiés, 25,6 % ». 3 tests. |
| 10/10 | Cours de l'or vide sur le site et pour l'IA. | Le robot GitHub (sans quota) relève PAX Gold + Tether Gold, publié seulement s'ils concordent à 2 % près, affiché comme approximation datée. 6 tests + exécution simulée du script. Premier relevé réel au prochain passage du robot (02h40, 10h40, 14h40 ou 22h40 UTC). |
| 10/10 | Correctif du relais IA jamais poussé vers le dépôt surveillé par Cloudflare. | Poussé ; nouveau test qui échoue sur l'ancienne version et passe sur la nouvelle. Mise en ligne : voir P5. |
| 10/10 | Carte « Flux ETF BTC » : montant en dollars affiché en « Md€ / M€ » et sans signe négatif (invisible tant que la donnée était vide). | Formateur en dollars dédié ; test de régression. |
| 10/10 | Textes trop longs : le raisonnement d'un verdict commençait par de la tenue de compte, l'essentiel n'apparaissait pas. | Résumé exact tiré des données du verdict (lectures technique/fondamentale/macro + 3 signaux clés), analyse complète derrière « Lire l'analyse complète » (Journal, Portefeuille, fiche détaillée). Actualités et notes en aperçu + « Lire plus ». Date du Journal lisible. Vérifié dans Chromium à 390 px sur les vraies données. |
| 10/10 | Badge VENTE sous le seuil d'accessibilité (4,11-4,52 pour 4,5). | Rouge `#f87171` : 5,08 au pire. |

## Journal des sessions (le plus récent en haut)

### 28–29/12/2026 — pannes, Victor, moteur, design visuel
- `price-alerts` : 5 essais puis passage sauté (exit 0) + `continue-on-error` ; il relance aussi le workflow `news-feed` (GitHub espaçait le cron de 4–10 h). Cause du 28/12 : CoinGecko 429.
- Victor (`js/assistant.js`) : mémoire des 3 derniers échanges, réponses long terme tirées de `data/long-term.json`. Incident : `const frPct` en collision avec `insights.js` → assistant.js ne se chargeait plus ; renommé `chatFrPct`, test `scripts-together.test.js` (tous les scripts ensemble).
- Moteur : précision par période vs référence naïve (`js/engine.js`). Avant 11/10 : 25 % vs 30 % ; 11/10→22/12 (ACHAT par défaut) : 8 % vs 82 % ; depuis 22/12 (`regime_recent`) : 0 résolu, premiers résultats début janvier. Aucune règle ajoutée (18 candidates figées, risque de surapprentissage).
- Design : `js/viz.js` (jauge, barre répartie, frise par jour, barres par paire, sparkline). Visuels sur Accueil (climat + portefeuille 30 j), Portefeuille (cœur/satellites, plafond 30 %), Favoris, Opportunités, Journal, Alertes, Moteur. Accueil réordonné (contexte élargi en haut).
- Portefeuille : ETF avec « prochain relevé » (férié US/week-end). Flux ETF complétés à la main (Farside renvoie 403 au robot).
- À suivre : décision sur la règle « jamais ATTENTE » après les premiers résultats de `regime_recent` ; satellites 46 % vs plafond 30 % (arbitrage de l'utilisateur) ; test corrélation liquidité↔BTC (accord requis).

- 27/12/2026 — Victor surveille maintenant Clara (date de son rapport, tolérance 48 h) et Inès (âge de son dernier passage, 30 h) ; tests ajoutés. Victor devient l'assistant de l'onglet (persona dans le Worker, suggestions dynamiques, ligne équipe placée EN FIN de contexte : le relais coupe à 20 000 car. par la fin). Consignes relais : fiabilité mesurée des verdicts citée, trancher les hésitations, dire ce qui manque. Éva : jours fériés US. Sophie : repli GitHub Models → Gemini (si clé) → service sans clé. Ouvert : flux ETF BTC (Farside bloque le robot, clé `SOSOVALUE_API_KEY` facultative), graphiques TVL à préciser par capture, précision stricte du moteur 18,6 % (baseline 45,6 %).

- 2026-12-22 (suite) : textes digest/macro/thèses/actus rafraîchis au 22/12 (prix CoinGecko, flux ETF semaine au 18/12 ; flux 19-22/12 non trouvés). Push app fermée : cause probable = abonnement jamais écrit dans le KV du Worker (créé avant `POST /subscribe`) ou lié à l'ancienne clé VAPID ; `js/notify.js` renvoie maintenant l'abonnement à chaque ouverture et le recrée si la clé diffère. NON vérifié de bout en bout (KV illisible d'ici) : l'utilisateur doit ouvrir l'app installée une fois, puis on observe le prochain push. `control-group.json` (58 j) non traité.

- **22/12/2026 — moteur long terme + auto-correction par régime.** `scripts/long-term.mjs` (data/long-term.json,
  carte Portefeuille) : qualité > prix > taille, verdict stable 14 j, évalué 3/6/12 mois. Règle `regime_recent`
  (suit l'issue majoritaire des 14 derniers jours CONNUS, causale) : marche avant sur 1 551 cas = 54,7 % contre
  37,1 % tendance seule ; `toujours VENTE` = 56,1 % → pas d'avantage sur la baisse persistante, avantage = elle
  s'adapte (sept. : 46 % contre 19 %). Modèles appris en fenêtre glissante (logistique, boosting) : 35-45 %, écartés.
  Données : seulement 160 jours (juil.-déc. 2026), régimes qui basculent ; chiffres non généralisables.
  `data/engine-lab-cases.json` (cas réels exportés chaque nuit) sert à tester hors ligne.

- **20/12/2026 — robots gratuits complets.** Ajoutés à `technical-daily` : `opportunities-scan.mjs`
  (Top 200 EUR, memecoins/stables exclus, max 3/passage ; vérifié en réel : 200 criblés, 10 memecoins exclus,
  3 entrées), `daily-avis.mjs` (1 avis/jour, chiffres du dépôt seulement). Fraîcheur : `deepCycleHours` 30 et
  `news.json` retiré de l'indicateur (routine payante arrêtée). Jauges : repli Trésor US si FRED 403.
  Compteur de favoris dynamique (plus de « 15 » visible). Or : approximation robot, notée comme telle.
  Limite connue : moteur à 19 % de justesse stricte, signal VENTE quasi uniforme — à surveiller, ne pas présenter comme fiable.

- **19/12/2026 — remise en route sur plan gratuit.** Vérifié : routines payantes arrêtées début nov. ;
  robots GitHub (news-feed, snapshot, alertes, resolve-due, technical-daily) vivants. Fait :
  `scripts/emit-verdicts.mjs` (étape de `technical-daily`, zéro quota, max 3/passage, reprend
  `proposed_verdict`), 3 verdicts émis à la main (CTSI, GRT, TIA), `portfolio.json` refait depuis
  l'artefact (14 positions, TAO ajouté en favori), market-context, thèse, news, digest, favoris-context
  réécrits (sources du 19/12). NON fait : criblage opportunités Top 200 (nécessitait la routine payante,
  rien d'inventé), or sans cours vérifié, OI/TVL/on-chain sauf TVL INJ. À vérifier : le run
  `technical-daily` suivant doit émettre de nouveaux verdicts (139 le 20/12 avant run) ; clé CMC à 99 %.

- **30/10/2026** — Piratage de Binance (29/10) jamais apparu sur le site, régime « Neutre » pendant la
  chute. Fil des médias élargi aux événements de marché + robot dédié toutes les 30 min ; bandeau
  « Marché en forte baisse/hausse » en direct ; Assistant : mouvement en direct et événements avant le
  régime. Relais IA : indisponible au moment de la question, cause non vérifiable depuis la session.
- **23/10/2026 (suite 4)** — P8 (« tu veux que je m'y mette ? » → « Oui ») : inventaire complet des
  routines par `list_triggers` (14 réelles, dont une désactivée — watchdog — et une absente malgré
  une mention contraire dans CLAUDE.md jusqu'à aujourd'hui, `coinmarketcap-quotidien`). 9 nouveaux
  fichiers de référence dans `docs/routines/` (prompts actuels fidèlement résumés, secrets exclus),
  distingués dans `CLAUDE.md` des 4 specs vivantes (lues au runtime) pour qu'une session future ne
  croie pas qu'éditer l'un d'eux change un comportement réel. Trouvé et corrigé au passage :
  `data/crypto-global.json`/`cmc-favoris.json` n'existent pas (vérifié par lecture directe du
  dépôt), contrairement à ce que `CLAUDE.md` affirmait — gestion défensive déjà en place côté
  frontend (`loadJson` renvoie `null`, pas d'exception), donc rien n'était réellement cassé.
  P6 reconfirmé exact sur la base du prompt réel ; P9 fortement désamorcé (prompt retouché après
  le 05/10, construit pour des métriques en direct) sans comparaison ligne à ligne du correctif.
- **23/10/2026 (suite 3)** — PR #13 (route `/send-digest` + `/subscribe`) fusionnée sur `main`
  (confirmée par l'utilisateur), vérifiée présente sur `origin/main` (`b52daac`). P1 reste ouvert
  tant que les 4 actions côté utilisateur (secret, prompt, déploiement Worker, clic « Régénérer »)
  ne sont pas faites — fusionner ici n'a rien déployé sur Cloudflare.
- **23/10/2026 (suite 2)** — Demande explicite (gratuit uniquement + sécurité) : construire
  l'amélioration proposée en option à la fin du travail P1 ci-dessous. Nouvelle route Worker
  `POST /subscribe` (coût réel nul, palier gratuit KV très large pour ce volume) : capture
  automatiquement l'abonnement push dès que `js/notify.js` le (re)crée, à la place du
  copier-coller manuel dans `PUSH_SUBSCRIPTION_JSON`. Pas une vraie sécurité (dit explicitement) :
  vérif d'`Origin` + limite de 20/heure, cohérent avec le niveau de protection déjà accepté
  partout ailleurs dans ce Worker. `getCurrentSubscription` centralise la lecture (KV en premier,
  secret statique en filet de secours) pour les 3 routes push existantes. 7 tests ajoutés (dont un
  test d'intégration bout en bout), 837/837 au total. Conséquence pratique : une fois le Worker
  déployé (voir P1), plus aucun copier-coller à refaire pour une future rotation de clé.
- **23/10/2026 (suite)** — P1 : diagnostic complet (prompt entier lu via `get_trigger`, pas
  seulement la clé suspectée dans `CLAUDE.md`) — la routine `digest-6h` signe ses push avec sa
  propre paire VAPID + un abonnement du 12/08, jamais synchronisés avec aucune rotation ; un
  abonnement push est verrouillé à la clé publique utilisée à sa création, donc « juste changer la
  clé » ne suffisait pas. Confirmé auprès de l'utilisateur : alertes/opportunités (pipeline séparé,
  Worker Cloudflare) arrivent toujours → pas besoin de régénérer quoi que ce soit côté Worker.
  Fix : nouvelle route `POST /send-digest` (secret `DIGEST_PUSH_SECRET`, 4 tests ajoutés,
  830/830 au total) ; la routine délègue au lieu de garder sa propre copie de secrets. CLAUDE.md et
  `cloudflare-worker/README.md` mis à jour (route + `digest.json`, absent de la doc jusqu'ici).
  Reste à toi (voir P1) : poser le secret, coller le nouveau prompt, confirmer le déploiement.
- **23/10/2026** — Fusion de la clôture P14/`corr-20260921` (PR #11, confirmée par l'utilisateur).
  Découverte de ce tableau de bord à cette occasion (n'existait pas lors des sessions du 06-09/10) ;
  mis à jour rétroactivement.
- **20/10/2026** — Rendez-vous `corr-20260921` tenu. Découvert en premier lieu que l'utilisateur avait
  remplacé la règle du 21/09 par la sienne (règle retour-moyenne, 11/10) sans que la session en ait
  connaissance au préalable : pas de correctif concurrent proposé, dossier historique simplement
  clôturé (10,0 % final, voir « Résolu »). Nouvelle règle vérifiée conforme sans y toucher.
- **09/10/2026** — Suite à une demande de revue générale : "Ce qui bouge" (Accueil) affichait les
  actualités dans le mauvais ordre (le plus ancien en tête au lieu du plus récent — append-only mal
  reversé), corrigé + indicateur de fraîcheur ajouté. `scripts/price-alerts.mjs` construisait le
  champ `source` avec des guillemets droits au lieu de backticks (`${cur.toUpperCase()}` jamais
  interpolé) : confirmé sur 21/97 alertes réelles cassées, script corrigé et les 21 entrées réparées.
  Bloc mort `engine-history.json.opportunities_stats` (figé depuis le 12/08, aucun lecteur) supprimé.
- **06/10/2026** — Rappel `corr-20260921` (1er tour, 14j après la mise en place de la règle du 21/09) :
  encore trop tôt pour juger (n=1 sur le mécanisme réellement testé), `validation_score_after_pct`
  laissé à `null`. Conformité déjà vérifiée bonne (0 violation).
- **13/10/2026 00h40** — Vérification du cycle de 00h15 : 3 verdicts ACHAT (GRT, TIA, PEAQ) conformes
  à la règle et au robot, 0 anomalie. Trouvé : la vérification « toutes les heures » des échéances
  n'était lancée par GitHub que 3-4×/jour → ajoutée aux robots des alertes et de l'analyse technique.
- **12/10/2026 (nuit, avant le cycle de 00h15)** — Vérification préalable des propositions du robot :
  RSI affiché ≠ RSI de la règle sur les 15 favoris (TIA 72,2 contre 60). Tranché avec les vraies
  clôtures Crypto.com (TIA 59,5, GRT 27,3) : la règle était juste, l'affichage et les alertes RSI non
  (cours de la journée incomplète). Robot, fiche et Assistant alignés sur les clôtures quotidiennes.
- **12/10/2026 (nuit)** — « Tu n'as rien vu à améliorer ? » Tour complet dans un navigateur (mobile et
  ordinateur, chaque fiche dépliée) + contrôles de cohérence sur les vraies données (0 anomalie).
  Corrigé : cartes d'allocation coupées sur mobile et notes on-chain illisibles (adresses, noms d'outils).
- **12/10/2026 (soir)** — Demande : historique du portefeuille 36 h en retard, « tout à jour et autonome ».
  Point du jour rafraîchi à chaque passage du robot des alertes (4×/jour, vérifié : point du 12/10 à
  22h46). Fil des médias automatique (titres réels datés, sans quota) : 1er relevé trop centré sur le
  bitcoin puis faux positifs (Škoda Peaq, trains Celestia) corrigés et vérifiés sur le fichier réel.
- **11/10/2026 (fin d'après-midi)** — Demande : CoinMarketCap en plus, auto-analyse des erreurs, valeur
  prédictive, chiffres réels. Laboratoire (2 350 cas réels) : seuls l'élan du bitcoin et la peur/cupidité
  sont prédictifs sur les 2 périodes ; correction par les erreurs testée et écartée (52,6 → 43,5 %) ;
  confiance par situation (65 % aujourd'hui pour ACHAT). Recoupement CoinMarketCap manuel (cours OK,
  offre divergente JUP/INJ/FLUX) + code automatique prêt (P16).
- **11/10/2026 (après-midi)** — Demande : fiabilité et % plus justes, auto-correction, plus de « Donnée
  insuffisante ». Auto-sélection quotidienne de la règle (testée : fenêtre 30 + marge 5 = aucun faux
  changement), confiance ajustée selon l'élan du bitcoin (Brier 0,300 → 0,279 hors échantillon),
  valorisation et offre par le robot (décomposition du verdict remplie pour les 15 favoris).
- **11/10/2026 (midi)** — Demande : « des verdicts beaucoup plus fiables, pas toujours en attente ». Analyse
  des 82 verdicts (indicateurs à l'émission, deux périodes) ; règle « retour à la moyenne » choisie par
  l'utilisateur ; spec §2 réécrite, `corr-20261011-regle-retour-moyenne`, contrôle de conformité adapté.
- **11/10/2026 (fin de matinée)** — Demande : points 2, 1, 3. (2) Robot `resolve-due` : verdicts au prix
  exact de l'échéance, horizons des opportunités, groupe témoin (échéances du 18/10 orphelines), sans
  quota ; le cycle ne résout plus qu'en secours ; désactivation de `horizons-6h` refusée → P15.
  (1) 4 règles candidates figées avant les issues des 15 verdicts en attente (protocole P14).
  (3) Alertes de bascule technique sur le téléphone (MM200, surachat/survente).
- **11/10/2026 (matin)** — Demande : « améliorer nettement l'analyse ». Robot d'analyse technique quotidien
  (GitHub, zéro quota) + analyse rétrospective des 82 verdicts vérifiés (P14). Découverte : cycle, marché et
  favoris suivent leur spec sur main → résumés et lecture technique actifs sans rien coller. Cycle de 00h15
  manqué pour quota d'usage atteint (pas un bug).

- **10/10/2026 (nuit)** — Priorité de l'utilisateur : de meilleures analyses grâce à CoinMarketCap. Testé :
  analyse technique par actif et cours multi-durées. Routine dédiée étendue (script `cmc-snapshot.py`,
  ids vérifiés), bloc dans la fiche des favoris, contexte de l'Assistant, texte pour le cycle des verdicts.
- **10/10/2026 (fin de soirée)** — Demande : textes plus courts, l'essentiel en avant. Résumés de verdicts
  tirés des données (rien d'inventé), aperçus partout ailleurs. Puis, à la demande de l'utilisateur :
  champ `resume` préparé pour 3 routines (site prêt, textes à coller : P11).
- **10/10/2026 (soir)** — Cloudflare et CoinMarketCap connectés par l'utilisateur. CoinMarketCap testé
  (outils gratuits vs analyses facturées), règle MCP de `CLAUDE.md` corrigée (Blockscout marche en
  routine, prouvé ; CoinMarketCap seulement en pilote). Site/Assistant prêts pour `crypto_global`,
  script `scripts/write-crypto-global.py` testé. Sur proposition de l'utilisateur : routine
  CoinMarketCap dédiée avec son propre fichier plutôt qu'une étape ajoutée à `marche-quotidien`.
  Reste : P10 (toi), P5 (prochaine session).
- **10/10/2026** — Création de ce tableau de bord et du lien depuis `CLAUDE.md`. État vérifié sur
  `origin/main`. Corrigés : stats du moteur dans l'Assistant, cours de l'or (robot GitHub),
  synchronisation du relais IA. Vérifié sans suite : la page ne défile pas horizontalement à
  390 px (`documentElement.scrollWidth` = 390, identique avant/après). Tests : 689/689.
  Prochaine session : P1, P6, P8 demandent une session avec l'outil routines.

### 23–25/12/2026 — session notifications, long terme, équipe de robots
- Notifications : le Worker déployé était une ancienne version (pas de `/subscribe`, abonnement dans un secret périmé). Corrigé et redéployé depuis `aguilaradar-assistant-ia` ; test reçu app fermée le 23/12. Un envoi échoué est retenté ; `last_push_status` en KV.
- Plus de notifications : `move-alerts.mjs` (±5 % BTC/ETH, ±10 % autres, peur/cupidité extrême 1×/7 j, max 3/passage).
- Requêtes : `fetchRetry` (robots), `cachedJson` (site), historique des transactions en cache, pas d'appel onglet masqué.
- Long terme v2 : plafond altcoins 30 %, santé des projets, bilan des ventes passées (ARB et Sonic : date/prix à fournir).
- Moteur court terme : « VENTE » = direction mesurée (70 % des issues de la validation), pas un ordre ; 2 règles de retournement ajoutées le 25/12 (même score de validation, 66,4 %) ; avis du jour l'explique.
- Équipe nommée : `docs/equipe.md`. Nouveaux robots Théo (dérivés/squeeze, vérifié sur runner le 25/12 : 0 erreur) et Camille (contexte/digest/actus auto).
