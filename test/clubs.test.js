import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import { clubIds, clubsToRead, emptyCache, playersToRead, readClubCache, writeClubCache } from "../src/lib/club-cache.js";
import { buildClubFiles, properName } from "../src/lib/club-files.js";
import { normalizeClub, parseLongDate, staffRole } from "../src/lib/clubs.js";
import { seasonLabel, updateHistory } from "../src/lib/history.js";
import { parsePlayer } from "../src/lib/players.js";

const NOW = Date.parse("2026-12-27T12:00:00Z");
const iso = (hoursAgo) => new Date(NOW - hoursAgo * 3_600_000).toISOString();
const territory = JSON.parse(await fs.readFile(new URL("../content/territory.json", import.meta.url), "utf8"));

const tile = (id, goals, yellow, red) => `<a href="/fr/match/${id}" class="player-match-tile">
  <div class="tile-incident goal-incident"> ${goals} <svg><path/></svg></div>
  <div class="tile-incident yellow-card-incident"> ${yellow} </div><div class="tile-incident red-card-incident"> ${red} </div></a>`;
const card = (value, title) => `<div class="card player-stat-card"><h4 class="stat-value"> ${value} </h4><div class="stat-title"> ${title} </div></div>`;
const playerPage = `${card(720, "Minutes jouées")}${card(3, "Buts")}${card(10, "Matchs joués")}
  <span>Naissance:</span><span>Tizi Ouzou, OUAGUENOUN</span><span>jeudi 15 janvier 1998</span><span>Date de fin de contrat:</span><span>2099-06-30</span>
  <div class="matches-tiles">${tile(260389, 2, 1, 0)}${tile(260384, 1, 1, 1)}</div>
  <template id="player-match-tile-template"><a href="/fr/match/1" class="player-match-tile">USM Alger</a></template>
  <a href="/fr/club/1146"><div class="player-carrer-row"><span class="player-carrer-club-name"> AC Boudjima </span>
  <div class="player-carrer-years"><span>2025</span><span>-</span><span>2099</span></div><div class="player-carrer-apps"> 10 </div><div class="player-carrer-gis"> 3 </div></div></a>`;

test("la fiche joueur garde le sport et jamais la naissance ni le contrat", () => {
  const player = parsePlayer(playerPage);
  assert.deepEqual([player.minutes, player.goals, player.matches, player.yellow, player.red], [720, 3, 10, 2, 1]);
  assert.deepEqual(player.log.map((entry) => entry.matchId), [260389, 260384]);
  assert.deepEqual(player.career, [{ clubId: 1146, club: "AC Boudjima", from: 2025, to: null, matches: 10, goals: 3 }]);
  assert.doesNotMatch(JSON.stringify(player), /1998|OUAGUENOUN|2099|naissance|contrat/i);
  assert.throws(() => parsePlayer("<html>panne</html>"), /illisible/);
});

test("la fiche club est nettoyée sans rien inventer", () => {
  const club = normalizeClub({
    club: { id: 7, name: "Club  Test", address: "-", colors: "jaune", creationDate: "jeudi 18 février 2021", imageUrl: "/clubs-logos/7.png" },
    goalKeepers: [{ id: 1, name: "A B", imageUrl: "/images/default-person.png", jersey: 1, age: 20, position: "Gardien de but", nationality: { name: "Algérie", imageUrl: "/images/flags/dz.svg" } }],
    administrators: [{ name: "C D", role: "Entr. Adjoint(01) Séniors", birthDate: "vendredi 13 février 1959" }],
  });
  assert.deepEqual([club.address, club.founded, club.players[0].photo, club.players[0].country], [null, "2021-02-18", null, "dz"]);
  assert.deepEqual(club.staff, [{ name: "C D", role: "Entraîneur adjoint Séniors" }]);
  assert.doesNotMatch(JSON.stringify(club), /1959/);
  assert.equal(parseLongDate("inconnue"), null);
  assert.equal(staffRole("Entraineur G.B Séniors"), "Entraîneur des gardiens Séniors");
  assert.throws(() => normalizeClub({}), /illisible/);
});

