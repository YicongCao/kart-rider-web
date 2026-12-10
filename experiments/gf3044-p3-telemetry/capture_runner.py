"""GF3044 P3-A telemetry capture runner (Frida Python API, read-only).

Usage on nvidia-yes:
  python capture_runner.py attach --out C:\\Users\\iDiot\\gf3044-p3\\s1.jsonl \
      --scenario straight --snap-every 10 --duration 25
  python capture_runner.py spawn  --out ... [--exe <path>] [--cwd <dir>]

The hook is read-only (no memory writes, no call replacement beyond
Interceptor probes). Pointer protection is handled by the input driver, not
here; this script only attaches and logs. It writes one JSON object per line:
  {"ident": {...}}           module identity checks (first line)
  {"kind":"lat"|"long",...}  captured call
  {"marker": "..."}          scenario markers posted by the input driver
"""
import argparse
import json
import os
import sys
import time

import frida

HERE = os.path.dirname(os.path.abspath(__file__))


def load_hook():
    with open(os.path.join(HERE, "hook.js"), "r", encoding="utf8") as fh:
        return fh.read()


def on_message(fh, msg, data):
    if msg.get("type") == "send":
        payload = msg["payload"]
        fh.write(json.dumps(payload, separators=(",", ":"), ensure_ascii=False) + "\n")
        fh.flush()
        if "error" in payload:
            print("HOOK-ERROR", payload["error"], flush=True)
        if "ident" in payload:
            print("IDENT", json.dumps(payload["ident"], ensure_ascii=False), flush=True)
        if "marker" in payload:
            print("MARKER", payload["marker"], flush=True)
        if "ready" in payload:
            print("HOOK-READY", payload.get("lat"), payload.get("long"), flush=True)
    elif msg.get("type") == "error":
        print("FRIDA-ERROR", msg.get("description"), flush=True)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("mode", choices=["attach", "spawn"])
    ap.add_argument("--out", required=True)
    ap.add_argument("--scenario", default="raw")
    ap.add_argument("--snap-every", type=int, default=0)
    ap.add_argument("--duration", type=float, default=0)
    ap.add_argument("--exe", default=None)
    ap.add_argument("--cwd", default=None)
    ap.add_argument("--args", nargs="*", default=[])
    ap.add_argument("--proc", default="KartRider.exe")
    args = ap.parse_args()

    out_dir = os.path.dirname(os.path.abspath(args.out))
    os.makedirs(out_dir, exist_ok=True)

    device = frida.get_local_device()
    session = None
    pid = None
    if args.mode == "attach":
        try:
            session = device.attach(args.proc)
            pid = session.pid
        except frida.ProcessNotFoundError:
            print("ATTACH-FAILED process-not-found", flush=True)
            sys.exit(2)
    else:
        pid = device.spawn([args.exe] + args.args, cwd=args.cwd)
        session = device.attach(pid)
        device.resume(pid)

    with open(args.out, "w", encoding="utf8") as fh:
        script = session.create_script(load_hook())
        script.on("message", lambda m, d: on_message(fh, m, d))
        script.load()
        if args.snap_every > 0:
            script.post({"type": "config", "snapEvery": args.snap_every})
        fh.write(json.dumps(
            {"header": {"scenario": args.scenario, "pid": pid,
                        "started_ms": int(time.time() * 1000)}}) + "\n")
        fh.flush()
        print(f"RUNNING pid={pid} scenario={args.scenario} out={args.out}", flush=True)
        if args.duration > 0:
            time.sleep(args.duration)
        else:
            print("press Ctrl+C to stop", flush=True)
            while True:
                time.sleep(1)
    session.detach()
    print("DONE", args.out, flush=True)


if __name__ == "__main__":
    main()
