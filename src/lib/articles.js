import { linksIn, stripTags } from "./html.js";
import { fetchText } from "./http.js";
import { SITE, absoluteUrl } from "./site.js";
import { readTable } from "./tables.js";

function imageFrom(block) {
  const tags = block.match(/<img\b[^>]*>/gi) ?? [];

  for (const tag of tags) {
    if (/class="[^"]*(?:article-main-image|article-main-image-compact|card-img-top)/i.test(tag)) {
      const source =
        tag.match(/\bsrc="([^"]+)"/i)?.[1] ??
        tag.match(/\bdata-src="([^"]+)"/i)?.[1];
      if (source) return source;
    }
  }

  return null;
}

export function parseArticleList(html) {
  const blocks = [
    ...html.split('<div class="recent-article">').slice(1),
    ...html.split('<div class="card news-card').slice(1),
  ];
  const articles = [];

  for (const block of blocks) {
    const id =
      block.match(/href="\/fr\/article\/(\d+)"/)?.[1] ??
      block.match(/\/fr\/article\/(\d+)/)?.[1];
    const title =
      block.match(/class="article-info-name"[^>]*>\s*([\s\S]*?)<\/div>/)?.[1] ??
      block.match(/class="card-title"[^>]*>([\s\S]*?)<\/h5>/)?.[1];
    const image = imageFrom(block);
    const date = block.match(/<span>(\d{4}-\d{2}-\d{2})<\/span>/)?.[1];
    const categoryRaw = block.match(
      /class="article-category"[\s\S]*?<span>([^<]*)<\/span>/,
    )?.[1];

    if (!id || !title) continue;

    const category = categoryRaw ? stripTags(categoryRaw) : "";

    articles.push({
      id: Number(id),
      title: stripTags(title),
      image: absoluteUrl(image),
      date: date ?? null,
      category: category || null,
      url: `${SITE}/fr/article/${id}`,
    });
  }

  return articles;
}

function textBlocks(html) {
  const blocks = [];
  for (const [, name, content] of html.matchAll(/<(h[1-6]|p|li)\b[^>]*>([\s\S]*?)<\/\1>/gi)) {
    const tag = name.toLowerCase();
    const text = stripTags(content);
    if (!text) continue;
    const links = linksIn(content);

    if (tag !== "li") {
      blocks.push({ type: tag === "p" ? "paragraph" : "heading", text, links });
      continue;
    }
    const last = blocks.at(-1);
    if (last?.type === "list") {
      last.items.push(text);
      last.links.push(...links.filter((link) => !last.links.some((item) => item.url === link.url)));
    } else {
      blocks.push({ type: "list", items: [text], links });
    }
  }
  return blocks;
}

export function articleBlocks(html) {
  const cleaned = html
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "");

  const blocks = [];
  // Un tableau contient des paragraphes : il est lu à part, avant le texte qui l'entoure.
  for (const part of cleaned.split(/(<table\b[\s\S]*?<\/table>)/i)) {
    const table = /^<table\b/i.test(part) ? readTable(part) : null;
    blocks.push(...(table ? [table] : textBlocks(part)));
  }

  if (blocks.length === 0) {
    const text = stripTags(cleaned);
    if (text) blocks.push({ type: "paragraph", text, links: linksIn(cleaned) });
  }

  const images = [...cleaned.matchAll(/<img\b[^>]*src="([^"]+)"/gi)]
    .map((entry) => absoluteUrl(entry[1]))
    .filter(Boolean);

  return { blocks, images };
}

