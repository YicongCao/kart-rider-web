import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

import build
import release


OLD = "a" * 40
NEW = "b" * 40
EMPTY = {"rooms": 0, "running": 0, "accepting": True, "build": "rules:wasm:scene:simulation"}


def local_git(*args, cwd=None, timeout=30):
    return subprocess.check_output(["git", *args], cwd=cwd, text=True, timeout=timeout).strip()


class Deployment(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.state = self.root / "state"
        self.state.mkdir()
        self.releases = self.root / "releases"
        self.active = self.root / "active"
        self.work = self.root / "work"
        self.previous = self.releases / OLD
        self.target = self.releases / NEW
        self.previous.mkdir(parents=True)
        self.active.symlink_to(self.previous / "online-14082.conf")
        self.enterContext(patch.multiple(release, AUTO=self.root, STATE=self.state, RELEASES=self.releases,
                                         ACTIVE=self.active, WORK=self.work))
        self.enterContext(patch.multiple(build, AUTO=self.root, WORK=self.work, RELEASES=self.releases))
        release.save("active", OLD)
        release.save("delivered", OLD)
        self.command = self.enterContext(patch.object(release, "run"))
        self.head = self.enterContext(patch.object(release, "head", return_value=NEW))
        self.health = self.enterContext(patch.object(release, "health", return_value=EMPTY))
        self.container = self.enterContext(patch.object(release, "container", return_value=(OLD, True)))

    def make_target(self, **fields):
        (self.target / "online/site").mkdir(parents=True, exist_ok=True)
        (self.target / "online/site/duel.json").write_text(json.dumps({
            "wasm": "wasm", "scene": "scene", "simulation": "simulation", **fields,
        }))
        (self.target / ".automatic").write_text(NEW)

    def test_v2_requires_exact_build_id_and_accepting_backend(self):
        build_id = "a" * 64
        self.make_target(buildId=build_id)
        release.check_build(dict(EMPTY, build=build_id, rooms=5, running=5), self.target)
        for info in (EMPTY, dict(EMPTY, build="b" * 64), dict(EMPTY, build="prefix:" + build_id),
                     dict(EMPTY, build=build_id, accepting=False), {"accepting": True}):
            with self.subTest(info=info), self.assertRaisesRegex(RuntimeError, "Backend build mismatch"):
                release.check_build(info, self.target)

    def test_invalid_build_id_never_falls_back_to_v1(self):
        for value in (None, "", "a" * 63, "z" * 64, EMPTY["build"]):
            with self.subTest(value=value):
                self.make_target(buildId=value)
                for backend in (value, EMPTY["build"]):
                    with self.assertRaisesRegex(RuntimeError, "Backend build mismatch"):
                        release.check_build(dict(EMPTY, build=backend), self.target)

    def test_v1_requires_matching_suffix_and_accepting_backend(self):
        self.make_target()
        release.check_build(EMPTY, self.target)
        for info in (dict(EMPTY, build="rules:wasm:scene:other"), dict(EMPTY, accepting=False)):
            with self.assertRaisesRegex(RuntimeError, "Backend build mismatch"):
                release.check_build(info, self.target)

    def test_package_v2_with_installed_five_room_template(self):
        practice = self.work / "dist-time-trial"
        site = self.work / "dist-online/site"
        for directory, mode in ((practice, "time-trial"), (site, "online")):
            directory.mkdir(parents=True)
            (directory / "index.html").touch()
            (directory / "version.json").write_text(json.dumps({"mode": mode}))
        (practice / ".nojekyll").touch()
        (site.parent / "server.cjs").touch()
        (site / "mp-v2").mkdir()
        (site / "mp-v2/karts.bin").write_bytes(b"karts")
        (site / "mp-v2/track.trk").write_bytes(b"track")
        (site / "duel.wasm").write_bytes(b"wasm")
        (site / "duel.bin").write_bytes(b"scene")
        (site / "online-catalog.json").write_text(json.dumps({"buildId": "a" * 64}))
        manifest = {"buildId": "a" * 64, "rules": "b" * 64, "simulation": "c" * 64,
                    "wasm": build.digest(site / "duel.wasm"), "scene": build.digest(site / "duel.bin"),
                    "catalog": build.digest(site / "online-catalog.json"),
                    "karts": build.digest(site / "mp-v2/karts.bin"), "tracks": "d" * 64}
        (site / "duel.json").write_text(json.dumps(manifest))
        # The installer places build.py next to the reviewed templates.
        with patch.object(build, "__file__", str(Path(__file__).resolve().parents[1] / "build.py")):
            build.package(NEW, self.previous)
        template = (self.target / "stage.sh").read_text()
        self.assertIn("--env ROOM_LIMIT=5 ", template)
        self.assertIn("docker create ", template)
        self.assertIn("--restart=no", template)
        self.assertNotRegex(template, r"docker (?:run|start)\b|/api/health")
        for name in ("online-catalog.json", "mp-v2/karts.bin", "mp-v2/track.trk"):
            self.assertEqual((self.target / "online/site" / name).read_bytes(), (site / name).read_bytes())
        release.check_build(dict(EMPTY, build=manifest["buildId"]), self.target)

    def test_unchanged_main_is_read_only(self):
        self.head.return_value = OLD
        release.deploy()
        self.command.assert_not_called()
        self.head.assert_called_once_with(build.SOURCE, "main")

    def test_installer_help_and_missing_transport(self):
        command = [sys.executable, "-IS", str(Path(__file__).with_name("install.py"))]
        help_text = subprocess.check_output([*command, "--help"], text=True)
        self.assertIn("cv_ssh", help_text)
        result = subprocess.run([*command, "prepare"], text=True, capture_output=True)
        self.assertEqual(result.returncode, 2)
        self.assertIn("PYTHONPATH", result.stderr)
        self.assertNotIn("Traceback", result.stderr)

    def test_manual_install_at_current_main_waits_for_new_commit(self):
        (self.state / "delivered").unlink()
        self.head.return_value = OLD
        release.deploy()
        self.command.assert_not_called()
        self.assertFalse(release.read("delivered"))
        self.assertFalse((self.previous / ".automatic").exists())

    def test_build_failure_never_publishes(self):
        with patch.object(release, "build", side_effect=RuntimeError("failed build")):
            with self.assertRaisesRegex(RuntimeError, "failed build"):
                release.deploy()
        self.command.assert_not_called()
        self.assertEqual(release.read("delivered"), OLD)

    def test_newer_main_skips_old_staged_release(self):
        self.make_target()
        self.head.side_effect = [NEW, "c" * 40]
        with patch.object(release, "stage") as stage:
            release.deploy()
            stage.assert_not_called()

    def test_manual_practice_or_rollback_is_respected(self):
        self.active.unlink()
        self.active.symlink_to(self.previous / "fallback.conf")
        with self.assertRaisesRegex(RuntimeError, "Practice"):
            release.deploy()
        self.head.assert_not_called()

    def test_active_room_and_lobby_prevent_cutover(self):
        self.make_target()
        for rooms, running in ((1, 0), (1, 1), (5, 0), (5, 5)):
            self.health.return_value = dict(EMPTY, rooms=rooms, running=running)
            self.assertFalse(release.switch(self.target, 14083))
        self.command.assert_not_called()

    def simulate_backends(self, *, legacy=False, failure=None):
        self.make_target(buildId="c" * 64)
        (self.target / "REVISION").write_text(NEW)
        (self.target / "stage.sh").write_text("exit 1")  # stale cached release
        (self.previous / "online/site").mkdir(parents=True)
        manifest = {"wasm": "wasm", "scene": "scene", "simulation": "simulation"}
        if not legacy:
            manifest["buildId"] = "d" * 64
        (self.previous / "online/site/duel.json").write_text(json.dumps(manifest))
        self.slots = {14082: (OLD, True), 14083: ("", False)}
        self.container.side_effect = self.slots.__getitem__
        self.old_info = dict(EMPTY, build=manifest.get("buildId", EMPTY["build"]))
        self.new_info = dict(EMPTY, build="c" * 64)
        self.events = []

        def status(port):
            if port == 14080:
                port = release.active()[1]
                if port == 14083 and failure == "reload":
                    raise OSError("proxy reload interrupted")
            self.assertTrue(self.slots[port][1], "health requested before activation")
            return self.old_info if port == 14082 else self.new_info

        def command(*args, **options):
            if args[0] in ("curl", "sha256sum"):
                return
            if args[0] == "sh":
                port = int(args[2])
                if args[1] == str(self.root / "bin/stage.sh"):
                    self.assertEqual(options["cwd"], self.target)
                    self.events.append("prepare")
                    self.slots[port] = (NEW, False)
                    if failure == "new room":
                        self.old_info.update(rooms=1, running=1)
                    return
                self.assertEqual(args[1], "select.sh")
                self.events.append("select")
                if failure == "proxy" and port == 14083:
                    raise RuntimeError("bad proxy")
                self.active.unlink()
                self.active.symlink_to(options["cwd"] / f"online-{port}.conf")
                return
            self.assertEqual(args[0], "docker")
            port = int(args[-1].split("-")[-1])
            sha, running = self.slots[port]
            action = args[1]
            self.events.append(f"{action} {port}")
            if action == "kill":
                self.assertEqual(args[2], "--signal=USR2")
                status(port)["accepting"] = False
            elif action == "stop":
                self.assertTrue(running)
                if port == 14082:
                    self.assertFalse(self.old_info["accepting"])
                    self.assertTrue(release.idle(self.old_info))
                    if failure == "stop":
                        return
                self.slots[port] = (sha, False)
            elif action == "start":
                self.assertFalse(any(live for _, live in self.slots.values()), "concurrent writers")
                if port == 14083 and failure == "start":
                    raise RuntimeError("failed start")
                self.slots[port] = (sha, True)
                if port == 14082:
                    self.old_info["accepting"] = True
                if port == 14083 and failure == "build":
                    self.new_info["build"] = "e" * 64
            else:
                self.assertEqual(args[1:3], ("update", "--restart=unless-stopped"))

        self.health.side_effect = status
        self.command.side_effect = command

    def assert_restored(self):
        self.assertFalse(release.read("draining"))
        self.assertEqual(release.active(), (self.previous, 14082))
        self.assertEqual(self.slots, {14082: (OLD, True), 14083: (NEW, False)})
        self.assertTrue(self.old_info["accepting"])

    def test_v2_to_v2_deploy_starts_only_after_previous_writer_exits(self):
        self.simulate_backends()
        self.head.side_effect = lambda url, branch: NEW if branch == "main" else OLD
        release.save("pages", OLD)
        with patch.multiple(release, publish_pages=Mock(), verify_public=Mock(), prune=Mock()):
            release.deploy()
        self.assertEqual(self.events, ["prepare", "kill 14082", "stop 14082", "start 14083",
                                       "update 14083", "select"])
        self.assertEqual(release.read("delivered"), NEW)
        self.assertEqual(release.read("previous"), OLD)

    def test_v1_to_v2(self):
        self.simulate_backends(legacy=True)
        self.assertTrue(release.switch(self.target, 14083))
        self.assertEqual(release.read("active"), NEW)

    def test_room_opened_during_preparation_defers_activation(self):
        self.simulate_backends(failure="new room")
        self.assertFalse(release.switch(self.target, 14083))
        self.assertEqual(self.events, ["prepare"])
        self.assert_restored()

    def test_failed_start_restores_previous_admission(self):
        self.simulate_backends(failure="start")
        with self.assertRaisesRegex(RuntimeError, "failed start"):
            release.switch(self.target, 14083)
        self.assert_restored()

    def test_unconfirmed_stop_blocks_candidate_and_can_retry_restoration(self):
        self.simulate_backends(failure="stop")
        with self.assertRaisesRegex(RuntimeError, "Backend still running"):
            release.switch(self.target, 14083)
        self.assertNotIn("start 14083", self.events)
        self.assertTrue(release.read("draining"))
        self.slots[14082] = (OLD, False)
        release.recover()
        self.assert_restored()

    def test_failed_health_stops_candidate_before_restoring_v1(self):
        self.simulate_backends(legacy=True, failure="build")
        with self.assertRaisesRegex(RuntimeError, "Backend build mismatch"):
            release.switch(self.target, 14083)
        self.assert_restored()

    def test_failed_selection_restores_previous_admission(self):
        self.simulate_backends(failure="proxy")
        with self.assertRaisesRegex(RuntimeError, "bad proxy"):
            release.switch(self.target, 14083)
        self.assert_restored()

    def test_interrupted_activation_restores_old_writer_once(self):
        self.simulate_backends()
        self.slots.update({14082: (OLD, False), 14083: (NEW, True)})
        release.save("draining", OLD + " 14082")
        release.save("switching", NEW)
        release.recover()
        release.recover()
        self.assertEqual(self.events, ["stop 14083", "start 14082"])
        self.assert_restored()

    def test_interrupted_proxy_reload_restores_previous_pointer_and_admission(self):
        self.simulate_backends(failure="reload")
        with self.assertRaisesRegex(OSError, "proxy reload interrupted"):
            release.switch(self.target, 14083)
        self.assertEqual(self.events[-3:], ["stop 14083", "start 14082", "select"])
        self.assert_restored()

    def test_recover_after_switch_does_not_restart_new_server(self):
        self.simulate_backends()
        self.slots.update({14082: (OLD, False), 14083: (NEW, True)})
        self.active.unlink()
        self.active.symlink_to(self.target / "online-14083.conf")
        release.save("draining", OLD + " 14082")
        release.save("switching", NEW)
        release.recover()
        release.recover()
        self.command.assert_not_called()
        self.assertEqual(release.read("previous"), OLD)
        self.assertEqual(release.read("active"), NEW)

    def test_unrelated_pages_commit_blocks_push(self):
        release.save("pages", OLD)
        with self.assertRaisesRegex(RuntimeError, "externally"):
            release.publish_pages(self.target)

    def test_real_pages_git_push_and_retry_after_lost_response(self):
        site = self.target / "practice"
        site.mkdir(parents=True)
        (site / ".nojekyll").touch()
        (site / "revision.txt").write_text(NEW)
        (site / "한글.png").write_bytes(b"asset")
        remote = str(self.root / "pages.git")
        local_git("init", "-q", "--bare", "--initial-branch=gh-pages", remote)
        initial = self.root / "initial"
        local_git("init", "-q", "--initial-branch=gh-pages", str(initial))
        (initial / "obsolete").touch()
        local_git("add", ".", cwd=initial)
        local_git("-c", "user.name=qa", "-c", "user.email=qa@localhost", "commit", "-qm", "first", cwd=initial)
        local_git("push", "-q", remote, "gh-pages", cwd=initial)
        local_git("clone", "-q", "--bare", remote, str(self.root / "git/kart.git"))
        baseline = local_git("rev-parse", "HEAD", cwd=initial)
        release.save("pages", baseline)

        def get_head(url, branch):
            return NEW if url == build.SOURCE else local_git("ls-remote", url, f"refs/heads/{branch}").split()[0]

        def interrupted(*args, **options):
            output = local_git(*args, **options)
            if "push" in args:
                raise OSError("lost response")
            return output

        self.head.side_effect = get_head
        with patch.multiple(release, PAGES=remote, git=interrupted, verify_public=Mock()):
            with self.assertRaisesRegex(OSError, "lost response"):
                release.publish_pages(self.target)
            pushed = get_head(remote, "gh-pages")
            self.assertNotEqual(pushed, baseline)
            self.assertEqual(release.read("pages"), baseline)
            release.publish_pages(self.target)
            release.publish_pages(self.target)
            self.assertEqual(release.read("pages"), pushed)
            self.assertEqual(local_git("rev-list", "--count", "HEAD", cwd=remote), "2")
            files = local_git("-c", "core.quotePath=false", "ls-tree", "--name-only", "HEAD", cwd=remote)
            self.assertEqual(set(files.splitlines()), {".nojekyll", "revision.txt", "한글.png"})

    def test_reject_unexpected_output(self):
        site = self.root / "site"
        site.mkdir()
        (site / "index.html").touch()
        (site / ".nojekyll").touch()
        (site / "version.json").write_text('{"mode":"time-trial"}')
        build.validate_site(site, "time-trial")
        for name in ("duel.json", ".github", "CNAME", "server.cjs"):
            (site / name).touch()
            with self.assertRaises(RuntimeError):
                build.validate_site(site, "time-trial")
            (site / name).unlink()
        os.symlink(self.state, site / "link")
        with self.assertRaisesRegex(RuntimeError, "link"):
            build.validate_site(site, "time-trial")


if __name__ == "__main__":
    unittest.main()
