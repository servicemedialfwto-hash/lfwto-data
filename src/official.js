import path from "node:path";
import { fileURLToPath } from "node:url";

import { readEdition } from "./lib/edition.js";
import { readRegistry } from "./lib/registry.js";
import { sendReport } from "./lib/report.js";
import { discoverSeasons, fetchDivisions, fetchMatches, fetchRanking } from "./lib/site.js";

const CONTENT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../content");
const SOURCES = { divisions: fetchDivisions, matches: fetchMatches, ranking: fetchRanking };

/**
 * Vérification demandée depuis ADMIN : relit la saison, les clubs et les catégories du site officiel et
 * remet le bilan au serveur. Rien n'est publié : cette lecture ne touche pas au site public.
 */
const checkedAt = new Date().toISOString();
const report = { scope: "check", checkedAt, season: null };
try {
  const { registry } = await readRegistry(CONTENT_DIR);
  report.season = registry.season;
  const seasons = await discoverSeasons();
  const next = seasons.filter((season) => season.id > registry.season.id).at(-1);
  const editions = [await readEdition(registry.season, SOURCES)];
  if (next) editions.push(await readEdition(next, SOURCES));
  Object.assign(report, { result: "ok", seasons, editions });
  for (const { season, divisions, clubs, issues } of editions) {
    console.log(`${season.label}: ${divisions.length} competitions, ${clubs.length} clubs, ${issues.length} remarque(s)`);
  }
} catch (error) {
  console.error(error);
  Object.assign(report, { result: "failed", detail: error.message });
}
await sendReport(report);
if (report.result === "failed") process.exitCode = 1;
