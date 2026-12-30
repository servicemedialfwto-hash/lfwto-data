import fs from "node:fs/promises";
import path from "node:path";

const SEASON_LABEL = /^\d{4}\/\d{4}$/;

/**
 * Le référentiel est ce que la Ligue a validé et publié dans ADMIN : saison active, compétitions, clubs,
 * catégories et communes. Le site officiel propose, le référentiel décide de ce que le public voit.
 */
export async function readRegistry(contentDir) {
  const read = async (name) => JSON.parse(await fs.readFile(path.join(contentDir, name), "utf8"));
  const { communes } = await read("communes.json");
  const registry = await read("registry.json");

  const errors = registryErrors(registry, communes);
  if (errors.length > 0) throw new Error(`Referentiel refuse, rien n'est publie: ${errors.join(" ; ")}`);
  return { communes, registry };
}

/** Un référentiel incomplet viderait l'application : il est refusé et la version en ligne reste en place. */
export function registryErrors(registry, communes) {
  const { season, divisions, clubs } = registry ?? {};
  const errors = [];
  if (!Number.isInteger(season?.id) || !SEASON_LABEL.test(season.label ?? "")) errors.push("saison invalide");
  if (!Array.isArray(divisions) || divisions.length === 0 || !divisions.every((division) => Number.isInteger(division?.id))) {
    errors.push("competitions invalides");
  }
  if (!Array.isArray(clubs) || clubs.length === 0) return [...errors, "aucun club"];

  const known = new Set(communes.map((commune) => commune.id));
  const ids = new Set();
  for (const club of clubs) {
    if (!Number.isInteger(club?.id) || !club.name || !Array.isArray(club.categories)) errors.push(`club illisible: ${JSON.stringify(club?.id)}`);
    else if (ids.has(club.id)) errors.push(`club en double: ${club.name}`);
    else if (club.commune && !known.has(club.commune)) errors.push(`commune inconnue: ${club.name}`);
    ids.add(club?.id);
  }
  return errors;
}

/**
 * Données publiques à partir des données du site officiel. Une compétition qui n'est pas encore validée
 * reste cachée, et un club renommé garde son nom validé.
 */
export function applyRegistry(bundle, registry) {
  if (bundle.season.id !== registry.season.id) {
    throw new Error(`Donnees de ${bundle.season.label} alors que la saison active est ${registry.season.label}`);
  }
  const validated = new Set(registry.divisions.map((division) => division.id));
  const clubs = new Map(registry.clubs.map((club) => [club.id, club]));
  const named = (team, id = team.id) => {
    const club = clubs.get(id);
    return club ? { ...team, name: club.name, shortName: club.shortName ?? team.shortName } : team;
  };

  return {
    ...bundle,
    season: registry.season,
    divisions: bundle.divisions.filter((division) => validated.has(division.id)),
    matches: bundle.matches
      .filter((match) => validated.has(match.divisionId))
      .map((match) => ({ ...match, home: named(match.home), away: named(match.away) })),
    rankings: Object.fromEntries(
      Object.entries(bundle.rankings)
        .filter(([, ranking]) => validated.has(ranking.divisionId))
        .map(([id, ranking]) => [id, { ...ranking, rows: ranking.rows.map((row) => named(row, row.clubId)) }]),
    ),
    designations: bundle.designations.filter((entry) => validated.has(entry.divisionId)),
  };
}
