import assert from "node:assert/strict";
import { test } from "node:test";

import { collect } from "../src/lib/collect.js";
import { validateBundle } from "../src/lib/validate.js";

const NOW = Date.parse("2026-12-27T12:00:00Z");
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
  season: async () => ({ id: 6, label: "2026/2027" }),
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
    sources: { ...working, season: down, divisions: down, documents: down, designations: down },
    now: NOW,
  });
  assert.deepEqual(calls, [1]);
  assert.deepEqual(light.staleSources, []);
  assert.equal(light.bundle.matches.length, 2);
});

test("une nouvelle saison ne reprend pas les matchs de l'ancienne", async () => {
  const first = await collect({ previous: null, full: true, sources: working, now: NOW });
  const next = { ...working, season: async () => ({ id: 7, label: "2027/2028" }), ranking: down, matches: async () => [rawMatch(99)] };
  const { bundle } = await collect({ previous: first.bundle, full: true, sources: { ...next, divisions: async () => [{ id: 9, name: "HONNEUR" }] }, now: NOW });

  assert.deepEqual(bundle.matches.map((match) => match.id), [99]);
  assert.deepEqual(validateBundle(bundle, first.bundle).errors, []);
});

test("une collecte tronquée de la même saison est refusée", async () => {
  const { bundle } = await collect({ previous: null, full: true, sources: working, now: NOW });
  const before = { ...bundle, matches: Array.from({ length: 10 }, (_, id) => ({ ...bundle.matches[0], id: id + 1 })) };
  assert.match(validateBundle(bundle, before).errors.join(), /matches: 2 au lieu de 10/);
});
