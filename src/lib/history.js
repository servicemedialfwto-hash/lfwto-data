import fs from "node:fs/promises";

import { mapLimit } from "./http.js";
import { categoryOf, normalizeRanking } from "./normalize.js";
import { fetchDivisions, fetchRanking } from "./site.js";

/** « 2026/2027 » et 1 saison de moins donnent « 2025/2026 ». */
export function seasonLabel(current, offset) {
  const [from, to] = String(current).match(/\d{4}/g).map(Number);
  return `${from - offset}/${to - offset}`;
}

/**
 * Classements finaux des saisons passées, lus une seule fois puis gardés dans le dépôt.
 * Une saison dont la lecture est incomplète n'est pas enregistrée : elle sera relue.
 */
export async function updateHistory(file, season, { divisions = fetchDivisions, ranking = fetchRanking } = {}) {
  const history = await fs.readFile(file, "utf8").then(JSON.parse).catch(() => ({}));

  for (let id = season.id - 1; id >= 1; id -= 1) {
    if (history[id]) continue;
    // Le site ne garde aucune compétition pour les saisons les plus anciennes.
    const groups = await divisions(id).catch((error) => {
      if (/Structure des competitions vide/.test(error.message)) return [];
      throw error;
    });

    const read = await mapLimit(groups, 3, async (group) => {
      const { rows } = normalizeRanking(await ranking(id, group.id), group);
      return {
        name: group.name.replace(/\s+/g, " ").trim(),
        category: categoryOf(group.name),
        rows: rows
          .filter((row) => !row.withdrawn && row.played > 0)
          .map(({ clubId, position, points, played, wins, draws, losses, goalsFor, goalsAgainst }) => ({
            clubId, position, points, played, wins, draws, losses, goalsFor, goalsAgainst,
          })),
      };
    });

    history[id] = { label: seasonLabel(season.label, season.id - id), divisions: read.filter((division) => division.rows.length > 0) };
    await fs.writeFile(file, `${JSON.stringify(history)}\n`);
    console.log(`Saison ${history[id].label}: ${history[id].divisions.length} classement(s) archive(s)`);
  }
  return history;
}
