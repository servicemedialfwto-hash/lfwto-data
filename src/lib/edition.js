import { mapLimit } from "./http.js";
import { categoryOf, groupNumberOf, normalizeMatch, normalizeRanking } from "./normalize.js";

const CATEGORY_ORDER = ["Séniors", "U20", "U17", "U15", "U13", "U11"];

const rank = (category) => {
  const index = CATEGORY_ORDER.indexOf(category);
  return index < 0 ? CATEGORY_ORDER.length : index;
};
export const byCategory = (left, right) => rank(left) - rank(right) || left.localeCompare(right);

const cleaned = (name) => String(name ?? "").replace(/\s+/g, " ").trim();
const plain = (name) => name.normalize("NFD").replace(/[^a-z0-9]/gi, "").toLowerCase();

/**
 * Ce que le site officiel publie pour une saison : compétitions, clubs engagés et leurs catégories.
 * C'est la proposition que la Ligue compare et valide dans ADMIN.
 *
 * @param stale lectures qui ont échoué ; leurs dernières données connues sont dans `bundle`.
 */
export function editionOf({ season, divisions, rankings, matches }, stale = []) {
  const clubs = new Map();
  const issues = stale.map((label) => `${label} : lecture impossible, les dernières données sont gardées.`);

  const competitions = divisions
    .map(({ id, name, category }) => {
      const teams = new Set();
      for (const team of teamsOf(id, rankings, matches)) {
        if (!team.id || !team.name) continue;
        const club = clubs.get(team.id) ?? {
          id: team.id,
          name: cleaned(team.name),
          shortName: team.shortName ?? null,
          logo: team.logo ?? null,
          categories: [],
        };
        if (!club.categories.includes(category)) club.categories.push(category);
        clubs.set(team.id, club);
        teams.add(team.id);
      }
      if (teams.size === 0) issues.push(`${cleaned(name)} : aucune équipe publiée.`);
      return { id, name: cleaned(name), category, teams: teams.size };
    })
    .sort((left, right) => byCategory(left.category, right.category) || left.name.localeCompare(right.name));

  for (const club of clubs.values()) club.categories.sort(byCategory);
  return {
    season,
    divisions: competitions,
    clubs: [...clubs.values()].sort((left, right) => left.name.localeCompare(right.name, "fr")),
    issues: [...issues, ...duplicates([...clubs.values()])],
  };
}

/** Le classement donne tous les engagés. Le calendrier ne sert que tant que le classement est vide. */
function teamsOf(divisionId, rankings, matches) {
  const rows = rankings[divisionId]?.rows ?? [];
  if (rows.length > 0) return rows.filter((row) => !row.withdrawn).map((row) => ({ ...row, id: row.clubId }));
  return matches.filter((match) => match.divisionId === divisionId).flatMap((match) => [match.home, match.away]);
}

function duplicates(clubs) {
  const byName = new Map();
  for (const club of clubs) byName.set(plain(club.name), [...(byName.get(plain(club.name)) ?? []), club]);
  return [...byName.values()]
    .filter((group) => group.length > 1)
    .map((group) => `Doublon possible : ${group.map((club) => `${club.name} (n° ${club.id})`).join(" et ")}.`);
}

/**
 * Lit seulement les clubs et les catégories d'une saison, sans rien publier.
 * Une lecture incomplète est refusée : elle ferait passer des clubs engagés pour des clubs retirés.
 */
export async function readEdition(season, sources, { parallel = 5 } = {}) {
  let groups;
  try {
    groups = await sources.divisions(season.id);
  } catch (error) {
    // Une saison qui vient d'être ouverte n'a pas encore de compétition.
    if (/Structure des competitions vide/.test(error.message)) return editionOf({ season, divisions: [], rankings: {}, matches: [] });
    throw error;
  }

  const divisions = groups.map(({ id, name }) => ({ id, name, category: categoryOf(name), groupNumber: groupNumberOf(name) }));
  const rankings = {};
  const matches = [];
  const failed = [];
  await mapLimit(divisions, parallel, async (division) => {
    try {
      rankings[division.id] = normalizeRanking(await sources.ranking(season.id, division.id), division);
      if (rankings[division.id].rows.length > 0) return;
      matches.push(...(await sources.matches(season.id, division.id)).map((raw) => normalizeMatch(raw, division)));
    } catch {
      failed.push(cleaned(division.name));
    }
  });
  if (failed.length > 0) throw new Error(`Lecture incomplète du site officiel : ${failed.join(", ")}.`);
  return editionOf({ season, divisions, rankings, matches });
}

/** Incohérences du site officiel lui-même, signalées à la Ligue sans être corrigées à sa place. */
export function controlsOf(bundle) {
  return bundle.divisions.flatMap((division) => {
    const rows = bundle.rankings[division.id]?.rows ?? [];
    const matches = bundle.matches.filter((match) => match.divisionId === division.id);
    const results = tally(matches);
    const name = cleaned(division.name);

    const different = rows.filter((row) => {
      const computed = results.get(row.clubId) ?? [0, 0, 0, 0, 0, 0];
      return [row.played, row.wins, row.draws, row.losses, row.goalsFor, row.goalsAgainst].some((value, index) => value !== computed[index]);
    });
    const scheduled = new Set(matches.flatMap((match) => [match.home.id, match.away.id]));
    const idle = matches.length > 0 ? rows.filter((row) => !row.withdrawn && !scheduled.has(row.clubId)) : [];
    const names = (list) => list.map((row) => row.name).join(", ");

    return [
      ...(different.length > 0 ? [`Classement ${name} : ne correspond pas aux résultats pour ${names(different)}.`] : []),
      ...(idle.length > 0 ? [`${name} : aucun match au calendrier pour ${names(idle)}.`] : []),
    ];
  });
}

/** Joués, gagnés, nuls, perdus, buts pour et contre, d'après les résultats validés. */
function tally(matches) {
  const results = new Map();
  const add = (clubId, scored, conceded) => {
    const line = results.get(clubId) ?? [0, 0, 0, 0, 0, 0];
    line[0] += 1;
    line[scored > conceded ? 1 : scored === conceded ? 2 : 3] += 1;
    line[4] += scored;
    line[5] += conceded;
    results.set(clubId, line);
  };
  for (const { status, provisional, score, flags, home, away } of matches) {
    if (status !== "FINISHED" || provisional) continue;
    if (score) {
      add(home.id, score.home, score.away);
      add(away.id, score.away, score.home);
    } else if (flags?.lost) {
      // Match perdu par les deux équipes : trois buts contre chacune.
      add(home.id, 0, 3);
      add(away.id, 0, 3);
    }
  }
  return results;
}
