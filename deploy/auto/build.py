import hashlib
import json
import os
import pwd
import re
import shutil
import subprocess
from pathlib import Path


ROOT = Path("/srv/kart")
AUTO = ROOT / "auto"
STATE = AUTO / "state"
RELEASES = ROOT / "releases"
WORK = AUTO / "work"
USER = "kart-release"
SOURCE = "https://github.com/YicongCao/kart-rider-web.git"
PAGES = "git@github.com:YicongCao/kart.git"
TEMPLATES = ("stage.sh", "select.sh", "kart.conf", "practice.conf", "nginx.conf", "kart-proxy.service")


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def revision(value):
    require(re.fullmatch("[0-9a-f]{40}", value), "Invalid Git revision")
    return value


def run(*args, capture=False, timeout=180, cwd=None):
    result = subprocess.run(args, cwd=cwd, text=True, check=True, timeout=timeout,
                            stdin=subprocess.DEVNULL, stdout=subprocess.PIPE if capture else None)
    if capture:
        return result.stdout.strip()


def git(*args, cwd=AUTO, timeout=180):
    ssh = (f"ssh -F /dev/null -i {AUTO}/keys/pages -o IdentitiesOnly=yes -o BatchMode=yes "
           f"-o StrictHostKeyChecking=yes -o UserKnownHostsFile={AUTO}/github-hosts "
           "-o GlobalKnownHostsFile=/dev/null -o ConnectTimeout=15")
    return run("runuser", "-u", USER, "--", "env", "GIT_TERMINAL_PROMPT=0",
               f"GIT_SSH_COMMAND={ssh}", "git", "-c", "core.hooksPath=/dev/null", *args,
               capture=True, cwd=cwd, timeout=timeout)


def head(remote, branch):
    ref = f"refs/heads/{branch}"
    value, name = git("ls-remote", "--exit-code", remote, ref, timeout=45).split()
    require(name == ref, "Unexpected remote branch")
    return revision(value)


def checkout(sha):
    if WORK.exists():
        shutil.rmtree(WORK)
    WORK.mkdir(mode=0o700)
    shutil.chown(WORK, USER, USER)
    repo = f"--git-dir={AUTO}/git/kart-rider-web.git"
    if git(repo, "rev-parse", "refs/heads/main") != sha:
        git(repo, "fetch", "-q", "--no-tags", "--depth=1", SOURCE, "refs/heads/main", timeout=600)
        require(git(repo, "rev-parse", "FETCH_HEAD") == sha, "main changed during fetch")
        git(repo, "update-ref", "refs/heads/main", sha)
    git(repo, f"--work-tree={WORK}", "read-tree", sha)
    git(repo, f"--work-tree={WORK}", "checkout-index", "--all", timeout=300)


def build(sha):
    require(shutil.disk_usage(ROOT).free > 6 * 1024**3, "Less than 6 GiB free")
    checkout(sha)
    account = pwd.getpwnam(USER)
    image = run("docker", "image", "inspect", "node:26-bookworm-slim", "--format", "{{.Id}}", capture=True)
    command = ["docker", "run", "--rm", "--pull=never", "--read-only", "--cap-drop=ALL",
               "--security-opt=no-new-privileges", "--user", f"{account.pw_uid}:{account.pw_gid}",
               "--cpus=1", "--memory=1400m", "--pids-limit=160", "--tmpfs=/tmp:rw,nosuid,size=256m",
               "--env=HOME=/tmp", "--workdir=/work", "--mount", f"type=bind,src={WORK},dst=/work"]
    run(*command, image, "npm", "ci", "--ignore-scripts", "--no-fund", "--no-audit", timeout=420)
    run(*command, "--network=none", image, "sh", "-ec", """
        node scripts/audit-tracks.mjs
        npm run build:time-trial
        node scripts/verify-time-trial.mjs
        npm run build:online
        ./node_modules/.bin/playwright test tests/duel-server.spec.ts tests/duel-simulation.spec.ts \
            tests/passage-audit.spec.ts --workers=1 --reporter=list
    """, timeout=900)


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def validate_site(directory, mode):
    require(directory.is_dir() and not directory.is_symlink(), "Missing site")
    for path in directory.rglob("*"):
        require(not path.is_symlink() and (path.is_dir() or path.is_file()), "Unexpected link or device")
        require(not any(char in path.name for char in "\r\n\\") and
                (not path.name.startswith(".") or path == directory / ".nojekyll"), "Unsafe output path")
    require(json.loads((directory / "version.json").read_text())["mode"] == mode, "Invalid site mode")
    require((directory / "index.html").is_file() and not (directory / "CNAME").exists(), "Invalid site root")
    require(not (directory / "server.cjs").exists(), "Private server in public site")
    if mode == "time-trial":
        require((directory / ".nojekyll").is_file() and not any(directory.glob("duel.*")), "Invalid static build")
    else:
        manifest = json.loads((directory / "duel.json").read_text())
        require(manifest["wasm"] == digest(directory / "duel.wasm") and
                manifest["scene"] == digest(directory / "duel.bin"), "Invalid online bundle")


def package(sha, previous):
    static = WORK / "dist-time-trial"
    online = WORK / "dist-online"
    server = online / "server.cjs"
    require(not online.is_symlink() and not server.is_symlink() and server.is_file(), "Invalid server")
    validate_site(static, "time-trial")
    validate_site(online / "site", "online")
    staging = AUTO / "candidate"
    if staging.exists():
        shutil.rmtree(staging)
    staging.mkdir(mode=0o755)
    checksums = {}
    unique = {}

    def add(source, name):
        target = staging / name
        target.parent.mkdir(parents=True, exist_ok=True)
        checksum = digest(source)
        old = previous / name
        if checksum in unique:
            os.link(unique[checksum], target)
        elif old.is_file() and not old.is_symlink() and digest(old) == checksum:
            os.link(old, target)
        else:
            shutil.copyfile(source, target)
        unique[checksum] = target
        checksums[name] = checksum

    for name in TEMPLATES:
        add(Path(__file__).parent / name, name)
    add(server, "online/server.cjs")
    for directory, prefix in [(static, "practice"), (online / "site", "online/site")]:
        for source in sorted(directory.rglob("*")):
            if source.is_file():
                add(source, f"{prefix}/{source.relative_to(directory)}")
    for name in ("REVISION", "practice/revision.txt", "online/site/revision.txt"):
        with (staging / name).open("x") as marker:
            marker.write(sha + "\n")
        checksums[name] = digest(staging / name)
    (staging / "SHA256SUMS").write_text("".join(f"{value}  {name}\n" for name, value in checksums.items()))
    (staging / ".automatic").write_text(sha + "\n")
    staging.rename(RELEASES / sha)
    print(f"Prepared {sha} with {len(checksums)} files, {len(unique)} distinct payloads", flush=True)
