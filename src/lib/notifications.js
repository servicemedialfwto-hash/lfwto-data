const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export const STATE_VERSION = 2;

/** Un contenu plus ancien n'est jamais notifié, même s'il apparaît d'un coup dans les données. */
const ARTICLE_WINDOW = 3 * DAY;
const VIDEO_WINDOW = DAY;

/** La Ligue saisit une journée match par match : on attend que la saisie soit terminée. */
const SCHEDULE_QUIET_TIME = 30 * MINUTE;
const SCHEDULE_HORIZON = 14 * DAY;
const SCHEDULE_ARTICLE_WINDOW = 4 * DAY;

/** Garde-fous : aucune anomalie de données ne peut plus inonder les téléphones. */
export const MAX_PER_RUN = 5;
export const MAX_PER_DAY = 12;

const CLAIM_LIFETIME = 30 * MINUTE;
const MEMORY = 60 * DAY;

const YOUTH = ["U20", "U17", "U15"];

/**
 * Prépare l'état à partir de sa forme enregistrée. L'ancienne version notifiait chaque match
 * séparément : au premier passage, tout ce qui existe déjà est considéré comme connu.
 */
export function loadState(raw, bundle, now) {
  if (raw?.version === STATE_VERSION) {
    return { claimed: {}, schedules: {}, recent: [], ...structuredClone(raw) };
  }

  const at = iso(now);
  const sent = {};
  for (const [key, value] of Object.entries(raw?.sent ?? {})) {
    if (!key.startsWith("match:")) sent[key] = value;
  }
  for (const article of bundle.articles ?? []) sent[`article:${article.id}`] ??= at;
  for (const video of bundle.youtube?.videos ?? []) sent[`video:${video.id}`] ??= at;
  for (const live of livesOf(bundle)) sent[`live:${live.videoId}`] ??= at;
  for (const group of scheduleGroups(bundle, now)) sent[group.key] ??= at;

  return { version: STATE_VERSION, sent, claimed: {}, schedules: {}, recent: [] };
}

/**
 * Choisit les notifications à envoyer et les réserve au nom de cette exécution.
 * La réservation est enregistrée dans le dépôt avant l'envoi : rien ne part deux fois.
 */
export function claim(bundle, state, { now, runId }) {
  settleAbandonedClaims(state, now);
  forgetOldKeys(state, bundle, now);

  const known = (key) => Boolean(state.sent[key] || isClaimed(state, key));
  const candidates = [
    ...liveEvents(bundle),
    ...articleEvents(bundle, now),
    ...scheduleEvents(bundle, state, now),
    ...videoEvents(bundle, state, now),
  ].filter((event) => !event.covers.every(known));

  state.recent = state.recent.filter((at) => now - Date.parse(at) < DAY);
  const allowance = Math.min(MAX_PER_RUN, MAX_PER_DAY - state.recent.length);
  const selected = candidates.slice(0, Math.max(0, allowance));

  if (selected.length < candidates.length) {
    console.warn(`Notifications: ${candidates.length - selected.length} en attente (plafond atteint)`);
  }
  for (const { key, covers, message } of selected) {
    state.claimed[key] = { at: iso(now), runId, covers, message };
  }
  return selected.length;
}

/** Envoie les notifications réservées par cette exécution, et uniquement celles-là. */
export async function deliver(state, { now, runId, send }) {
  const result = { sent: 0, released: 0 };

  for (const [key, entry] of Object.entries(state.claimed)) {
    if (entry.runId !== runId) continue;

    try {
      await send({ ...entry.message, tag: key });
      result.sent += 1;
    } catch (error) {
      console.warn(`Notification ${key}: ${error.message}`);
      if (error.rejected) {
        // FCM a répondu non : rien n'est parti, un prochain passage peut réessayer.
        delete state.claimed[key];
        result.released += 1;
        continue;
      }
      // Coupure pendant l'envoi : le message est peut-être parti, on ne prend pas le risque du doublon.
    }

    settle(state, key, entry, now());
  }

  return result;
}

