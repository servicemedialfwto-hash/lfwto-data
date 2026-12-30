import fs from "node:fs/promises";

const HOUR = 60 * 60 * 1000;
const CLUB_MAX_AGE = 20 * HOUR;
/** Une fiche joueur ne change qu'après un match ; ce délai rattrape les corrections de la Ligue. */
const PLAYER_MAX_AGE = 7 * 24 * HOUR;
/** Le site met plusieurs heures à enregistrer buts et cartons après le coup d'envoi. */
const REPORT_DELAY = 3 * HOUR;
const REPORT_WINDOW = 48 * HOUR;

export const emptyCache = () => ({ clubs: {}, players: {} });

export async function readClubCache(file) {
  const cache = await fs.readFile(file, "utf8").then(JSON.parse).catch(() => null);
  return cache?.clubs && cache.players ? cache : emptyCache();
}

/** Une fiche par ligne : l'historique du dépôt n'enregistre que les fiches modifiées. */
export async function writeClubCache(file, cache) {
  const lines = (records) =>
    Object.keys(records)
      .sort((left, right) => left - right)
      .map((id) => `"${id}":${JSON.stringify(records[id])}`)
      .join(",\n");
  await fs.writeFile(file, `{"clubs":{\n${lines(cache.clubs)}\n},"players":{\n${lines(cache.players)}\n}}\n`);
}

/** Clubs cités par les compétitions publiées, plus ceux du référentiel. */
export function clubIds(bundle, registry) {
  const ids = new Set();
  for (const match of bundle.matches) ids.add(match.home.id).add(match.away.id);
  for (const ranking of Object.values(bundle.rankings)) for (const row of ranking.rows) ids.add(row.clubId);
  for (const club of registry.clubs) if (club.official !== false) ids.add(club.id);
  return [...ids].filter(Boolean).sort((left, right) => left - right);
}

export function clubsToRead(ids, cache, { now, seasonId }) {
  return ids
    .filter((id) => {
      const known = cache.clubs[id];
      return !known || known.seasonId !== seasonId || now - Date.parse(known.fetchedAt) > CLUB_MAX_AGE;
    })
    .sort((left, right) => age(cache.clubs[right], now) - age(cache.clubs[left], now));
}

/** Joueurs du Passeport à relire : jamais lus, puis ceux dont le club vient de jouer, puis les plus anciens. */
export function playersToRead(cache, bundle, registry, { now, seasonId }) {
  const played = lastReports(bundle, now);
  const honneur = new Set(registry.clubs.filter((club) => club.categories.includes("Séniors")).map((club) => club.id));
  const waiting = [];

  for (const club of Object.values(cache.clubs)) {
    if (club.seasonId !== seasonId || !honneur.has(club.id)) continue;
    for (const player of club.players) {
      const known = cache.players[player.id];
      const readAt = known?.seasonId === seasonId ? Date.parse(known.fetchedAt) : 0;
      const reports = played.get(club.id) ?? [];
      const outdated = reports.some((at) => at > readAt) || now - readAt > PLAYER_MAX_AGE;
      if (outdated) waiting.push({ id: player.id, readAt });
    }
  }
  return waiting.sort((left, right) => left.readAt - right.readAt).map((entry) => entry.id);
}

/** Pour chaque club, les moments où une relecture apporte quelque chose après chaque match senior. */
function lastReports(bundle, now) {
  const reports = new Map();
  for (const match of bundle.matches) {
    const kickoff = Date.parse(match.kickoff ?? "");
    if (match.category !== "Séniors" || !(kickoff < now)) continue;
    const moments = [kickoff + REPORT_DELAY, kickoff + REPORT_WINDOW].filter((at) => at < now);
    for (const team of [match.home, match.away]) {
      reports.set(team.id, [...(reports.get(team.id) ?? []), ...moments]);
    }
  }
  return reports;
}

const age = (record, now) => (record ? now - Date.parse(record.fetchedAt) : Infinity);