export function parseArticleDetail(html, id) {
  const title = stripTags(
    html.match(/class="article-title"[^>]*>([\s\S]*?)<\/h1>/)?.[1] ?? "",
  );
  const date = html.match(
    /class="news-date[^"]*"[\s\S]*?<span>(\d{4}-\d{2}-\d{2})<\/span>/,
  )?.[1];
  const time = html.match(
    /class="news-time[^"]*"[\s\S]*?<span>(\d{2}:\d{2})<\/span>/,
  )?.[1];
  const image =
    html.match(/class="article-image"[^>]*src="([^"]+)"/)?.[1] ??
    html.match(/class="article-main-image"[^>]*src="([^"]+)"/)?.[1];

  const start = html.indexOf('<div class="article-description">');
  const end = html.indexOf('<div class="recommended-articles-main">');
  const content = start >= 0 ? html.slice(start, end > start ? end : undefined) : "";
  const { blocks, images } = articleBlocks(content);

  return {
    id,
    title,
    date: date ?? null,
    time: time ?? null,
    image: absoluteUrl(image),
    blocks,
    images,
    url: `${SITE}/fr/article/${id}`,
  };
}

const MAX_ARTICLES = 150;

/** À augmenter quand la lecture d'une fiche change : toutes les fiches gardées sont alors relues. */
export const DETAIL_FORMAT = 3;

/**
 * Lit les actualités, de la plus récente à la plus ancienne, et s'arrête dès qu'une page entière
 * est déjà connue. Avec `onlyLatest`, seule la première page est relue.
 */
export async function fetchArticleList({
  previous = [],
  onlyLatest = false,
  maxPages = 10,
  load = (page) => fetchText(`${SITE}/fr/articles?page=${page}&category=-1`, { timeout: 60_000 }),
} = {}) {
  const known = new Set(previous.map((article) => article.id));
  const read = [];

  for (let page = 1; page <= maxPages; page += 1) {
    const html = await load(page);
    const articles = parseArticleList(html);
    if (articles.length === 0) {
      if (page === 1) throw new Error("Aucun article sur la premiere page");
      break;
    }
    read.push(...articles);

    const nothingNew = articles.every((article) => known.has(article.id));
    const lastPage = !new RegExp(`page=${page + 1}[^0-9]`).test(html);
    if (onlyLatest || nothingNew || lastPage) break;
  }

  // Un article connu, plus récent que ceux des pages lues mais absent de celles-ci, a été retiré du site.
  const oldest = read.map((article) => article.date).filter(Boolean).sort()[0] ?? "";
  const older = previous.filter((article) => !(String(article.date ?? "") > oldest));

  // Le site classe par heure de publication, que sa liste ne montre pas : pour un même jour, son ordre fait foi.
  const order = new Map();
  for (const { id } of [...read, ...previous]) if (!order.has(id)) order.set(id, order.size);
  return mergeArticles([...older, ...read], order).slice(0, MAX_ARTICLES);
}

/** Un même article apparaît plusieurs fois (bandeau et liste) : les informations se complètent. */
export function mergeArticles(articles, order = new Map()) {
  const rank = (article) => order.get(article.id) ?? order.size;
  const byId = new Map();

  for (const article of articles) {
    const existing = byId.get(article.id) ?? {};
    byId.set(article.id, {
      ...existing,
      ...article,
      image: article.image ?? existing.image ?? null,
      date: article.date ?? existing.date ?? null,
      category: article.category ?? existing.category ?? null,
    });
  }

  return [...byId.values()].sort(
    (left, right) =>
      String(right.date ?? "").localeCompare(String(left.date ?? "")) || rank(left) - rank(right) || right.id - left.id,
  );
}

/** Une fiche récente est relue toutes les 6 heures : la Ligue corrige parfois un article publié. */
export function needsDetail(article, cached, { now, recent }) {
  if (cached?.format !== DETAIL_FORMAT) return true;
  return recent && now - Date.parse(cached.fetchedAt ?? 0) > 6 * 60 * 60 * 1000;
}

export async function fetchArticleDetail(id) {
  const html = await fetchText(`${SITE}/fr/article/${id}`, { timeout: 60_000 });
  return { ...parseArticleDetail(html, id), format: DETAIL_FORMAT };
}
