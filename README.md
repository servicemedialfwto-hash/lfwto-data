# LFWTO — collecte et publication des données officielles

Ce dépôt public ne contient **aucun code de l'application**. Il contient uniquement le collecteur qui lit les sources officielles de la LFWTO et publie les fichiers consommés par l'application Android.

## Sources

- Site officiel : `https://www.lfwto.dz`
- Chaîne YouTube officielle : `UC4wuKu9N3c_Acf3K41hv9Ig`
- `content/` : ce que LFWTO ADMIN publie

## Le filtre de la Ligue

Le site officiel est lu en entier, puis `content/registry.json` décide de ce qui devient public : saison active, compétitions, clubs, noms et catégories. Ce fichier n'est écrit que par la publication depuis ADMIN.

- Une compétition ou une saison nouvelle reste cachée jusqu'à sa validation.
- Résultats, classements, calendriers, actualités et vidéos restent automatiques.
- Un référentiel incomplet est refusé : la version en ligne reste en place.

`.github/workflows/official.yml` relit le site officiel à la demande d'ADMIN et remet un bilan au serveur LFWTO, sans rien publier. Il s'identifie avec le jeton signé par GitHub : aucune clé n'est partagée.

## Sortie

Publiée sur `https://servicemedialfwto-hash.github.io/lfwto-data/data/` :

- `bundle.json` — saison, divisions, matchs, classements, vidéos, actualités, documents, désignations
- `meta.json` — compteurs, sources conservées après une panne, empreintes
- `articles/<id>.json` — texte complet d'une actualité
- `clubs.json`, `players.json`, `players/<id>.json` — communes, clubs et Passeport (clubs engagés en Honneur)
- `registry.json`, `documents.json`, `docs/`, `news.json`, `images/`, `match-of-week.json`, `home.json` — contenus d'ADMIN

## Cadence

| Collecte | Déclenchement | Contenu |
|---|---|---|
| Légère | Toutes les 5 minutes | Actualités, vidéos, contenus d'ADMIN, divisions qui jouent en ce moment |
| Complète | Toutes les 30 minutes | Tout le site officiel |

Le site n'est republié que si son contenu a changé, ou tous les quarts d'heure pendant un direct.

Chaque nuit, `archive.yml` copie les données publiées dans la branche `sauvegardes`.

## En cas de panne d'une source

Chaque source garde sa dernière version valide (`staleSources` dans `meta.json`). Une collecte manifestement incomplète est refusée et la version en ligne reste en place. Après quatre pannes de suite, le site officiel n'est plus sollicité jusqu'au passage suivant.

## Notifications automatiques

Une notification est réservée dans `cache/notifications.json`, enregistrée, puis envoyée : elle ne peut pas partir deux fois.

- Actualité, direct, vidéo : une notification par contenu, jamais pour un contenu ancien.
- Programmation : une seule notification pour toutes les journées publiées ensemble, et aucune si un article « Programmation » les annonce déjà.
- Plafonds : 5 par passage, 12 par jour.
- Jamais de notification pour un résultat, un score ou un classement.

## Secrets GitHub

- `FCM_SERVICE_ACCOUNT` — envoi des notifications.
- `YOUTUBE_API_KEY` — directs en cours et liste complète des vidéos. Sans cette clé, le collecteur lit le flux public de la chaîne et ne détecte pas les directs.

## Exécution locale

```bash
npm test
node src/sync.js
SYNC_SCOPE=light node src/sync.js
```

Node 22 suffit. `sharp` ne sert qu'aux copies légères des images.
