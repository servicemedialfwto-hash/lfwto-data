import { verified } from "./broadcasts.js";
import { fetchJson, fetchStatus, fetchText, mapLimit } from "./http.js";

export const YOUTUBE_CHANNEL_ID = "UC4wuKu9N3c_Acf3K41hv9Ig";

const UPLOADS_PLAYLIST_ID = `UU${YOUTUBE_CHANNEL_ID.slice(2)}`;
const API = "https://www.googleapis.com/youtube/v3";
const MAX_VIDEOS = 200;
const PAGE_SIZE = 50;

/**
 * Vidéos et directs de la chaîne officielle.
 *
 * Avec YOUTUBE_API_KEY : API officielle, seule source fiable pour les directs en cours.
 * Sans clé : flux public de la chaîne, sans détection des directs (`liveKnown` vaut false).
 */
export async function fetchYoutube({
  apiKey = process.env.YOUTUBE_API_KEY,
  previous = null,
  now = Date.now(),
  http = { fetchJson, fetchStatus, fetchText },
} = {}) {
  if (apiKey) {
    try {
      return withLiveCheck(await fromApi(apiKey, http), previous, now);
    } catch (error) {
      // L'adresse contient la clé : elle ne doit jamais apparaître dans les journaux publics.
      console.warn(`API YouTube indisponible, repli sur le flux public: ${redact(error.message, apiKey)}`);
    }
  }
  return fromFeed(previous, http);
}

/** Le téléphone n'affiche un direct que si ce contrôle est récent : un direct fini ne peut pas rester à l'écran. */
function withLiveCheck(youtube, previous, now) {
  if (!youtube.live) return youtube;
  const ids = (channel) => (channel?.lives ?? []).map((live) => live.videoId).join(",");
  const { verifiedAt } = verified(
    { state: "live", videoId: ids(youtube) },
    { state: "live", videoId: ids(previous), verifiedAt: previous?.verifiedAt },
    now,
  );
  return { ...youtube, verifiedAt };
}

function redact(message, apiKey) {
  return String(message).replaceAll(apiKey, "***");
}

function channel(live, lives, videos, liveKnown, upcoming = []) {
  return {
    channelId: YOUTUBE_CHANNEL_ID,
    channelUrl: `https://www.youtube.com/channel/${YOUTUBE_CHANNEL_ID}`,
    liveKnown,
    live,
    lives,
    // Directs annoncés : ADMIN les propose comme lien d'une rencontre à l'affiche.
    upcoming,
    videos,
  };
}

