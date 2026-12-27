import fs from "node:fs/promises";
import path from "node:path";

/**
 * Recopie ce que LFWTO ADMIN a publié. Le dossier des PDF est reconstruit à chaque fois :
 * un document retiré par ADMIN disparaît aussi du site.
 */
export async function copyAdminContent(contentDir, outputDir) {
  await fs.mkdir(outputDir, { recursive: true });

  const files = (await fs.readdir(contentDir).catch(() => [])).filter((name) => name.endsWith(".json"));
  for (const file of files) {
    const content = JSON.parse(await fs.readFile(path.join(contentDir, file), "utf8"));
    const clean = file === "match-of-week.json" ? normalizeMatchOfWeek(content) : content;
    await fs.writeFile(path.join(outputDir, file), JSON.stringify(clean));
  }

  await fs.rm(path.join(outputDir, "docs"), { recursive: true, force: true });
  await fs.cp(path.join(contentDir, "docs"), path.join(outputDir, "docs"), { recursive: true }).catch(() => {});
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
