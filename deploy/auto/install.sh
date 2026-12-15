set -eu
version=${1:?Missing installer revision}
pages=${2:?Missing Pages baseline}
printf '%s\n' "$version" | grep -Eq '^[0-9a-f]{40}$'
printf '%s\n' "$pages" | grep -Eq '^[0-9a-f]{40}$'
root=/srv/kart/auto
exec 8>"$root/state/deploy.lock"
flock -n 8
current=$(readlink /srv/kart/active-site.conf)
printf '%s\n' "$current" | grep -Eq '^/srv/kart/releases/[0-9a-f]{40}/online-1408[23]\.conf$'
cmp nginx.conf /srv/kart/nginx.conf
test -s "$root/keys/pages"
if ! test -f "$root/state/pages"; then
  test "$(runuser -u kart-release -- git -C "$root/git/kart.git" rev-parse refs/heads/gh-pages)" = "$pages"
  printf '%s\n' "$pages" > "$root/state/pages"
fi
if ! test -f "$root/state/active"; then
  basename "$(dirname "$current")" > "$root/state/active"
fi
target="$root/versions/$version"
install -d -m 0755 "$target"
for file in stage.sh select.sh kart.conf practice.conf nginx.conf kart-proxy.service \
    build.py release.py kart-deploy.service kart-deploy.timer; do
  install -m 0644 "$file" "$target/$file"
done
systemd-analyze verify "$target/kart-deploy.service" "$target/kart-deploy.timer"
ln -s "$target" "$root/bin.next"
mv -Tf "$root/bin.next" "$root/bin"
install -m 0644 kart-deploy.service kart-deploy.timer /etc/systemd/system/
systemctl daemon-reload
printf 'Installed kart-deploy %s\n' "$version"
