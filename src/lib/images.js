import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

import { fetchBuffer, mapLimit } from "./http.js";
import { PUBLISHED_URL } from "./publish.js";

/** Largeur utile sur un téléphone, selon l'usage de l'image. */
const WIDTHS = { logo: 160, photo: 240, image: 960, images: 960 };
const FOLDER = "img";

/**
 * Copies légères (WebP) des images du site officiel, servies avec les données.
 *
 * Tout le collecteur travaille avec les adresses d'origine ; elles ne sont remplacées qu'à la fin,
 * et seulement quand la copie existe. Une image absente ou illisible garde son adresse d'origine.
 */
export async function openImages({ outputDir, manifestPath, baseUrl = PUBLISHED_URL }) {
  const directory = path.join(outputDir, FOLDER);
  const sources = await fs.readFile(manifestPath, "utf8").then(JSON.parse).catch(() => ({}));
  const available = new Set(await fs.readdir(directory).catch(() => []));
  const prefix = `${baseUrl}/${FOLDER}/`;

  const nameOf = (url, width) => `${createHash("sha256").update(url).digest("hex").slice(0, 16)}-${width}.webp`;

  return {
    /** Retrouve les adresses d'origine dans une version déjà publiée. */
    restore: (value) =>
      mapImages(value, (url) => (url.startsWith(prefix) ? (sources[url.slice(prefix.length)] ?? null) : url)),

    /** Remplace chaque image par sa copie, quand elle existe. */
    apply: (value) =>
      mapImages(value, (url, width) => {
        const name = nameOf(url, width);
        return available.has(name) ? prefix + name : url;
      }),

    /** Crée les copies manquantes, sans dépasser le temps prévu : la suite attend la collecte suivante. */
    async mirror(values, { budgetMs, convert = toWebp, download = fetchBuffer, parallel = 4 }) {
      const wanted = new Map();
      mapImages(values, (url, width) => {
        const name = nameOf(url, width);
        if (/^https?:/.test(url) && !available.has(name)) wanted.set(name, { url, width });
        return url;
      });

      const deadline = Date.now() + budgetMs;
      await fs.mkdir(directory, { recursive: true });
      let created = 0;

      await mapLimit([...wanted], parallel, async ([name, { url, width }]) => {
        if (Date.now() > deadline) return;
        try {
          const original = await download(url, { timeout: 40_000, tries: 1 });
          await fs.writeFile(path.join(directory, name), await convert(original, width));
          available.add(name);
          sources[name] = url;
          created += 1;
        } catch (error) {
          console.warn(`Image ignoree: ${error.message}`);
        }
      });

      if (created > 0) {
        const sorted = Object.fromEntries(Object.entries(sources).sort(([left], [right]) => (left < right ? -1 : 1)));
        await fs.writeFile(manifestPath, `${JSON.stringify(sorted, null, 1)}\n`);
      }
      return { created, missing: wanted.size - created };
    },
  };
}

/** Copie `value` en transformant chaque champ image : logo, photo, image et liste `images`. */
function mapImages(value, change, width = null) {
  if (typeof value === "string") return width ? change(value, width) : value;
  if (Array.isArray(value)) return value.map((entry) => mapImages(entry, change, typeof entry === "string" ? width : null));
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [key, mapImages(entry, change, WIDTHS[key] ?? null)]),
  );
}

async function toWebp(buffer, width) {
  const { default: sharp } = await import("sharp");
  // rotate() applique l'orientation enregistrée par l'appareil photo.
  return sharp(buffer).rotate().resize({ width, withoutEnlargement: true }).webp({ quality: 78 }).toBuffer();
}