const team = (id, name = `Club ${id}`) => ({ id, name, shortName: `C${id}`, logo: null });
const bundle = {
  season: { id: 6, label: "2026/2027" },
  divisions: [{ id: 1, name: "HONNEUR", category: "Séniors" }, { id: 2, name: "U13", category: "U13" }],
  matches: [
    { id: 5, category: "Séniors", home: team(1146, "AC Boudjima"), away: team(1150), kickoff: iso(5) },
    { id: 6, category: "U13", home: team(674, "JS Kabylie"), away: team(1146, "AC Boudjima"), kickoff: iso(5) },
  ],
  rankings: { 1: { divisionId: 1, rows: [{ clubId: 1146, name: "AC Boudjima" }, { clubId: 999, name: "Retiré", withdrawn: true }] } },
};
const clubRecord = (id, players, hoursAgo = 1, seasonId = 6) => ({
  id, name: "RACING CLUB BETROUNA", staff: [], players: players.map((player) => ({ id: player, name: `J${player}` })), seasonId, fetchedAt: iso(hoursAgo),
});
const sheet = (hoursAgo, seasonId = 6) => ({ minutes: 90, goals: 1, matches: 1, yellow: 0, red: 0, log: [{ matchId: 5, goals: 1, yellow: 0, red: 0 }, { matchId: 6, goals: 4, yellow: 1, red: 0 }], career: [], seasonId, fetchedAt: iso(hoursAgo) });

test("la base territoriale respecte le cahier des charges", () => {
  const clubs = territory.communes.flatMap((commune) => commune.clubs);
  assert.equal(territory.communes.length, 42);
  assert.equal(clubs.length, 80);
  assert.equal(new Set(clubs.map((club) => club.id)).size, 80);
  assert.deepEqual(territory.communes.filter((commune) => commune.clubs.length === 0).map((commune) => commune.name),
    ["Aghribs", "Yakourene", "Ath-Yani", "Abi-Youcef", "Beni-Zmenzer"]);
  const names = clubs.map((club) => club.name).join("|");
  assert.doesNotMatch(names, /Imazighen/i);
  const of = (id) => territory.communes.find((commune) => commune.id === id).clubs.map((club) => club.name);
  assert.deepEqual(of("ouacifs"), ["Jeunesse Sportive Commune Ouacifs", "UF Ouacifs"]);
  assert.deepEqual(of("iflissen"), ["Maritime Club Iflissen"]);
  assert.equal(names.match(/ESMDBK|\bESM\b/g).length, 1);
  assert.equal(names.match(/Club Amazigh Freha/g).length, 1);
});

test("les clubs à lire viennent des compétitions et de la base, sans les clubs hors site", () => {
  const ids = clubIds(bundle, territory);
  assert.ok(ids.includes(674) && ids.includes(1150) && !ids.includes(900001));
  const cache = { clubs: { 1146: clubRecord(1146, []), 1150: clubRecord(1150, [], 30), 674: clubRecord(674, [], 1, 5) }, players: {} };
  assert.deepEqual(clubsToRead([1146, 1150, 674, 9], cache, { now: NOW, seasonId: 6 }), [9, 1150, 674]);
});

test("un joueur est relu après chaque match senior de son club, pas à chaque passage", () => {
  const cache = {
    clubs: { 1146: clubRecord(1146, [1, 2, 3]), 674: clubRecord(674, [4, 5]) },
    players: { 1: sheet(1), 2: sheet(4), 4: sheet(100), 5: sheet(24 * 8) },
  };
  // Match senior il y a 5 h, feuille attendue 3 h après : 2 a été lu trop tôt, 3 jamais.
  // 674 n'a joué qu'en U13 : seule la fiche de plus de 7 jours est relue.
  assert.deepEqual(playersToRead(cache, bundle, { now: NOW, seasonId: 6 }), [3, 5, 2]);
});

test("les fiches publiques suivent le site officiel et signalent ce qui reste à confirmer", () => {
  const cache = { clubs: { 1146: clubRecord(1146, [1, 2]), 792: clubRecord(792, [4]) }, players: { 1: sheet(1), 4: sheet(1) } };
  const history = { 5: { label: "2025/2026", divisions: [{ name: "HONNEUR A", category: "Séniors", rows: [{ clubId: 1146, position: 1, points: 40 }, { clubId: 3, position: 2 }] }] } };
  const { clubs, players, details } = buildClubFiles({ bundle, territory, cache, history });
  const club = (id) => clubs.clubs.find((entry) => entry.id === id);

  assert.equal(clubs.communes.length, 42);
  assert.equal(club(999), undefined);
  assert.deepEqual([club(1146).categories, club(1146).toConfirm, club(1146).commune], [["Séniors", "U13"], [], "boudjima"]);
  assert.deepEqual([club(674).categories, club(674).toConfirm], [["U13"], ["U15", "U11"]]);
  assert.deepEqual(club(900001).categories, []);
  assert.deepEqual(club(1146).history, [{ season: "2025/2026", division: "HONNEUR A", category: "Séniors", teams: 2, position: 1, points: 40 }]);

  const stats = (id) => players.players.find((player) => player.id === id).stats;
  assert.deepEqual(stats(1), { matches: 1, minutes: 90, goals: 1, yellow: 0, red: 0 });
  assert.equal(stats(2), null, "fiche pas encore lue");
  assert.equal(stats(4), null, "équipe senior absente de la Ligue");
  assert.deepEqual(details[792].players[4].log, []);
  assert.equal(details[1146].players[1].log.length, 2);
});

