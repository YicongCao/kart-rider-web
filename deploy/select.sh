set -eu
cd "$(dirname "$0")"
release=$(pwd -P)
revision=$(cat REVISION)
printf '%s\n' "$revision" | grep -Eq '^[0-9a-f]{40}$'
test "$release" = "/srv/kart/releases/$revision"
mode=${1:?Specify 14082, 14083 or practice}
case "$mode" in
  14082|14083)
    file="$release/online-$mode.conf"
    version=online/site/version.json
    test "$(docker inspect -f '{{index .Config.Labels "kart.revision"}}' "kart-duel-$mode")" = "$revision"
    curl -fsS "http://127.0.0.1:$mode/api/health" | grep -q '"accepting":true'
    ;;
  practice) file="$release/fallback.conf"; version=practice/version.json ;;
  *) exit 2 ;;
esac
test -f "$file"
cmp nginx.conf /srv/kart/nginx.conf
exec 9>/srv/kart/switch.lock
flock -n 9
active=/srv/kart/active-site.conf
previous=
if test -L "$active"; then
  previous=$(readlink "$active")
  case "$previous" in /srv/kart/releases/*/*.conf) ;; *) exit 2 ;; esac
else
  test ! -e "$active"
  test -z "$(ss -H -ltn 'sport = :14080')"
fi
check=$(mktemp -d /srv/kart/check.XXXXXXXX)
trap 'rm -f "$check/nginx.conf" "$check/next"; rmdir "$check"/*/ "$check" 2>/dev/null || rmdir "$check" 2>/dev/null || true' EXIT
sed "s|$active|$file|" nginx.conf > "$check/nginx.conf"
nginx -t -e stderr -p "$check/" -c "$check/nginx.conf"
activate() {
  ln -s "$1" "$check/next" || return 1
  mv -Tf "$check/next" "$active" || return 1
  systemctl reload-or-restart kart-proxy.service
}
verify() {
  curl -fsS -H 'Host: kart.yicong.me' http://127.0.0.1:14080/version.json | cmp - "$version" || return 1
  curl -fsS http://127.0.0.1:14080/ | cmp - "${version%/*}/index.html" || return 1
  if test "$mode" = practice; then
    test "$(curl -sS -o /dev/null -w '%{http_code}' http://127.0.0.1:14080/api/health)" = 503
  else
    curl -fsS http://127.0.0.1:14080/api/health | grep -q '"accepting":true' &&
      curl -fsS http://127.0.0.1:14080/duel.json | cmp - online/site/duel.json
  fi
}
if activate "$file"; then
  for attempt in 1 2 3 4 5; do
    sleep 1
    if verify; then printf '%s %s\n' "$revision" "$mode"; exit 0; fi
  done
fi
if test -n "$previous"; then
  activate "$previous"
else
  systemctl stop kart-proxy.service
  if test "$(readlink "$active")" = "$file"; then unlink "$active"; fi
fi
exit 1
