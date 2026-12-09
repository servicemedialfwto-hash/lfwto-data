import { fetchText, mapLimit } from "./http.js";
import { SITE } from "./site.js";

export async function fetchDesignations(seasonId, divisions) {
  const results = await mapLimit(divisions, 4, async (division) => {
    try {
      const html = await fetchText(
        `${SITE}/fr/referee-assignments?season=${seasonId}&division=${division.id}&matchday=all`,
        { timeout: 60_000 },
      );

      const latest = parseLatestDesignation(html);

      return {
        divisionId: division.id,
        divisionName: division.name,
        category: division.category,
        groupNumber: division.groupNumber,
        roundName: latest.roundName,
        matches: latest.matches,
      };
    } catch (error) {
      console.warn(`Designations ${division.name}: ${error.message}`);
      return {
        divisionId: division.id,
        divisionName: division.name,
        category: division.category,
        groupNumber: division.groupNumber,
        roundName: null,
        matches: [],
      };
    }
  });

  return results;
}

export function parseLatestDesignation(html) {
  const sections = html
    .split('<section class="round-container assignment-round"')
    .slice(1);

  const rounds = [];

  for (const section of sections) {
    const roundName = clean(
      section.match(/<h2 class="round-number"[^>]*>([\s\S]*?)<\/h2>/)?.[1],
    );
    const tiles = section
      .split('<article class="referee-assignment-tile">')
      .slice(1);
    const matches = tiles.map(parseTile).filter(Boolean);

    if (matches.length > 0 && matches.some((match) => match.officials.length > 0)) {
      rounds.push({ roundName, matches });
    }
  }

  const latest = rounds[rounds.length - 1];
  return latest ?? { roundName: null, matches: [] };
}

function parseTile(tile) {
  const matchId = tile.match(/href="\/fr\/match\/(\d+)"/)?.[1];
  if (!matchId) return null;

  const link = tile.match(
    /<a[^>]*class="assignment-match-link"[^>]*>([\s\S]*?)<\/a>/,
  )?.[1];

  const linkSpans = [...String(link ?? "").matchAll(/<span>([^<]*)<\/span>/g)]
    .map((entry) => clean(entry[1]))
    .filter(Boolean);

  const stadium = clean(
    tile.match(
      /<span class="assignment-location"[^>]*>([\s\S]*?)<\/span>/,
    )?.[1],
  );

  const clubs = [
    ...tile.matchAll(
      /<a class="assignment-club"[^>]*>([\s\S]*?)<\/a>/g,
    ),
  ]
    .map((entry) => {
      const alt = entry[1].match(/<img[^>]*alt="([^"]*)"/)?.[1];
      const spans = [...entry[1].matchAll(/<span[^>]*>([^<]*)<\/span>/g)]
        .map((span) => clean(span[1]))
        .filter(Boolean);
      return clean(alt) ?? spans[0] ?? null;
    })
    .filter(Boolean);

  const officials = [
    ...tile.matchAll(
      /<div class="assignment-official">([\s\S]*?)<\/div>/g,
    ),
  ]
    .map((entry) => ({
      role: clean(
        entry[1].match(
          /class="assignment-role"[^>]*>([\s\S]*?)<\/span>/,
        )?.[1],
      ),
      name: clean(
        entry[1].match(
          /class="assignment-referee-name"[^>]*>([\s\S]*?)<\/a>/,
        )?.[1],
      ),
    }))
    .filter((official) => official.name);

  return {
    matchId: Number(matchId),
    home: clubs[0] ?? null,
    away: clubs[clubs.length - 1] ?? null,
    date: linkSpans[0] ?? null,
    time: linkSpans[1] ?? null,
    stadium,
    officials,
  };
}

function clean(value) {
  if (!value) return null;

  const text = String(value)
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&eacute;/g, "é")
    .replace(/&egrave;/g, "è")
    .replace(/&agrave;/g, "à")
    .replace(/&ccedil;/g, "ç")
    .replace(/&ocirc;/g, "ô")
    .replace(/&icirc;/g, "î")
    .replace(/&ugrave;/g, "ù")
    .replace(/\s+/g, " ")
    .trim();

  return text || null;
}
