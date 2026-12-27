import { absoluteUrl } from "./site.js";

/** Au-delà de ce délai après le coup d'envoi, un score publié est un résultat, plus un direct. */
const RESULT_DELAY_MS = 2 * 60 * 60 * 1000;

/** « U20 Groupe 01 », « Groupe 02 -U11 » : toute catégorie Uxx est reconnue, présente ou future. */
export function categoryOf(name) {
  const youth = String(name).match(/\bU\s?-?\s?(\d{1,2})\b/i);
  return youth ? `U${Number(youth[1])}` : "Séniors";
}

export function buildRounds(matches, rankingRounds = []) {
  const rounds = new Map();

  for (const match of matches) {
    if (match.round !== null && match.roundName) {
      rounds.set(match.round, match.roundName);
    }
  }

  for (const round of rankingRounds) {
    if (round.number !== null && round.number !== undefined && !rounds.has(round.number)) {
      rounds.set(round.number, round.name);
    }
  }

  return [...rounds.entries()]
    .sort((left, right) => left[0] - right[0])
    .map(([number, name]) => ({ number, name }));
}

export function groupNumberOf(name) {
  const match = name.match(/(?:groupe|grp|g)\s*0*(\d+)/i);
  return match ? Number(match[1]) : null;
}

function scoreValue(raw) {
  if (raw === null || raw === undefined) return null;
  const text = String(raw).trim();
  if (!/^\d+$/.test(text)) return null;
  return Number(text);
}

/**
 * Le site affiche un score dès sa saisie, puis le valide plus tard (`decision`).
 * Un match qui a un score et dont le coup d'envoi est passé n'est donc plus « à venir ».
 */
export function statusOf(match, { hasScore, kickoff, now }) {
  if (match.live) return "LIVE";
  if (["PLAYED", "FORFEITED", "LOST"].includes(match.decision)) return "FINISHED";
  if (hasScore && kickoff !== null && now - Date.parse(kickoff) > RESULT_DELAY_MS) return "FINISHED";
  return "UPCOMING";
}

function kickoffOf(match) {
  const timestamp = match.matchStartTimestamp;
  if (!Number.isFinite(timestamp) || timestamp <= 0) return null;
  return new Date(timestamp * 1000).toISOString();
}

function cleanText(value) {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  if (!text || text === "-") return null;
  return text;
}

export function normalizeMatch(raw, division, now = Date.now()) {
  const homeScore = scoreValue(raw.homeScore);
  const awayScore = scoreValue(raw.awayScore);
  const hasScore = homeScore !== null && awayScore !== null;
  const kickoff = kickoffOf(raw);
  const status = statusOf(raw, { hasScore, kickoff, now });

  return {
    id: raw.id,
    divisionId: division.id,
    divisionName: division.name,
    category: division.category,
    groupNumber: division.groupNumber,
    round: raw.roundNumber ?? null,
    roundName: cleanText(raw.round),
    home: {
      id: raw.homeClub?.id ?? null,
      name: cleanText(raw.homeClub?.name),
      shortName: cleanText(raw.homeClub?.surname),
      logo: absoluteUrl(raw.homeClub?.imageUrl),
    },
    away: {
      id: raw.awayClub?.id ?? null,
      name: cleanText(raw.awayClub?.name),
      shortName: cleanText(raw.awayClub?.surname),
      logo: absoluteUrl(raw.awayClub?.imageUrl),
    },
    score: hasScore ? { home: homeScore, away: awayScore } : null,
    status,
    // Score publié mais pas encore validé par la Ligue : il ne compte pas au classement.
    ...(status === "FINISHED" && raw.decision === "NOT_PLAYED" ? { provisional: true } : {}),
    kickoff,
    dateLabel: cleanText(raw.date),
    timeLabel: cleanText(raw.time),
    stadium: cleanText(raw.stade),
    liveMinute: cleanText(raw.liveTime),
    flags: {
      forfeited: Boolean(raw.forfieted),
      lost: Boolean(raw.lost),
      stopped: Boolean(raw.stopped),
      penalized: Boolean(raw.penalized),
      noAudience: Boolean(raw.noAudience),
      generalWithdrawal: Boolean(raw.generalWhithDrawAl),
    },
    sourceUrl: absoluteUrl(raw.url),
  };
}

export function normalizeRanking(payload, division) {
  const rows = payload.rankings
    .filter((row) => row && row.id !== null && row.id !== undefined)
    .map((row, index) => ({
      position: index + 1,
      clubId: row.id,
      name: cleanText(row.name),
      shortName: cleanText(row.surname),
      logo: absoluteUrl(row.imageUrl),
      played: Number(row.matches_played) || 0,
      wins: Number(row.wins) || 0,
      draws: Number(row.nul) || 0,
      losses: Number(row.defeat) || 0,
      goalsFor: Number(row.goals_plus) || 0,
      goalsAgainst: Number(row.goals_minus) || 0,
      difference: Number(row.diff) || 0,
      points: Number(row.points) || 0,
      withdrawn: Boolean(row.isWithdrawn),
    }));

  return {
    divisionId: division.id,
    divisionName: division.name,
    round: payload.selectedRoundNumber ?? null,
    rounds: (payload.rounds ?? []).map((round) => ({
      number: round.roundNumber,
      name: cleanupRoundName(round.name),
      current: Boolean(round.isCurrent),
    })),
    rows,
  };
}

function cleanupRoundName(value) {
  if (!value) return null;
  return String(value).replace(/\s+/g, " ").trim();
}
