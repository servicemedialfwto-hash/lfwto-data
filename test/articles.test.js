import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";

import { DETAIL_FORMAT, articleBlocks, fetchArticleList, needsDetail } from "../src/lib/articles.js";
import { stripTags } from "../src/lib/html.js";
import { readTable } from "../src/lib/tables.js";

const { blocks } = articleBlocks(fs.readFileSync(new URL("./fixtures/tableaux.html", import.meta.url), "utf8"));
const show = ({ rows }) =>
  rows.map(({ header, cells }) =>
    `${header ? "# " : ""}${cells.map(({ text, cols, rows: height }) => text + (cols ? `[c${cols}]` : "") + (height ? `[r${height}]` : "")).join(" | ")}`);
const tableAfter = (label) => blocks[blocks.findIndex((block) => block.text === label) + 1];

test("le programme de l'Honneur est un tableau lisible, sans les colonnes d'arbitres encore vides", () => {
  assert.deepEqual(show(tableAfter("Avant 1266-1")).slice(0, 3), [
    "# التاريخ | الملعب | المقابلة[c2] | التوقيت",
    "01/01/2027 | أوكيل رمضان | JSB | MCI | 10:00",
    "02/01/2027 | أوكيل رمضان | CSIh | JTO | 15:00",
  ]);
  assert.match(show(tableAfter("Avant 1266-1")).at(-1), /معفى\[c2\] \| OTR\[c3\]$/);
});

test("les cellules fusionnées sur plusieurs lignes gardent leur place", () => {
  assert.deepEqual(show(tableAfter("Avant 1266-2")).slice(1, 5), [
    "01/01/2027[r3] | فريحة[r3] | JSTT[r3] | USDS[r3] | U20 | 10:00",
    "U17 | 12:00",
    "U15 | 14:00",
    "02/01/2027[r3] | بوكرسي[r3] | OCA[r3] | CAF[r3] | U20 | 10:00",
  ]);
});

test("aucun texte du site ne disparaît d'un tableau partiellement rempli", () => {
  const rows = show(tableAfter("Avant 1264-2"));
  assert.match(rows.at(-1), /Déprogrammée/);
  assert.match(rows[0], /Responsable : Fennecs/);

  const spread = "<table><tr><td>A</td><td>B</td><td>Arbitre</td><td>Arbitre 2</td></tr><tr><td>1</td><td>2</td><td colspan=2>Reporté</td></tr></table>";
  assert.deepEqual(show(readTable(spread)), ["# A | B | Arbitre", "1 | 2 | Reporté"]);
});

test("les titres de journée sont distingués et les lignes vides retirées", () => {
  const rows = show(tableAfter("Avant 1260-1"));
  assert.equal(rows.filter((row) => row.startsWith("# ")).length, 5);
  assert.match(rows[1], /^# الملعب/);
  assert.ok(!rows.some((row) => /^(# )?(\[c\d\])?$/.test(row)));
});

test("un tableau de mise en page reste du texte, et les anciennes versions gardent une ligne par match", () => {
  assert.equal(tableAfter("Avant 1255-1").type, "paragraph");
  const lines = tableAfter("Avant 1266-2").text.split("\n");
  assert.equal(lines[2], "01/01/2027 · فريحة · JSTT · USDS · U17 · 12:00");
  assert.equal(blocks.at(-1).text, "Après");
});

test("le texte est rendu comme sur le site", () => {
  assert.equal(stripTags("<p><span>1</span><span>5 :0</span>0&nbsp;</p>"), "15 :00");
  assert.equal(stripTags("Date<br> et\n   lieu"), "Date\net lieu");
  assert.equal(stripTags("<p>&nbsp;</p>"), "");
  assert.equal(stripTags("<div>un</div><div>deux</div>"), "un deux");
  assert.equal(stripTags("arbitres (\u0650Coupe) \u0645\u064f\u0628"), "arbitres (Coupe) \u0645\u064f\u0628");
});

test("une fiche gardée est relue quand sa lecture a changé", () => {
  const now = Date.parse("2026-12-27T12:00:00Z");
  assert.equal(needsDetail({ id: 1 }, undefined, { now }), true);
  assert.equal(needsDetail({ id: 1 }, { blocks: [], fetchedAt: "2026-12-27T11:00:00Z" }, { now }), true);
  assert.equal(needsDetail({ id: 1 }, { format: DETAIL_FORMAT, fetchedAt: "2026-12-01T00:00:00Z" }, { now, recent: false }), false);
  assert.equal(needsDetail({ id: 1 }, { format: DETAIL_FORMAT, fetchedAt: "2026-12-27T01:00:00Z" }, { now, recent: true }), true);
});

test("pour un même jour, l'ordre du site officiel est gardé d'une collecte à l'autre", async () => {
  const card = ([id, date]) => `<div class="card news-card"><a href="/fr/article/${id}"><h5 class="card-title">N${id}</h5></a><span>${date}</span></div>`;
  const first = [[1266, "2026-12-27"], [1264, "2026-12-24"], [1265, "2026-12-24"], [1257, "2026-12-13"]];
  const second = [[1255, "2026-12-13"], [1256, "2026-12-13"], [1254, "2026-12-10"]];
  const load = async (page) => (page === 1 ? first.map(card).join("") + '<a href="?page=2&">2</a>' : second.map(card).join(""));
  const expected = [1266, 1264, 1265, 1257, 1255, 1256, 1254];

  const all = await fetchArticleList({ load });
  assert.deepEqual(all.map(({ id }) => id), expected);

  // La collecte légère ne relit que la première page : le reste garde sa place.
  const again = await fetchArticleList({ previous: all, onlyLatest: true, load });
  assert.deepEqual(again.map(({ id }) => id), expected);
});
