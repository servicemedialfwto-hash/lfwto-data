import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import { syncInteractions } from "../src/lib/interactions.js";
import { copyAdminContent, isoDate, isoTime, normalizeMatchOfWeek, seasonOf } from "../src/lib/admin-content.js";
import { DETAIL_FORMAT, fetchArticleList, mergeArticles, needsDetail, parseArticleList } from "../src/lib/articles.js";
import { fetchText } from "../src/lib/http.js";
import { contentHash, readPreviousBundle, siteHash } from "../src/lib/publish.js";

async function folder(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "lfwto-data-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  return directory;
}

test("deux collectes identiques ont la même empreinte", async (t) => {
  const site = await folder(t);
  assert.equal(contentHash({ generatedAt: "a", matches: [1] }), contentHash({ generatedAt: "b", matches: [1] }));
  assert.notEqual(contentHash({ matches: [1] }), contentHash({ matches: [2] }));

  await fs.mkdir(path.join(site, "docs"));
  await fs.writeFile(path.join(site, "docs", "a.pdf"), "un");
  const before = await siteHash(site, "x");
  await fs.writeFile(path.join(site, "meta.json"), "date différente");
  assert.equal(await siteHash(site, "x"), before);
  await fs.writeFile(path.join(site, "docs", "a.pdf"), "deux");
  assert.notEqual(await siteHash(site, "x"), before);
});

test("la version la plus récente protège les données, locale ou en ligne", async (t) => {
  const file = path.join(await folder(t), "bundle.json");
  const version = (generatedAt) => ({ generatedAt, season: { id: 6 }, divisions: [{ id: 1 }], matches: [{ id: 1 }] });
  const online = version("2026-12-27T10:00:00Z");

  assert.deepEqual(await readPreviousBundle(file, { load: async () => online }), online);
  await fs.writeFile(file, JSON.stringify(version("2026-12-27T11:00:00Z")));
  assert.equal((await readPreviousBundle(file, { load: async () => online })).generatedAt, "2026-12-27T11:00:00Z");
  assert.equal((await readPreviousBundle(file, { load: async () => Promise.reject(new Error("hors ligne")) })).generatedAt, "2026-12-27T11:00:00Z");
});

test("un PDF retiré par ADMIN disparaît du site", async (t) => {
  const root = await folder(t);
  const [content, output] = [path.join(root, "content"), path.join(root, "output")];
  await fs.mkdir(path.join(content, "docs", "dtw"), { recursive: true });
  await fs.mkdir(path.join(output, "docs", "dtw"), { recursive: true });
  await fs.mkdir(path.join(content, "images"), { recursive: true });
  const dated = (publishedAt, more = {}) => ({ id: publishedAt, publishedAt, ...more });
  await fs.writeFile(path.join(content, "documents.json"), JSON.stringify({ documents: [dated("2026-12-28T14:11:45Z"), dated("2026-07-31T10:00:00Z"), dated("2026-12-28", { season: "2027/2028" })] }));
  await fs.writeFile(path.join(content, "match-of-week.json"), JSON.stringify({ matches: [{ id: "m", home: "A", away: "B", youtube: "x" }] }));
  await fs.writeFile(path.join(output, "match-of-week.json"), JSON.stringify({ matches: [{ id: "m", broadcast: { state: "live" } }] }));
  await fs.writeFile(path.join(content, "images", "photo.jpg"), "jpg");
  await fs.writeFile(path.join(content, "docs", "dtw", "nouveau.pdf"), "%PDF-");
  await fs.writeFile(path.join(output, "docs", "dtw", "retire.pdf"), "%PDF-");

  const broadcasts = async (matches, { previous }) => matches.map((match) => ({ ...match, broadcast: { state: `apres ${previous[0].broadcast.state}` } }));
  await copyAdminContent(content, output, { broadcasts });
  assert.deepEqual(await fs.readdir(path.join(output, "docs", "dtw")), ["nouveau.pdf"]);
  assert.deepEqual(await fs.readdir(path.join(output, "images")), ["photo.jpg"]);
  const written = async (name) => JSON.parse(await fs.readFile(path.join(output, name), "utf8"));
  // Les commissions ne montrent que la saison active : chaque document porte la sienne.
  assert.deepEqual((await written("documents.json")).documents.map((document) => document.season), ["2026/2027", "2025/2026", "2027/2028"]);
  assert.deepEqual([seasonOf("2027-05-02"), seasonOf("2027-08-01"), seasonOf(null)], ["2026/2027", "2027/2028", null]);
  assert.equal((await written("match-of-week.json")).matches[0].broadcast.state, "apres live");
});

test("les dates saisies à la française sont comprises, les impossibles écartées", () => {
  assert.deepEqual(["16-12-2026", "16/12/2026", "2026-12-16"].map(isoDate), Array(3).fill("2026-12-16"));
  assert.deepEqual(["33_12_2038", "31/02/2026", "", null, "bientôt"].map(isoDate), Array(5).fill(null));
  assert.deepEqual(["17h30", "17:30", "9h", "24h00", "x"].map(isoTime), ["17:30", "17:30", "09:00", null, null]);
});

