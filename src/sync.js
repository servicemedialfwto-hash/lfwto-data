import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { copyAdminContent } from "./lib/admin-content.js";
import { fetchArticleDetail, fetchArticleList, needsDetail } from "./lib/articles.js";
import { readClubCache } from "./lib/club-cache.js";
import { buildClubFiles, writeClubFiles } from "./lib/club-files.js";
import { collect } from "./lib/collect.js";
import { syncGoogleDocs } from "./lib/google-docs.js";
import { mapLimit } from "./lib/http.js";
import { openImages } from "./lib/images.js";
import { syncInteractions } from "./lib/interactions.js";
import { fetchOfficialDocuments } from "./lib/official-documents.js";
import { contentHash, fileHash, readPreviousBundle, readPublishedMeta, siteHash } from "./lib/publish.js";
import { fetchDesignations } from "./lib/referees.js";
import { discoverSeason, fetchDivisions, fetchMatches, fetchRanking } from "./lib/site.js";
import { validateBundle } from "./lib/validate.js";
import { fetchYoutube } from "./lib/youtube.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUTPUT_DIR = path.join(ROOT, "public", "data");
const ARTICLES_DIR = path.join(OUTPUT_DIR, "articles");
const CONTENT_DIR = path.join(ROOT, "content");
const ARTICLE_CACHE_PATH = path.join(ROOT, "cache", "articles.json");
const CLUB_CACHE_PATH = path.join(ROOT, "cache", "clubs.json");
const HISTORY_PATH = path.join(ROOT, "cache", "history.json");
const IMAGES_PATH = path.join(ROOT, "cache", "images.json");
const TERRITORY_PATH = path.join(CONTENT_DIR, "territory.json");

const RECENT_ARTICLES = 8;
const IMAGE_BUDGET_MS = 120_000;
const COLLECT_BUDGET_MS = 100_000;

const readJson = (file) => fs.readFile(file, "utf8").then(JSON.parse).catch(() => null);

const SOURCES = {
  season: discoverSeason,
  divisions: fetchDivisions,
  matches: fetchMatches,
  ranking: fetchRanking,
  youtube: (previous) => fetchYoutube({ previous }),
  articles: fetchArticleList,
  documents: fetchOfficialDocuments,
  designations: fetchDesignations,
};

/**
 * Collecte complète (toutes les 30 minutes) : tout le site officiel.
 * Collecte légère (toutes les 5 minutes, SYNC_SCOPE=light) : actualités, vidéos, contenus d'ADMIN et
 * divisions qui jouent en ce moment, pour ne pas surcharger le site de la Ligue.
 * Publication d'ADMIN (SYNC_SCOPE=content) : aucun site n'est relu, elle paraît sans attendre.
 */
