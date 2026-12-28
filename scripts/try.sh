#!/bin/bash
# Opens the version of this folder next to the installed one, without touching it. Its settings and its access to
# servers live in a folder of their own, erased when it closes. Usage: scripts/try.sh
cd "$(dirname "$0")/.." || exit 1
. scripts/dev-env.sh
profile=$(mktemp -d "$root/.tmp/try-XXXXXX") || exit 1
trap 'rm -rf -- "${profile:?}"' EXIT
trap : INT TERM
GHOSTSEAT_TRY=1 GHOSTSEAT_PROFILE="$profile" app/node_modules/electron/dist/electron app "$@"
