#!/usr/bin/env bash
# Choisit la collecte : « content » pour une publication d'ADMIN, « light » sur demande, sinon « full ».
set -euo pipefail

# Vrai si le dernier envoi ne touche que content/, le dossier qu'ADMIN modifie.
only_content() {
  local changed
  changed=$(git diff --name-only "$BEFORE" "$GITHUB_SHA" 2>/dev/null) || return 1
  [ -n "$changed" ] && ! grep -qv '^content/' <<< "$changed"
}

if [ -z "${RESTORED:-}" ]; then
  echo "value=full"
elif [ "${REQUESTED:-}" = "light" ]; then
  echo "value=light"
elif [ "${GITHUB_EVENT_NAME:-}" = "push" ] && only_content; then
  echo "value=content"
else
  echo "value=full"
fi
