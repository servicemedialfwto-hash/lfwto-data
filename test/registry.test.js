import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import { controlsOf, editionOf, readEdition } from "../src/lib/edition.js";
import { addLeagueNews, FIRST_LEAGUE_ID } from "../src/lib/news.js";
import { applyRegistry, readRegistry, registryErrors } from "../src/lib/registry.js";
import { sendReport } from "../src/lib/report.js";
import { discoverSeasons } from "../src/lib/site.js";

const season = { id: 6, label: "2026/2027" };
const row = (clubId, name, numbers = [0, 0, 0, 0, 0, 0], more = {}) => {
  const [played, wins, draws, losses, goalsFor, goalsAgainst] = numbers;
  return { clubId, name, shortName: name.slice(0, 3), logo: null, played, wins, draws, losses, goalsFor, goalsAgainst, ...more };
};
const team = (id, name) => ({ id, name, shortName: name.slice(0, 3), logo: null });
const match = (id, divisionId, home, away, score, more = {}) => ({ id, divisionId, home, away, score, status: "FINISHED", flags: {}, ...more });

const [A, B, C] = [team(1, "AC Alpha"), team(2, "BC Beta"), team(3, "CS Gamma")];
const bundle = {
  season,
  divisions: [
    { id: 20, name: "U13  Groupe 01", category: "U13" },
    { id: 10, name: "HONNEUR", category: "Séniors" },
  ],
  matches: [match(100, 10, A, B, { home: 2, away: 1 }), match(200, 20, B, C, null, { flags: { lost: true } })],
  rankings: {
    10: { divisionId: 10, rows: [row(1, "AC Alpha", [1, 1, 0, 0, 2, 1]), row(2, "BC Beta", [1, 0, 0, 1, 1, 2])] },
    20: { divisionId: 20, rows: [row(2, "BC Beta", [1, 0, 0, 1, 0, 3]), row(3, "CS Gamma", [1, 0, 0, 1, 0, 3]), row(4, "Retiré", undefined, { withdrawn: true })] },
  },
  designations: [{ divisionId: 10 }, { divisionId: 20 }],
};
const registry = {
  season,
  divisions: [{ id: 10, name: "HONNEUR", category: "Séniors" }],
  clubs: [
    { id: 1, name: "AC Alpha", shortName: "ACA", categories: ["Séniors"], commune: "zekri" },
    { id: 2, name: "Ancien nom", shortName: "ANC", categories: ["Séniors"], commune: null },
  ],
};

test("le public ne voit que les compétitions validées, sous les noms validés", () => {
  const visible = applyRegistry(bundle, registry);
  assert.deepEqual(visible.divisions.map((division) => division.id), [10]);
  assert.deepEqual(visible.matches.map((entry) => entry.id), [100]);
  assert.deepEqual(Object.keys(visible.rankings), ["10"]);
  assert.deepEqual(visible.designations, [{ divisionId: 10 }]);
  assert.deepEqual([visible.matches[0].away.name, visible.matches[0].away.shortName], ["Ancien nom", "ANC"]);
  assert.equal(visible.rankings[10].rows[1].name, "Ancien nom");
  assert.equal(bundle.matches[0].away.name, "BC Beta", "les données officielles ne sont pas modifiées");
  assert.throws(() => applyRegistry({ ...bundle, season: { id: 7, label: "2027/2028" } }, registry), /saison active/);
});

test("un référentiel incomplet est refusé : la version en ligne reste en place", async (t) => {
  const communes = [{ id: "zekri" }];
  assert.deepEqual(registryErrors(registry, communes), []);
  assert.match(registryErrors({ ...registry, clubs: [] }, communes).join(), /aucun club/);
  assert.match(registryErrors({ ...registry, divisions: [] }, communes).join(), /competitions/);
  assert.match(registryErrors({ ...registry, season: { id: 6, label: "2026" } }, communes).join(), /saison/);
  assert.match(registryErrors({ ...registry, clubs: [registry.clubs[0], registry.clubs[0]] }, communes).join(), /double/);
  assert.match(registryErrors({ ...registry, clubs: [{ ...registry.clubs[0], commune: "paris" }] }, communes).join(), /commune inconnue/);

  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "lfwto-registre-"));
  t.after(() => fs.rm(folder, { recursive: true, force: true }));
  await fs.writeFile(path.join(folder, "communes.json"), JSON.stringify({ communes }));
  await assert.rejects(readRegistry(folder), "référentiel absent");
  await fs.writeFile(path.join(folder, "registry.json"), JSON.stringify({ ...registry, clubs: [] }));
  await assert.rejects(readRegistry(folder), /refuse/);
});

test("le bilan donne les clubs et les catégories du site officiel", () => {
  const edition = editionOf(bundle, ["Matchs U13"]);
  assert.deepEqual(edition.divisions, [
    { id: 10, name: "HONNEUR", category: "Séniors", teams: 2 },
    { id: 20, name: "U13 Groupe 01", category: "U13", teams: 2 },
  ]);
  assert.deepEqual(edition.clubs.map((club) => [club.id, club.categories]), [[1, ["Séniors"]], [2, ["Séniors", "U13"]], [3, ["U13"]]]);
  assert.match(edition.issues.join(), /Matchs U13 : lecture impossible/);

  const twins = { ...bundle, rankings: { ...bundle.rankings, 10: { divisionId: 10, rows: [row(1, "AC Alpha"), row(9, "A.C. ALPHA")] } } };
  assert.match(editionOf(twins).issues.join(), /Doublon possible : AC Alpha \(n° 1\) et A\.C\. ALPHA \(n° 9\)/);
  const empty = { ...bundle, matches: [], rankings: { ...bundle.rankings, 20: { divisionId: 20, rows: [] } } };
  assert.match(editionOf(empty).issues.join(), /U13 Groupe 01 : aucune équipe/);
});

