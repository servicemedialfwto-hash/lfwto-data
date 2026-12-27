import { decodeEntities } from "./articles.js";
import { fetchText } from "./http.js";
import { SITE } from "./site.js";

/**
 * Fiche d'un joueur, limitée aux informations sportives.
 * La date et le lieu de naissance et la fin de contrat, présents sur la page, ne sont jamais repris.
 */
export function parsePlayer(html) {
  // Le site joint un modèle de tuile vide (« USM Alger - USMK ») qui n'est pas un match du joueur.
  const page = html.replace(/<template[\s\S]*?<\/template>/gi, "").replace(/<svg[\s\S]*?<\/svg>/gi, "");
  const cards = new Map(
    [...page.matchAll(/class="stat-value"[^>]*>\s*([\d\s]+?)\s*<\/h4>\s*<div class="stat-title"[^>]*>\s*([^<]+?)\s*<\/div>/g)].map(
      ([, value, title]) => [decodeEntities(title).toLowerCase(), Number(value.replace(/\s/g, ""))],
    ),
  );
  if (cards.size === 0) throw new Error("Fiche joueur illisible");

  const log = page
    .split(/<a href="\/fr\/match\//)
    .slice(1)
    .map((tile) => {
      const matchId = Number(tile.match(/^\d+/)?.[0]);
      const count = (name) => Number(tile.match(new RegExp(`${name}-incident"[^>]*>\\s*(\\d+)`))?.[1] ?? 0);
      return { matchId, goals: count("goal"), yellow: count("yellow-card"), red: count("red-card") };
    })
    .filter((entry) => entry.matchId > 0);

  const career = page
    .split('<div class="player-carrer-row">')
    .slice(1)
    .map((row, index, rows) => {
      const before = index === 0 ? page.slice(0, page.indexOf(rows[0])) : rows[index - 1];
      const text = (name) => stripped(row.match(new RegExp(`player-carrer-${name}"[^>]*>([\\s\\S]*?)</div>`))?.[1]);
      const years = (text("years") ?? "").match(/\d{4}/g) ?? [];
      return {
        clubId: Number([...before.matchAll(/href="\/fr\/club\/(\d+)"/g)].at(-1)?.[1]) || null,
        club: stripped(row.match(/player-carrer-club-name"[^>]*>([\s\S]*?)<\/span>/)?.[1]),
        from: Number(years[0]) || null,
        // Une année à venir est la fin du contrat en cours : elle n'est pas publiée.
        to: Number(years[1]) <= new Date().getFullYear() ? Number(years[1]) || null : null,
        matches: Number(text("apps")) || 0,
        goals: Number(text("gis")) || 0,
      };
    })
    .filter((entry) => entry.club);

  const total = (key) => log.reduce((sum, entry) => sum + entry[key], 0);
  return {
    minutes: cards.get("minutes jouées") ?? null,
    goals: cards.get("buts") ?? null,
    matches: cards.get("matchs joués") ?? null,
    yellow: total("yellow"),
    red: total("red"),
    log,
    career,
  };
}

function stripped(value) {
  const text = decodeEntities(String(value ?? "").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
  return text && text !== "-" ? text : null;
}

export async function fetchPlayer(id) {
  return parsePlayer(await fetchText(`${SITE}/fr/player/${id}`, { timeout: 60_000, tries: 2 }));
}
