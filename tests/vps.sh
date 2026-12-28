#!/bin/bash
# The VPS package on a machine with Docker: up with one command, https by Caddy, only Caddy reaches the server, and
# the data survives. On port 8443, since the machine may be using 443. Usage: tests/vps.sh <Ghostseat-Server.tar.gz>
set -euo pipefail
tmp=$(mktemp -d)
tar -xzf "$1" -C "$tmp"
cd "$tmp/ghostseat-server"
end() { r=$?; [ $r = 0 ] || docker compose logs --tail 40; docker compose down -v --timeout 5 > /dev/null 2>&1; cd /; rm -rf "$tmp"; exit $r; }
trap end EXIT
fail() { echo "Failed: $1"; exit 1; }
export GHOSTSEAT_AUTO_UPDATE=0
printf 'services:\n  caddy:\n    ports: !override ["8443:443"]\n' > compose.override.yaml

docker compose up -d 2> /dev/null && fail 'it started without a domain'
echo 'GHOSTSEAT_DOMAIN=localhost' > .env # For this name, Caddy signs its own certificate.
docker compose up -d
post() { curl -sk --max-time 5 -H 'content-type: application/json' "https://localhost:8443$1" -d "$2" "${@:3}"; }
health() { curl -sk --max-time 5 https://localhost:8443/api/health; }
for _ in $(seq 60); do health | grep -q '"ok":true' && break; sleep 1; done
health | grep -q '"ok":true' || fail 'no answer over https'
echo '✓ up with one command, over https'

curl -s --max-time 3 http://localhost:7800/api/health && fail 'the server answers without Caddy'
[ "$(docker compose exec -T server id -u)" != 0 ] || fail 'it runs as root'
docker compose exec -T server touch /server/x 2> /dev/null && fail 'the program folder is writable'
echo '✓ only Caddy reaches it, without root and without writing outside the data'

key=$(docker compose logs server | sed -n 's/.*admin#\([A-Za-z0-9_-]*\).*/\1/p' | tail -1)
[ -n "$key" ] || fail 'no setup link in the log'
post /api/admin/setup "{\"key\":\"$key\",\"password\":\"a password for this test\"}" -c jar | grep -qx '{}' || fail 'the setup link does not work'
post /api/admin/group '{"op":"add","name":"Friends","keyword":"green apple"}' -b jar | grep -q '"id"' || fail 'no group'
seconds=$SECONDS
docker compose down --timeout 9 > /dev/null 2>&1
[ $((SECONDS - seconds)) -lt 9 ] || fail 'it does not close when asked'
docker compose up -d > /dev/null 2>&1
for _ in $(seq 60); do health | grep -q '"ok":true' && break; sleep 1; done
post /api/admin/state '{}' -b jar | grep -q '"name":"Friends"' || fail 'the group or the session is gone'
echo '✓ groups, the password and the session survive a new container'
echo 'All good.'
