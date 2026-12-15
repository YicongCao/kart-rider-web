import argparse
import hashlib
import io
import json
import re
import subprocess
import tarfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
DEPLOY = HERE.parent
KEYS = "repos/YicongCao/kart/keys"
TITLE = "kart-pages-hk"


def host(command, payload=b"", timeout=180):
    return remote("sudo -n " + command, payload, timeout=timeout, server="tencent-hongkong").decode().strip()


def github(endpoint, *args):
    return json.loads(subprocess.check_output(["gh", "api", endpoint, *args]))


def register():
    public = host("cat /srv/kart/auto/keys/pages.pub")
    if not re.fullmatch(r"ssh-ed25519 [A-Za-z0-9+/=]+ kart-pages-hk", public):
        raise ValueError("Unexpected public key")
    matches = [item for item in github(KEYS) if item["title"] == TITLE]
    if not matches:
        matches = [github(KEYS, "--method", "POST", "-f", f"title={TITLE}",
                          "-f", f"key={public}", "-F", "read_only=false")]
    key, = matches
    if key["key"].split()[:2] != public.split()[:2] or key["read_only"]:
        raise ValueError("Check existing Pages key before continuing")
    print(f"YicongCao/kart · {TITLE} · write · id={key['id']}")


def install():
    def git(*args):
        return subprocess.check_output(["git", *args], cwd=DEPLOY, text=True).strip()

    sha = git("rev-parse", "HEAD")
    if git("status", "--porcelain", "--", ".") or not re.fullmatch("[0-9a-f]{40}", sha):
        raise ValueError("Install only committed deploy files")
    pages = github("repos/YicongCao/kart/pages")
    if pages["source"] != {"branch": "gh-pages", "path": "/"}:
        raise ValueError("Unexpected Pages source")
    head = github("repos/YicongCao/kart/git/ref/heads/gh-pages")["object"]["sha"]
    if not re.fullmatch("[0-9a-f]{40}", head):
        raise ValueError("Invalid Pages revision")
    payload = io.BytesIO()
    with tarfile.open(fileobj=payload, mode="w") as archive:
        for name in ("stage.sh", "select.sh", "kart.conf", "practice.conf", "nginx.conf", "kart-proxy.service",
                     "auto/build.py", "auto/release.py", "auto/kart-deploy.service", "auto/kart-deploy.timer",
                     "auto/install.sh"):
            source = DEPLOY / name
            if source.is_symlink() or not source.is_file() or not git("ls-files", "--", name):
                raise ValueError(name)
            archive.add(source, arcname=source.name)
    data = payload.getvalue()
    checksum = hashlib.sha256(data).hexdigest()
    command = f"""sh -ec '
        cd /srv/kart/auto
        tmp=$(mktemp -d /srv/kart/auto/install.XXXXXXXX)
        trap "rm -rf -- $tmp" EXIT
        cat > "$tmp/payload.tar"
        echo "{checksum}  $tmp/payload.tar" | sha256sum -c -
        tar -xf "$tmp/payload.tar" -C "$tmp"
        cd "$tmp"
        sh install.sh {sha} {head}
    '"""
    print(host(command, data))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(
        description="Manage automatic publishing on the registered Hong Kong host.",
        epilog="Set PYTHONPATH to the infrastructure scripts directory containing cv_ssh. See deploy/auto/README.md.",
    )
    parser.add_argument("action", choices=["prepare", "register", "install", "enable"])
    action = parser.parse_args().action
    try:
        from cv_ssh import remote
    except ImportError as error:
        parser.error(f"Cannot load the pinned SSH transport ({error}). {parser.epilog}")
    if action == "prepare":
        print(host("sh -s", (HERE / "prepare.sh").read_bytes(), timeout=900))
    elif action == "register":
        register()
    elif action == "install":
        install()
    else:
        print(host("systemctl enable --now kart-deploy.timer"))
