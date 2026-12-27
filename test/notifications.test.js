import assert from "node:assert/strict";
import { test } from "node:test";

import { MAX_PER_DAY, MAX_PER_RUN, claim, deliver, loadState, scheduleCoverage } from "../src/lib/notifications.js";
import { FcmRejected, buildMessage } from "../src/lib/fcm.js";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const NOW = Date.parse("2026-12-15T20:00:00Z");
const at = (offset) => new Date(NOW + offset).toISOString();

const empty = { season: { id: 6 }, articles: [], matches: [], youtube: { live: null, lives: [], videos: [] } };
const bundle = (overrides) => ({ ...empty, ...overrides });
const newState = () => loadState({ version: 2, sent: {} }, empty, NOW);
const round = (category, number, count, offset = 72 * HOUR) =>
  Array.from({ length: count }, (_, index) => ({
    id: `${category}-${number}-${index}`,
    category,
    round: number,
    roundName: `${number}ème journée`,
    kickoff: at(offset + index * MINUTE),
  }));
const article = (id, title, date = "2026-12-15") => ({ id, title, date });

/** Rejoue un passage du collecteur et rend les messages réellement envoyés. */
async function pass(data, state, now, runId = `run-${now}`) {
  const messages = [];
  claim(data, state, { now, runId });
  await deliver(state, { now: () => now, runId, send: async (message) => messages.push(message) });
  return messages;
}

test("96 matchs programmés le même soir donnent une seule notification", async () => {
  const data = bundle({
    matches: [...round("Séniors", 10, 6), ...round("U20", 7, 15), ...round("U17", 7, 15), ...round("U15", 7, 20), ...round("U13", 7, 30), ...round("U11", 1, 10)],
  });
  const state = newState();

  assert.deepEqual(await pass(data, state, NOW), [], "la saisie vient de commencer");
  const messages = await pass(data, state, NOW + 31 * MINUTE);
  assert.equal(messages.length, 1);
  assert.equal(messages[0].body, "Séniors : 10ème journée · U20, U17, U15, U13 : 7ème journée · U11 : 1ème journée");
  assert.deepEqual(await pass(data, state, NOW + 2 * HOUR), [], "jamais deux fois");
});

test("la notification attend la fin de la saisie d'une journée", async () => {
  const state = newState();
  await pass(bundle({ matches: round("U13", 9, 3) }), state, NOW);
  const complete = bundle({ matches: round("U13", 9, 30) });
  assert.deepEqual(await pass(complete, state, NOW + 25 * MINUTE), []);
  assert.deepEqual(await pass(complete, state, NOW + 50 * MINUTE), [], "la saisie a encore bougé");
  const [message] = await pass(complete, state, NOW + 60 * MINUTE);
  assert.equal(message.body, "U13, 9ème journée : 30 rencontres, le 18 décembre");
  assert.equal(message.type, "schedule");
});

test("un article « Programmation » remplace la notification des matchs", async () => {
  const state = newState();
  const data = bundle({ articles: [article(1264, "Programmation des rencontres 9ème J. U13")], matches: [...round("U13", 9, 30), ...round("U20", 8, 14)] });
  const first = await pass(data, state, NOW);
  assert.deepEqual(first.map((message) => message.type), ["article"]);
  const second = await pass(data, state, NOW + HOUR);
  assert.deepEqual(second.map((message) => message.body), ["U20, 8ème journée : 14 rencontres, le 18 décembre"]);
});

test("les titres réels de la Ligue sont compris", () => {
  assert.deepEqual(scheduleCoverage("Programmation des rencontres 9ème J. U13"), ["U13"]);
  assert.deepEqual(scheduleCoverage("PROGRAMMATION –1ère   JOURNÉE U11"), ["U11"]);
  assert.deepEqual(scheduleCoverage("Programmation du Week-End 18-19/12/2026 (Sénior & Jeunes)"), ["Séniors", "U20", "U17", "U15"]);
  assert.equal(scheduleCoverage("Programmations des rencontres (25-26/12/2026)"), "all");
  assert.deepEqual(scheduleCoverage("Programme des rencontres de la coupe de wilaya - Jeunes"), []);
  assert.deepEqual(scheduleCoverage("Désignation des arbitres 11ème journée \"Honneur\""), []);
});

test("un match déplacé ou une journée lointaine ne déclenche rien", async () => {
  const state = newState();
  const far = bundle({ matches: round("U13", 20, 30, 30 * 24 * HOUR) });
  await pass(far, state, NOW);
  assert.deepEqual(await pass(far, state, NOW + HOUR), []);
});

