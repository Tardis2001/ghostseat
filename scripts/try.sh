#!/bin/bash
# Opens what scripts/stage.sh put aside, apart from the installed app. Its data is erased when it closes.
cd "$(dirname "$0")/.." || exit 1
. scripts/dev-env.sh
profile=$(mktemp -d "$root/.tmp/try-XXXXXX") || exit 1
trap 'rm -rf -- "${profile:?}"' EXIT
trap : INT TERM
export GHOSTSEAT_TRY=1 GHOSTSEAT_PROFILE="$profile" GHOSTSEAT_AVOID="${GHOSTSEAT_AVOID-va-api}"
app/node_modules/electron/dist/electron .cache/try/app "$@"
