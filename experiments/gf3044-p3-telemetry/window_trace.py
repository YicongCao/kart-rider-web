"""Slice and merge P3-A JSONL traces by millisecond timestamp.

All capture rows carry ``ms`` (Date.now on nvidia-yes), so camera rows,
kart rows, driver ticks and input markers can be aligned across separate
Frida sessions.  This utility keeps the same schema and only selects a
window; it never synthesises values.
"""
import argparse
import json
import os


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--in", dest="inputs", action="append", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--start-ms", type=int, required=True)
    ap.add_argument("--end-ms", type=int, required=True)
    ap.add_argument("--label", default="")
    ap.add_argument(
        "--downsample",
        action="append",
        default=[],
        help="kind:every, e.g. p3563:5 (keep every 5th row of that kind)",
    )
    args = ap.parse_args()

    downsample = {}
    for spec in args.downsample:
        kind, every = spec.split(":", 1)
        downsample[kind] = max(int(every), 1)

    counters = {}
    rows = []
    kept = {}
    for path in args.inputs:
        with open(path, "r", encoding="utf8") as fh:
            for line in fh:
                if not line.strip():
                    continue
                row = json.loads(line)
                ms = row.get("ms")
                if not isinstance(ms, int) or not (args.start_ms <= ms <= args.end_ms):
                    continue
                kind = row.get("kind")
                counters[kind] = counters.get(kind, 0) + 1
                every = downsample.get(kind, 1)
                if counters[kind] % every:
                    continue
                kept[kind] = kept.get(kind, 0) + 1
                rows.append(row)

    rows.sort(key=lambda row: row.get("ms", 0))
    os.makedirs(os.path.dirname(os.path.abspath(args.out)) or ".", exist_ok=True)
    with open(args.out, "w", encoding="utf8") as fh:
        header = {
            "header": {
                "kind": "window",
                "label": args.label,
                "startMs": args.start_ms,
                "endMs": args.end_ms,
                "durationMs": args.end_ms - args.start_ms,
                "inputs": [os.path.basename(p) for p in args.inputs],
                "downsample": downsample,
                "kept": kept,
            }
        }
        fh.write(json.dumps(header, separators=(",", ":")) + "\n")
        for row in rows:
            fh.write(json.dumps(row, separators=(",", ":"), ensure_ascii=False) + "\n")
    print("WROTE", args.out, "rows", kept, "bytes", os.path.getsize(args.out))


if __name__ == "__main__":
    main()