test("le passage à la nouvelle version n'envoie rien pour l'existant", async () => {
  const data = bundle({
    articles: [article(1, "Article"), article(2, "Autre")],
    matches: round("U13", 9, 30),
    youtube: { videos: [{ id: "v1", title: "Vidéo", published: at(-HOUR) }] },
  });
  const state = loadState({ initialized: true, sent: { "article:1": at(0), "match:260328:x": at(0) } }, data, NOW);
  assert.equal(Object.keys(state.sent).some((key) => key.startsWith("match:")), false);
  assert.deepEqual(await pass(data, state, NOW), []);
  assert.deepEqual(await pass(data, state, NOW + HOUR), []);
});

test("un contenu ancien qui réapparaît n'est jamais notifié", async () => {
  const old = Array.from({ length: 13 }, (_, index) => ({ id: `v${index}`, title: "Ancienne", published: at(-48 * HOUR) }));
  const data = bundle({ articles: [article(9, "Vieil article", "2026-12-01")], youtube: { videos: old } });
  assert.deepEqual(await pass(data, newState(), NOW), []);
});

test("plusieurs vidéos mises en ligne ensemble donnent une seule notification", async () => {
  const videos = ["v1", "v2"].map((id) => ({ id, title: `Match ${id}`, published: at(-HOUR), kind: "replay" }));
  const state = newState();
  const messages = await pass(bundle({ youtube: { videos } }), state, NOW);
  assert.equal(messages.length, 1);
  assert.equal(messages[0].body, "2 nouvelles rediffusions · LFWTO");
  assert.deepEqual(await pass(bundle({ youtube: { videos } }), state, NOW + HOUR), []);
});

test("un direct est annoncé une fois, et sa rediffusion ne l'est pas de nouveau", async () => {
  const state = newState();
  const live = { videoId: "d1", title: "JSSN vs EST" };
  const [message] = await pass(bundle({ youtube: { live, lives: [live], videos: [] } }), state, NOW);
  assert.deepEqual([message.type, message.id], ["live", "d1"]);
  const replay = { id: "d1", title: "JSSN vs EST", published: at(0), kind: "replay" };
  assert.deepEqual(await pass(bundle({ youtube: { live: null, lives: [], videos: [replay] } }), state, NOW + 2 * HOUR), []);
});

test("les plafonds empêchent toute inondation", async (t) => {
  t.mock.method(console, "warn", () => {});
  const data = bundle({ articles: Array.from({ length: 40 }, (_, id) => article(id + 1, `Article ${id}`)) });
  const state = newState();
  const counts = [];
  for (let run = 0; run < 6; run += 1) counts.push((await pass(data, state, NOW + run * 5 * MINUTE)).length);
  assert.equal(Math.max(...counts), MAX_PER_RUN);
  assert.equal(counts.reduce((sum, value) => sum + value), MAX_PER_DAY);
});

test("un refus de FCM libère la notification, une coupure ne la renvoie pas", async (t) => {
  t.mock.method(console, "warn", () => {});
  const data = bundle({ articles: [article(1, "Article")] });

  const refused = newState();
  claim(data, refused, { now: NOW, runId: "a" });
  await deliver(refused, { now: () => NOW, runId: "a", send: async () => { throw new FcmRejected("503"); } });
  assert.equal((await pass(data, refused, NOW + 5 * MINUTE)).length, 1);

  const cut = newState();
  claim(data, cut, { now: NOW, runId: "a" });
  await deliver(cut, { now: () => NOW, runId: "a", send: async () => { throw new Error("coupure"); } });
  assert.deepEqual(await pass(data, cut, NOW + 5 * MINUTE), []);
});

test("une exécution interrompue ou concurrente n'envoie pas deux fois", async (t) => {
  t.mock.method(console, "warn", () => {});
  const data = bundle({ articles: [article(1, "Article")] });
  const state = newState();
  claim(data, state, { now: NOW, runId: "interrompue" });
  assert.deepEqual(await pass(data, state, NOW + 5 * MINUTE), []);
  assert.deepEqual(await pass(data, state, NOW + HOUR), []);
  assert.deepEqual(state.claimed, {});
});

test("le message FCM est complet", () => {
  const message = buildMessage({ title: "T", body: "B", type: "article", id: 12, tag: "article:12", ttl: 2 * HOUR });
  assert.equal(message.topic, "all");
  assert.deepEqual(message.data, { type: "article", id: "12" });
  assert.equal(message.android.ttl, "7200s");
  assert.equal(message.android.notification.tag, "article:12");
});
