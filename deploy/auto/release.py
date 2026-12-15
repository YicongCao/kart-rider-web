import argparse
import fcntl
import json
import os
import re
import shutil
import time
import urllib.request

from build import AUTO, PAGES, RELEASES, ROOT, SOURCE, STATE, WORK, build, git, head, package, require, revision, run


PAGES_URL = "https://yicongcao.github.io/kart/"
ONLINE_URL = "https://kart.yicong.me/"
ACTIVE = ROOT / "active-site.conf"


def read(name):
    path = STATE / name
    return path.read_text().strip() if path.exists() else ""


def save(name, value):
    temp = STATE / f"{name}.new"
    temp.write_text(value + "\n")
    temp.replace(STATE / name)


def fetch(url):
    request = urllib.request.Request(url, headers={"Cache-Control": "no-cache", "User-Agent": "kart-deploy"})
    with urllib.request.urlopen(request, timeout=12) as response:
        require(response.geturl() == url, "Unexpected redirect")
        return response.read(2_000_000)


def health(port):
    return json.loads(fetch(f"http://127.0.0.1:{port}/api/health"))


def check_build(info, release):
    manifest = json.loads((release / "online/site/duel.json").read_text())
    backend = info.get("build")
    require(info.get("accepting") is True and isinstance(backend, str), "Backend build mismatch")
    if "buildId" in manifest:
        matches = backend == manifest["buildId"] and re.fullmatch(r"[0-9a-f]{64}", backend)
    else:
        suffix = ":" + ":".join(manifest[key] for key in ("wasm", "scene", "simulation"))
        matches = backend.endswith(suffix)
    require(matches, "Backend build mismatch")


def verify_public(release, online):
    base = ONLINE_URL if online else PAGES_URL
    site = release / ("online/site" if online else "practice")
    files = ["revision.txt", "version.json", "duel.json" if online else "index.html"]
    deadline = time.monotonic() + (120 if online else 420)
    while True:
        try:
            query = f"?revision={release.name}&check={time.time_ns()}"
            for name in files:
                require(fetch(base + name + query) == (site / name).read_bytes(), f"Waiting for {base}{name}")
            if online:
                check_build(json.loads(fetch(base + "api/health")), release)
            print(f"Verified {base} {release.name}", flush=True)
            return
        except (OSError, ValueError, RuntimeError) as error:
            if time.monotonic() >= deadline:
                raise
            print(f"{base} pending ({error})", flush=True)
            time.sleep(10)


def publish_pages(release):
    repo = f"--git-dir={AUTO}/git/kart.git"
    current = head(PAGES, "gh-pages")
    if current != read("pages"):
        require(current == read("proposed"), "gh-pages was changed externally")
        save("pages", current)
    if read("pages-verified") == f"{release.name} {current}":
        return
    git(repo, "update-ref", "refs/heads/gh-pages", current)
    site = release / "practice"
    worktree = f"--work-tree={site}"
    git(repo, worktree, "read-tree", "--empty", cwd=site)
    git(repo, worktree, "add", "--all", "--force", "--", ".", cwd=site, timeout=420)
    tree = revision(git(repo, "write-tree"))
    if tree != git(repo, "rev-parse", f"{current}^{{tree}}"):
        commit = revision(git(repo, "-c", "user.name=kart-deploy", "-c", "user.email=kart-deploy@localhost",
                              "commit-tree", tree, "-p", current, "-m", f"Publish time trial {release.name}"))
        git(repo, "update-ref", "refs/heads/candidate", commit)
        save("proposed", commit)
        require(head(SOURCE, "main") == release.name, "Superseded before Pages push")
        git(repo, "push", PAGES, f"{commit}:refs/heads/gh-pages", timeout=480)
        require(head(PAGES, "gh-pages") == commit, "Pages push not confirmed")
        save("pages", commit)
        git(repo, "update-ref", "refs/heads/gh-pages", commit)
    (STATE / "proposed").unlink(missing_ok=True)
    verify_public(release, False)
    save("pages-verified", f"{release.name} {read('pages')}")


def active():
    target = os.readlink(ACTIVE)
    match = re.fullmatch(rf"{re.escape(str(RELEASES))}/([0-9a-f]{{40}})/online-(14082|14083)\.conf", target)
    require(match, "Practice or manual configuration is active")
    return RELEASES / match[1], int(match[2])


def container(port):
    name = f"kart-duel-{port}"
    found = run("docker", "ps", "-aq", "--filter", f"name=^/{name}$", capture=True)
    if not found:
        return "", False
    info = run("docker", "inspect", "-f", '{{index .Config.Labels "kart.revision"}} {{.State.Running}}',
               name, capture=True)
    sha, running = info.split()
    return revision(sha), running == "true"


def idle(info):
    return info["rooms"] == 0 and info["running"] == 0


def stage(release, port):
    require(active()[1] != port, "Refusing to stage on active port")
    name = f"kart-duel-{port}"
    existing, running = container(port)
    config = release / f"online-{port}.conf"
    fallback = release / "fallback.conf"
    if existing:
        require((RELEASES / existing / "REVISION").read_text().strip() == existing, "Unknown container owner")
        if running:
            require(idle(health(port)), "Inactive slot is occupied")
            run("docker", "stop", name)
        run("docker", "rm", name)
    config.unlink(missing_ok=True)
    fallback.unlink(missing_ok=True)
    # Cached candidates may contain an older stage.sh that immediately runs the server.
    run("sh", str(AUTO / "bin/stage.sh"), str(port), cwd=release, timeout=300)
    require(container(port) == (release.name, False), "Candidate must be stopped")


