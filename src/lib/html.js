import { absoluteUrl } from "./site.js";

const ENTITIES = {
  amp: "&",
  quot: '"',
  apos: "'",
  lt: "<",
  gt: ">",
  nbsp: " ",
  eacute: "é",
  Eacute: "É",
  egrave: "è",
  Egrave: "È",
  ecirc: "ê",
  Ecirc: "Ê",
  agrave: "à",
  Agrave: "À",
  acirc: "â",
  Acirc: "Â",
  ccedil: "ç",
  Ccedil: "Ç",
  ocirc: "ô",
  Ocirc: "Ô",
  ugrave: "ù",
  Ugrave: "Ù",
  icirc: "î",
  Icirc: "Î",
  iuml: "ï",
  Iuml: "Ï",
  euml: "ë",
  uuml: "ü",
  oelig: "œ",
  aelig: "æ",
  ndash: "–",
  mdash: "—",
  laquo: "«",
  raquo: "»",
  rsquo: "’",
  lsquo: "‘",
  ldquo: "“",
  rdquo: "”",
  hellip: "…",
  deg: "°",
  euro: "€",
  times: "×",
  middot: "·",
};

export function decodeEntities(value) {
  return value
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCharCode(parseInt(code, 16)))
    .replace(/&([a-zA-Z]+);/g, (match, name) => ENTITIES[name] ?? match);
}

/** Balises qui mettent en forme un mot sans le couper : le site écrit « 15:00 » en quatre morceaux. */
const INLINE_TAG = /<\/?(?:span|strong|em|b|i|u|s|a|font|small|sup|sub|o:p)\b[^>]*>/gi;

export function stripTags(value) {
  const text = value
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/\s+/g, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(INLINE_TAG, "")
    .replace(/<[^>]+>/g, " ");
  return decodeEntities(text)
    // Accent arabe isolé, tapé par erreur devant un mot français : certains téléphones l'affichent en carré vide.
    .replace(/(?<![\u0600-\u06ff])[\u064b-\u0652]+/g, "")
    .replace(/[^\S\n]+/g, " ")
    .replace(/ ?\n\s*/g, "\n")
    .trim();
}

function normalizeHref(href) {
  const value = decodeEntities(href).trim();
  if (!value) return null;
  if (/^(?:https?|mailto|tel):/i.test(value)) return value;
  if (/^(?:javascript|data):/i.test(value) || value.startsWith("#")) return null;
  return absoluteUrl(value);
}

export function linksIn(html) {
  const links = [];
  const seen = new Set();
  const anchorRegex = /<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  let match;

  while ((match = anchorRegex.exec(html))) {
    const url = normalizeHref(match[1]);
    if (!url || seen.has(url)) continue;
    const text = stripTags(match[2]);
    if (!text) continue;
    seen.add(url);
    links.push({ text, url });
  }

  return links;
}
