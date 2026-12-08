import { fetchJson, fetchText } from "./http.js";

export const SITE = "https://www.lfwto.dz";

export async function discoverSeason() {
  const html = await fetchText(`${SITE}/fr/calendar`, { timeout: 120_000, tries: 2 });
  const selectorIndex = html.indexOf("calendar-season-selector");

  if (selectorIndex < 0) {
    throw new Error("Selecteur de saison introuvable sur la page calendrier");
  }

  const block = html.slice(selectorIndex);
  const match = block.match(
    /<button[^>]*data-value="(\d+)"[^>]*data-default="1"[^>]*>\s*([^<]+?)\s*<\/button>/s,
  );

  if (!match) {
    throw new Error("Saison par defaut introuvable");
  }

  return {
    id: Number(match[1]),
    label: match[2].replace(/\s+/g, " ").trim(),
  };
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