async function main() {
  const startedAt = Date.now();
  const images = await openImages({ outputDir: OUTPUT_DIR, manifestPath: IMAGES_PATH });
  const previous = images.restore(await readPreviousBundle(path.join(OUTPUT_DIR, "bundle.json")));
  const scope = previous && ["light", "content"].includes(process.env.SYNC_SCOPE) ? process.env.SYNC_SCOPE : "full";
  const full = scope === "full";
  console.log(`Collecte ${scope}, version connue: ${previous?.generatedAt ?? "aucune"}`);

  const { bundle: collected, staleSources } =
    scope === "content"
      ? { bundle: previous, staleSources: [] }
      : await collect({ previous, full, sources: SOURCES, budgetMs: COLLECT_BUDGET_MS });

  const { errors, warnings } = validateBundle(collected, previous);
  for (const warning of warnings) console.warn(`ATTENTION: ${warning}`);
  if (errors.length > 0) {
    for (const error of errors) console.error(`ERREUR: ${error}`);
    throw new Error("Collecte incomplete : la version publiee reste en place");
  }

  await fs.mkdir(OUTPUT_DIR, { recursive: true });
  const details = await readArticles(collected.articles, full);
  collected.articles = collected.articles.map((article) => ({ ...article, hasDetail: details.has(article.id) }));
  const clubFiles = buildClubFiles({
    bundle: collected,
    territory: await readJson(TERRITORY_PATH),
    cache: await readClubCache(CLUB_CACHE_PATH),
    history: await readJson(HISTORY_PATH),
  });

  if (full) {
    // Les logos d'abord : ils sont sur tous les écrans.
    const everything = [clubFiles.clubs, collected.matches, collected.articles, clubFiles.players, [...details.values()]];
    const { created, missing } = await images.mirror(everything, { budgetMs: IMAGE_BUDGET_MS });
    console.log(`Images: ${created} copie(s) creee(s), ${missing} en attente`);
  }

  const bundle = images.apply(collected);
  await writeArticles(images.apply([...details.values()]));
  await writeClubFiles(OUTPUT_DIR, {
    clubs: images.apply(clubFiles.clubs),
    players: images.apply(clubFiles.players),
    details: clubFiles.details,
  });
  await copyAdminContent(CONTENT_DIR, OUTPUT_DIR);
  await syncGoogleDocs({ refresh: full }).catch((error) => {
    console.warn(`Documents Google indisponibles: ${error.message}`);
  });
  await syncInteractions(OUTPUT_DIR).catch((error) => {
    console.warn(`Votes et J'aime: copie precedente conservee (${error.message})`);
  });
  await fs.writeFile(path.join(OUTPUT_DIR, "bundle.json"), JSON.stringify(bundle));

  const hash = contentHash(bundle);
  const site = await siteHash(OUTPUT_DIR, hash);
  const published = await readPublishedMeta();
  const changed = published?.siteHash !== site;

  const { matches, youtube, documents, designations } = bundle;
  const count = (status) => matches.filter((match) => match.status === status).length;
  const meta = {
    schemaVersion: bundle.schemaVersion,
    generatedAt: bundle.generatedAt,
    season: bundle.season,
    divisions: bundle.divisions.length,
    matches: matches.length,
    playedMatches: count("FINISHED"),
    upcomingMatches: count("UPCOMING"),
    liveMatches: count("LIVE"),
    rankings: Object.keys(bundle.rankings).length,
    youtubeVideos: youtube.videos.length,
    youtubeLive: Boolean(youtube.live),
    articles: bundle.articles.length,
    bulletins: documents.bulletins.length,
    disciplineDocuments: documents.discipline.length,
    designations: designations.filter((entry) => entry.matches.some((match) => match.officials.length > 0)).length,
    clubs: clubFiles.clubs.clubs.length,
    players: clubFiles.players.players.length,
    // L'application ne retélécharge un fichier que si son empreinte change.
    files: {
      "clubs.json": await fileHash(path.join(OUTPUT_DIR, "clubs.json")),
      "players.json": await fileHash(path.join(OUTPUT_DIR, "players.json")),
    },
    staleSources,
    warnings,
    hash,
    siteHash: site,
    durationMs: Date.now() - startedAt,
  };
  await fs.writeFile(path.join(OUTPUT_DIR, "meta.json"), `${JSON.stringify(meta, null, 2)}\n`);

  console.log(
    `${meta.matches} matchs (${meta.playedMatches} joues, ${meta.liveMatches} en cours), ` +
      `${meta.youtubeVideos} videos, ${meta.articles} articles, ${staleSources.length} source(s) conservee(s)`,
  );
  console.log(`${changed ? "Nouveau contenu a publier" : "Aucun changement"} — ${meta.durationMs} ms`);
  if (process.env.GITHUB_OUTPUT) await fs.appendFile(process.env.GITHUB_OUTPUT, `changed=${changed}\n`);
}

/** Fiche complète de chaque article ; les nouveaux et les plus récents sont relus. */
async function readArticles(articles, full) {
  const cache = await fs.readFile(ARTICLE_CACHE_PATH, "utf8").then(JSON.parse).catch(() => ({}));
  const now = Date.now();
  const outdated = articles.filter((article, index) =>
    needsDetail(article, cache[article.id], { now, recent: full && index < RECENT_ARTICLES }),
  );

  await mapLimit(outdated, 4, async (article) => {
    try {
      cache[article.id] = { ...(await fetchArticleDetail(article.id)), fetchedAt: new Date(now).toISOString() };
    } catch (error) {
      console.warn(`Article ${article.id}: ${error.message}`);
    }
  });

  if (outdated.length > 0) {
    console.log(`Articles: ${outdated.length} fiche(s) relue(s)`);
    await fs.mkdir(path.dirname(ARTICLE_CACHE_PATH), { recursive: true });
    await fs.writeFile(ARTICLE_CACHE_PATH, JSON.stringify(cache));
  }

  return new Map(
    articles
      .filter((article) => cache[article.id])
      .map((article) => {
        const { fetchedAt, format, ...detail } = cache[article.id];
        return [article.id, detail];
      }),
  );
}

async function writeArticles(details) {
  await fs.mkdir(ARTICLES_DIR, { recursive: true });
  await Promise.all(
    details.map((detail) => fs.writeFile(path.join(ARTICLES_DIR, `${detail.id}.json`), JSON.stringify(detail))),
  );
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
