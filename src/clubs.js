import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { clubIds, clubsToRead, playersToRead, readClubCache, writeClubCache } from "./lib/club-cache.js";
import { fetchClub } from "./lib/clubs.js";
import { updateHistory } from "./lib/history.js";
import { mapLimit } from "./lib/http.js";
import { fetchPlayer } from "./lib/players.js";
import { readPreviousBundle } from "./lib/publish.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CACHE_PATH = path.join(ROOT, "cache", "clubs.json");
const HISTORY_PATH = path.join(ROOT, "cache", "history.json");
const TERRITORY_PATH = path.join(ROOT, "content", "territory.json");

/** Le site officiel est lent : on lit peu de pages à la fois et on s'arrête à l'heure prévue. */
const PARALLEL = Number(process.env.CLUBS_PARALLEL ?? 3);
const BUDGET_MS = Number(process.env.CLUBS_BUDGET_MINUTES ?? 9) * 60 * 1000;

/**
 * Fiches des clubs et des joueurs. Ce qui n'a pas pu être lu dans le temps prévu l'est au passage
 * suivant ; une fiche déjà connue n'est jamais effacée par une panne.
 */
async function main() {
  const deadline = Date.now() + BUDGET_MS;
  const bundle = await readPreviousBundle(path.join(ROOT, "public", "data", "bundle.json"));
  if (!bundle) throw new Error("Calendrier officiel indisponible");

  const territory = await fs.readFile(TERRITORY_PATH, "utf8").then(JSON.parse).catch(() => null);
  const cache = await readClubCache(CACHE_PATH);
  const seasonId = bundle.season.id;
  const failures = [];

  const read = async (kind, ids, load) => {
    let done = 0;
    await mapLimit(ids, PARALLEL, async (id) => {
      if (Date.now() > deadline) return;
      try {
        cache[kind][id] = { ...(await load(id)), seasonId, fetchedAt: new Date().toISOString() };
        done += 1;
        if (done % 25 === 0) await writeClubCache(CACHE_PATH, cache);
      } catch (error) {
        failures.push(`${kind} ${id}: ${error.message}`);
      }
    });
    console.log(`${kind}: ${done} fiche(s) lue(s) sur ${ids.length} a relire`);
  };

  const ids = clubIds(bundle, territory);
  await read("clubs", clubsToRead(ids, cache, { now: Date.now(), seasonId }), (id) => fetchClub(id, seasonId));
  await updateHistory(HISTORY_PATH, bundle.season).catch((error) => failures.push(`Saisons passees: ${error.message}`));
  await read("players", playersToRead(cache, bundle, { now: Date.now(), seasonId }), fetchPlayer);

  await writeClubCache(CACHE_PATH, cache);
  for (const failure of failures.slice(0, 10)) console.warn(failure);
  if (failures.length > 10) console.warn(`... et ${failures.length - 10} autre(s)`);
  console.log(`${Object.keys(cache.clubs).length} clubs et ${Object.keys(cache.players).length} joueurs connus`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
