/** Part minimale des matchs déjà connus qu'une nouvelle collecte doit retrouver. */
const MINIMUM_RATIO = 0.7;

/**
 * Refuse un bundle manifestement incomplet. La comparaison se fait avec la dernière version publiée
 * de la même saison : au début d'une nouvelle saison, un petit calendrier est normal.
 */
export function validateBundle(bundle, previous = null) {
  const errors = [];
  const warnings = [];
  const sameSeason = previous?.season?.id === bundle.season?.id;

  if (!bundle.season?.id || !bundle.season?.label) errors.push("Saison absente ou invalide");
  if (!bundle.divisions?.length) errors.push("Aucune division");
  // Une saison qui commence a ses groupes avant son calendrier.
  if (!bundle.matches?.length) (sameSeason && previous.matches?.length ? errors : warnings).push("Aucun match");

  if (sameSeason) {
    for (const key of ["divisions", "matches"]) {
      const before = previous[key]?.length ?? 0;
      const after = bundle[key]?.length ?? 0;
      if (after < before * MINIMUM_RATIO) errors.push(`${key}: ${after} au lieu de ${before}`);
    }
  }

  const ids = new Set();
  for (const match of bundle.matches ?? []) {
    if (!match.id || !match.home?.name || !match.away?.name || !match.divisionId) {
      errors.push(`Match invalide: ${JSON.stringify(match.id)}`);
      break;
    }
    if (ids.has(match.id)) {
      errors.push(`Match en double: ${match.id}`);
      break;
    }
    ids.add(match.id);
  }

  for (const division of bundle.divisions ?? []) {
    const ranking = bundle.rankings?.[division.id];
    if (!ranking?.rows?.length) {
      warnings.push(`Classement indisponible: ${division.name}`);
    } else if (ranking.rows.every((row) => row.played === 0)) {
      warnings.push(`Classement sans match joue: ${division.name}`);
    }
  }

  return { errors, warnings };
}
