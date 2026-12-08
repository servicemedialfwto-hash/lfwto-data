# LFWTO — collecte et publication des données officielles

Ce dépôt public ne contient **aucun code de l'application**. Il contient uniquement le collecteur qui lit les sources officielles de la LFWTO et publie les fichiers consommés par l'application Android.

## Sources

- Site officiel : `https://www.lfwto.dz`
  - `/fr/calendar-data?division=&season=&matchday=all`
  - `/fr/ranking-competitions-data?season=`
  - `/fr/ranking-rounds-data?season=&competition=`
  - `/fr/articles` et `/fr/article/<id>`
- Chaîne YouTube officielle : `UC4wuKu9N3c_Acf3K41hv9Ig` (flux RSS pour les vidéos)
- Document d'arbitrage : export PDF public

## Sortie

- `public/data/bundle.json` — saison, divisions, matchs, classements, vidéos YouTube
- `public/data/meta.json` — compteurs, avertissements, empreinte SHA-256
- `public/arbitrage/` — pages du document d'arbitrage (à venir)

## Exécution locale

```bash
node src/sync.js
```

Aucune dépendance npm : Node 20+ suffit.

## Publication

Le workflow GitHub Actions `Sync LFWTO data` s'exécute toutes les 15 minutes, régénère le bundle et le publie sur GitHub Pages. En cas d'échec partiel, les dernières données valides sont conservées division par division.
