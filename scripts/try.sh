#!/bin/bash
# Opens the version that scripts/stage.sh put aside next to the installed one, without touching it. Its settings and its
# access to servers live in a folder of their own, erased when it closes. Usage: scripts/try.sh
cd "$(dirname "$0")/.." || exit 1
. scripts/dev-env.sh
[ -d .cache/try ] || { echo 'Nothing to try yet: run scripts/stage.sh'; exit 1; }
profile=$(mktemp -d "$root/.tmp/try-XXXXXX") || exit 1
trap 'rm -rf -- "${profile:?}"' EXIT
trap : INT TERM
GHOSTSEAT_TRY=1 GHOSTSEAT_PROFILE="$profile" GHOSTSEAT_AVOID="${GHOSTSEAT_AVOID-va-api}" app/node_modules/electron/dist/electron "$root/.cache/try/app" "$@"