// --- Événements ---------------------------------------------------------------------------------

function liveEvents(bundle) {
  return livesOf(bundle).map((live) => ({
    key: `live:${live.videoId}`,
    covers: [`live:${live.videoId}`],
    message: {
      title: "🔴 LFWTO est en direct",
      body: truncate(live.title || "Direct officiel", 160),
      type: "live",
      id: live.videoId,
      ttl: 2 * HOUR,
    },
  }));
}

function articleEvents(bundle, now) {
  return (bundle.articles ?? [])
    .filter((article) => article.title && within(article.date, now, ARTICLE_WINDOW + DAY))
    .map((article) => ({
      key: `article:${article.id}`,
      covers: [`article:${article.id}`],
      message: {
        title: truncate(article.title, 120),
        body: "Nouvelle actualité · LFWTO",
        type: "article",
        id: String(article.id),
        ttl: 2 * DAY,
      },
    }));
}

/** Plusieurs vidéos mises en ligne ensemble donnent une seule notification. */
function videoEvents(bundle, state, now) {
  const fresh = (bundle.youtube?.videos ?? []).filter(
    (video) =>
      within(video.published, now, VIDEO_WINDOW) &&
      !state.sent[`video:${video.id}`] &&
      !isClaimed(state, `video:${video.id}`) &&
      // Une rediffusion dont le direct a déjà été annoncé est le même contenu.
      !state.sent[`live:${video.id}`],
  );
  if (fresh.length === 0) return [];

  const [latest] = fresh;
  const replays = fresh.every((video) => video.kind === "replay");
  const single = replays ? "Nouvelle rediffusion · LFWTO" : "Nouvelle vidéo · LFWTO";
  const several = `${fresh.length} ${replays ? "nouvelles rediffusions" : "nouvelles vidéos"} · LFWTO`;

  return [
    {
      key: `video:${latest.id}`,
      covers: fresh.map((video) => `video:${video.id}`),
      message: {
        title: truncate(latest.title, 120),
        body: fresh.length === 1 ? single : several,
        type: "video",
        id: latest.id,
        ttl: DAY,
      },
    },
  ];
}

/**
 * Une seule notification pour toutes les journées dont la programmation vient d'être publiée,
 * et aucune lorsque la Ligue a déjà publié un article « Programmation » pour ces catégories.
 */
function scheduleEvents(bundle, state, now) {
  const ready = [];

  for (const group of scheduleGroups(bundle, now)) {
    if (state.sent[group.key] || isClaimed(state, group.key)) {
      delete state.schedules[group.key];
      continue;
    }

    if (coveredByArticle(bundle, group.category, now)) {
      state.sent[group.key] = iso(now);
      delete state.schedules[group.key];
      continue;
    }

    const seen = state.schedules[group.key];
    if (!seen || group.count > seen.count) {
      state.schedules[group.key] = { count: group.count, changedAt: iso(now) };
    } else if (now - Date.parse(seen.changedAt) >= SCHEDULE_QUIET_TIME) {
      ready.push(group);
    }
  }

  if (ready.length === 0) return [];

  return [
    {
      key: ready[0].key,
      covers: ready.map((group) => group.key),
      message: {
        title: "Nouvelle programmation",
        body: truncate(describeSchedule(ready), 200),
        type: "schedule",
        id: "matches",
        ttl: 2 * DAY,
      },
    },
  ];
}

