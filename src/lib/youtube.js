import { fetchText } from "./http.js";

export const YOUTUBE_CHANNEL_ID = "UC4wuKu9N3c_Acf3K41hv9Ig";

function decodeEntities(value) {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)));
}

function tag(xml, name) {
  const match = xml.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`));
  return match ? match[1].trim() : null;
}

export async function fetchYoutube() {
  const xml = await fetchText(
    `https://www.youtube.com/feeds/videos.xml?channel_id=${YOUTUBE_CHANNEL_ID}`,
    { timeout: 40_000, tries: 3 },
  );

  const entries = [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map((match) => match[1]);

  const videos = entries
    .map((entry) => {
      const id = tag(entry, "yt:videoId");
      const title = tag(entry, "title");
      const published = tag(entry, "published");
      const thumbnail = entry.match(/<media:thumbnail[^>]*url="([^"]+)"/);

      if (!id || !title) return null;

      return {
        id,
        title: decodeEntities(title),
        published,
        thumbnail: thumbnail ? thumbnail[1] : `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
        url: `https://www.youtube.com/watch?v=${id}`,
      };
    })
    .filter(Boolean);

  return {
    channelId: YOUTUBE_CHANNEL_ID,
    channelUrl: `https://www.youtube.com/channel/${YOUTUBE_CHANNEL_ID}`,
    live: await fetchLive(),
    videos,
  };
}

async function fetchLive() {
  try {
    const html = await fetchText(
      `https://www.youtube.com/channel/${YOUTUBE_CHANNEL_ID}/live`,
      { timeout: 30_000, tries: 1 },
    );

    const offline = html.includes("LIVE_STREAM_OFFLINE");
    const hasLiveManifest = html.includes("hlsManifestUrl");
    const playable = /"playabilityStatus":\{"status":"OK"/.test(html);

    if (offline || !hasLiveManifest || !playable) return null;

    const videoId = html.match(/"videoId":"([\w-]{11})"/)?.[1];
    if (!videoId) return null;

    const title = html.match(/<meta name="title" content="([^"]+)"/)?.[1] ?? "Direct LFWTO";

    return {
      videoId,
      title: decodeEntities(title),
      url: `https://www.youtube.com/watch?v=${videoId}`,
    };
  } catch {
    return null;
  }
}
