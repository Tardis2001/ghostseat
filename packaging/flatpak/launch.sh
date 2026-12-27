#!/bin/sh
# Every run has its own /tmp. A shared folder lets a second run find the first one.
export TMPDIR="$XDG_RUNTIME_DIR/app/$FLATPAK_ID"
exec zypak-wrapper /app/ghostseat/ghostseat "$@"