function scheduleGroups(bundle, now) {
  const groups = new Map();

  for (const match of bundle.matches ?? []) {
    const kickoff = Date.parse(match.kickoff ?? "");
    if (!Number.isFinite(kickoff) || kickoff <= now || kickoff > now + SCHEDULE_HORIZON) continue;
    if (match.round === null || match.round === undefined) continue;

    const key = `schedule:${bundle.season.id}:${match.category}:${match.round}`;
    const group = groups.get(key) ?? {
      key,
      category: match.category,
      round: match.round,
      roundName: match.roundName ?? `Journée ${match.round}`,
      count: 0,
      first: kickoff,
      last: kickoff,
    };
    group.count += 1;
    group.first = Math.min(group.first, kickoff);
    group.last = Math.max(group.last, kickoff);
    groups.set(key, group);
  }

  return [...groups.values()].sort((left, right) => rank(left) - rank(right) || left.round - right.round);
}

const rank = ({ category }) => (category === "Séniors" ? 0 : 100 - Number(category.slice(1)));

function describeSchedule(groups) {
  if (groups.length === 1) {
    const [group] = groups;
    const matches = `${group.count} rencontre${group.count > 1 ? "s" : ""}`;
    return `${group.category}, ${group.roundName} : ${matches}, ${dateRange(group)}`;
  }

  const byRound = new Map();
  for (const group of groups) {
    byRound.set(group.roundName, [...(byRound.get(group.roundName) ?? []), group.category]);
  }
  return [...byRound].map(([round, categories]) => `${categories.join(", ")} : ${round}`).join(" · ");
}

function dateRange({ first, last }) {
  const format = (time) =>
    new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", timeZone: "Africa/Algiers" }).format(time);
  return format(first) === format(last) ? `le ${format(first)}` : `du ${format(first)} au ${format(last)}`;
}

function coveredByArticle(bundle, category, now) {
  return (bundle.articles ?? []).some((article) => {
    if (!within(article.date, now, SCHEDULE_ARTICLE_WINDOW + DAY)) return false;
    const coverage = scheduleCoverage(article.title);
    return coverage === "all" || coverage.includes(category);
  });
}

/** Catégories annoncées par un titre d'article : « all » si c'est une programmation générale. */
export function scheduleCoverage(title) {
  const text = String(title ?? "")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
  if (!text.includes("program") || text.includes("coupe")) return [];

  const categories = new Set([...text.matchAll(/\bu\s?(\d{1,2})\b/g)].map((match) => `U${Number(match[1])}`));
  if (/honneur|senior/.test(text)) categories.add("Séniors");
  if (/jeune/.test(text)) YOUTH.forEach((category) => categories.add(category));
  return categories.size > 0 ? [...categories] : "all";
}

// --- État ---------------------------------------------------------------------------------------

function livesOf(bundle) {
  const youtube = bundle.youtube ?? {};
  return (youtube.lives ?? [youtube.live]).filter((live) => live?.videoId);
}

function isClaimed(state, key) {
  return Object.values(state.claimed).some((entry) => entry.covers.includes(key));
}

function settle(state, key, entry, now) {
  for (const covered of entry.covers) state.sent[covered] = iso(now);
  state.recent.push(iso(now));
  delete state.claimed[key];
}

/** Une exécution interrompue a pu envoyer ses messages : ses réservations sont closes sans renvoi. */
function settleAbandonedClaims(state, now) {
  for (const [key, entry] of Object.entries(state.claimed)) {
    if (now - Date.parse(entry.at) > CLAIM_LIFETIME) {
      console.warn(`Notification ${key}: résultat inconnu, elle ne sera pas renvoyée`);
      settle(state, key, entry, now);
    }
  }
}

function forgetOldKeys(state, bundle, now) {
  const currentSchedules = `schedule:${bundle.season.id}:`;
  for (const [key, at] of Object.entries(state.sent)) {
    const keep = key.startsWith("schedule:")
      ? key.startsWith(currentSchedules)
      : now - Date.parse(at) < MEMORY;
    if (!keep) delete state.sent[key];
  }
}

function within(value, now, window) {
  const time = Date.parse(value ?? "");
  return Number.isFinite(time) && now - time < window;
}

function iso(time) {
  return new Date(time).toISOString();
}

function truncate(value, max) {
  const text = String(value ?? "").trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}
