"""P3563 real-machine telemetry runner (Frida 17 Python API, read-only).

Usage on nvidia-yes:
  python capture_p3563.py --pid 23252 --scenario straight \
      --out C:\\Users\\iDiot\\gf3044-p3\\straight.jsonl --duration 30

The script attaches, loads hook_p3563.js, and writes JSONL.  It never writes
process memory.  Markers from input_drive.py are merged offline by timestamp.
"""
import argparse
import json
import os
import sys
import time

import frida

HERE = os.path.dirname(os.path.abspath(__file__))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--pid", type=int, required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--scenario", default="raw")
    ap.add_argument("--duration", type=float, default=0)
    ap.add_argument("--snap-every", type=int, default=50)
    ap.add_argument("--snap-size", type=int, default=0x1000)
    ap.add_argument("--hook", default=os.path.join(HERE, "hook_p3563.js"))
    args = ap.parse_args()

    out_dir = os.path.dirname(os.path.abspath(args.out))
    if out_dir:
        os.makedirs(out_dir, exist_ok=True)

    with open(args.hook, "r", encoding="utf8") as fh:
        hook_source = fh.read()

    device = frida.get_local_device()
    session = device.attach(args.pid)

    with open(args.out, "w", encoding="utf8") as out:
        header = {
            "header": {
                "scenario": args.scenario,
                "pid": args.pid,
                "started_ms": int(time.time() * 1000),
                "frida": frida.__version__,
                "hook": os.path.basename(args.hook),
                "snapEvery": args.snap_every,
                "snapSize": args.snap_size,
            }
        }
        out.write(json.dumps(header, separators=(",", ":")) + "\n")
        out.flush()

        def on_message(msg, data):
            if msg.get("type") == "send":
                payload = msg["payload"]
                out.write(
                    json.dumps(payload, separators=(",", ":"), ensure_ascii=False) + "\n"
                )
                out.flush()
                if "ident" in payload:
                    print("IDENT", json.dumps(payload["ident"], ensure_ascii=False), flush=True)
                if "ready" in payload:
                    print("HOOK-READY", json.dumps(payload, ensure_ascii=False), flush=True)
                if "error" in payload:
                    print("HOOK-ERROR", payload["error"], flush=True)
            elif msg.get("type") == "error":
                print("FRIDA-ERROR", msg.get("description"), flush=True)

        script = session.create_script(hook_source)
        script.on("message", on_message)
        script.load()
        script.post(
            {
                "type": "config",
                "snapEvery": args.snap_every,
                "snapSize": args.snap_size,
            }
        )
        print(
            "RUNNING pid=%d scenario=%s out=%s" % (args.pid, args.scenario, args.out),
            flush=True,
        )
        try:
            if args.duration > 0:
                time.sleep(args.duration)
            else:
                while True:
                    time.sleep(1)
        except KeyboardInterrupt:
            pass

    session.detach()
    print("DONE", args.out, flush=True)


if __name__ == "__main__":
    main()
