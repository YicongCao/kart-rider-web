set -eu
cd "$(dirname "$0")"
release=$(pwd -P)
revision=$(cat REVISION)
port=${1:?Specify 14082 or 14083}
case "$port" in 14082|14083) ;; *) exit 2 ;; esac
printf '%s\n' "$revision" | grep -Eq '^[0-9a-f]{40}$'
test "$release" = "/srv/kart/releases/$revision"
sha256sum --check --quiet SHA256SUMS
test ! -e "online-$port.conf"
test ! -e fallback.conf
image=$(docker image inspect node:26-bookworm-slim --format '{{.Id}}')
name="kart-duel-$port"
test -z "$(docker container ls -a --filter "name=^/$name$" -q)"
test -z "$(ss -H -ltn "sport = :$port")"
test ! -L /srv/kart/races
if ! test -d /srv/kart/races; then
  install -d -m 0700 -o 14082 -g 14082 /srv/kart/races
fi
test "$(stat -c '%u:%g:%a' /srv/kart/races)" = "14082:14082:700"
docker run --detach --name "$name" --pull never --restart unless-stopped \
  --label "kart.revision=$revision" --user 14082:14082 --read-only \
  --cap-drop ALL --security-opt no-new-privileges --pids-limit 64 \
  --memory 512m --cpus 0.8 --log-opt max-size=5m --log-opt max-file=2 \
  --publish "127.0.0.1:$port:14080" \
  --mount "type=bind,src=$release/online,dst=/game,readonly" \
  --mount "type=bind,src=/srv/kart/races,dst=/races" \
  --env HOST=0.0.0.0 --env PUBLIC_ORIGIN=https://kart.yicong.me \
  --env RACE_DATA=/races --env ROOM_LIMIT=1 "$image" node /game/server.cjs
curl --fail --silent --show-error --retry 8 --retry-delay 1 --retry-all-errors --max-time 5 "http://127.0.0.1:$port/api/health"
set -C
sed "s/@PORT@/$port/g;s/@REVISION@/$revision/g" kart.conf > "online-$port.conf"
sed "s/@REVISION@/$revision/g" practice.conf > fallback.conf
