// fetch avec nouvelle tentative sur 429/5xx (CoinGecko gratuit limite par IP, et les robots
// enchaînent plusieurs appels). Respecte Retry-After (plafonné 20 s), 3 tentatives, puis rend la
// dernière réponse telle quelle : l'appelant garde sa gestion d'erreur, rien n'est inventé.
export async function fetchRetry(url, options, tries = 3, sleep = (ms) => new Promise((r) => setTimeout(r, ms))) {
  let res;
  for (let i = 0; i < tries; i++) {
    res = await fetch(url, options);
    if (res.ok || (res.status !== 429 && res.status < 500)) return res;
    if (i < tries - 1) {
      const ra = Number(res.headers && res.headers.get && res.headers.get("retry-after"));
      await sleep(Math.min(Number.isFinite(ra) && ra > 0 ? ra * 1000 : 5000 * (i + 1), 20000));
    }
  }
  return res;
}
