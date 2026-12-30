import { PUBLISHED_URL } from "./publish.js";
import { SITE } from "./site.js";

/** Les actualités du site officiel ont de petits numéros ; celles d'ADMIN commencent ici. */
export const FIRST_LEAGUE_ID = 1_000_000_000;

export const isLeagueNews = (article) => article.id >= FIRST_LEAGUE_ID;

/**
 * Ajoute les actualités écrites dans ADMIN à celles du site officiel. Le même jour, celles de la Ligue
 * passent devant ; l'ordre du site officiel n'est pas modifié.
 */
export function addLeagueNews(articles, feed, { baseUrl = PUBLISHED_URL } = {}) {
  const official = articles.filter((article) => !isLeagueNews(article));
  const league = (feed?.articles ?? [])
    .filter((article) => isLeagueNews(article) && article.title?.trim() && /^\d{4}-\d{2}-\d{2}$/.test(article.date ?? ""))
    .sort((left, right) => right.date.localeCompare(left.date) || right.id - left.id);
  if (league.length === 0) return { articles: official, details: [] };

  const imageOf = (article) => (article.image ? `${baseUrl}/${article.image}` : null);
  const urlOf = (article) => article.link || SITE;
  const merged = [
    ...league.map((article) => ({
      id: article.id,
      title: article.title.trim(),
      image: imageOf(article),
      date: article.date,
      category: "LFWTO",
      url: urlOf(article),
      hasDetail: true,
    })),
    ...official,
  ].sort((left, right) => String(right.date ?? "").localeCompare(String(left.date ?? "")));

  return {
    articles: merged,
    details: league.map((article) => ({
      id: article.id,
      title: article.title.trim(),
      date: article.date,
      time: null,
      image: imageOf(article),
      blocks: blocksOf(article),
      images: [],
      url: urlOf(article),
    })),
  };
}

function blocksOf({ text, link }) {
  const paragraphs = String(text ?? "")
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)
    .map((paragraph) => ({ type: "paragraph", text: paragraph, links: [] }));
  return link ? [...paragraphs, { type: "paragraph", text: null, links: [{ text: "Ouvrir le lien", url: link }] }] : paragraphs;
}
