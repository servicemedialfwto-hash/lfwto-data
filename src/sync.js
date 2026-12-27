import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { copyAdminContent } from "./lib/admin-content.js";
import { fetchArticleDetail, fetchArticleList, needsDetail } from "./lib/articles.js";
import { collect } from "./lib/collect.js";
import { syncGoogleDocs } from "./lib/google-docs.js";
import { mapLimit } from "./lib/http.js";
import { fetchOfficialDocuments } from "./lib/official-documents.js";
import { contentHash, readPreviousBundle, readPublishedMeta, siteHash } from "./lib/publish.js";
import { fetchDesignations } from "./lib/referees.js";
import { discoverSeason, fetchDivisions, fetchMatches, fetchRanking } from "./lib/site.js";
import { validateBundle } from "./lib/validate.js";
import { fetchYoutube } from "./lib/youtube.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUTPUT_DIR = path.join(ROOT, "public", "data");
const ARTICLES_DIR = path.join(OUTPUT_DIR, "articles");
const CONTENT_DIR = path.join(ROOT, "content");
const ARTICLE_CACHE_PATH = path.join(ROOT, "cache", "articles.json");

const RECENT_ARTICLES = 8;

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
 */
async function main() {
  const startedAt = Date.now();
  const previous = await readPreviousBundle(path.join(OUTPUT_DIR, "bundle.json"));
  const full = !previous || process.env.SYNC_SCOPE !== "light";
  console.log(`Collecte ${full ? "complete" : "legere"}, version connue: ${previous?.generatedAt ?? "aucune"}`);

  const { bundle, staleSources } = await collect({ previous, full, sources: SOURCES });

  const { errors, warnings } = validateBundle(bundle, previous);
  for (const warning of warnings) console.warn(`ATTENTION: ${warning}`);
  if (errors.length > 0) {
    for (const error of errors) console.error(`ERREUR: ${error}`);
    throw new Error("Collecte incomplete : la version publiee reste en place");
  }

  await fs.mkdir(OUTPUT_DIR, { recursive: true });
  bundle.articles = await writeArticles(bundle.articles, full);
  await copyAdminContent(CONTENT_DIR, OUTPUT_DIR);
  await syncGoogleDocs({ refresh: full }).catch((error) => {
    console.warn(`Documents Google indisponibles: ${error.message}`);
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

/** Écrit la fiche complète de chaque article, en relisant les nouveaux et les plus récents. */
async function writeArticles(articles, full) {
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

  await fs.mkdir(ARTICLES_DIR, { recursive: true });
  await Promise.all(
    articles
      .filter((article) => cache[article.id])
      .map((article) => {
        const { fetchedAt, ...detail } = cache[article.id];
        return fs.writeFile(path.join(ARTICLES_DIR, `${article.id}.json`), JSON.stringify(detail));
      }),
  );

  return articles.map((article) => ({ ...article, hasDetail: Boolean(cache[article.id]) }));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
