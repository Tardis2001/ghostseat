#!/bin/bash
# Puts the version of this folder where scripts/try.sh opens it from. What is being worked on never opens by accident:
# only what was staged does. Usage: scripts/stage.sh
set -euo pipefail
cd "$(dirname "$0")/.."
. scripts/dev-env.sh
new="$root/.cache/try.new"
rm -rf -- "${new:?}"
mkdir -p "$new/engine/bin"
cp engine/bin/ghostseat-engine "$new/engine/bin/"
cp -r web server package.json "$new/"
mkdir "$new/app"
find app -maxdepth 1 -type f -exec cp {} "$new/app/" \;
git log -1 --format='%h %s' > "$new/VERSION"
rm -rf -- "${root:?}/.cache/try.old"
[ ! -d .cache/try ] || mv .cache/try .cache/try.old
mv "$new" .cache/try
rm -rf -- "${root:?}/.cache/try.old"
echo "staged: $(cat .cache/try/VERSION)"
