import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import sharp from "sharp";

import { openImages } from "../src/lib/images.js";

const LOGO = "https://www.lfwto.dz/clubs-logos/1146.png";
const PHOTO = "https://www.lfwto.dz/uploads/photo.jpg";
const bundle = {
  matches: [{ home: { name: "A", logo: LOGO }, sourceUrl: LOGO }],
  articles: [{ title: "Titre", image: PHOTO, url: PHOTO, images: [PHOTO, null] }],
};
const setup = async () => {
  const outputDir = await fs.mkdtemp(path.join(os.tmpdir(), "lfwto-"));
  return { outputDir, manifestPath: path.join(outputDir, "images.json"), baseUrl: "https://exemple.test/data" };
};
const noise = (width, height) => sharp({ create: { width, height, channels: 3, background: "#1F8F4E" } });

test("les images officielles sont remplacées par des copies légères, sans toucher aux liens", async () => {
  const options = await setup();
  const images = await openImages(options);
  assert.deepEqual(images.apply(bundle), bundle, "sans copie, l'adresse d'origine reste");

  const original = await noise(2000, 1000).jpeg().toBuffer();
  const result = await images.mirror(bundle, { budgetMs: 10_000, download: async () => original });
  assert.deepEqual(result, { created: 2, missing: 0 });

  const light = images.apply(bundle);
  assert.match(light.articles[0].image, /^https:\/\/exemple\.test\/data\/img\/[0-9a-f]{16}-960\.webp$/);
  assert.equal(light.articles[0].images[0], light.articles[0].image);
  assert.equal(light.articles[0].images[1], null);
  assert.equal(light.articles[0].url, PHOTO);
  assert.equal(light.matches[0].sourceUrl, LOGO);
  const { width, format } = await sharp(path.join(options.outputDir, "img", path.basename(light.articles[0].image))).metadata();
  assert.deepEqual([width, format], [960, "webp"]);

  // Une collecte suivante repart des adresses d'origine et ne refait rien.
  const next = await openImages(options);
  assert.deepEqual(next.restore(light), bundle);
  assert.deepEqual(await next.mirror(bundle, { budgetMs: 10_000, download: assert.fail }), { created: 0, missing: 0 });
});

test("une image en panne garde son adresse, et une copie perdue est refaite", async () => {
  const options = await setup();
  const images = await openImages(options);
  const small = await noise(100, 80).png().toBuffer();
  const download = async (url) => {
    if (url === LOGO) throw new Error("panne");
    return small;
  };
  assert.deepEqual(await images.mirror(bundle, { budgetMs: 10_000, download }), { created: 1, missing: 1 });
  const light = images.apply(bundle);
  assert.equal(light.matches[0].home.logo, LOGO);
  const copy = path.join(options.outputDir, "img", path.basename(light.articles[0].image));
  assert.equal((await sharp(await fs.readFile(copy)).metadata()).width, 100, "jamais agrandie");

  await fs.rm(copy);
  const next = await openImages(options);
  const restored = next.restore(light);
  assert.equal(next.apply(restored).articles[0].image, PHOTO);
  assert.equal((await next.mirror(restored, { budgetMs: 10_000, download: async () => small })).created, 2);
});
