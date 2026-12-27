import assert from "node:assert/strict";
import { test } from "node:test";

import { fetchYoutube, fromApiItems, parseFeed } from "../src/lib/youtube.js";

const entry = (id, title, published) => `<entry><yt:videoId>${id}</yt:videoId><title>${title}</title>
  <published>${published}</published><media:thumbnail url="https://i1.ytimg.com/vi/${id}/hqdefault.jpg"/></entry>`;
const FEED = `<feed><title>LFWTO</title>
  ${entry("aaaaaaaaaaa", "🔴 EN DIRECT | JEUNES U17 : JSSN vs EST", "2026-12-26T09:00:00+00:00")}
  ${entry("bbbbbbbbbbb", "INTERVIEW &quot;EXCLUSIVE&quot; &amp; photos", "2026-12-22T09:00:00+00:00")}
  ${entry("ccccccccccc", "Vidéo supprimée", "2026-12-20T09:00:00+00:00")}</feed>`;

const http = (statuses, overrides = {}) => ({
  fetchText: async () => FEED,
  fetchStatus: async (url) => statuses[Object.keys(statuses).find((id) => url.includes(id))] ?? 200,
  fetchJson: async () => assert.fail("API non attendue"),
  ...overrides,
});
const ids = (youtube) => youtube.videos.map((video) => video.id);

test("le flux public est lu avec ses titres et son type", () => {
  const [live, interview] = parseFeed(FEED);
  assert.equal(live.kind, "replay");
  assert.equal(interview.title, 'INTERVIEW "EXCLUSIVE" & photos');
  assert.equal(interview.kind, "video");
});

test("un refus ou une panne de YouTube n'écarte jamais une vidéo", async () => {
  for (const status of [200, 401, 403, 429, 500]) {
    const youtube = await fetchYoutube({ apiKey: "", http: http({ aaaaaaaaaaa: status }) });
    assert.deepEqual(ids(youtube), ["aaaaaaaaaaa", "bbbbbbbbbbb", "ccccccccccc"], `HTTP ${status}`);
  }
  const cut = http({}, { fetchStatus: async () => Promise.reject(new Error("coupure")) });
  assert.equal((await fetchYoutube({ apiKey: "", http: cut })).videos.length, 3);
});

test("une vidéo non intégrable reste visible, pour être ouverte dans YouTube", async () => {
  const youtube = await fetchYoutube({ apiKey: "", http: http({ aaaaaaaaaaa: 401 }) });
  assert.equal(youtube.videos[0].embeddable, false);
  assert.equal(youtube.videos[1].embeddable, true);
});

test("une vidéo supprimée disparaît, les plus anciennes restent", async () => {
  const previous = {
    videos: [
      { id: "ccccccccccc", title: "Vidéo supprimée", published: "2026-12-20T09:00:00Z" },
      { id: "ddddddddddd", title: "Ancienne", published: "2026-11-01T09:00:00Z" },
    ],
  };
  const youtube = await fetchYoutube({ apiKey: "", previous, http: http({ ccccccccccc: 404 }) });
  assert.deepEqual(ids(youtube), ["aaaaaaaaaaa", "bbbbbbbbbbb", "ddddddddddd"]);
  assert.equal(youtube.liveKnown, false);
});

const item = (id, overrides = {}) => ({
  id,
  snippet: { title: `Titre ${id}`, publishedAt: "2026-12-26T09:00:00Z", liveBroadcastContent: "none", ...overrides.snippet },
  status: { privacyStatus: "public", uploadStatus: "processed", embeddable: true, ...overrides.status },
  liveStreamingDetails: overrides.stream,
});

test("l'API distingue direct, direct annoncé, rediffusion et vidéo", () => {
  const youtube = fromApiItems([
    item("live", { snippet: { liveBroadcastContent: "live" }, status: { uploadStatus: "uploaded" }, stream: { actualStartTime: "2026-12-27T09:00:00Z" } }),
    item("bientot", { snippet: { liveBroadcastContent: "upcoming" } }),
    item("rediffusion", { stream: { actualStartTime: "2026-12-25T09:00:00Z", actualEndTime: "2026-12-25T10:00:00Z" } }),
    item("video"),
    item("privee", { status: { privacyStatus: "private" } }),
  ]);

  assert.equal(youtube.live.videoId, "live");
  assert.equal(youtube.liveKnown, true);
  assert.deepEqual(youtube.videos.map(({ id, kind }) => [id, kind]), [["video", "video"], ["rediffusion", "replay"]]);
});

test("l'API est lue page par page", async () => {
  const requested = [];
  const fetchJson = async (url) => {
    requested.push(url);
    if (url.includes("/videos?")) return { items: new URL(url).searchParams.get("id").split(",").map((id) => item(id)) };
    const second = url.includes("pageToken=suite");
    return { items: [{ contentDetails: { videoId: second ? "v2" : "v1" } }], ...(second ? {} : { nextPageToken: "suite" }) };
  };
  const youtube = await fetchYoutube({ apiKey: "cle", http: http({}, { fetchJson }) });
  assert.deepEqual(ids(youtube).sort(), ["v1", "v2"]);
  assert.equal(requested.length, 3);
});

test("la clé API n'apparaît jamais dans les journaux", async (t) => {
  const warnings = [];
  t.mock.method(console, "warn", (message) => warnings.push(message));
  const fetchJson = async (url) => Promise.reject(new Error(`Echec de ${url}`));
  const youtube = await fetchYoutube({ apiKey: "CLE-SECRETE", http: http({}, { fetchJson }) });
  assert.equal(youtube.videos.length, 3);
  assert.equal(warnings.length, 1);
  assert.doesNotMatch(warnings[0], /CLE-SECRETE/);
});
