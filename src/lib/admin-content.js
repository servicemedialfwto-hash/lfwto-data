import fs from "node:fs/promises";
import path from "node:path";

import { withBroadcasts } from "./broadcasts.js";

/** PDF et photos publiés par ADMIN. */
const FOLDERS = ["docs", "images"];

/**
 * Recopie ce que LFWTO ADMIN a publié. Les dossiers de fichiers sont reconstruits à chaque fois :
 * un document retiré par ADMIN disparaît aussi du site.
 */
export async function copyAdminContent(contentDir, outputDir, { broadcasts = withBroadcasts } = {}) {
  await fs.mkdir(outputDir, { recursive: true });
  const shown = await fs.readFile(path.join(outputDir, "match-of-week.json"), "utf8").then(JSON.parse).catch(() => null);

  const files = (await fs.readdir(contentDir).catch(() => [])).filter((name) => name.endsWith(".json"));
  for (const file of files) {
    const content = JSON.parse(await fs.readFile(path.join(contentDir, file), "utf8"));
    const clean = CLEANERS[file]?.(content) ?? content;
    if (file === "match-of-week.json") clean.matches = await broadcasts(clean.matches, { previous: shown?.matches ?? [] });
    await fs.writeFile(path.join(outputDir, file), JSON.stringify(clean));
  }

  for (const folder of FOLDERS) {
    await fs.rm(path.join(outputDir, folder), { recursive: true, force: true });
    await fs.cp(path.join(contentDir, folder), path.join(outputDir, folder), { recursive: true }).catch(() => {});
  }
}

const CLEANERS = { "match-of-week.json": normalizeMatchOfWeek, "documents.json": withSeasons };

/** Les commissions ne montrent que la saison active : un document plus ancien reçoit la saison de sa date. */
function withSeasons(feed) {
  return {
    ...feed,
    documents: (feed.documents ?? []).map((document) => ({ ...document, season: document.season ?? seasonOf(document.publishedAt) })),
  };
}

/** Une saison va d'août à juillet : décembre 2026 et mai 2027 sont dans « 2026/2027 ». */
export function seasonOf(date) {
  const [, year, month] = String(date ?? "").match(/^(\d{4})-(\d{2})/) ?? [];
  if (!year) return null;
  const start = Number(year) - (Number(month) >= 8 ? 0 : 1);
  return `${start}/${start + 1}`;
}

/**
 * ADMIN 1.0.1 laisse saisir la date et l'heure librement (« 16-12-2026 », « 17h30 »).
 * On comprend les écritures courantes ; une date impossible n'est jamais montrée au public.
 */
export function normalizeMatchOfWeek(feed) {
  const matches = (feed.published === false ? [] : (feed.matches ?? []))
    .map((match) => ({
      ...match,
      home: String(match.home ?? "").trim(),
      away: String(match.away ?? "").trim(),
      category: String(match.category ?? "").trim(),
      date: isoDate(match.date),
      time: isoTime(match.time),
      stadium: String(match.stadium ?? "").trim() || null,
    }))
    .filter((match) => match.home && match.away);

  return { ...feed, matches };
}

export function isoDate(value) {
  const text = String(value ?? "").trim();
  const iso = text.match(/^(\d{4})\D(\d{1,2})\D(\d{1,2})$/);
  const french = text.match(/^(\d{1,2})\D(\d{1,2})\D(\d{4})$/);
  if (!iso && !french) return null;

  const [year, month, day] = (iso ? iso.slice(1) : french.slice(1).reverse()).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  const exists = date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  return exists ? date.toISOString().slice(0, 10) : null;
}

export function isoTime(value) {
  const match = String(value ?? "").trim().match(/^(\d{1,2})\s*[h:]\s*(\d{2})?$/i);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2] ?? 0);
  if (hours > 23 || minutes > 59) return null;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}
