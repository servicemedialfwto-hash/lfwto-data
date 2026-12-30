import assert from "node:assert/strict";
import { test } from "node:test";

import { collect as collectSeason } from "../src/lib/collect.js";
import { validateBundle } from "../src/lib/validate.js";

const NOW = Date.parse("2026-12-27T12:00:00Z");
/** La saison active est choisie par la Ligue : le collecteur ne la décide jamais lui-même. */
const SEASON = { id: 6, label: "2026/2027" };
const collect = (options) => collectSeason({ season: SEASON, ...options });
const down = async () => {
  throw new Error("site en panne");
};

const rawMatch = (id, start = "2026-12-20T10:00:00Z", overrides = {}) => ({
  id,
  homeClub: { id: id * 10, name: `A${id}` },
  awayClub: { id: id * 10 + 1, name: `B${id}` },
  homeScore: "2",
  awayScore: "1",
  decision: "PLAYED",
  round: "1ère journée",
  roundNumber: 1,
  matchStartTimestamp: Date.parse(start) / 1000,
  ...overrides,
});

const calls = [];
const working = {
  divisions: async () => [
    { id: 1, name: "HONNEUR" },
    { id: 2, name: "Groupe 01 -U11" },
  ],
  matches: async (_, division) => {
    calls.push(division);
    return [rawMatch(division)];
  },
  ranking: async (_, division) => ({ rankings: [{ id: division * 10, name: "A", points: 3, matches_played: 1 }] }),
  youtube: async () => ({ live: null, videos: [{ id: "v1", title: "Vidéo" }] }),
  articles: async () => [{ id: 5, title: "Article", date: "2026-12-27" }],
  documents: async () => ({ bulletins: [{ id: 1 }], discipline: [{ id: 2 }] }),
  designations: async () => [{ divisionId: 1, matches: [] }],
};
const everything = Object.fromEntries(Object.keys(working).map((key) => [key, down]));

test("une division en panne garde ses matchs et son classement", async () => {
  const first = await collect({ previous: null, full: true, sources: working, now: NOW });
  const failing = {
    ...working,
    matches: async (season, division) => (division === 2 ? down() : working.matches(season, division)),
    ranking: async (season, division) => (division === 2 ? down() : working.ranking(season, division)),
  };
  const second = await collect({ previous: first.bundle, full: true, sources: failing, now: NOW });

  assert.equal(second.bundle.matches.length, 2);
  assert.ok(second.bundle.rankings[2]);
  assert.deepEqual(second.staleSources, ["Matchs Groupe 01 -U11", "Classement Groupe 01 -U11"]);
});

test("un site totalement en panne laisse la dernière version intacte", async () => {
  const first = await collect({ previous: null, full: true, sources: working, now: NOW });
  const second = await collect({ previous: first.bundle, full: true, sources: everything, now: NOW });
  assert.deepEqual(second.bundle, first.bundle);
  assert.deepEqual(validateBundle(second.bundle, first.bundle).errors, []);
});

test("sans version connue, une panne arrête la collecte au lieu de publier du vide", async () => {
  await assert.rejects(collect({ previous: null, full: true, sources: everything, now: NOW }), /panne/);
});

test("la collecte légère ne relit que les divisions qui jouent en ce moment", async () => {
  const playing = {
    ...working,
    matches: async (season, division) =>
      division === 1 ? [rawMatch(1, "2026-12-27T11:00:00Z", { homeScore: "-", awayScore: "-", decision: "NOT_PLAYED" })] : [rawMatch(2)],
  };
  const first = await collect({ previous: null, full: true, sources: playing, now: NOW });

  calls.length = 0;
  const light = await collect({
    previous: first.bundle,
    full: false,
    sources: { ...working, divisions: down, documents: down, designations: down },
    now: NOW,
  });
  assert.deepEqual(calls, [1]);
  assert.deepEqual(light.staleSources, []);
  assert.equal(light.bundle.matches.length, 2);
});

test("une nouvelle saison ne reprend pas les matchs de l'ancienne", async () => {
  const first = await collect({ previous: null, full: true, sources: working, now: NOW });
  const season = { id: 7, label: "2027/2028" };
  const next = { ...working, ranking: down, matches: async () => [rawMatch(99)], divisions: async () => [{ id: 9, name: "HONNEUR" }] };
  const { bundle } = await collect({ previous: first.bundle, season, full: true, sources: next, now: NOW });

  assert.deepEqual([bundle.season, bundle.matches.map((match) => match.id)], [season, [99]]);
  assert.deepEqual(validateBundle(bundle, first.bundle).errors, []);

  // Les groupes d'une saison qui s'ouvre paraissent avant son calendrier, mais jamais au milieu d'une saison.
  const opening = { ...bundle, matches: [] };
  assert.deepEqual(validateBundle(opening, first.bundle).errors, []);
  assert.match(validateBundle({ ...first.bundle, matches: [] }, first.bundle).errors.join(), /Aucun match/);
});

test("une collecte tronquée de la même saison est refusée", async () => {
  const { bundle } = await collect({ previous: null, full: true, sources: working, now: NOW });
  const before = { ...bundle, matches: Array.from({ length: 10 }, (_, id) => ({ ...bundle.matches[0], id: id + 1 })) };
  assert.match(validateBundle(bundle, before).errors.join(), /matches: 2 au lieu de 10/);
});

test("un site trop lent garde ce qui n'a pas pu être relu à temps", async () => {
  const first = await collect({ previous: null, full: true, sources: working, now: NOW });

  let time = 0;
  const slow = Object.fromEntries(
    Object.entries(working).map(([name, load]) => [name, async (...args) => ((time += 40), load(...args))]),
  );
  calls.length = 0;
  const { bundle, staleSources } = await collect({
    previous: first.bundle, full: true, sources: slow, now: NOW, budgetMs: 140, clock: () => time,
  });

  assert.equal(calls.length, 1, "une seule division relue dans le temps imparti");
  assert.ok(staleSources.includes("Documents"));
  assert.ok(!staleSources.includes("YouTube") && !staleSources.includes("Actualites"));
  assert.deepEqual(bundle.matches, first.bundle.matches);
  assert.deepEqual(bundle.articles.map((article) => article.id), [5]);
});

test("sans version connue, le temps imparti ne fait rien perdre", async () => {
  let time = 0;
  const { bundle, staleSources } = await collect({
    previous: null, full: true, sources: working, now: NOW, budgetMs: 1, clock: () => (time += 10),
  });
  assert.deepEqual([bundle.matches.length, staleSources.length], [2, 0]);
});

test("chaque collecte commence par une autre division, sans changer leur ordre", async () => {
  const starts = [];
  for (const turn of [0, 1]) {
    calls.length = 0;
    const { bundle } = await collect({ previous: null, full: true, sources: working, now: NOW + turn * 30 * 60_000 });
    starts.push(calls[0]);
    assert.deepEqual(bundle.divisions.map((division) => division.id), [1, 2]);
    assert.deepEqual(bundle.matches.map((match) => match.divisionId), [1, 2]);
  }
  assert.deepEqual(new Set(starts), new Set([1, 2]));
});