test("une lecture incomplète ne fait jamais passer des clubs pour retirés", async () => {
  const sources = {
    divisions: async () => [{ id: 10, name: "HONNEUR" }, { id: 20, name: "Groupe 01 -U13" }],
    ranking: async (_, id) => ({ rankings: id === 10 ? [{ id: 1, name: "AC Alpha" }] : [] }),
    matches: async () => [{ id: 5, homeClub: { id: 2, name: "BC Beta" }, awayClub: { id: 3, name: "CS Gamma" } }],
  };
  const edition = await readEdition(season, sources);
  assert.deepEqual(edition.clubs.map((club) => [club.name, club.categories]), [["AC Alpha", ["Séniors"]], ["BC Beta", ["U13"]], ["CS Gamma", ["U13"]]]);

  await assert.rejects(readEdition(season, { ...sources, ranking: async (_, id) => (id === 20 ? Promise.reject(new Error("panne")) : { rankings: [] }) }), /incomplète.*Groupe 01 -U13/);
  const opened = { ...sources, divisions: async () => { throw new Error("Structure des competitions vide"); } };
  assert.deepEqual((await readEdition({ id: 7, label: "2027/2028" }, opened)).clubs, [], "saison ouverte sans compétition");
});

test("les classements officiels sont comparés aux résultats", () => {
  assert.deepEqual(controlsOf(bundle), [], "double forfait compris");
  const late = { ...bundle, rankings: { ...bundle.rankings, 10: { divisionId: 10, rows: [row(1, "AC Alpha"), row(2, "BC Beta", [1, 0, 0, 1, 1, 2])] } } };
  assert.deepEqual(controlsOf(late), ["Classement HONNEUR : ne correspond pas aux résultats pour AC Alpha."]);
  const idle = { ...bundle, rankings: { ...bundle.rankings, 10: { divisionId: 10, rows: [...bundle.rankings[10].rows, row(5, "ES Delta")] } } };
  assert.deepEqual(controlsOf(idle), ["HONNEUR : aucun match au calendrier pour ES Delta."]);
  const waiting = { ...bundle, matches: [match(100, 10, A, B, { home: 2, away: 1 }, { provisional: true }), bundle.matches[1]] };
  assert.match(controlsOf(waiting).join(), /AC Alpha, BC Beta/, "un score pas encore validé ne compte pas");
});

test("les saisons du site officiel sont lues, avec celle qu'il présente", async () => {
  const button = (id, label, current) => `<li><button class="dropdown-item" data-value="${id}" data-default="${current}"> ${label} </button></li>`;
  const page = `<ul id="calendar-season-selector"><li><ul>${button(6, "2026/2027", "1")}${button(5, "2025/2026", "")}</ul> </li></ul>
    <ul id="calendar-division-selector"><li><ul>${button(4650, "HONNEUR", "1")}</ul></li></ul>`;
  assert.deepEqual(await discoverSeasons({ load: async () => page }), [
    { id: 5, label: "2025/2026", current: false },
    { id: 6, label: "2026/2027", current: true },
  ]);
  await assert.rejects(discoverSeasons({ load: async () => "<html></html>" }), /introuvable/);
});

test("les actualités d'ADMIN rejoignent celles du site officiel sans changer leur ordre", () => {
  const official = [{ id: 9, title: "B", date: "2026-12-30" }, { id: 8, title: "A", date: "2026-12-30" }, { id: 7, title: "Z", date: "2026-12-20" }];
  const id = FIRST_LEAGUE_ID + 5;
  const feed = { articles: [{ id, title: " Réunion ", text: "Un.\n\nDeux.", image: "images/a.jpg", link: "https://www.lfwto.dz/x", date: "2026-12-30" }, { id: 4, title: "Faux", date: "2026-12-30" }, { id: id + 1, title: " ", date: "2026-12-30" }] };
  const { articles, details } = addLeagueNews(official, feed, { baseUrl: "https://site/data" });
  assert.deepEqual(articles.map((article) => article.id), [id, 9, 8, 7]);
  assert.deepEqual([articles[0].title, articles[0].image, articles[0].hasDetail], ["Réunion", "https://site/data/images/a.jpg", true]);
  assert.deepEqual(details[0].blocks.map((block) => block.text), ["Un.", "Deux.", null]);
  assert.equal(details[0].blocks[2].links[0].url, "https://www.lfwto.dz/x");
  assert.deepEqual(addLeagueNews(articles, null).articles.map((article) => article.id), [9, 8, 7], "une actualité retirée disparaît");
});

test("le bilan est remis avec l'identité signée par GitHub, jamais ailleurs", async () => {
  const calls = [];
  const send = async (url, options) => {
    calls.push([url, options.headers.authorization, options.body]);
    return url.startsWith("https://github") ? Response.json({ value: "jeton" }) : new Response("{}", { status: calls.length > 2 ? 500 : 200 });
  };
  const env = { ACTIONS_ID_TOKEN_REQUEST_URL: "https://github.test/id?v=1", ACTIONS_ID_TOKEN_REQUEST_TOKEN: "demande" };
  assert.equal(await sendReport({ result: "ok" }, { env, send }), true);
  assert.deepEqual(calls, [
    ["https://github.test/id?v=1&audience=lfwto-api", "Bearer demande", undefined],
    ["https://lfwto-api.lfwto-api.workers.dev/collector/v1/official", "Bearer jeton", '{"result":"ok"}'],
  ]);
  await assert.rejects(sendReport({}, { env, send }), /500/);
  assert.equal(await sendReport({}, { env: {}, send: () => assert.fail("aucun envoi hors de GitHub") }), false);
});
