// Carte « Stratégie long terme » (onglet Portefeuille) : affiche data/long-term.json, écrit par
// scripts/long-term.mjs. Le site ne calcule rien. Fichier absent ou illisible → carte masquée,
// jamais d'erreur visible. Fetch isolé (son propre try/catch, hors Promise.all partagé).
const LT_BADGE = { ACCUMULER: "lt-acc", CONSERVER: "lt-hold", "ALLÉGER": "lt-trim" };

// Lecture mobile : phrases répétées d'une ligne à l'autre abrégées (le détail complet reste dans les données).
function ltShort(r) {
  let t = String(r);
  if (/^les altcoins pèsent/i.test(t)) return "plafond altcoins atteint : l'argent neuf va à BTC/ETH";
  if (/^thèse faible/i.test(t)) return t.replace(/ : un poids ne se justifie que sur une conviction.*$/i, " : alléger progressivement");
  return t;
}

function renderLongTerm(data) {
  const el = document.getElementById("long-term-body");
  if (!el) return;
  if (!data || !Array.isArray(data.positions) || data.positions.length === 0) { el.innerHTML = ""; return; }
  const rows = data.positions.map((p) => {
    const why = (p.reasons || []).slice(0, 2).map(ltShort).map(escapeHtml).join(" · ");
    const wait = p.held_back ? ' <span class="muted">(patience : changement différé)</span>' : "";
    const tr = p.tranche ? `<div class="muted">Tranche : ${escapeHtml(p.tranche)}</div>` : "";
    const pl = p.plan;
    const plHtml = pl ? `<div class="lt-plan">${pl.paused ? "<strong>Plan en pause : santé du projet à vérifier.</strong> " : ""}Paliers : ${pl.steps.map((x) => `<span class="lt-step ${x.reached ? "lt-step-on" : ""}">${escapeHtml(String(x.n))}. ${escapeHtml(x.share)}${x.below_price ? ` sous ${escapeHtml(String(x.below_price))} $ ou dès le ${escapeHtml(x.not_before.slice(8, 10) + "/" + x.not_before.slice(5, 7))}` : " maintenant"} ${x.n === 1 ? "" : "— " + escapeHtml(x.reason)}</span>`).join("")}</div>` : "";
    const h = p.health;
    const hl = h && (h.level !== "RIEN DE GRAVE" || (h.signals && h.signals.length)) ? `<div class="muted">Santé : <strong>${escapeHtml(h.level)}</strong>${h.signals && h.signals.length ? " — " + h.signals.map(escapeHtml).join(" ; ") : ""}</div>` : "";
    return `<tr><td><strong>${escapeHtml(p.ticker)}</strong><div class="muted">${escapeHtml(p.role)} · ${escapeHtml(String(p.weight_pct))} %</div></td>
      <td><span class="lt-badge ${LT_BADGE[p.verdict] || ""}">${escapeHtml(p.verdict)}</span>${wait}</td>
      <td>${why}${tr}${plHtml}${hl}</td></tr>`;
  }).join("");
  const ev = (data.evidence || []).map((e) => `<li>${escapeHtml(e.claim)} <span class="muted">— ${escapeHtml(e.source)}</span></li>`).join("");
  const pd = data.past_decisions;
  const pdHtml = pd && Array.isArray(pd.items) ? `<details><summary>Bilan de mes ventes passées</summary><p class="muted">${escapeHtml(pd.note || "")}</p><ul>${pd.items.map((i) => `<li><strong>${escapeHtml(i.ticker)}</strong> — ${escapeHtml(i.reading || "")}</li>`).join("")}</ul></details>` : "";
  const m = data.market || {};
  el.innerHTML = `<div class="card long-term-card">
    <h3>Stratégie long terme <span class="tag">patience · pas du trading</span></h3>
    <p class="muted">${escapeHtml(data.method || "")}</p>
    ${data.portfolio && Number.isFinite(data.portfolio.core_weight_pct) ? vizSplitBar([{ label: "Cœur (BTC, ETH, LINK…)", value: data.portfolio.core_weight_pct, color: "var(--accent)" }, { label: "Satellites", value: data.portfolio.satellite_weight_pct, color: "var(--c-opportunities)" }], { percent: true, markerPct: data.portfolio.satellite_total_cap_pct ? 100 - data.portfolio.satellite_total_cap_pct : null, markerLabel: "Plafond des satellites : " + data.portfolio.satellite_total_cap_pct + " %", aria: "Répartition cœur et satellites", caption: Number.isFinite(data.portfolio.satellite_total_cap_pct) ? "Trait blanc : limite voulue pour les satellites (" + data.portfolio.satellite_total_cap_pct + " %)." : "" }) : ""}
    <p>${m.fear_greed != null ? `Peur/cupidité : <strong>${escapeHtml(String(m.fear_greed))}</strong>. ` : ""}${escapeHtml(m.note || "")}</p>
    <div class="table-scroll"><table class="lt-table"><thead><tr><th>Actif</th><th>Verdict</th><th>Pourquoi</th></tr></thead><tbody>${rows}</tbody></table></div>
    ${pdHtml}<details><summary>Ce que disent les données sur les perdants et les baleines</summary><ul>${ev}</ul></details>
    <p class="muted">Mis à jour le ${escapeHtml(String(data.updated_at || "").slice(0, 10))}.</p></div>`;
}

async function loadLongTerm() {
  try {
    const res = await fetch(DATA_URLS.longTerm, { cache: "no-store" });
    if (!res.ok) return;
    renderLongTerm(await res.json());
  } catch (_) { /* carte masquée */ }
}
if (typeof document !== "undefined" && document.getElementById("long-term-body")) loadLongTerm();
