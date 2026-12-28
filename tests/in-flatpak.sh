#!/bin/sh
# Runs the installed Flatpak with the same arguments and variables as the plain app, for the screen tests:
#   TEST_APP=$PWD/tests/in-flatpak.sh node tests/end-to-end.mjs
set -e
for name in $(env | sed -n 's/^\(GHOSTSEAT_[A-Z_]*\|PULSE_SINK\)=.*/\1/p'); do
  eval "value=\$$name"
  set -- "--ghostseat-env=$name=$value" "$@"
done
args=""
flags="--filesystem=/tmp --filesystem=${TMPDIR:-/tmp}"
# Splits the variables from the arguments of the app, keeping spaces intact.
count=$#
while [ "$count" -gt 0 ]; do
  case "$1" in
    --ghostseat-env=*) flags="$flags --env=${1#--ghostseat-env=}" ;;
    *) set -- "$@" "$1" ;;
  esac
  shift
  count=$((count - 1))
done
# shellcheck disable=SC2086
exec flatpak run --user $flags io.github.wycktor_dev.Ghostseat "$@"
