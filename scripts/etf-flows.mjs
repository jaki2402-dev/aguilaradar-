// Flux nets quotidiens des ETF américains au comptant (BTC, ETH), source Farside Investors.
// Ajout seulement : lit data/etf-flows.json, n'ajoute que les dates absentes, ne réécrit jamais
// une valeur existante. Page illisible / bloquée → rien n'est modifié, sortie 0 (jamais d'invention).
import { readFileSync, writeFileSync, existsSync } from "node:fs";

const MONTHS = { Jan: "01", Feb: "02", Mar: "03", Apr: "04", May: "05", Jun: "06", Jul: "07", Aug: "08", Sep: "09", Oct: "10", Nov: "11", Dec: "12" };

// Lignes « 18 Dec 2026 … <total> » : la dernière cellule est le total ; (12.3) = négatif.
export function parseFarside(html) {
  const out = {};
  const rows = String(html).split(/<\/tr>/i);
  for (const r of rows) {
    const cells = [...r.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((m) => m[1].replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ").trim());
    if (cells.length < 2) continue;
    const m = /^(\d{1,2}) ([A-Z][a-z]{2}) (\d{4})$/.exec(cells[0]);
    if (!m || !MONTHS[m[2]]) continue;
    const raw = cells[cells.length - 1].replace(/,/g, "");
    const neg = /^\(.*\)$/.test(raw);
    const v = Number(raw.replace(/[()]/g, ""));
    if (!Number.isFinite(v) || raw === "" || raw === "-") continue;
    out[`${m[3]}-${MONTHS[m[2]]}-${m[1].padStart(2, "0")}`] = neg ? -v : v;
  }
  return out;
}

export function mergeSeries(existing, fresh) {
  const have = new Set((existing || []).map((x) => x.date));
  const added = Object.entries(fresh).filter(([d]) => !have.has(d)).map(([date, net_musd]) => ({ date, net_musd }));
  return { series: [...(existing || []), ...added].sort((a, b) => a.date.localeCompare(b.date)).slice(-120), added: added.length };
}

async function get(url) {
  const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 AguilaRadar" } });
  if (!res.ok) throw new Error(`${url} ${res.status}`);
  return res.text();
}

async function main() {
  const file = "data/etf-flows.json";
  if (!existsSync(file)) return;
  const d = JSON.parse(readFileSync(file, "utf-8"));
  let total = 0;
  for (const [key, url] of [["btc", "https://farside.co.uk/btc/"], ["eth", "https://farside.co.uk/eth/"]]) {
    try {
      const fresh = parseFarside(await get(url));
      const r = mergeSeries(d[key], fresh);
      d[key] = r.series;
      total += r.added;
    } catch (e) {
      console.log(`Flux ETF ${key} non mis à jour :`, e.message);
    }
  }
  if (total > 0) {
    d.updated_at = new Date().toISOString().slice(0, 19) + "Z";
    writeFileSync(file, JSON.stringify(d, null, 2) + "\n");
  }
  console.log(`Flux ETF : ${total} jour(s) ajouté(s).`);
}
if (process.argv[1] && process.argv[1].endsWith("etf-flows.mjs")) main();
