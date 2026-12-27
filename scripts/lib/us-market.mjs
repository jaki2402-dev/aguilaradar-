// Jours fériés de la Bourse US (NYSE) : pas de séance, donc pas de flux ETF à attendre.
export const US_HOLIDAYS = ["2026-12-25", "2027-01-01", "2027-01-18", "2027-02-15", "2027-03-26", "2027-05-31", "2027-06-18", "2027-07-05", "2027-09-06", "2027-11-25", "2027-12-24"];

// Séances US (lun-ven hors fériés) strictement après lastDate et strictement avant aujourd'hui.
export function missingSessions(lastDate, now = new Date()) {
  const d = new Date(lastDate + "T00:00:00Z");
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  let n = 0;
  for (d.setUTCDate(d.getUTCDate() + 1); d < end; d.setUTCDate(d.getUTCDate() + 1)) {
    const w = d.getUTCDay();
    if (w !== 0 && w !== 6 && !US_HOLIDAYS.includes(d.toISOString().slice(0, 10))) n++;
  }
  return n;
}

// Horodatage « de fraîcheur » pour Victor : maintenant si rien ne manque, sinon une date volontairement périmée.
export function etfFreshness(d, now = new Date()) {
  const lasts = [d.btc, d.eth].map((s) => (s && s.length ? s[s.length - 1].date : "")).filter(Boolean);
  if (lasts.length < 2) return "";
  const last = lasts.sort()[0];
  return missingSessions(last, now) === 0 ? now.toISOString() : `${last}T00:00:00Z`;
}
