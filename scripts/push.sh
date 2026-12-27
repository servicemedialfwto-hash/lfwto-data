#!/usr/bin/env bash
# Enregistre l'état du collecteur. ADMIN publie dans le même dépôt au même moment :
# un push refusé est donc normal, on récupère les changements distants et on recommence.
set -euo pipefail

git add -A cache

if git diff --cached --quiet; then
  echo "Rien à enregistrer."
  exit 0
fi

git commit --quiet -m "$1"

for attempt in 1 2 3 4 5 6; do
  if git push --quiet origin HEAD:main; then
    echo "Enregistré (essai $attempt)."
    exit 0
  fi
  echo "Push refusé (essai $attempt), récupération des changements distants."
  git pull --quiet --rebase origin main
  sleep "${PUSH_RETRY_DELAY:-$attempt}"
done

echo "Enregistrement impossible après 6 essais." >&2
exit 1
