set -eu
test "$(id -u)" = 0
test -L /srv/kart/active-site.conf
systemctl is-active --quiet kart-proxy.service
docker image inspect node:26-bookworm-slim >/dev/null
root=/srv/kart/auto
user=kart-release
if ! id "$user" >/dev/null 2>&1; then
  useradd --system --no-create-home --user-group --home-dir /nonexistent --shell /usr/sbin/nologin "$user"
fi
test "$(getent passwd "$user" | cut -d: -f6-7)" = /nonexistent:/usr/sbin/nologin
test "$(id -Gn "$user")" = "$user"
install -d -m 0711 "$root"
install -d -m 0700 -o "$user" -g "$user" "$root/git" "$root/keys"
install -d -m 0700 "$root/state"
if ! test -f "$root/keys/pages"; then
  runuser -u "$user" -- ssh-keygen -q -t ed25519 -N '' -C kart-pages-hk -f "$root/keys/pages"
fi
test "$(stat -c '%U:%a' "$root/keys/pages")" = "$user:600"
printf '%s\n' 'github.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl' > "$root/github-hosts"
chmod 0644 "$root/github-hosts"
ssh-keygen -lf "$root/github-hosts" | grep -F 'SHA256:+DiY3wvvV6TuJJhbpZisF/zLDA0zPMSvHdkr4UvCOqU'
cd "$root/git"
for repo in kart-rider-web kart; do
  branch=main
  if test "$repo" = kart; then branch=gh-pages; fi
  if ! test -d "$repo.git"; then
    runuser -u "$user" -- git init -q --bare "$repo.git"
  fi
  runuser -u "$user" -- git --git-dir="$repo.git" fetch -q --depth=1 --no-tags \
    "https://github.com/YicongCao/$repo.git" "refs/heads/$branch:refs/heads/$branch"
  runuser -u "$user" -- git --git-dir="$repo.git" rev-parse "refs/heads/$branch"
done
