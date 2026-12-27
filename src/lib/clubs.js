import { fetchJson } from "./http.js";
import { SITE, absoluteUrl } from "./site.js";

const MONTHS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];

const text = (value) => {
  const cleaned = String(value ?? "").replace(/\s+/g, " ").trim();
  return cleaned && cleaned !== "-" ? cleaned : null;
};

/** Le site montre une silhouette quand il n'a pas de photo. */
const photo = (url) => (!url || /default-person/.test(url) ? null : absoluteUrl(url));

/** « jeudi 18 février 2021 » devient « 2021-02-18 ». */
export function parseLongDate(value) {
  const [, day, month, year] = String(value ?? "").toLowerCase().match(/(\d{1,2})\s+(\p{L}+)\s+(\d{4})/u) ?? [];
  const index = MONTHS.indexOf(month);
  return index < 0 ? null : `${year}-${String(index + 1).padStart(2, "0")}-${day.padStart(2, "0")}`;
}

/** « Entr. Adjoint(01) Séniors » devient « Entraîneur adjoint Séniors ». */
export function staffRole(value) {
  return text(
    String(value ?? "")
      .replace(/\(\d+\)/g, "")
      .replace(/\bEntr\.\s*/i, "Entraîneur ")
      .replace(/\bEntraineur\b/gi, "Entraîneur")
      .replace(/\bG\.\s?B\b\.?/g, "des gardiens")
      .replace(/Entraîneur Adjoint/i, "Entraîneur adjoint"),
  );
}

export function normalizeClub(raw) {
  const { club } = raw ?? {};
  if (!club?.id || !club.name) throw new Error("Fiche club illisible");

  const players = ["goalKeepers", "defenders", "midfielders", "attackers"].flatMap((line) =>
    (raw[line] ?? []).map((player) => ({
      id: player.id,
      name: text(player.name),
      photo: photo(player.imageUrl),
      position: text(player.position),
      number: Number(player.jersey) || null,
      age: Number(player.age) || null,
      nationality: text(player.nationality?.name),
      country: String(player.nationality?.imageUrl ?? "").match(/flags\/([a-z]{2})\./i)?.[1]?.toLowerCase() ?? null,
    })),
  );

  return {
    id: club.id,
    name: text(club.name),
    address: text(club.address),
    colors: text(club.colors),
    founded: parseLongDate(club.creationDate),
    logo: absoluteUrl(club.imageUrl),
    staff: (raw.administrators ?? [])
      .map((person) => ({ name: text(person.name), role: staffRole(person.role) }))
      .filter((person) => person.name),
    players: players.filter((player) => player.id && player.name),
  };
}

export async function fetchClub(id, seasonId) {
  return normalizeClub(await fetchJson(`${SITE}/fr/club/${id}/players-data?season=${seasonId}`, { timeout: 60_000, tries: 2 }));
}
