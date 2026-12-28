// Carte « Entrées / sorties ETF » : barres journalières (vert = entrée, rouge = sortie) à partir de
// data/etf-flows.json (Farside, écrit par scripts/etf-flows.mjs). Aucun calcul de prévision ici.
function etfBarsSvg(series) {
  const pts = (series || []).slice(-22);
  if (pts.length < 2) return "";
  const p0 = pts[0], p1 = pts[pts.length - 1];
  const w = 320, h = 80, padX = 6, mid = h / 2;
  const maxAbs = Math.max(...pts.map((p) => Math.abs(p.net_musd)), 1);
  const slot = (w - 2 * padX) / pts.length;
  const bw = Math.max(3, slot * 0.7);
  const bars = pts.map((p, i) => {
    const hh = (Math.abs(p.net_musd) / maxAbs) * (mid - 6);
    const x = padX + i * slot + (slot - bw) / 2;
    const y = p.net_musd >= 0 ? mid - hh : mid;
    const lab = `${p.date.slice(8, 10)}/${p.date.slice(5, 7)} : ${p.net_musd > 0 ? "+" : ""}${String(p.net_musd).replace(".", ",")} M$`;
    return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(hh, 0.8).toFixed(1)}" class="${p.net_musd >= 0 ? "etf-in" : "etf-out"}"><title>${escapeHtml(lab)}</title></rect>`;
  }).join("");
  return `<svg class="etf-chart" viewBox="0 0 ${w} ${h}" role="img" aria-label="Flux nets quotidiens"><line x1="0" y1="${mid}" x2="${w}" y2="${mid}" class="etf-axis" />${bars}</svg><div class="etf-dates"><span>${p0.date.slice(8, 10)}/${p0.date.slice(5, 7)}</span><span>${p1.date.slice(8, 10)}/${p1.date.slice(5, 7)}</span></div>`;
}

const ETF_US_HOLIDAYS = ["2026-12-25", "2027-01-01", "2027-01-18", "2027-02-15", "2027-03-26", "2027-05-31", "2027-06-18", "2027-07-05", "2027-09-06", "2027-11-25", "2027-12-24"];
const ETF_DAYS_FR = ["dim.", "lun.", "mar.", "mer.", "jeu.", "ven.", "sam."];

// Prochaine séance US après le dernier relevé + pourquoi il n'y a rien entre les deux.
function etfNextNote(lastDate) {
  const d = new Date(lastDate + "T00:00:00Z");
  const skipped = [];
  for (d.setUTCDate(d.getUTCDate() + 1); ; d.setUTCDate(d.getUTCDate() + 1)) {
    const iso = d.toISOString().slice(0, 10), w = d.getUTCDay();
    if (w === 0 || w === 6) { skipped.push(w === 6 ? "week-end" : null); continue; }
    if (ETF_US_HOLIDAYS.includes(iso)) { skipped.push("férié US"); continue; }
    const why = [...new Set(skipped.filter(Boolean))];
    return `Prochain relevé : ${ETF_DAYS_FR[w]} ${iso.slice(8, 10)}/${iso.slice(5, 7)}, publié après la clôture US (~22 h, heure de Paris)` + (why.length ? ` — pas de séance entre-temps (${why.join(" + ")})` : "") + ".";
  }
}

// Séances US (lun-ven) manquantes entre le dernier relevé et aujourd'hui (jour courant exclu).
function etfMissingSessions(lastDate, now) {
  const d = new Date(lastDate + "T00:00:00Z");
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  let n = 0;
  // Fériés Bourse US (miroir de scripts/lib/us-market.mjs, vérifié par test).
  const hol = ETF_US_HOLIDAYS;
  for (d.setUTCDate(d.getUTCDate() + 1); d < end; d.setUTCDate(d.getUTCDate() + 1)) { const w = d.getUTCDay(); if (w !== 0 && w !== 6 && !hol.includes(d.toISOString().slice(0, 10))) n++; }
  return n;
}

function etfBlock(label, series) {
  const pts = (series || []).slice(-22);
  if (pts.length < 2) return "";
  const sum = pts.reduce((a, p) => a + p.net_musd, 0);
  const last = pts[pts.length - 1];
  const f = (v) => `${v > 0 ? "+" : ""}${Math.round(v * 10) / 10}`.replace(".", ",") + " M$";
  const cls = (v) => (v >= 0 ? "positive" : "negative");
  const missing = etfMissingSessions(last.date, new Date());
  const late = missing >= 2 ? `<span class="etf-late">⚠ Données en retard : dernier relevé le ${last.date.slice(8, 10)}/${last.date.slice(5, 7)}, il manque ${missing} séances (la source bloque ou n'a pas publié). Ne pas s'y fier pour aujourd'hui.</span>` : "";
  return `<div class="etf-block"><div class="etf-head"><strong>${escapeHtml(label)}</strong>${late}
    <span class="hint">dernier jour (${last.date.slice(8, 10)}/${last.date.slice(5, 7)}) : <span class="${cls(last.net_musd)}">${escapeHtml(f(last.net_musd))}</span> · cumul ${pts.length} séances : <span class="${cls(sum)}">${escapeHtml(f(sum))}</span></span></div>
    ${etfBarsSvg(pts)}<span class="hint etf-next">${escapeHtml(etfNextNote(last.date))}</span></div>`;
}

function renderEtfFlows(data) {
  const el = document.getElementById("etf-flows-body");
  if (!el) return;
  if (!data || !Array.isArray(data.btc) || data.btc.length < 2) { el.innerHTML = ""; return; }
  el.innerHTML = `<div class="card etf-card"><h3>Entrées / sorties ETF <span class="tag">jour par jour</span></h3>
    ${etfBlock("Bitcoin (ETF américains)", data.btc)}${etfBlock("Ether (ETF américains)", data.eth)}
    <p class="muted">${escapeHtml(data.note || "")} Source : ${escapeHtml(data.source || "")} — mis à jour le ${escapeHtml(String(data.updated_at || "").slice(0, 10))}.</p></div>`;
}

async function loadEtfFlows() {
  try {
    const res = await fetch(DATA_URLS.etfFlows, { cache: "no-store" });
    if (!res.ok) return;
    renderEtfFlows(await res.json());
  } catch (_) { /* carte masquée */ }
}
if (typeof document !== "undefined" && document.getElementById("etf-flows-body")) loadEtfFlows();