test("la JS Kabylie garde U15, U13 et U11 : son effectif senior ne revient jamais", () => {
  const staff = [{ name: "A", role: "Entraîneur adjoint Séniors" }, { name: "B", role: "Entraîneur U15" }];
  // Ce que le site officiel renvoie à chaque nouvelle lecture : l'effectif professionnel.
  const cache = {
    clubs: { 674: { ...clubRecord(674, [4, 5]), staff }, 792: { ...clubRecord(792, [7]), staff } },
    players: { 4: sheet(1), 5: sheet(1), 7: sheet(1) },
  };
  const { clubs, players, details } = buildClubFiles({ bundle, territory, cache, history: {} });
  const club = (id) => clubs.clubs.find((entry) => entry.id === id);

  assert.deepEqual([club(674).passport, club(674).players, club(674).staff], [["U15", "U13", "U11"], 0, [staff[1]]]);
  assert.equal(details[674], undefined);
  assert.deepEqual(players.players.map((player) => [player.id, player.clubId]), [[7, 792]], "les autres clubs ne changent pas");
  assert.deepEqual([club(792).passport, club(792).players, club(792).staff], [undefined, 1, staff]);
});

test("les noms de clubs ont une seule présentation", () => {
  assert.equal(properName("RACING CLUB BETROUNA"), "Racing Club Betrouna");
  assert.equal(properName("jeunesse sportive Tadart Azazga"), "Jeunesse Sportive Tadart Azazga");
  assert.equal(properName("Etoile sportive Ath Mendes"), "Étoile Sportive Ath Mendes");
  assert.equal(properName("Jeunesse Sportive de Kabylie"), "Jeunesse Sportive de Kabylie");
  assert.equal(properName("AZ Sport Ain-Zaouia"), "AZ Sport Ain-Zaouia");
});

test("le fichier de suivi des fiches se relit à l'identique", async () => {
  const file = path.join(await fs.mkdtemp(path.join(os.tmpdir(), "lfwto-")), "clubs.json");
  assert.deepEqual(await readClubCache(file), emptyCache());
  const cache = { clubs: { 9: clubRecord(9, [1]), 10: clubRecord(10, []) }, players: { 1: sheet(1) } };
  await writeClubCache(file, cache);
  assert.deepEqual(await readClubCache(file), cache);
  assert.equal((await fs.readFile(file, "utf8")).split("\n").length, 7);
});

test("les saisons passées sont archivées une seule fois", async () => {
  const file = path.join(await fs.mkdtemp(path.join(os.tmpdir(), "lfwto-")), "history.json");
  let calls = 0;
  const divisions = async (id) => {
    calls += 1;
    if (id < 5) throw new Error("Structure des competitions vide");
    return [{ id: 1, name: "U16 -  Groupe 01" }];
  };
  const ranking = async () => ({ rankings: [{ id: 3, name: "A", points: 9, matches_played: 3 }, { id: 4, name: "B", matches_played: 0 }] });
  const history = await updateHistory(file, bundle.season, { divisions, ranking });
  assert.deepEqual([history[5].label, history[5].divisions[0].category, history[5].divisions[0].rows.length], ["2025/2026", "U16", 1]);
  assert.deepEqual(history[4].divisions, []);
  await updateHistory(file, bundle.season, { divisions, ranking });
  assert.equal(calls, 5);
  assert.equal(seasonLabel("2026/2027", 2), "2024/2025");

  const other = `${file}.panne`;
  await assert.rejects(updateHistory(other, bundle.season, { divisions, ranking: async () => { throw new Error("panne"); } }));
  await assert.rejects(fs.access(other));
});
