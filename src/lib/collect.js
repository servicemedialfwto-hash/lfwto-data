import { mapLimit } from "./http.js";
import { buildRounds, categoryOf, groupNumberOf, normalizeMatch, normalizeRanking } from "./normalize.js";

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
/** Premier entre 1 et 20 : quelques collectes suffisent à commencer par chacune des divisions. */
const ROTATION = 7;

/**
 * Assemble les données officielles.
 *
 * @param season   saison active, choisie par la Ligue dans ADMIN.
 * @param full     true : tout est relu. false : seulement les actualités, les vidéos et les divisions
 *                 qui jouent en ce moment ; le reste vient de `previous`.
 * @param previous dernière version publiée. Une source en panne garde ses dernières données valides.
 * @param sources  fonctions de lecture des sites officiels.
 * @param budgetMs au-delà, ce qui n'est pas encore relu garde sa dernière version : quand le site de la
 *                 Ligue est très lent, la collecte ne doit pas retenir les publications d'ADMIN.
 */
export async function collect({ previous, season, full, sources, now = Date.now(), budgetMs = Infinity, clock = Date.now }) {
  const deadline = clock() + budgetMs;
  const staleSources = [];

  /** `missing` : la valeur connue est vide, la source est donc lue dans tous les cas. */
  const keep = async (label, fallback, load, { refresh = full, missing = false } = {}) => {
    const known = fallback !== null && fallback !== undefined;
    if (known && !missing) {
      if (!refresh) return fallback;
      if (clock() > deadline) {
        staleSources.push(label);
        return fallback;
      }
    }
    try {
      return await load();
    } catch (error) {
      if (!known) throw error;
      staleSources.push(label);
      console.warn(`${label}: derniere version conservee (${error.message})`);
      return fallback;
    }
  };

  // Ce qui change le plus vite d'abord : un site lent ne doit retarder ni un direct ni une actualité.
  const youtube = await keep("YouTube", previous?.youtube, () => sources.youtube(previous?.youtube), {
    refresh: true,
  });
  const articles = await keep(
    "Actualites",
    previous?.articles?.map(({ hasDetail, ...article }) => article),
    () => sources.articles({ previous: previous?.articles ?? [], onlyLatest: !full }),
    { refresh: true },
  );

  // Les données d'une autre saison ne peuvent pas remplacer celles qui manquent.
  const base = previous?.season?.id === season.id ? previous : null;

  const groups = await keep("Divisions", base?.divisions, () => sources.divisions(season.id));
  const divisions = groups.map(({ id, name }) => ({
    id,
    name,
    category: categoryOf(name),
    groupNumber: groupNumberOf(name),
  }));

  // Chaque collecte commence par une division différente : si le temps manque, ce n'est jamais aux mêmes.
  const turn = Math.floor(now / (30 * MINUTE)) * ROTATION;
  const order = divisions.map((_, index) => (index + turn) % divisions.length);
  const collected = new Array(divisions.length);

  await mapLimit(order, 4, async (index) => {
    const division = divisions[index];
    const knownMatches = base?.matches.filter((match) => match.divisionId === division.id) ?? [];
    const knownRanking = base?.rankings?.[division.id] ?? null;
    const refresh = full || knownMatches.some((match) => isBeingPlayed(match, now));

    // Une division nouvelle et illisible reste vide : elle ne doit pas bloquer toutes les autres.
    const matches = await keep(
      `Matchs ${division.name}`,
      knownMatches,
      async () => (await sources.matches(season.id, division.id)).map((raw) => normalizeMatch(raw, division, now)),
      { refresh, missing: knownMatches.length === 0 },
    );
    const ranking = await keep(
      `Classement ${division.name}`,
      knownRanking ?? { divisionId: division.id, divisionName: division.name, round: null, rounds: [], rows: [] },
      async () => normalizeRanking(await sources.ranking(season.id, division.id), division),
      { refresh, missing: knownRanking === null },
    );

    division.rounds = buildRounds(matches, ranking.rounds);
    // La catégorie est recalculée : une correction s'applique aussi aux matchs repris tels quels.
    collected[index] = { division, matches: matches.map((match) => ({ ...match, category: division.category })), ranking };
  });

  const documents = await keep("Documents", base?.documents, () => sources.documents(season.id));
  const designations = await keep("Designations", base?.designations, () =>
    sources.designations(season.id, divisions, base?.designations),
  );

  return {
    staleSources,
    bundle: {
      schemaVersion: 1,
      generatedAt: new Date(now).toISOString(),
      season,
      divisions,
      matches: collected.flatMap((entry) => entry.matches),
      rankings: Object.fromEntries(
        collected
          .filter((entry) => entry.ranking.rows.length > 0)
          .map((entry) => [entry.division.id, entry.ranking]),
      ),
      youtube,
      articles,
      documents,
      designations,
    },
  };
}

/** Du coup d'envoi jusqu'à la saisie habituelle du score. */
export function isBeingPlayed(match, now) {
  const kickoff = Date.parse(match.kickoff ?? "");
  return Number.isFinite(kickoff) && kickoff < now + 10 * MINUTE && kickoff > now - 4 * HOUR;
}
