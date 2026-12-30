import { fetchJson, fetchText } from "./http.js";

export const SITE = "https://www.lfwto.dz";

/** Saisons proposées par le site officiel, de la plus ancienne à la plus récente. */
export async function discoverSeasons({ load = fetchText } = {}) {
  const html = await load(`${SITE}/fr/calendar`, { timeout: 60_000, tries: 2 });
  const [, list] = html.match(/id="calendar-season-selector"([\s\S]*?)<\/ul>\s*<\/li>/) ?? [];
  if (!list) throw new Error("Selecteur de saison introuvable sur la page calendrier");

  const seasons = [...list.matchAll(/<button([^>]*)>\s*([^<]+?)\s*<\/button>/g)]
    .map(([, attributes, label]) => ({
      id: Number(attributes.match(/data-value="(\d+)"/)?.[1]),
      label: label.replace(/\s+/g, " "),
      current: /data-default="1"/.test(attributes),
    }))
    .filter((season) => season.id > 0 && /^\d{4}\/\d{4}$/.test(season.label));
  if (seasons.length === 0) throw new Error("Aucune saison lisible sur la page calendrier");
  return seasons.sort((left, right) => left.id - right.id);
}

export async function fetchDivisions(seasonId) {
  const data = await fetchJson(`${SITE}/fr/ranking-competitions-data?season=${seasonId}`, {
    timeout: 60_000,
    tries: 3,
  });

  if (!data || !Array.isArray(data.groups) || data.groups.length === 0) {
    throw new Error("Structure des competitions vide");
  }

  return data.groups;
}

export async function fetchMatches(seasonId, divisionId) {
  const data = await fetchJson(
    `${SITE}/fr/calendar-data?division=${divisionId}&season=${seasonId}&matchday=all`,
    { timeout: 60_000 },
  );

  if (!Array.isArray(data)) {
    throw new Error(`Calendrier invalide pour la division ${divisionId}`);
  }

  return data;
}

export async function fetchRanking(seasonId, divisionId) {
  const data = await fetchJson(
    `${SITE}/fr/ranking-rounds-data?season=${seasonId}&competition=${divisionId}`,
    { timeout: 40_000 },
  );

  if (!data || !Array.isArray(data.rankings)) {
    throw new Error(`Classement invalide pour la division ${divisionId}`);
  }

  return data;
}

export function absoluteUrl(pathname) {
  if (!pathname || pathname === "-") return null;
  if (/^https?:\/\//i.test(pathname)) return pathname;
  return `${SITE}${pathname.startsWith("/") ? "" : "/"}${pathname}`;
}
