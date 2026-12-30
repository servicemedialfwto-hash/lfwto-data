#!/usr/bin/env bash
# Copie les données publiées dans la branche « sauvegardes » : une version par jour où quelque chose a changé.
set -euo pipefail

BASE="${ARCHIVE_URL:-https://servicemedialfwto-hash.github.io/lfwto-data/data}"
FILES="bundle clubs players registry documents match-of-week home news interactions"

copy=$(mktemp -d)
for name in $FILES; do
  # Un fichier absent n'existe pas encore ; toute autre erreur arrête la sauvegarde.
  status=$(curl --silent --compressed --retry 3 --max-time 60 --output "$copy/$name.json" --write-out '%{http_code}' "$BASE/$name.json?t=$(date +%s)")
  case "$status" in
    200) node -e 'JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8"))' "$copy/$name.json" ;;
    404) rm -f "$copy/$name.json" ;;
    *) echo "$name.json : réponse $status" >&2; exit 1 ;;
  esac
done
[ -s "$copy/bundle.json" ] || { echo "Aucune donnée sportive à sauvegarder." >&2; exit 1; }

git config user.name "LFWTO Bot"
git config user.email "servicemedialfwto@gmail.com"
if git fetch --quiet --depth 1 origin sauvegardes 2>/dev/null; then
  git switch --quiet --force-create sauvegardes FETCH_HEAD
else
  git switch --quiet --orphan sauvegardes
fi

git rm --quiet -r --ignore-unmatch . >/dev/null
cp "$copy"/*.json .
git add -- *.json
if git diff --cached --quiet; then
  echo "Rien de nouveau depuis la dernière sauvegarde."
  exit 0
fi
git commit --quiet -m "Données du $(date -u +%F)"
git push --quiet origin HEAD:sauvegardes
echo "Sauvegarde enregistrée : $(ls *.json | tr '\n' ' ')"
