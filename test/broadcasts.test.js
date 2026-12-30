import assert from "node:assert/strict";
import { test } from "node:test";

import { verified, videoIdOf, withBroadcasts } from "../src/lib/broadcasts.js";
import { fetchYoutube } from "../src/lib/youtube.js";

const NOW = Date.parse("2026-12-30T15:00:00Z");
const at = (minutesAgo) => new Date(NOW - minutesAgo * 60_000).toISOString();
const ID = "abcdefghijk";
const item = (liveBroadcastContent, liveStreamingDetails, more = {}) => ({ id: ID, snippet: { liveBroadcastContent }, status: { privacyStatus: "public" }, liveStreamingDetails, ...more });
const check = async (items, options = {}) =>
  (await withBroadcasts([{ id: "m", youtube: `https://www.youtube.com/watch?v=${ID}` }], { apiKey: "cle", now: NOW, load: async () => ({ items }), ...options }))[0].broadcast;

test("le lien YouTube est compris sous toutes ses formes", () => {
  for (const link of [ID, `https://youtu.be/${ID}?t=3`, `https://m.youtube.com/watch?app=x&v=${ID}`, `https://www.youtube.com/live/${ID}?si=1`, `https://youtube.com/embed/${ID}`]) {
    assert.equal(videoIdOf(link), ID, link);
  }
  for (const link of ["", null, "bonjour", `https://exemple.dz/watch?v=${ID}`, "https://www.youtube.com/@lfwto", "https://www.youtube.com/watch?v=court"]) {
    assert.equal(videoIdOf(link), null, String(link));
  }
});

test("seul YouTube décide qu'un direct est en cours", async () => {
  const states = [
    [[item("live", { actualStartTime: at(20) })], "live"],
    [[item("upcoming", { scheduledStartTime: at(-60) })], "upcoming"],
    [[item("none", { actualStartTime: at(120), actualEndTime: at(10) })], "ended"],
    [[item("none", undefined)], "video"],
    [[item("live", {}, { status: { privacyStatus: "private" } })], "missing"],
    [[], "missing"],
  ];
  for (const [items, state] of states) assert.equal((await check(items)).state, state);

  const [without] = await withBroadcasts([{ id: "m", broadcast: { state: "live" } }], { apiKey: "cle", load: () => assert.fail("aucun lien, aucune demande") });
  assert.equal(without.broadcast, undefined, "un ancien état ne survit pas au retrait du lien");
});

test("sans réponse de YouTube, aucun direct n'est affirmé", async () => {
  const load = async () => { throw new Error("quota cle"); };
  assert.deepEqual(await check([], { load }), { videoId: ID, state: "unknown" });
  assert.deepEqual(await check([], { apiKey: undefined }), { videoId: ID, state: "unknown" });
  // Le dernier contrôle garde son heure : le téléphone voit qu'il a vieilli et n'affiche plus rien.
  const last = { videoId: ID, state: "live", verifiedAt: at(12) };
  assert.deepEqual(await check([], { load, previous: [{ broadcast: last }] }), last);
});

test("un direct est reconfirmé tous les quarts d'heure, le reste seulement quand il change", () => {
  const state = (name, verifiedAt) => ({ videoId: ID, state: name, verifiedAt });
  assert.equal(verified(state("live"), state("live", at(5)), NOW).verifiedAt, at(5));
  assert.equal(verified(state("live"), state("live", at(20)), NOW).verifiedAt, at(0));
  assert.equal(verified(state("ended"), state("live", at(5)), NOW).verifiedAt, at(0));
  assert.equal(verified(state("ended"), state("ended", at(5000)), NOW).verifiedAt, at(5000));
});

test("les directs annoncés sont proposés à ADMIN et un direct en cours porte l'heure de son contrôle", async () => {
  const video = (id, liveBroadcastContent, liveStreamingDetails) => ({
    id, snippet: { title: id, liveBroadcastContent, publishedAt: at(100) }, status: { privacyStatus: "public" }, liveStreamingDetails,
  });
  const items = [video("demain", "upcoming", { scheduledStartTime: at(-1440) }), video("bientot", "upcoming", { scheduledStartTime: at(-60) }), video("direct", "live", { actualStartTime: at(9) }), video("ancien", "none", { actualStartTime: at(900) })];
  const http = { fetchJson: async (url) => (url.includes("playlistItems") ? { items: items.map(({ id }) => ({ contentDetails: { videoId: id } })) } : { items }) };
  const first = await fetchYoutube({ apiKey: "cle", http, now: NOW });

  assert.deepEqual(first.upcoming.map((live) => live.videoId), ["bientot", "demain"]);
  assert.deepEqual([first.lives.length, first.videos.map((entry) => entry.id), first.verifiedAt], [1, ["ancien"], at(0)]);
  const later = (minutes) => fetchYoutube({ apiKey: "cle", http, previous: first, now: NOW + minutes * 60_000 });
  assert.equal((await later(5)).verifiedAt, at(0), "pas de nouvelle publication pour rien");
  assert.equal((await later(16)).verifiedAt, at(-16));
});
