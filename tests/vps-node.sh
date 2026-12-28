#!/bin/bash
# Follows the guide for a VPS without Docker, word for word: it runs the commands of docs/hosting.md. It installs a
# service on the machine, so only on the ones of GitHub. Usage: tests/vps-node.sh <Ghostseat-Server.tar.gz>
set -euo pipefail
[ "${GITHUB_ACTIONS:-}" = true ] || { echo 'only on a throwaway machine'; exit 1; }
package=$(realpath "$1")
cd "$(dirname "$0")/.."
end() { r=$?; [ $r = 0 ] || sudo journalctl -u ghostseat --no-pager | tail -40; sudo systemctl disable --now ghostseat > /dev/null 2>&1 || true; exit $r; }
trap end EXIT
fail() { echo "Failed: $1"; exit 1; }
# The package of this version in the place of the published one, and the log is read below, once it is there.
sed -n '/^\*\*Without Docker/,$p' docs/hosting.md | sed -n '/^```sh$/,/^```$/p' | sed '1d;/^```$/,$d' |
  sed -e "s#curl -L https://[^ ]*Ghostseat-Server.tar.gz#cat '$package'#" -e '/journalctl/d' > /tmp/guide.sh
grep -q "cat '$package'" /tmp/guide.sh || fail 'the guide changed: no package in it'
bash -e /tmp/guide.sh
for _ in $(seq 30); do curl -s localhost:7800/api/health | grep -q '"ok":true' && break; sleep 1; done
curl -s localhost:7800/api/health | grep -q '"ok":true' || fail 'no answer'
sudo journalctl -u ghostseat | grep -q 'admin#' || fail 'no setup link in the log'
[ "$(ps -o user:20= -p "$(systemctl show -p MainPID --value ghostseat)" | xargs)" = ghostseat ] || fail 'it runs as somebody else'
sudo test -d /var/lib/ghostseat/data || fail 'the data is elsewhere'
sudo systemctl restart ghostseat
for _ in $(seq 30); do curl -s localhost:7800/api/health | grep -q '"ok":true' && break; sleep 1; done
curl -s localhost:7800/api/health | grep -q '"ok":true' || fail 'it does not come back'
echo '✓ the guide without Docker works as written'
