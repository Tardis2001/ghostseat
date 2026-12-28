# Keeps every cache of this project inside it, in .cache/ and .tmp/. Usage: . scripts/dev-env.sh
root=$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")/.." && pwd)
mkdir -p "$root/.cache" "$root/.tmp"
export GOCACHE="$root/.cache/go-build" GOPATH="$root/.cache/go" GOTMPDIR="$root/.tmp" TMPDIR="$root/.tmp"
export electron_config_cache="$root/.cache/electron" ELECTRON_BUILDER_CACHE="$root/.cache/electron-builder" npm_config_cache="$root/.cache/npm"
