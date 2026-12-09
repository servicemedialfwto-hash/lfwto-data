import { fetchJson } from "./http.js";
import { SITE } from "./site.js";

const CATEGORIES = {
  bulletins: 1,
  discipline: 2,
};

export async function fetchOfficialDocuments(seasonId) {
  const result = { bulletins: [], discipline: [] };

  for (const [key, category] of Object.entries(CATEGORIES)) {
    try {
      const data = await fetchJson(
        `${SITE}/fr/official-bulletin-data?season=${seasonId}&category=${category}`,
        { timeout: 40_000 },
      );

      if (!Array.isArray(data)) {
        throw new Error("reponse invalide");
      }

      result[key] = data
        .map((item) => ({
          id: item.id,
          name: item.name,
          url: absolute(item.url),
          publishDate: item.publishDate,
          modifiedAt: item.modifiedAt,
          date: nameDate(item.name),
        }))
        .filter((item) => item.url)
        .sort((left, right) =>
          String(right.date ?? "").localeCompare(String(left.date ?? "")),
        );
    } catch (error) {
      console.warn(`Documents ${key}: ${error.message}`);
    }
  }

  return result;
}

function absolute(pathname) {
  if (!pathname) return null;
  return `${SITE}${pathname.startsWith("/") ? "" : "/"}${pathname}`;
}

function nameDate(name) {
  const match = String(name ?? "").match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  return match ? `${match[3]}-${match[2]}-${match[1]}` : null;
}
