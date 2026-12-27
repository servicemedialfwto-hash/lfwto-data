import fs from "node:fs/promises";
import path from "node:path";

import { fetchJson } from "./http.js";

const SERVER_URL = "https://lfwto-api.lfwto-api.workers.dev";

/**
 * Recopie les votes et les « J'aime » du serveur LFWTO dans les données publiques. Les téléphones
 * lisent cette copie : le serveur gratuit ne reçoit que les votes, jamais les consultations.
 * Si le serveur ne répond pas, la copie précédente reste en place.
 */
export async function syncInteractions(outputDir, { load = fetchJson } = {}) {
  const { polls, likes } = await load(`${SERVER_URL}/v1/interactions`, { timeout: 15_000, tries: 2 });
  if (!Array.isArray(polls) || likes === null || typeof likes !== "object") throw new Error("reponse inattendue");
  await fs.writeFile(path.join(outputDir, "interactions.json"), JSON.stringify({ polls, likes }));
}
