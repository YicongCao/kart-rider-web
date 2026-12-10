"""Capture P3563 DriveCameraman and kart state into one aligned JSONL.

Runs two read-only Frida scripts in the same session:
  - camera_hook.js   DriveCameraman update (about 41 Hz)
  - hook_p3563.js    kart force kernel (500 Hz, downsampled here)

Optional --timeline is the same [t, key, down] format accepted by
input_drive.py.  Key events and phase markers are written into the same
JSONL so a camera row can be matched to the kart row and input edge.

Usage on nvidia-yes:
  python capture_camera.py --pid 11904 --scenario camera_straight \
      --out camera_straight.jsonl --duration 10 --timeline straight.json
"""
import argparse
import json
import os
import threading
import time

import frida

from input_drive import KEYS, key

HERE = os.path.dirname(os.path.abspath(__file__))


class TimelinePlayer(threading.Thread):
    def __init__(self, timeline, lead, sink):
        super().__init__(daemon=True)
        self.timeline = timeline
        self.lead = lead
        self.sink = sink
        self.held = set()
        self.done = threading.Event()

    def _emit(self, payload):
        payload["ms"] = int(time.time() * 1000)
        self.sink(payload)

    def run(self):
        base = time.perf_counter() + self.lead
        try:
            for (t, name, down) in self.timeline:
                while True:
                    wait = base + t - time.perf_counter()
                    if wait <= 0:
                        break
                    time.sleep(min(0.05, wait))
                if name not in KEYS:
                    raise ValueError("unknown key %r" % name)
                if down:
                    self.held.add(name)
                key(KEYS[name], bool(down))
                self._emit(
                    {
                        "kind": "input",
                        "key": name,
                        "down": bool(down),
                        "t": t,
                    }
                )
                if not down:
                    self.held.discard(name)
        except Exception as exc:  # noqa: BLE001 - surfaced in the JSONL
            self._emit({"kind": "input_error", "error": str(exc)})
        finally:
            for name in list(self.held):
                key(KEYS[name], False)
                self._emit({"kind": "input", "key": name, "down": False, "t": -1})
            self.done.set()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--pid", type=int, required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--scenario", required=True)
    ap.add_argument("--duration", type=float, default=10.0)
    ap.add_argument("--timeline", default=None)
    ap.add_argument("--lead", type=float, default=1.0)
    ap.add_argument("--camera-hook", default=os.path.join(HERE, "camera_hook.js"))
    ap.add_argument("--vehicle-hook", default=os.path.join(HERE, "hook_p3563.js"))
    ap.add_argument("--vehicle-every", type=int, default=5)
    ap.add_argument("--no-vehicle", action="store_true")
    args = ap.parse_args()

    os.makedirs(os.path.dirname(os.path.abspath(args.out)) or ".", exist_ok=True)
    out = open(args.out, "w", encoding="utf8")
    lock = threading.Lock()
    counts = {"camera": 0, "p3563": 0, "other": 0}

    header = {
        "header": {
            "scenario": args.scenario,
            "pid": args.pid,
            "started_ms": int(time.time() * 1000),
            "frida": frida.__version__,
            "cameraHook": os.path.basename(args.camera_hook),
            "vehicleHook": os.path.basename(args.vehicle_hook),
            "vehicleEvery": args.vehicle_every,
            "timeline": args.timeline,
            "note": (
                "P3563 DriveCameraman is a behavioural proxy; "
                "not a GF3044 bit-exact oracle"
            ),
        }
    }

    def write(payload):
        with lock:
            out.write(
                json.dumps(payload, separators=(",", ":"), ensure_ascii=False)
                + "\n"
            )
            out.flush()

    write(header)

    def make_handler(source):
        def on_message(message, data):
            if message.get("type") != "send":
                write({"kind": "frida_error", "source": source, "message": message})
                return
            payload = message["payload"]
            kind = payload.get("kind")
            if source == "vehicle" and kind == "p3563":
                counts["p3563"] += 1
                if counts["p3563"] % max(args.vehicle_every, 1):
                    return
            elif source == "camera" and kind == "camera":
                counts["camera"] += 1
            else:
                counts["other"] += 1
            payload["src"] = source
            write(payload)
            if kind in ("camera_ident", "camera_ready", "ident", "ready"):
                print(
                    "HOOK", source, json.dumps(payload, ensure_ascii=False)[:1200],
                    flush=True,
                )
            if kind in ("camera_error",) or "error" in payload:
                print("HOOK-ERROR", source, payload, flush=True)

        return on_message

    device = frida.get_local_device()
    session = device.attach(args.pid)
    scripts = []
    hooks = [("camera", args.camera_hook)]
    if not args.no_vehicle:
        hooks.append(("vehicle", args.vehicle_hook))
    for source, path in hooks:
        with open(path, "r", encoding="utf8") as fh:
            source_text = fh.read()
        script = session.create_script(source_text)
        script.on("message", make_handler(source))
        script.load()
        scripts.append((source, script))
        if source == "vehicle":
            script.post({"type": "config", "snapEvery": 0})
    print("SCRIPTS-READY", [s for s, _ in scripts], flush=True)

    player = None
    if args.timeline:
        with open(args.timeline, "r", encoding="utf8") as fh:
            timeline = json.load(fh)
        player = TimelinePlayer(timeline, args.lead, write)
        player.start()

    started = time.time()
    try:
        while time.time() - started < args.duration:
            time.sleep(0.1)
    except KeyboardInterrupt:
        pass
    if player and not player.done.is_set():
        player.done.wait(timeout=5)
    session.detach()
    out.close()
    print(
        "DONE",
        args.out,
        json.dumps(counts),
        "bytes=%d" % os.path.getsize(args.out),
        flush=True,
    )


if __name__ == "__main__":
    main()