test("un match de la semaine incomplet ou retiré n'est pas publié", () => {
  const matches = [{ home: " JSK ", away: "MCA", date: "33_12_2038", time: "23h59", stadium: "" }, { home: "Seul" }];
  const [match, ...others] = normalizeMatchOfWeek({ published: true, matches }).matches;
  assert.equal(others.length, 0);
  assert.deepEqual([match.home, match.date, match.time, match.stadium], ["JSK", null, "23:59", null]);
  assert.deepEqual(normalizeMatchOfWeek({ published: false, matches }).matches, []);
});

test("la première page d'actualités complète la liste déjà connue", () => {
  const known = [{ id: 1, title: "Ancien", date: "2026-12-01", image: "a.png" }, { id: 2, title: "Avant correction", date: "2026-12-02", image: "b.png" }];
  const latest = [{ id: 3, title: "Nouveau", date: "2026-12-03", image: null }, { id: 2, title: "Corrigé", date: "2026-12-02", image: null }];
  const merged = mergeArticles([...known, ...latest]);
  assert.deepEqual(merged.map(({ id, title, image }) => [id, title, image]), [[3, "Nouveau", null], [2, "Corrigé", "b.png"], [1, "Ancien", "a.png"]]);
});

test("la lecture des actualités s'arrête à la première page déjà connue", async () => {
  const card = (id, date) => `<div class="card news-card"><a href="/fr/article/${id}"></a><h5 class="card-title">Titre ${id}</h5><span>${date}</span></div>`;
  const pages = {
    1: card(9, "2026-12-24") + card(8, "2026-12-20") + '<a href="?page=2">2</a>',
    2: card(7, "2026-12-18") + card(6, "2026-12-15") + '<a href="?page=3">3</a>',
    3: card(5, "2026-12-10") + '<a href="?page=4">4</a>',
  };
  const read = [];
  const load = async (page) => (read.push(page), pages[page]);
  const previous = [10, 7, 6, 5, 4].map((id) => ({ id, title: `Titre ${id}`, date: { 10: "2026-12-22", 7: "2026-12-18", 6: "2026-12-15", 5: "2026-12-10", 4: "2026-12-01" }[id] }));

  const list = await fetchArticleList({ previous, load });
  assert.deepEqual(read, [1, 2]);
  assert.deepEqual(list.map((article) => article.id), [9, 8, 7, 6, 5, 4], "l'article 10 a été retiré du site");

  read.length = 0;
  await fetchArticleList({ previous, load, onlyLatest: true });
  assert.deepEqual(read, [1]);
});

test("une fiche récente est relue après 6 heures, une ancienne jamais", () => {
  const now = Date.parse("2026-12-27T12:00:00Z");
  const cached = { format: DETAIL_FORMAT, blocks: [], fetchedAt: "2026-12-27T05:00:00Z" };
  assert.equal(needsDetail({ id: 1 }, undefined, { now, recent: false }), true);
  assert.equal(needsDetail({ id: 1 }, cached, { now, recent: true }), true);
  assert.equal(needsDetail({ id: 1 }, cached, { now, recent: false }), false);
  assert.equal(needsDetail({ id: 1 }, { ...cached, fetchedAt: "2026-12-27T11:00:00Z" }, { now, recent: true }), false);
});

test("la liste d'actualités du site est lue avec photo et date", () => {
  const html = `<div class="card news-card"><a href="/fr/article/1264"><img class="card-img-top" src="/uploads/a.png">
    <h5 class="card-title">Programmation &quot;U13&quot; 9&egrave;me J.</h5><span>2026-12-24</span></a></div>`;
  const [article] = parseArticleList(html);
  assert.deepEqual(
    [article.id, article.title, article.date, article.image],
    [1264, 'Programmation "U13" 9ème J.', "2026-12-24", "https://www.lfwto.dz/uploads/a.png"],
  );
});

test("un site injoignable est vite abandonné au lieu d'être harcelé", async (t) => {
  let hits = 0;
  const server = http.createServer((_, response) => {
    hits += 1;
    response.writeHead(500).end();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());

  const url = `http://127.0.0.1:${server.address().port}/`;
  for (let index = 0; index < 20; index += 1) await assert.rejects(fetchText(url, { tries: 1 }));
  assert.equal(hits, 4);
});

test("les votes sont recopiés, et une panne du serveur garde la copie précédente", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "lfwto-"));
  const saved = () => fs.readFile(path.join(directory, "interactions.json"), "utf8").then(JSON.parse);
  const content = { polls: [{ id: "vote-1" }], likes: { "article:1": 3 } };
  await syncInteractions(directory, { load: async () => ({ ...content, secret: "non recopié" }) });
  assert.deepEqual(await saved(), content);

  for (const load of [async () => { throw new Error("panne"); }, async () => ({ error: "maintenance" })]) {
    await assert.rejects(syncInteractions(directory, { load }));
    assert.deepEqual(await saved(), content);
  }
});
