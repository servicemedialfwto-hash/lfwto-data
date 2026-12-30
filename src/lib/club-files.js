import fs from "node:fs/promises";
import path from "node:path";

import { byCategory } from "./edition.js";

const SENIORS = "Séniors";

/**
 * Le Passeport est réservé aux clubs engagés en Honneur. Le site officiel publie aussi l'effectif et l'encadrement
 * senior de clubs qui jouent dans une autre ligue : ils ne sont pas repris.
 */
const playsHonneur = (club) => club.categories.includes(SENIORS);
const isSeniorStaff = (person) => /s[ée]niors?\b/i.test(person.role ?? "");

const SMALL_WORDS = new Set(["de", "du", "des", "la", "le", "les", "et", "ou", "el", "en"]);
const ACCENTS = { Etoile: "Étoile", Ecole: "École", Esperance: "Espérance" };

/** Le site mélange « RACING CLUB BETROUNA » et « jeunesse sportive Tadart » : une seule présentation. */
export function properName(name) {
  if (!name) return null;
  const shouting = name === name.toUpperCase();
  return name
    .split(" ")
    .map((word, index) => {
      const lower = word.toLowerCase();
      if (index > 0 && SMALL_WORDS.has(lower)) return lower;
      const shaped = shouting && word.length > 3 ? lower : word;
      const capital = shaped.charAt(0).toUpperCase() + shaped.slice(1);
      return ACCENTS[capital] ?? capital;
    })
    .join(" ");
}

/**
 * Assemble les fiches publiques. Clubs, catégories et communes viennent du référentiel publié par la Ligue ;
 * logos, joueurs et encadrement viennent des fiches lues sur le site officiel.
 */
export function buildClubFiles({ bundle, registry, communes, cache, history }) {
  const { season } = registry;
  const logos = officialLogos(bundle);
  const known = (id) => (cache.clubs[id]?.seasonId === season.id ? cache.clubs[id] : null);
  const rosterOf = (club) => (playsHonneur(club) ? (known(club.id)?.players ?? []) : []);

  const clubs = registry.clubs.map((club) => {
    const page = cache.clubs[club.id];
    const categories = [...club.categories].sort(byCategory);
    return {
      id: club.id,
      name: club.name,
      fullName: properName(page?.name) ?? club.name,
      shortName: club.shortName ?? null,
      commune: club.commune ?? null,
      logo: page?.logo ?? logos.get(club.id) ?? null,
      address: page?.address ?? null,
      colors: page?.colors ?? null,
      founded: page?.founded ?? null,
      categories,
      toConfirm: (club.toConfirm ?? []).filter((category) => !categories.includes(category)).sort(byCategory),
      staff: (known(club.id)?.staff ?? []).filter((person) => playsHonneur(club) || !isSeniorStaff(person)),
      players: rosterOf(club).length,
      history: historyOf(club.id, history),
    };
  });
  clubs.sort((left, right) => left.name.localeCompare(right.name, "fr"));

  const seniorMatches = new Set(bundle.matches.filter((match) => match.category === SENIORS).map((match) => match.id));
  const players = [];
  const details = {};
  for (const club of registry.clubs) {
    const roster = rosterOf(club);
    if (roster.length === 0) continue;

    for (const player of roster) {
      const sheet = cache.players[player.id]?.seasonId === season.id ? cache.players[player.id] : null;
      players.push({ ...player, clubId: club.id, stats: sheet ? seniorStats(sheet, seniorMatches) : null });
    }
    details[club.id] = {
      clubId: club.id,
      players: Object.fromEntries(
        roster
          .filter((player) => cache.players[player.id])
          .map((player) => [player.id, { log: cache.players[player.id].log, career: cache.players[player.id].career }]),
      ),
    };
  }

  return {
    clubs: { season, communes: territory(communes, registry), clubs },
    players: { season, players },
    details,
  };
}

/** Toutes les communes, avec les clubs engagés cette saison. Un club sans engagement n'y est pas compté. */
function territory(communes, registry) {
  return communes.map(({ id, name }) => ({
    id,
    name,
    clubs: registry.clubs.filter((club) => club.commune === id && club.categories.length > 0).map((club) => club.id),
  }));
}

/** Un jeune surclassé joue aussi dans sa catégorie : ses buts de U20 ne sont pas des buts d'Honneur. */
function seniorStats({ minutes, log }, seniorMatches) {
  const played = log.filter((entry) => seniorMatches.has(entry.matchId));
  const total = (key) => played.reduce((sum, entry) => sum + entry[key], 0);
  return { matches: played.length, minutes, goals: total("goals"), yellow: total("yellow"), red: total("red") };
}

function officialLogos(bundle) {
  const logos = new Map();
  for (const match of bundle.matches) for (const team of [match.home, match.away]) if (team.logo) logos.set(team.id, team.logo);
  for (const ranking of Object.values(bundle.rankings)) for (const row of ranking.rows) if (row.logo) logos.set(row.clubId, row.logo);
  return logos;
}

function historyOf(clubId, history) {
  return Object.values(history ?? {})
    .sort((left, right) => right.label.localeCompare(left.label))
    .flatMap((season) =>
      season.divisions
        .flatMap(({ name, category, rows }) =>
          rows
            .filter((row) => row.clubId === clubId)
            .map(({ clubId: _, ...row }) => ({ season: season.label, division: name, category, teams: rows.length, ...row })),
        )
        .sort((left, right) => byCategory(left.category, right.category)),
    );
}

export async function writeClubFiles(outputDir, files) {
  const directory = path.join(outputDir, "players");
  await fs.rm(directory, { recursive: true, force: true });
  await fs.mkdir(directory, { recursive: true });
  await fs.writeFile(path.join(outputDir, "clubs.json"), JSON.stringify(files.clubs));
  await fs.writeFile(path.join(outputDir, "players.json"), JSON.stringify(files.players));
  await Promise.all(
    Object.entries(files.details).map(([id, detail]) => fs.writeFile(path.join(directory, `${id}.json`), JSON.stringify(detail))),
  );
}