const watchUrl = (id) => `https://www.youtube.com/watch?v=${id}`;
const defaultThumbnail = (id) => `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
/** Écriture unique des dates : les anciens Android ne lisent pas « +00:00 ». */
const isoDate = (value) => (Number.isFinite(Date.parse(value ?? "")) ? new Date(value).toISOString() : null);
const newestFirst = (left, right) => String(right.published ?? "").localeCompare(String(left.published ?? ""));

// --- API officielle ---------------------------------------------------------------------------

async function fromApi(apiKey, http) {
  const ids = [];
  let pageToken = "";

  do {
    const page = await http.fetchJson(
      `${API}/playlistItems?part=contentDetails&playlistId=${UPLOADS_PLAYLIST_ID}` +
        `&maxResults=${PAGE_SIZE}${pageToken ? `&pageToken=${pageToken}` : ""}&key=${apiKey}`,
      { timeout: 30_000 },
    );
    ids.push(...(page.items ?? []).map((item) => item.contentDetails?.videoId).filter(Boolean));
    pageToken = page.nextPageToken ?? "";
  } while (pageToken && ids.length < MAX_VIDEOS);

  const items = [];
  for (let start = 0; start < ids.length; start += PAGE_SIZE) {
    const batch = ids.slice(start, start + PAGE_SIZE).join(",");
    const page = await http.fetchJson(
      `${API}/videos?part=snippet,status,contentDetails,liveStreamingDetails&id=${batch}&key=${apiKey}`,
      { timeout: 30_000 },
    );
    items.push(...(page.items ?? []));
  }

  return fromApiItems(items);
}

export function fromApiItems(items) {
  const lives = [];
  const upcoming = [];
  const videos = [];

  for (const item of items) {
    const { snippet, status, liveStreamingDetails: stream, contentDetails } = item;
    if (!item.id || !snippet?.title || status?.privacyStatus !== "public") continue;

    const embeddable = status.embeddable !== false;
    const broadcast = snippet.liveBroadcastContent;

    if (broadcast === "live") {
      lives.push({
        videoId: item.id,
        title: snippet.title,
        url: watchUrl(item.id),
        startedAt: stream?.actualStartTime ?? null,
        embeddable,
      });
      continue;
    }

    if (broadcast === "upcoming") {
      upcoming.push({ videoId: item.id, title: snippet.title, url: watchUrl(item.id), startsAt: isoDate(stream?.scheduledStartTime) });
      continue;
    }
    // Envoi encore en traitement : rien à lire pour l'instant.
    if (!["processed", undefined].includes(status.uploadStatus)) continue;

    videos.push({
      id: item.id,
      title: snippet.title,
      published: isoDate(stream?.actualStartTime ?? snippet.publishedAt),
      thumbnail: snippet.thumbnails?.high?.url ?? defaultThumbnail(item.id),
      url: watchUrl(item.id),
      kind: stream ? "replay" : "video",
      duration: contentDetails?.duration ?? null,
      embeddable,
    });
  }

  lives.sort((left, right) => String(right.startedAt ?? "").localeCompare(String(left.startedAt ?? "")));
  upcoming.sort((left, right) => String(left.startsAt ?? "9").localeCompare(String(right.startsAt ?? "9")));
  videos.sort(newestFirst);
  return channel(lives[0] ?? null, lives, videos, true, upcoming);
}

// --- Flux public ------------------------------------------------------------------------------

async function fromFeed(previous, http) {
  const xml = await http.fetchText(
    `https://www.youtube.com/feeds/videos.xml?channel_id=${YOUTUBE_CHANNEL_ID}`,
    { timeout: 40_000, tries: 3 },
  );
  const recent = parseFeed(xml);

  const checked = await mapLimit(recent, 5, async (video) => {
    const status = await http
      .fetchStatus(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(video.url)}`)
      .catch(() => 0);

    // Seule une réponse « introuvable » écarte une vidéo. Un refus ou une panne ne prouve rien :
    // l'ancien contrôle écartait pour toujours des vidéos parfaitement lisibles.
    if (status === 404 || status === 400) return null;
    return { ...video, embeddable: status !== 401 && status !== 403 };
  });

  const known = new Map();
  // Le flux ne montre que les 15 dernières vidéos : on garde les précédentes.
  for (const video of [...checked.filter(Boolean), ...(previous?.videos ?? [])]) {
    if (!known.has(video.id)) known.set(video.id, video);
  }
  for (const [index, video] of recent.entries()) {
    if (checked[index] === null) known.delete(video.id);
  }

  return channel(null, [], [...known.values()].sort(newestFirst).slice(0, MAX_VIDEOS), false);
}

export function parseFeed(xml) {
  return [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)]
    .map(([, entry]) => {
      const id = tag(entry, "yt:videoId");
      const title = decodeEntities(tag(entry, "title") ?? "");
      if (!id || !title) return null;

      return {
        id,
        title,
        published: isoDate(tag(entry, "published")),
        thumbnail: entry.match(/<media:thumbnail[^>]*url="([^"]+)"/)?.[1] ?? defaultThumbnail(id),
        url: watchUrl(id),
        // Le flux ne dit pas si une vidéo vient d'un direct ; la Ligue l'écrit dans ses titres.
        kind: /en direct/i.test(title) ? "replay" : "video",
      };
    })
    .filter(Boolean);
}

function tag(xml, name) {
  return xml.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`))?.[1].trim() ?? null;
}

function decodeEntities(value) {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&amp;/g, "&");
}
