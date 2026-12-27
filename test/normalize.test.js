import assert from "node:assert/strict";
import { test } from "node:test";

import { categoryOf, groupNumberOf, normalizeMatch } from "../src/lib/normalize.js";

const NOW = Date.parse("2026-12-27T12:00:00Z");
const HONNEUR = { id: 4650, name: "HONNEUR", category: "Séniors", groupNumber: null };
const club = (id) => ({ id, name: `Club ${id}`, surname: `C${id}`, imageUrl: `/clubs-logos/${id}.png` });
const raw = (overrides = {}) => ({
  id: 260387,
  homeClub: club(1),
  awayClub: club(2),
  homeScore: "-",
  awayScore: "-",
  decision: "NOT_PLAYED",
  live: false,
  liveTime: null,
  round: "11ème journée",
  roundNumber: 11,
  stade: "Freha",
  matchStartTimestamp: Date.parse("2026-12-25T13:30:00Z") / 1000,
  url: "/match/260387",
  ...overrides,
});

test("les noms de division du site donnent la bonne catégorie", () => {
  const expected = {
    HONNEUR: "Séniors",
    "PRE-HONNEUR": "Séniors",
    "U20 Groupe 01": "U20",
    "Groupe 04 -U13": "U13",
    "Groupe 02 -U11": "U11",
    "U9 Groupe 3": "U9",
  };
  for (const [name, category] of Object.entries(expected)) assert.equal(categoryOf(name), category, name);
  assert.equal(groupNumberOf("Groupe 02 -U11"), 2);
});

test("un score publié mais non validé est un résultat provisoire, pas un match à venir", () => {
  const match = normalizeMatch(raw({ homeScore: "1", awayScore: "0" }), HONNEUR, NOW);
  assert.equal(match.status, "FINISHED");
  assert.equal(match.provisional, true);
  assert.deepEqual(match.score, { home: 1, away: 0 });
});

test("un match validé n'est pas marqué provisoire", () => {
  const match = normalizeMatch(raw({ homeScore: "0", awayScore: "0", decision: "PLAYED" }), HONNEUR, NOW);
  assert.equal(match.status, "FINISHED");
  assert.equal("provisional" in match, false);
});

test("sans score, un match passé ne devient jamais un résultat", () => {
  const match = normalizeMatch(raw(), HONNEUR, NOW);
  assert.equal(match.status, "UPCOMING");
  assert.equal(match.score, null);
});

test("un score saisi pendant le match ne le termine pas", () => {
  const kickoff = (NOW - 60 * 60 * 1000) / 1000;
  const playing = raw({ homeScore: "1", awayScore: "0", matchStartTimestamp: kickoff });
  assert.equal(normalizeMatch(playing, HONNEUR, NOW).status, "UPCOMING");
  assert.equal(normalizeMatch({ ...playing, live: true, liveTime: "60" }, HONNEUR, NOW).status, "LIVE");
});

test("un forfait reste un match terminé", () => {
  const match = normalizeMatch(raw({ decision: "FORFEITED", forfieted: true }), HONNEUR, NOW);
  assert.equal(match.status, "FINISHED");
  assert.equal(match.flags.forfeited, true);
});
