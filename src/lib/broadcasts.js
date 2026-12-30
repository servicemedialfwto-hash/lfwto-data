import { fetchJson } from "./http.js";

const API = "https://www.googleapis.com/youtube/v3/videos";
const MINUTE = 60 * 1000;

/** Un direct en cours est reconfirmé au public tous les quarts d'heure ; ailleurs, seul un changement compte. */
const LIVE_REFRESH = 15 * MINUTE;

/** Identifiant de la vidéo dans un lien YouTube, ou null si le lien n'en désigne aucune. */
export function videoIdOf(link) {
  const text = String(link ?? "").trim();
  if (/^[\w-]{11}$/.test(text)) return text;
  const { hostname, pathname, searchParams } = URL.parse(text) ?? {};
  const host = String(hostname ?? "").replace(/^(www|m)\./, "");
  const id =
    host === "youtu.be"
      ? pathname.slice(1)
      : host === "youtube.com"
        ? (searchParams.get("v") ?? pathname.match(/^\/(?:live|embed|shorts)\/([^/]+)/)?.[1])
        : null;
  return /^[\w-]{11}$/.test(id ?? "") ? id : null;
}

/**
 * État réel de la diffusion de chaque rencontre à l'affiche, lu sur YouTube : « upcoming », « live », « ended »,
 * « video » pour une vidéo ordinaire, « missing » si elle est introuvable. Un lien ou une heure de match ne
 * prouvent rien : tant que YouTube n'a jamais répondu, l'état est « unknown ».
 */
export async function withBroadcasts(matches, { previous = [], apiKey = process.env.YOUTUBE_API_KEY, now = Date.now(), load = fetchJson } = {}) {
  const ids = [...new Set(matches.map((match) => videoIdOf(match.youtube)).filter(Boolean))];
  if (ids.length === 0) return matches.map(({ broadcast, ...match }) => match);

  const items = new Map();
  let answered = false;
  try {
    if (!apiKey) throw new Error("cle absente");
    const page = await load(`${API}?part=snippet,status,liveStreamingDetails&id=${ids.join(",")}&key=${apiKey}`, { timeout: 20_000 });
    for (const item of page.items ?? []) items.set(item.id, item);
    answered = true;
  } catch (error) {
    // L'adresse contient la clé : elle ne doit jamais apparaître dans les journaux publics.
    console.warn(`Etat des directs inconnu: ${String(error.message).replaceAll(apiKey ?? "", "***")}`);
  }

  const known = new Map(previous.map((match) => [match.broadcast?.videoId, match.broadcast]));
  return matches.map(({ broadcast, ...match }) => {
    const videoId = videoIdOf(match.youtube);
    if (!videoId) return match;
    // Un contrôle manqué garde le précédent avec son heure : le téléphone sait qu'il a vieilli.
    if (!answered) return { ...match, broadcast: known.get(videoId) ?? { videoId, state: "unknown" } };
    return { ...match, broadcast: verified({ videoId, ...stateOf(items.get(videoId)) }, known.get(videoId), now) };
  });
}

function stateOf(item) {
  if (!item || item.status?.privacyStatus === "private") return { state: "missing" };
  const stream = item.liveStreamingDetails;
  const states = { live: "live", upcoming: "upcoming" };
  return {
    state: states[item.snippet?.liveBroadcastContent] ?? (stream ? "ended" : "video"),
    startsAt: stream?.scheduledStartTime ?? null,
    embeddable: item.status?.embeddable !== false,
  };
}

/** Garde l'heure du dernier contrôle tant que rien ne change, pour ne pas republier le site sans raison. */
export function verified(current, previous, now) {
  const same = previous && previous.state === current.state && previous.videoId === current.videoId;
  const age = now - Date.parse(previous?.verifiedAt ?? "");
  const keep = same && (current.state !== "live" || age < LIVE_REFRESH);
  return { ...current, verifiedAt: keep ? previous.verifiedAt : new Date(now).toISOString() };
}
