// Petits visuels sans dépendance (CSS/SVG), ajoutés le 29/12/2026 pour remplacer des phrases par une image.
// Règles : chaque visuel reçoit des NOMBRES déjà calculés ailleurs (jamais de calcul de verdict ici) ;
// une donnée absente = pas de visuel (chaîne vide), jamais une valeur inventée. Tout texte passe par escapeHtml.
const VIZ_COLORS = { ACHAT: "var(--gain)", VENTE: "var(--loss)", ATTENTE: "var(--warning)", AUTRE: "var(--text-faint)", NEUTRE: "var(--accent)" };

// Barre empilée : segments = [{label, value, color}]. Les valeurs nulles disparaissent de la barre mais pas de la légende.
function vizSplitBar(segments, opts) {
  const seg = (segments || []).filter((s) => Number.isFinite(s.value) && s.value >= 0);
  const total = seg.reduce((a, s) => a + s.value, 0);
  if (!total) return "";
  const o = opts || {};
  const bars = seg.filter((s) => s.value > 0).map((s) => `<span class="viz-seg" style="flex:${s.value};background:${s.color}" title="${escapeHtml(s.label)} : ${s.value}"></span>`).join("");
  const marker = Number.isFinite(o.markerPct) ? `<span class="viz-marker" style="left:${Math.min(100, Math.max(0, o.markerPct))}%" title="${escapeHtml(o.markerLabel || "")}"></span>` : "";
  const legend = seg.map((s) => `<span class="viz-key"><i style="background:${s.color}"></i>${escapeHtml(s.label)} <b>${escapeHtml(o.percent ? ((s.value / total) * 100).toFixed(0).replace(".", ",") + " %" : String(s.value))}</b></span>`).join("");
  return `<div class="viz-split"><div class="viz-bar" role="img" aria-label="${escapeHtml(o.aria || "Répartition")}">${bars}${marker}</div><div class="viz-legend">${legend}</div>${o.caption ? `<p class="hint viz-caption">${escapeHtml(o.caption)}</p>` : ""}</div>`;
}

// Jauge 0-100 (Peur/Cupidité) : zones fixes, curseur à la valeur.
function vizGauge(value, label) {
  if (!Number.isFinite(value) || value < 0 || value > 100) return "";
  return `<div class="viz-gauge" role="img" aria-label="${escapeHtml(label)} ${value} sur 100"><div class="viz-gauge-scale"><span style="left:${value}%"></span></div><div class="viz-gauge-ends"><span>Peur extrême</span><span>Cupidité extrême</span></div></div>`;
}

// Frise par jour : days = [{date:'YYYY-MM-DD', parts:[{value,color}]}] — colonnes empilées, hauteur relative au plus gros jour.
function vizDayStrip(days, opts) {
  const o = opts || {};
  const list = (days || []).filter((d) => d.parts && d.parts.reduce((a, p) => a + p.value, 0) > 0);
  if (list.length < 2) return "";
  const max = Math.max(...list.map((d) => d.parts.reduce((a, p) => a + p.value, 0)));
  const cols = list.map((d) => {
    const tot = d.parts.reduce((a, p) => a + p.value, 0);
    const inner = d.parts.filter((p) => p.value > 0).map((p) => `<span style="flex:${p.value};background:${p.color}"></span>`).join("");
    return `<div class="viz-col" title="${escapeHtml(d.date.slice(8, 10) + "/" + d.date.slice(5, 7))} : ${tot}"><div class="viz-col-bar" style="height:${Math.max(8, Math.round((tot / max) * 100))}%">${inner}</div></div>`;
  }).join("");
  const first = list[0].date, last = list[list.length - 1].date;
  const f = (d) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
  return `<div class="viz-strip" role="img" aria-label="${escapeHtml(o.aria || "Frise par jour")}"><div class="viz-cols">${cols}</div><div class="viz-strip-ends"><span>${f(first)}</span><span>${f(last)}</span></div>${o.caption ? `<p class="hint viz-caption">${escapeHtml(o.caption)}</p>` : ""}</div>`;
}

// Barres comparées : rows = [{label, a, b}] en % (0-100) ; a = moteur, b = référence.
function vizPairBars(rows, names) {
  const r = (rows || []).filter((x) => Number.isFinite(x.a) || Number.isFinite(x.b));
  if (!r.length) return "";
  const line = (v, cls) => (Number.isFinite(v) ? `<div class="viz-pair-line"><div class="viz-pair-track"><span class="${cls}" style="width:${Math.min(100, Math.max(2, v))}%"></span></div><b>${v.toFixed(0)} %</b></div>` : "");
  return `<div class="viz-pairs">${r.map((x) => `<div class="viz-pair"><div class="viz-pair-label">${escapeHtml(x.label)}</div>${line(x.a, "viz-a")}${line(x.b, "viz-b")}</div>`).join("")}<div class="viz-legend"><span class="viz-key"><i class="viz-a"></i>${escapeHtml(names[0])}</span><span class="viz-key"><i class="viz-b"></i>${escapeHtml(names[1])}</span></div></div>`;
}

// Regroupe des événements datés par jour UTC sur les n derniers jours : items = [{date ISO, key}] → [{date, parts}]
function vizGroupByDay(items, keys, n) {
  const byDay = {};
  for (const it of items || []) {
    const d = String(it.date || "").slice(0, 10);
    if (d.length !== 10) continue;
    (byDay[d] = byDay[d] || {})[it.key] = ((byDay[d] || {})[it.key] || 0) + 1;
  }
  return Object.keys(byDay).sort().slice(-n).map((d) => ({ date: d, parts: keys.map((k) => ({ value: byDay[d][k.id] || 0, color: k.color })) }));
}

// Courbe compacte (sparkline) : values = nombres, renvoie "" si < 2 points
function vizSparkline(values, opts) {
  const v = (values || []).filter((x) => Number.isFinite(x));
  if (v.length < 2) return "";
  const o = opts || {};
  const w = 300, h = 54, pad = 4;
  const min = Math.min(...v), max = Math.max(...v), span = max - min || 1;
  const pts = v.map((x, i) => [pad + (i * (w - 2 * pad)) / (v.length - 1), pad + (h - 2 * pad) * (1 - (x - min) / span)]);
  const d = pts.map((p, i) => `${i ? "L" : "M"}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(" ");
  const last = pts[pts.length - 1];
  const up = v[v.length - 1] >= v[0];
  const col = up ? "#34d399" : "#f87171";
  return `<svg class="viz-spark" viewBox="0 0 ${w} ${h}" role="img" aria-label="${escapeHtml(o.aria || "Évolution")}" preserveAspectRatio="none"><path d="${d} L${last[0].toFixed(1)} ${h} L${pad} ${h} Z" fill="${col}" opacity="0.12"/><path d="${d}" fill="none" stroke="${col}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/><circle cx="${last[0].toFixed(1)}" cy="${last[1].toFixed(1)}" r="3" fill="${col}"/></svg>`;
}
