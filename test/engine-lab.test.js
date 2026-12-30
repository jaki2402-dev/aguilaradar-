import { describe, it, expect } from "vitest";
import { dailySeries, classify, buildSamples, splitByTime, evaluateRules, learnTree, treeCall, describeTree, featureReport, errorAnalysis, riskFlags, labCalibration, MIN_LEAF, FEATURES } from "../scripts/engine-lab.mjs";
import { loadSite, indicatorsAt, valuationAt, CANDIDATE_RULES, chooseEngineRule } from "../scripts/technical-favoris.mjs";

const site = loadSite();
const deps = { indicatorsAt, valuationAt, site };
const DAY = 86400000;
const T0 = Date.parse("2025-10-11T00:00:00Z");

// Cas synthétique : f.x décide seul de l'issue (x < 0 → baisse, x ≥ 0 → hausse).
const sample = (day, x, actual, extra = {}) => ({ ticker: "T", day, f: { x, rsi14: 50, sma200_gap_pct: 1, macd_histogram: 1, btc_macd: extra.btc ?? -1, ...extra }, actual });

describe("laboratoire : données de base", () => {
  it("un point par jour (00h00), le point « maintenant » est écarté", () => {
    const pts = [[T0, 1], [T0 + DAY, 2], [T0 + DAY + 3600000 * 5, 2.1]];
    expect(dailySeries(pts)).toEqual([{ day: T0 / DAY, value: 1 }, { day: T0 / DAY + 1, value: 2 }]);
  });

  it("issue réelle : même seuil ±5 % que la résolution des verdicts", () => {
    expect(classify(5)).toBe("ACHAT");
    expect(classify(4.99)).toBe("ATTENTE");
    expect(classify(-5)).toBe("VENTE");
  });

  it("cas réels : 200 jours d'historique exigés, issue lue à l'horizon de l'actif, jamais après la fin", () => {
    const n = 260;
    const closes = Array.from({ length: n }, (_, i) => ({ day: T0 / DAY + i, value: 100 * 1.004 ** i }));
    const asset = { ticker: "AAA", cgId: "aaa", closes, volByDay: new Map(closes.map((c) => [c.day, 1e6])), valuation: [], horizon: 14 };
    const btc = { ticker: "BTC", cgId: "bitcoin", closes, volByDay: new Map(), valuation: [], horizon: 14 };
    const s = buildSamples([asset], btc, null, deps);
    expect(s).toHaveLength(n - 14 - 199); // jours 199 à 245
    expect(s[0].day).toBe(T0 / DAY + 199);
    expect(s.every((x) => x.actual === "ACHAT")).toBe(true); // +0,4 %/jour sur 14 j = +5,8 %
    expect(s[0].f.rel_strength_30d).toBe(0); // même série que le bitcoin
    expect(s[0].f.volume_ratio).toBe(1);
  });

  it("découpage dans le temps : les 60 % de jours les plus anciens pour apprendre", () => {
    const s = Array.from({ length: 10 }, (_, d) => sample(d, 0, "ACHAT"));
    const { train, valid, cutDay } = splitByTime(s);
    expect(cutDay).toBe(6);
    expect(train.map((x) => x.day)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(valid.map((x) => x.day)).toEqual([6, 7, 8, 9]);
  });
});

describe("laboratoire : règle apprise, valeur prédictive, erreurs", () => {
  // 400 cas : x uniforme de −1 à 1 ; x < 0 → VENTE, sinon ACHAT ; 10 % de bruit (ATTENTE).
  const data = Array.from({ length: 400 }, (_, i) => {
    const x = -1 + (2 * (i * 37 % 400)) / 400;
    const actual = i % 10 === 0 ? "ATTENTE" : x < 0 ? "VENTE" : "ACHAT";
    return sample(i, x, actual);
  });
  const FEATS_KEY = "x";

  it("la règle apprise retrouve un vrai signal et le décrit en clair", () => {
    FEATURES[FEATS_KEY] = "Signal test";
    const { train, valid } = splitByTime(data);
    const tree = learnTree(train);
    const acc = valid.filter((s) => treeCall(tree, s.f) === s.actual).length / valid.length;
    // Seuils = terciles (−0,33 / +0,33), pas 0 : le tiers central reste à moitié ambigu → ~74 %
    // atteignables, contre 33 % au hasard et 45 % pour « toujours ACHAT ».
    expect(acc).toBeGreaterThan(0.7);
    expect(describeTree(tree).join(" ; ")).toContain("Signal test");
    // Chaque branche couvre au moins MIN_LEAF cas d'apprentissage.
    const leaves = [];
    const walk = (n) => (n.leaf ? leaves.push(n.n) : (walk(n.left), walk(n.right)));
    walk(tree);
    expect(Math.min(...leaves)).toBeGreaterThanOrEqual(MIN_LEAF);
    delete FEATURES[FEATS_KEY];
  });

  it("valeur prédictive : signalée seulement si l'écart tient sur les deux périodes", () => {
    FEATURES[FEATS_KEY] = "Signal test";
    const { train, valid } = splitByTime(data);
    const report = featureReport(data, train, valid);
    const x = report.find((r) => r.key === FEATS_KEY);
    expect(x.predictive).toBe(true);
    expect(x.direction).toBe("plus haut → plus de hausses");
    const rsi = report.find((r) => r.key === "rsi14");
    expect(rsi === undefined || rsi.predictive === false).toBe(true); // RSI constant : aucun signal
    delete FEATURES[FEATS_KEY];
  });

  it("analyse des erreurs : zones où la règle se trompe le plus, et vigilance du jour", () => {
    FEATURES[FEATS_KEY] = "Signal test";
    const alwaysBuy = () => "ACHAT";
    const a = errorAnalysis(data, alwaysBuy);
    expect(a.worst[0]).toMatchObject({ key: "x", zone: "bas" });
    expect(a.worst[0].error_pct).toBeGreaterThan(90);
    expect(riskFlags({ x: -0.9 }, a, a.error_pct)[0]).toContain("Signal test bas");
    expect(riskFlags({ x: 0.9 }, a, a.error_pct)).toEqual([]);
    delete FEATURES[FEATS_KEY];
  });

  it("confiance : taux de l'appel sur la période récente, séparé selon l'élan du bitcoin", () => {
    const s = [sample(1, 0, "ACHAT", { btc: -1 }), sample(2, 0, "VENTE", { btc: 1 }), sample(3, 0, "ACHAT", { btc: -1 })];
    const cal = labCalibration(s, () => "ACHAT");
    expect(cal.ACHAT).toMatchObject({ n: 3, correct: 2, pct: 67 });
    expect(cal.ACHAT.btc).toEqual({ hausse: { n: 1, correct: 0 }, baisse: { n: 2, correct: 2 } });
  });

  it("les règles candidates sont notées sur les mêmes cas, période ancienne et récente", () => {
    const { train, valid } = splitByTime(data);
    const scores = evaluateRules(CANDIDATE_RULES, train, valid);
    expect(Object.keys(scores)).toContain("retour_moyenne_rsi");
    expect(scores.moteur).toBeUndefined(); // dépend du verdict émis : pas une règle autonome
    expect(scores.retour_moyenne_rsi.valid).toBeGreaterThan(0);
  });
});

describe("choix de la règle du moteur : laboratoire d'abord, verdicts réels en garde-fou", () => {
  const lab = { retour_moyenne_rsi: { valid: 55 }, regle_apprise: { valid: 60 }, tendance_pure: { valid: 40 } };
  it("change seulement avec ≥ 2 points d'avance sur ≥ 300 cas récents", () => {
    expect(chooseEngineRule("retour_moyenne_rsi", lab, 500, {})).toMatchObject({ id: "regle_apprise", switched: true });
    expect(chooseEngineRule("retour_moyenne_rsi", lab, 200, {}).switched).toBe(false);
    expect(chooseEngineRule("retour_moyenne_rsi", { ...lab, regle_apprise: { valid: 56 } }, 500, {}).switched).toBe(false);
  });
  it("refuse une règle qui fait nettement pire sur les verdicts réels récents", () => {
    expect(chooseEngineRule("retour_moyenne_rsi", lab, 500, { retour_moyenne_rsi: 70, regle_apprise: 60 }).switched).toBe(false);
    expect(chooseEngineRule("retour_moyenne_rsi", lab, 500, { retour_moyenne_rsi: 70, regle_apprise: 66 }).switched).toBe(true);
  });
});

describe("correction par l'analyse des erreurs", async () => {
  const { learnCorrections, correctedCall, evaluateCorrections, situationKey, situationConfidence, describeSituation } = await import("../scripts/engine-lab.mjs");
  // Règle « toujours ACHAT ». Situation « bitcoin en élan positif + peur » : baisses 80 % (jours pairs, i % 10 ∈ {0,2,4,6}).
  const mk = (day, btc, fng, actual) => ({ ticker: "T", day, f: { btc_macd: btc, fng, rsi14: 50 }, actual });
  const data = [];
  for (let i = 0; i < 400; i++) {
    const bad = i % 2 === 0; // une moitié des jours dans la situation défavorable
    const actual = bad ? (i % 10 < 7 ? "VENTE" : "ACHAT") : i % 10 < 7 ? "ACHAT" : "ATTENTE";
    data.push(mk(i, bad ? 1 : -1, bad ? 30 : 60, actual));
  }
  const always = () => "ACHAT";

  it("situation = élan du bitcoin × peur/cupidité, en clair", () => {
    expect(situationKey({ btc_macd: 1, fng: 30 })).toBe("btc_hausse|peur");
    expect(situationKey({ btc_macd: -1, fng: 60 })).toBe("btc_baisse|cupidite");
    expect(describeSituation("btc_hausse|peur")).toBe("bitcoin en élan positif, peur (< 45)");
  });

  it("corrige l'appel seulement là où une autre issue a été nettement plus fréquente", () => {
    const c = learnCorrections(data, always);
    expect(Object.keys(c)).toEqual(["ACHAT#btc_hausse|peur"]);
    expect(c["ACHAT#btc_hausse|peur"]).toMatchObject({ from: "ACHAT", to: "VENTE", n: 200 });
    expect(correctedCall(c, "ACHAT", { btc_macd: 1, fng: 30 })).toBe("VENTE");
    expect(correctedCall(c, "ACHAT", { btc_macd: -1, fng: 60 })).toBe("ACHAT");
  });

  it("validation honnête : apprise sur l'ancien, notée sur le récent", () => {
    const train = data.filter((s) => s.day < 240);
    const valid = data.filter((s) => s.day >= 240);
    const r = evaluateCorrections(train, valid, always);
    expect(r.corrected_valid).toBeGreaterThan(r.raw_valid + 10);
  });

  it("confiance : part réelle de l'issue dans la même situation, rétrécie vers le taux global", () => {
    const c = learnCorrections(data, always);
    const conf = situationConfidence(data, "VENTE", { btc_macd: 1, fng: 30 }, always, c);
    expect(conf.situation_n).toBe(200);
    expect(conf.pct).toBe(80);
  });
});

describe("régime récent (causal)", () => {
  it("n'utilise que des issues déjà connues : jamais un cas plus récent que jour - horizon", async () => {
    const { attachRegimePrior, currentRegimePrior } = await import("../scripts/engine-lab.mjs");
    const mk = (day, actual) => ({ ticker: "X", day, actual, f: {} });
    const s = [];
    for (let d = 100; d < 130; d++) s.push(mk(d, d < 116 ? "ACHAT" : "VENTE"));
    attachRegimePrior(s, 5, 14);
    const at = (d) => s.find((x) => x.day === d).f.regime_prior;
    expect(at(100)).toBeNull(); // rien de connu au premier jour
    expect(at(120)).toBe("ACHAT"); // fenêtre 102-106 : toutes ACHAT
    // Jour 129 : seuls les jours ≤ 115 sont « connus » (129 - 14) → tous ACHAT ; les VENTE des jours 116+
    // existent mais leur issue n'est pas encore connue : le retard aux retournements est voulu et assumé.
    expect(at(129)).toBe("ACHAT");
  });
  it("régime courant = issue majoritaire des derniers jours disponibles", async () => {
    const { currentRegimePrior } = await import("../scripts/engine-lab.mjs");
    const s = [];
    for (let d = 1; d <= 30; d++) s.push({ ticker: "X", day: d, actual: d > 20 ? "VENTE" : "ACHAT", f: {} });
    expect(currentRegimePrior(s, 14)).toBe("VENTE");
    expect(currentRegimePrior([], 14)).toBeNull();
  });
});

import { CANDIDATE_RULES as _CR } from "../scripts/technical-favoris.mjs";
describe("règles de retournement (25/12/2026)", () => {
  const ind = (macd) => ({ sma200_gap_pct: -30, macd_histogram: macd });
  it("VENTE du régime levée en ATTENTE quand le bitcoin se retourne, ACHAT si l'actif confirme", () => {
    const r = _CR.regime_retournement.call;
    expect(r({}, ind(-1), { regime_prior: "VENTE", macd_histogram: -2, rsi14: 60 })).toBe("VENTE");
    expect(r({}, ind(-1), { regime_prior: "VENTE", macd_histogram: 1, rsi14: 48 })).toBe("ATTENTE");
    expect(r({}, ind(1), { regime_prior: "VENTE", macd_histogram: 1, rsi14: 58 })).toBe("ACHAT");
    expect(r({}, ind(1), { regime_prior: "ACHAT", macd_histogram: -1, rsi14: 30 })).toBe("ACHAT");
  });
  it("rebond en pleine peur : ATTENTE seulement si peur ≤ 20 et élan positif du bitcoin", () => {
    const r = _CR.regime_retournement_peur.call;
    expect(r({}, ind(0), { regime_prior: "VENTE", macd_histogram: 1 }, { fng: 15 })).toBe("ATTENTE");
    expect(r({}, ind(0), { regime_prior: "VENTE", macd_histogram: 1 }, { fng: 40 })).toBe("VENTE");
    expect(r({}, ind(0), { regime_prior: "VENTE", macd_histogram: -1 }, { fng: 15 })).toBe("VENTE");
  });
});

import { shortTermLab, updateShortTrack, SHORT_HORIZON_DAYS } from "../scripts/engine-lab.mjs";
describe("laboratoire court terme (3 jours)", () => {
  const mk = (n, f) => Array.from({ length: n }, (_, i) => ({ day: T0 / DAY + i, value: f(i) }));
  const wave = (i) => 100 + 8 * Math.sin(i / 5) + i * 0.05;
  const asset = (t, closes) => ({ ticker: t, cgId: t === "BTC" ? "bitcoin" : t.toLowerCase(), closes, volByDay: new Map(closes.map((c) => [c.day, 1e6])), valuation: [], horizon: 14 });
  const closes = mk(420, wave);
  const btc = asset("BTC", closes);
  const assets = [btc, asset("AAA", mk(420, (i) => wave(i + 2)))];

  it("issue à 3 jours, seuil ±2,5 %, plus de cas que le labo 14 j", () => {
    const lab = shortTermLab(assets, btc, null, deps, CANDIDATE_RULES);
    expect(lab.summary.horizon_days).toBe(SHORT_HORIZON_DAYS);
    expect(lab.summary.threshold_pct).toBe(2.5);
    expect(lab.samples.length).toBe(2 * (420 - 3 - 199));
    expect(lab.summary.best).not.toBeNull();
  });

  it("suivi réel : un appel par favori et par jour, résolu 3 jours plus tard, sans doublon", () => {
    const lab = shortTermLab(assets, btc, null, deps, CANDIDATE_RULES);
    const rule = CANDIDATE_RULES[lab.summary.best.id];
    const now = new Date((T0 / DAY + 419) * DAY + 3600000).toISOString();
    const t1 = updateShortTrack(null, lab, rule, assets, btc, null, deps, now);
    expect(t1.calls).toHaveLength(2);
    expect(t1.stats.pending).toBe(2);
    const again = updateShortTrack(t1, lab, rule, assets, btc, null, deps, now);
    expect(again.calls).toHaveLength(2); // pas de doublon
    // 3 jours plus tard : séries prolongées, les appels pendants se résolvent
    const longer = assets.map((a) => ({ ...a, closes: [...a.closes, ...mk(4, (i) => wave(420 + i)).map((c, i) => ({ day: a.closes[a.closes.length - 1].day + 1 + i, value: c.value }))] }));
    const lab2 = shortTermLab(longer, longer[0], null, deps, CANDIDATE_RULES);
    const t2 = updateShortTrack(again, lab2, rule, longer, longer[0], null, deps, new Date(Date.parse(now) + 4 * DAY).toISOString());
    expect(t2.stats.resolved).toBe(2);
    expect(t2.calls.filter((c) => c.status === "resolved").every((c) => typeof c.outcome.correct === "boolean")).toBe(true);
  });
});
