export function validateBundle(bundle) {
  const errors = [];
  const warnings = [];

  if (!bundle.season?.id || !bundle.season?.label) {
    errors.push("Saison absente ou invalide");
  }

  if (!Array.isArray(bundle.divisions) || bundle.divisions.length < 10) {
    errors.push(`Divisions insuffisantes: ${bundle.divisions?.length ?? 0}`);
  }

  if (!Array.isArray(bundle.matches) || bundle.matches.length < 500) {
    errors.push(`Matchs insuffisants: ${bundle.matches?.length ?? 0}`);
  }

  for (const match of bundle.matches ?? []) {
    if (!match.id || !match.home?.name || !match.away?.name || !match.divisionId) {
      errors.push(`Match invalide: ${JSON.stringify(match.id)}`);
      break;
    }
  }

  for (const division of bundle.divisions ?? []) {
    const ranking = bundle.rankings?.[division.id];
    if (!ranking || !Array.isArray(ranking.rows) || ranking.rows.length === 0) {
      warnings.push(`Classement indisponible: ${division.name}`);
      continue;
    }

    const totalPlayed = ranking.rows.reduce((sum, row) => sum + row.played, 0);
    if (totalPlayed === 0) {
      warnings.push(`Classement sans match joue: ${division.name}`);
    }
  }

  return { errors, warnings };
}
