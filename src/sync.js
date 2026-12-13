import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { fetchArticleDetail, fetchArticleList } from "./lib/articles.js";
import { syncGoogleDocs } from "./lib/google-docs.js";
import { mapLimit } from "./lib/http.js";
import { sendNotifications } from "./lib/notifications.js";
import { fetchOfficialDocuments } from "./lib/official-documents.js";
import { fetchDesignations } from "./lib/referees.js";
import { discoverSeason, fetchDivisions, fetchMatches, fetchRanking } from "./lib/site.js";
import { fetchYoutube } from "./lib/youtube.js";
import {
  buildRounds,
  categoryOf,
  groupNumberOf,
  normalizeMatch,
  normalizeRanking,
} from "./lib/normalize.js";
import { validateBundle } from "./lib/validate.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUTPUT_DIR = path.join(ROOT, "public", "data");
const BUNDLE_PATH = path.join(OUTPUT_DIR, "bundle.json");
const META_PATH = path.join(OUTPUT_DIR, "meta.json");
const CACHE_DIR = path.join(ROOT, "cache");
const ARTICLE_CACHE_PATH = path.join(CACHE_DIR, "articles.json");
const ARTICLES_DIR = path.join(ROOT, "public", "data", "articles");
const CONTENT_DIR = path.join(ROOT, "content");

async function copyAdminContent() {
  const destination = path.join(ROOT, "public", "data");
  await fs.mkdir(destination, { recursive: true });

  for (const file of ["documents.json", "match-of-week.json"]) {
    try {
      await fs.copyFile(path.join(CONTENT_DIR, file), path.join(destination, file));
    } catch {
      // fichier absent
    }
  }

  try {
    await fs.cp(path.join(CONTENT_DIR, "docs"), path.join(destination, "docs"), {
      recursive: true,
    });
  } catch {
    // dossier absent
  }
}

async function readPreviousBundle() {
  try {
    return JSON.parse(await fs.readFile(BUNDLE_PATH, "utf8"));
  } catch {
    return null;
  }
}

async function readArticleCache() {
  try {
    return JSON.parse(await fs.readFile(ARTICLE_CACHE_PATH, "utf8"));
  } catch {
    return {};
  }
}

