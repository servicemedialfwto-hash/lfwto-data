#!/usr/bin/env bash
# Choisit la collecte : « content » pour une publication d'ADMIN, « light » sur demande, sinon « full ».
set -euo pipefail

# Vrai si le dernier envoi ne touche que content/, le dossier qu'ADMIN modifie.
only_content() {
  local changed
  changed=$(git diff --name-only "$BEFORE" "$GITHUB_SHA" 2>/dev/null) || return 1
  [ -n "$changed" ] && ! grep -qv '^content/' <<< "$changed"
}

# Vrai si le serveur a lancé une collecte depuis moins de 20 minutes : le secours n'a rien à rattraper.
server_is_alive() {
  local last
  last=$(gh run list --workflow sync.yml --event workflow_dispatch --limit 1 --json createdAt --jq '.[0].createdAt // empty') || return 1
  [ -n "$last" ] && [ $(($(date +%s) - $(date -d "$last" +%s))) -lt 1200 ]
}

if [ -z "${RESTORED:-}" ]; then
  echo "value=full"
elif [ "${REQUESTED:-}" = "light" ]; then
  echo "value=light"
elif [ "${GITHUB_EVENT_NAME:-}" = "push" ] && only_content; then
  echo "value=content"
elif [ "${GITHUB_EVENT_NAME:-}" = "schedule" ] && server_is_alive; then
  echo "value=light"
else
  echo "value=full"
fi
