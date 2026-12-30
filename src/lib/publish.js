import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

import { fetchJson } from "./http.js";

/** Adresse publique des fichiers lus par l'application. */
export const PUBLISHED_URL = "https://servicemedialfwto-hash.github.io/lfwto-data/data";

const sha256 = (value) => createHash("sha256").update(value).digest("hex");

/** Le CDN garde une copie quelques minutes : l'adresse unique force la version réellement publiée. */
const fresh = (file) => `${PUBLISHED_URL}/${file}?t=${Date.now()}`;

/**
 * Dernier bundle connu : la copie locale ou celle en ligne, la plus récente des deux.
 * C'est elle qui protège l'application quand le site officiel ne répond pas.
 */
export async function readPreviousBundle(file, { load = fetchJson } = {}) {
  const candidates = await Promise.all([
    fs.readFile(file, "utf8").then(JSON.parse).catch(() => null),
    load(fresh("bundle.json"), { timeout: 30_000, tries: 2 }).catch(() => null),
  ]);

  return (
    candidates
      .filter((bundle) => bundle?.season?.id && bundle.divisions?.length > 0)
      .sort((left, right) => String(right.generatedAt).localeCompare(String(left.generatedAt)))[0] ?? null
  );
}

export async function readPublishedMeta({ load = fetchJson } = {}) {
  return load(fresh("meta.json"), { timeout: 20_000, tries: 2 }).catch(() => null);
}

/** Empreinte du contenu seul : deux collectes identiques donnent la même valeur. */
export function contentHash(bundle) {
  const { generatedAt, ...content } = bundle;
  return sha256(JSON.stringify(content));
}

export async function fileHash(file) {
  return sha256(await fs.readFile(file));
}

/**
 * Empreinte de tout ce qui est publié. Les fichiers qui portent une date de génération sont
 * représentés par leur contenu utile, sinon chaque passage semblerait apporter du nouveau.
 */
export async function siteHash(directory, bundleHash) {
  const entries = await fs.readdir(directory, { recursive: true, withFileTypes: true });
  const lines = [`bundle.json ${bundleHash}`];

  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const file = path.join(entry.parentPath, entry.name);
    const name = path.relative(directory, file).replaceAll("\\", "/");
    if (name === "bundle.json" || name === "meta.json" || name.endsWith("/manifest.json")) continue;
    lines.push(`${name} ${sha256(await fs.readFile(file))}`);
  }

  return sha256(lines.sort().join("\n"));
}