def start_backend(release, port):
    name = f"kart-duel-{port}"
    require(container(port) == (release.name, False), "Backend identity or state changed")
    run("docker", "start", name)
    run("curl", "-fsS", "--retry", "10", "--retry-all-errors", "--retry-delay", "1", "--max-time", "5",
        f"http://127.0.0.1:{port}/api/health")
    check_build(health(port), release)


def drain(port):
    run("docker", "kill", "--signal=USR2", f"kart-duel-{port}")
    for attempt in range(30):
        info = health(port)
        if info["accepting"] is False and idle(info):
            return
        time.sleep(1)
    raise RuntimeError("Backend not drained")


def stop_backend(sha, port):
    require(container(port) == (sha, True), "Backend identity or state changed")
    run("docker", "stop", f"kart-duel-{port}")
    require(container(port) == (sha, False), "Backend still running")


def restore_previous(previous, old_port, selected_port):
    # Stop the candidate before a restart can run recovery on the shared database.
    candidate = 14083 if old_port == 14082 else 14082
    if container(candidate)[1]:
        require(container(candidate)[0] == read("switching"), "Candidate identity changed")
        if selected_port == candidate:
            require(idle(health(candidate)), "Waiting for candidate rooms before rollback")
            drain(candidate)
        stop_backend(read("switching"), candidate)
    if container(old_port)[1]:
        info = health(old_port)
        if not info["accepting"]:
            require(idle(info), "Waiting for remaining rooms before restoring admission")
            stop_backend(previous.name, old_port)
    if not container(old_port)[1]:
        start_backend(previous, old_port)
    if selected_port != old_port:
        run("sh", "select.sh", str(old_port), cwd=previous)
        require(active() == (previous, old_port), "Rollback not confirmed")
        check_build(health(14080), previous)


def recover():
    draining = read("draining")
    if not draining:
        return
    old_sha, old_port = draining.split()
    old_port = int(old_port)
    selected, port = active()
    require(old_port in (14082, 14083) and container(old_port)[0] == old_sha, "Drain identity changed")
    if port == old_port:
        require(selected.name == old_sha, "Active release changed")
        restore_previous(selected, old_port, port)
    else:
        require(selected.name == read("switching"), "Unexpected manual switch")
        try:
            check_build(health(14080), selected)
        except (OSError, ValueError, RuntimeError):
            # select.sh can be interrupted between changing the symlink and reloading nginx.
            restore_previous(RELEASES / old_sha, old_port, port)
            (STATE / "draining").unlink()
            raise
        else:
            if container(old_port)[1]:
                require(idle(health(old_port)), "Previous backend still in use")
                stop_backend(old_sha, old_port)
            save("previous", old_sha)
            save("active", selected.name)
    (STATE / "draining").unlink()


def switch(release, port):
    previous, old_port = active()
    require(previous.name == read("active") and port != old_port, "Manual switch detected")
    require(container(old_port) == (previous.name, True), "Active container changed")
    if not idle(health(old_port)):
        print("Deferring cutover until all rooms are empty", flush=True)
        return False
    stage(release, port)
    require(active() == (previous, old_port) and container(old_port) == (previous.name, True),
            "Active backend changed during preparation")
    if head(SOURCE, "main") != release.name or not idle(health(old_port)):
        return False
    save("switching", release.name)
    save("draining", f"{previous.name} {old_port}")
    try:
        drain(old_port)
        require(active() == (previous, old_port), "Manual switch during drain")
        stop_backend(previous.name, old_port)
        start_backend(release, port)
        run("docker", "update", "--restart=unless-stopped", f"kart-duel-{port}")
        run("sh", "select.sh", str(port), cwd=release)
        require(active() == (release, port), "Cutover not confirmed")
    finally:
        recover()
    return True


def prune():
    keep = {active()[0].name, read("previous"), container(14082)[0], container(14083)[0]}
    for directory in RELEASES.iterdir():
        marker = directory / ".automatic"
        if directory.name not in keep and marker.is_file() and marker.read_text().strip() == directory.name:
            revision(directory.name)
            shutil.rmtree(directory)


def deploy(prepare_only=False):
    if not prepare_only:
        recover()
    previous, old_port = active()
    require(previous.name == read("active"), "Active release changed externally")
    sha = head(SOURCE, "main")
    if sha == read("delivered") == previous.name:
        print(f"Up to date {sha}", flush=True)
        return
    if sha == previous.name and not read("delivered") and not (previous / ".automatic").exists():
        print(f"Keeping existing manual baseline {sha} until main advances", flush=True)
        return
    print(f"Deploying main {sha}", flush=True)
    release = RELEASES / sha
    if not release.exists():
        build(sha)
        package(sha, previous)
        shutil.rmtree(WORK)
    require((release / ".automatic").read_text().strip() == sha, "Unmanaged release")
    run("sha256sum", "--check", "--quiet", "SHA256SUMS", cwd=release, timeout=300)
    if prepare_only or head(SOURCE, "main") != sha:
        return
    port = 14083 if old_port == 14082 else 14082
    publish_pages(release)
    if previous != release:
        if head(SOURCE, "main") != sha or not switch(release, port):
            return
    verify_public(release, True)
    require(active()[0] == release, "Active site changed during verification")
    require(head(PAGES, "gh-pages") == read("pages"), "Unexpected Pages branch change")
    prune()
    save("delivered", sha)
    print(f"Published both sites {sha} · Pages {read('pages')}", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--prepare-only", action="store_true")
    options = parser.parse_args()
    os.umask(0o022)
    with (STATE / "deploy.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        deploy(options.prepare_only)