async function main() {
  const startedAt = Date.now();
  const previous = await readPreviousBundle();

  console.log("Recuperation de la saison...");
  let season;
  try {
    season = await discoverSeason();
  } catch (error) {
    if (!previous?.season?.id) throw error;
    console.warn(`Saison indisponible, conservation de ${previous.season.label}: ${error.message}`);
    season = previous.season;
  }

  console.log(`Saison ${season.label}. Recuperation des competitions...`);
  let groups;
  try {
    groups = await fetchDivisions(season.id);
  } catch (error) {
    if (!previous?.divisions?.length) throw error;
    console.warn(`Divisions indisponibles, conservation de la structure precedente: ${error.message}`);
    groups = previous.divisions.map((division) => ({ id: division.id, name: division.name }));
  }

  const divisions = groups.map((group) => ({
    id: group.id,
    name: group.name,
    category: categoryOf(group.name),
    groupNumber: groupNumberOf(group.name),
  }));

  console.log(`Saison ${season.label} (${season.id}) — ${divisions.length} divisions`);

  const collected = await mapLimit(divisions, 4, async (division) => {
    try {
      const [matches, ranking] = await Promise.all([
        fetchMatches(season.id, division.id),
        fetchRanking(season.id, division.id),
      ]);

      return {
        division,
        matches: matches.map((match) => normalizeMatch(match, division)),
        ranking: normalizeRanking(ranking, division),
        error: null,
        stale: false,
      };
    } catch (error) {
      const fallbackMatches = previous?.matches?.filter((match) => match.divisionId === division.id) ?? [];
      const fallbackRanking = previous?.rankings?.[division.id] ?? null;
      const hasFallback = fallbackMatches.length > 0 || fallbackRanking !== null;

      console.error(
        `[${division.name}] ${error.message}${hasFallback ? " — conservation des donnees precedentes" : ""}`,
      );

      return {
        division,
        matches: fallbackMatches,
        ranking: fallbackRanking,
        error: error.message,
        stale: hasFallback,
      };
    }
  });

  for (const entry of collected) {
    entry.division.rounds = buildRounds(entry.matches, entry.ranking?.rounds ?? []);
  }

  const failedDivisions = collected.filter((entry) => entry.error);
  const matches = collected.flatMap((entry) => entry.matches);
  const rankings = Object.fromEntries(
    collected
      .filter((entry) => entry.ranking)
      .map((entry) => [entry.division.id, entry.ranking]),
  );

  let youtube = previous?.youtube ?? null;
  try {
    youtube = await fetchYoutube();
    console.log(
      `YouTube: ${youtube.videos.length} videos` +
        (youtube.live ? ` — direct en cours: ${youtube.live.title}` : ""),
    );
  } catch (error) {
    console.warn(`YouTube indisponible: ${error.message}`);
  }

  let articles = previous?.articles ?? [];
  let articleCache = await readArticleCache();

  try {
    const list = await fetchArticleList();
    const missing = list.filter((article) => {
      const cached = articleCache[article.id];
      if (!cached) return true;
      // Ancien format sans liens : la fiche est retéléchargée pour rendre les liens cliquables.
      return (cached.blocks ?? []).some((block) => block.links === undefined);
    });
    console.log(`Articles: ${list.length} publics, ${missing.length} fiches a telecharger`);

    const fetched = await mapLimit(missing, 4, async (article) => {
      try {
        return await fetchArticleDetail(article.id);
      } catch (error) {
        console.warn(`Article ${article.id} indisponible: ${error.message}`);
        return null;
      }
    });

    for (const detail of fetched) {
      if (detail) articleCache[detail.id] = detail;
    }

    articles = list;
    await fs.mkdir(CACHE_DIR, { recursive: true });
    await fs.writeFile(ARTICLE_CACHE_PATH, JSON.stringify(articleCache));
    console.log(`Cache articles: ${Object.keys(articleCache).length} fiches`);
  } catch (error) {
    console.warn(`Actualites indisponibles: ${error.message} — conservation des precedentes`);
  }

  await fs.mkdir(ARTICLES_DIR, { recursive: true });
  for (const article of articles) {
    const detail = articleCache[article.id];
    if (detail) {
      await fs.writeFile(
        path.join(ARTICLES_DIR, `${article.id}.json`),
        JSON.stringify(detail),
      );
    }
  }

  const articleIndex = articles.map((article) => ({
    ...article,
    hasDetail: Boolean(articleCache[article.id]),
  }));

  let googleDocs = {};
  try {
    googleDocs = await syncGoogleDocs();
  } catch (error) {
    console.warn(`Documents Google indisponibles: ${error.message}`);
  }

  let documents = previous?.documents ?? { bulletins: [], discipline: [] };
  try {
    documents = await fetchOfficialDocuments(season.id);
    console.log(
      `Documents officiels: ${documents.bulletins.length} bulletins, ` +
        `${documents.discipline.length} discipline`,
    );
  } catch (error) {
    console.warn(`Documents officiels indisponibles: ${error.message}`);
  }

  let designations = previous?.designations ?? [];
  try {
    designations = await fetchDesignations(season.id, divisions);
    const filled = designations.filter((entry) =>
      entry.matches.some((match) => match.officials.length > 0),
    ).length;
    console.log(`Designations: ${filled}/${designations.length} categories renseignees`);
  } catch (error) {
    console.warn(`Designations indisponibles: ${error.message}`);
  }

  const bundle = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    season,
    divisions,
    matches,
    rankings,
    youtube,
    articles: articleIndex,
    documents,
    designations,
  };

  const { errors, warnings } = validateBundle(bundle);

  for (const warning of warnings) console.warn(`ATTENTION: ${warning}`);
  for (const error of errors) console.error(`ERREUR: ${error}`);

  if (errors.length > 0) {
    if (previous) {
      console.error("Bundle invalide: conservation du bundle precedent.");
    }
    process.exitCode = 1;
    return;
  }

  const serialized = JSON.stringify(bundle);
  const hash = createHash("sha256").update(serialized).digest("hex");
  const meta = {
    schemaVersion: bundle.schemaVersion,
    generatedAt: bundle.generatedAt,
    season: bundle.season,
    divisions: divisions.length,
    matches: matches.length,
    playedMatches: matches.filter((match) => match.status === "FINISHED").length,
    upcomingMatches: matches.filter((match) => match.status === "UPCOMING").length,
    liveMatches: matches.filter((match) => match.status === "LIVE").length,
    rankings: Object.keys(rankings).length,
    youtubeVideos: youtube?.videos?.length ?? 0,
    youtubeLive: Boolean(youtube?.live),
    articles: articleIndex.length,
    articleDetails: Object.keys(articleCache).length,
    arbitragePages: googleDocs.arbitrage?.pageCount ?? 0,
    dtwPages: googleDocs.dtw?.pageCount ?? 0,
    amendesPages: googleDocs.amendes?.pageCount ?? 0,
    bulletins: documents.bulletins.length,
    disciplineDocuments: documents.discipline.length,
    designations: designations.filter((entry) =>
      entry.matches.some((match) => match.officials.length > 0),
    ).length,
    failedDivisions: failedDivisions.map((entry) => entry.division.name),
    staleDivisions: collected.filter((entry) => entry.stale).map((entry) => entry.division.name),
    warnings,
    hash,
    durationMs: Date.now() - startedAt,
  };

  await fs.mkdir(OUTPUT_DIR, { recursive: true });
  await copyAdminContent();
  await fs.writeFile(BUNDLE_PATH, serialized, "utf8");
  await fs.writeFile(META_PATH, `${JSON.stringify(meta, null, 2)}\n`, "utf8");

  console.log(
    `Bundle ecrit: ${matches.length} matchs, ${meta.playedMatches} joues, ` +
      `${Object.keys(rankings).length} classements, ${warnings.length} avertissements.`,
  );
  console.log(`Taille: ${(Buffer.byteLength(serialized) / 1024 / 1024).toFixed(2)} Mo — ${meta.durationMs} ms`);

  try {
    await sendNotifications(bundle);
  } catch (error) {
    console.warn(`Notifications indisponibles: ${error.message}`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
