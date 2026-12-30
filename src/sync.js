import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { copyAdminContent } from "./lib/admin-content.js";
import { fetchArticleDetail, fetchArticleList, needsDetail } from "./lib/articles.js";
import { readClubCache } from "./lib/club-cache.js";
import { buildClubFiles, writeClubFiles } from "./lib/club-files.js";
import { collect } from "./lib/collect.js";
import { controlsOf, editionOf } from "./lib/edition.js";
import { syncGoogleDocs } from "./lib/google-docs.js";
import { mapLimit } from "./lib/http.js";
import { openImages } from "./lib/images.js";
import { syncInteractions } from "./lib/interactions.js";
import { addLeagueNews, isLeagueNews } from "./lib/news.js";
import { fetchOfficialDocuments } from "./lib/official-documents.js";
import { contentHash, fileHash, readPreviousBundle, readPublishedMeta, siteHash } from "./lib/publish.js";
import { fetchDesignations } from "./lib/referees.js";
import { applyRegistry, readRegistry } from "./lib/registry.js";
import { discoverSeasons, fetchDivisions, fetchMatches, fetchRanking } from "./lib/site.js";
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
/** Tout ce que le site officiel publie, avant le filtre de la Ligue. Ce fichier n'est jamais mis en ligne. */
const RAW_PATH = path.join(ROOT, "raw", "bundle.json");
/** Bilan pour ADMIN, remis au serveur par src/send-report.js. */
const REPORT_PATH = path.join(ROOT, "report.json");

const RECENT_ARTICLES = 8;
const IMAGE_BUDGET_MS = 120_000;
const COLLECT_BUDGET_MS = 100_000;

const readJson = (file) => fs.readFile(file, "utf8").then(JSON.parse).catch(() => null);

const SOURCES = {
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
 *
 * Le site officiel est lu en entier, puis le référentiel de la Ligue décide de ce qui devient public.
 */
async function main() {
  const startedAt = Date.now();
  await fs.rm(REPORT_PATH, { force: true });
  const { communes, registry } = await readRegistry(CONTENT_DIR);
  const images = await openImages({ outputDir: OUTPUT_DIR, manifestPath: IMAGES_PATH });
  const { previous, scope } = await start(images, registry, process.env.SYNC_SCOPE);
  const full = scope === "full";
  // Une collecte complète décidée ici n'a pas les outils d'images et de PDF, installés seulement sur demande.
  const equipped = full && !["light", "content"].includes(process.env.SYNC_SCOPE);
  console.log(`Collecte ${scope}, saison ${registry.season.label}, version connue: ${previous?.generatedAt ?? "aucune"}`);

  const { bundle: official, staleSources } =
    scope === "content"
      ? { bundle: previous, staleSources: [] }
      : await collect({ previous, season: registry.season, full, sources: SOURCES, budgetMs: COLLECT_BUDGET_MS });

  const { errors, warnings } = validateBundle(official, previous);
  for (const warning of warnings) console.warn(`ATTENTION: ${warning}`);
  if (errors.length > 0) {
    for (const error of errors) console.error(`ERREUR: ${error}`);
    throw new Error("Collecte incomplete : la version publiee reste en place");
  }

  await fs.mkdir(OUTPUT_DIR, { recursive: true });
  await fs.mkdir(path.dirname(RAW_PATH), { recursive: true });
  const officialChanged = !(await exists(RAW_PATH)) || contentHash(official) !== contentHash(previous);
  if (officialChanged) await fs.writeFile(RAW_PATH, JSON.stringify(official));
  if (full) await fs.writeFile(REPORT_PATH, JSON.stringify(await reportOf(official, staleSources)));

  const collected = applyRegistry(official, registry);
  const details = await readArticles(collected.articles, full);
  const league = addLeagueNews(
    collected.articles.map((article) => ({ ...article, hasDetail: details.has(article.id) })),
    await readJson(path.join(CONTENT_DIR, "news.json")),
  );
  collected.articles = league.articles;
  for (const detail of league.details) details.set(detail.id, detail);
  const clubFiles = buildClubFiles({
    bundle: collected,
    registry,
    communes,
    cache: await readClubCache(CLUB_CACHE_PATH),
    history: await readJson(HISTORY_PATH),
  });

  if (equipped) {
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
  await syncGoogleDocs({ refresh: equipped }).catch((error) => {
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
  if (process.env.GITHUB_OUTPUT) await fs.appendFile(process.env.GITHUB_OUTPUT, `changed=${changed}\nofficial=${officialChanged}\n`);
}

/** Dernières données connues et étendue de la collecte. */
async function start(images, registry, requested) {
  const raw = await readJson(RAW_PATH);
  const published = raw ? null : images.restore(await readPreviousBundle(path.join(OUTPUT_DIR, "bundle.json")));
  const previous = raw ?? (published && { ...published, articles: published.articles.filter((article) => !isLeagueNews(article)) });

  const sameSeason = previous?.season?.id === registry.season.id;
  // La copie publique ne contient pas une compétition qui vient d'être validée : il faut alors relire le site.
  const known = new Set(previous?.divisions?.map((division) => division.id));
  const complete = Boolean(raw) || registry.divisions.every((division) => known.has(division.id));
  return { previous, scope: sameSeason && complete && ["light", "content"].includes(requested) ? requested : "full" };
}

/** Bilan d'une collecte complète, comparé par la Ligue dans ADMIN avec ce qu'elle a déjà validé. */
async function reportOf(official, staleSources) {
  const competitions = staleSources.filter((source) => /^(Divisions$|Matchs |Classement )/.test(source));
  const seasons = await discoverSeasons().catch((error) => {
    console.warn(`Saisons: ${error.message}`);
    return null;
  });
  return {
    scope: "full",
    checkedAt: official.generatedAt,
    season: official.season,
    result: staleSources.length > 0 ? "partial" : "ok",
    ...(staleSources.length > 0 ? { detail: `Non relu : ${staleSources.join(", ")}.` } : {}),
    seasons,
    editions: [editionOf(official, competitions)],
    controls: controlsOf(official),
  };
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

const exists = (file) => fs.access(file).then(() => true, () => false);

main().catch(async (error) => {
  console.error(error);
  const report = { scope: process.env.SYNC_SCOPE || "full", checkedAt: new Date().toISOString(), season: null, result: "failed", detail: error.message };
  await fs.writeFile(REPORT_PATH, JSON.stringify(report));
  process.exit(1);
});
