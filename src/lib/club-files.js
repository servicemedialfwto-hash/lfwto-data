import fs from "node:fs/promises";
import path from "node:path";

const CATEGORY_ORDER = ["Séniors", "U20", "U17", "U15", "U13", "U11"];

const rank = (category) => {
  const index = CATEGORY_ORDER.indexOf(category);
  return index < 0 ? CATEGORY_ORDER.length : index;
};
const byRank = (left, right) => rank(left) - rank(right) || left.localeCompare(right);

/** Le cahier des charges écrit « Honneur » pour la seule division senior. */
const categoryName = (name) => (name === "Honneur" ? "Séniors" : name);

/**
 * « passport » liste les catégories que la Ligue veut dans le passeport d'un club. Le site officiel ne publie
 * que des effectifs seniors : sans « Séniors » dans la liste, ni joueur ni encadrement senior n'est repris.
 */
const hidesSeniors = (club) => Boolean(club?.passport) && !club.passport.map(categoryName).includes("Séniors");
const isSeniorStaff = (person) => /s[ée]niors?\b/i.test(person.role ?? "");

const SMALL_WORDS = new Set(["de", "du", "des", "la", "le", "les", "et", "ou", "el", "en"]);
const ACCENTS = { Etoile: "Étoile", Ecole: "École", Esperance: "Espérance" };

/** Le site mélange « RACING CLUB BETROUNA » et « jeunesse sportive Tadart » : une seule présentation. */
export function properName(name) {
  if (!name) return null;
  const shouting = name === name.toUpperCase();
  return name
    .split(" ")
    .map((word, index) => {
      const lower = word.toLowerCase();
      if (index > 0 && SMALL_WORDS.has(lower)) return lower;
      const shaped = shouting && word.length > 3 ? lower : word;
      const capital = shaped.charAt(0).toUpperCase() + shaped.slice(1);
      return ACCENTS[capital] ?? capital;
    })
    .join(" ");
}

/**
 * Assemble les fiches publiques à partir des compétitions officielles, des fiches lues sur le site
 * et de la base territoriale de la Ligue. Les engagements viennent uniquement du site officiel :
 * une catégorie inscrite dans la base mais absente du site est rendue « à confirmer ».
 */
export function buildClubFiles({ bundle, territory, cache, history }) {
  const season = bundle.season;
  const engaged = engagements(bundle);
  const communes = (territory?.communes ?? []).map(({ id, name, clubs }) => ({ id, name, clubs: clubs.map((club) => club.id) }));
  const reference = new Map(
    (territory?.communes ?? []).flatMap((commune) => commune.clubs.map((club) => [club.id, { ...club, commune: commune.id }])),
  );

  const ids = [...new Set([...engaged.keys(), ...reference.keys()])];
  const known = (id) => (cache.clubs[id]?.seasonId === season.id ? cache.clubs[id] : null);
  const rosterOf = (id) => (hidesSeniors(reference.get(id)) ? [] : (known(id)?.players ?? []));

  const clubs = ids.map((id) => {
    const official = engaged.get(id);
    const page = cache.clubs[id];
    const base = reference.get(id);
    const categories = [...(official?.categories ?? [])].sort(byRank);
    const expected = [...(base?.categories ?? []), ...(base?.toConfirm ?? [])].map(categoryName);

    return {
      id,
      name: official?.name ?? base?.name ?? page?.name,
      fullName: properName(page?.name) ?? base?.name ?? official?.name,
      shortName: official?.shortName ?? null,
      commune: base?.commune ?? null,
      logo: page?.logo ?? official?.logo ?? null,
      address: page?.address ?? null,
      colors: page?.colors ?? null,
      founded: page?.founded ?? null,
      categories,
      toConfirm: [...new Set(expected.filter((category) => !categories.includes(category)))].sort(byRank),
      staff: (known(id)?.staff ?? []).filter((person) => !hidesSeniors(base) || !isSeniorStaff(person)),
      players: rosterOf(id).length,
      ...(base?.passport ? { passport: base.passport } : {}),
      history: historyOf(id, history),
    };
  });
  clubs.sort((left, right) => left.name.localeCompare(right.name, "fr"));

  const seniorMatches = new Set(bundle.matches.filter((match) => match.category === "Séniors").map((match) => match.id));
  const players = [];
  const details = {};
  for (const { id } of clubs) {
    const roster = rosterOf(id);
    // Le site ne suit que les compétitions de la Ligue : un joueur dont l'équipe senior joue ailleurs
    // y a toujours zéro match, ce qui n'est pas une statistique.
    const followed = engaged.get(id)?.categories.has("Séniors") === true;

    for (const player of roster) {
      const sheet = cache.players[player.id]?.seasonId === season.id ? cache.players[player.id] : null;
      players.push({ ...player, clubId: id, stats: sheet && followed ? seniorStats(sheet, seniorMatches) : null });
    }
    if (roster.length > 0) {
      details[id] = {
        clubId: id,
        players: Object.fromEntries(
          roster
            .filter((player) => cache.players[player.id])
            .map((player) => {
              const { log, career } = cache.players[player.id];
              return [player.id, { log: followed ? log : [], career }];
            }),
        ),
      };
    }
  }

  return { clubs: { season, communes, clubs }, players: { season, players }, details };
}

/** Un jeune surclassé joue aussi dans sa catégorie : ses buts de U20 ne sont pas des buts d'Honneur. */
function seniorStats({ minutes, log }, seniorMatches) {
  const played = log.filter((entry) => seniorMatches.has(entry.matchId));
  const total = (key) => played.reduce((sum, entry) => sum + entry[key], 0);
  return { matches: played.length, minutes, goals: total("goals"), yellow: total("yellow"), red: total("red") };
}

/** Nom, sigle, logo et catégories de chaque club, tels qu'ils apparaissent dans les compétitions. */
function engagements(bundle) {
  const clubs = new Map();
  const add = (team, category) => {
    if (!team.id) return;
    const club = clubs.get(team.id) ?? { name: team.name, shortName: team.shortName, logo: team.logo, categories: new Set() };
    club.categories.add(category);
    clubs.set(team.id, club);
  };

  const categories = new Map(bundle.divisions.map((division) => [division.id, division.category]));
  for (const match of bundle.matches) {
    add(match.home, match.category);
    add(match.away, match.category);
  }
  for (const ranking of Object.values(bundle.rankings)) {
    for (const row of ranking.rows) {
      if (!row.withdrawn) add({ ...row, id: row.clubId }, categories.get(ranking.divisionId));
    }
  }
  return clubs;
}

function historyOf(clubId, history) {
  return Object.values(history ?? {})
    .sort((left, right) => right.label.localeCompare(left.label))
    .flatMap((season) =>
      season.divisions
        .flatMap(({ name, category, rows }) =>
          rows
            .filter((row) => row.clubId === clubId)
            .map(({ clubId: _, ...row }) => ({ season: season.label, division: name, category, teams: rows.length, ...row })),
        )
        .sort((left, right) => byRank(left.category, right.category)),
    );
}

export async function writeClubFiles(outputDir, files) {
  const directory = path.join(outputDir, "players");
  await fs.rm(directory, { recursive: true, force: true });
  await fs.mkdir(directory, { recursive: true });
  await fs.writeFile(path.join(outputDir, "clubs.json"), JSON.stringify(files.clubs));
  await fs.writeFile(path.join(outputDir, "players.json"), JSON.stringify(files.players));
  await Promise.all(
    Object.entries(files.details).map(([id, detail]) => fs.writeFile(path.join(directory, `${id}.json`), JSON.stringify(detail))),
  );
}
