"""Summarize a P3563 JSONL trace against the Web route centreline.

Usage:
  python analyze_trace.py --trace capture/corner11.jsonl.gz \
      --drive capture/corner11.drive.jsonl \
      --route public/assets/tracks/village/route.json \
      --out capture/corner11.summary.json \
      --window-out capture/corner11.window.jsonl

The route file uses Web coordinates (x, y-up, z).  P3563 uses (x, y-forward,
z-up), so the ground-plane point is (x, -z).
"""
import argparse
import gzip
import json
import math


def load_rows(path):
    rows = []
    opener = gzip.open if path.endswith(".gz") else open
    with opener(path, "rt", encoding="utf8") as handle:
        for line in handle:
            payload = json.loads(line)
            if payload.get("kind") == "p3563":
                if rows and rows[-1]["ms"] == payload["ms"]:
                    rows[-1] = payload
                else:
                    rows.append(payload)
    return rows


class Route:
    def __init__(self, path):
        with open(path, "r", encoding="utf8") as handle:
            route = json.load(handle)["points"]
        self.points = [(p["p"][0], -p["p"][2], p["s"]) for p in route]
        self.forward = [(p["f"][0], -p["f"][2]) for p in route]

    def project(self, x, y):
        best_distance = float("inf")
        best = (0, 0.0)
        for index in range(len(self.points) - 1):
            ax, ay, _ = self.points[index]
            bx, by, _ = self.points[index + 1]
            vx, vy = bx - ax, by - ay
            length2 = vx * vx + vy * vy
            t = ((x - ax) * vx + (y - ay) * vy) / length2 if length2 else 0.0
            t = max(0.0, min(1.0, t))
            distance = (x - (ax + t * vx)) ** 2 + (y - (ay + t * vy)) ** 2
            if distance < best_distance:
                best_distance = distance
                best = (index, t)
        index, t = best
        s = self.points[index][2] + (
            self.points[index + 1][2] - self.points[index][2]
        ) * t
        fx, fy = self.forward[index]
        offset = (x - self.points[index][0]) * fy - (
            y - self.points[index][1]
        ) * fx
        return s, offset, math.sqrt(best_distance)


def annotate(rows, route):
    for row in rows:
        row["route_s"], row["offset"], row["path_distance"] = route.project(
            row["pos"][0], row["pos"][1]
        )
        fwd = row["fwd"]
        length = math.hypot(fwd[0], fwd[1])
        if length > 1e-6:
            fx, fy = fwd[0] / length, fwd[1] / length
        else:
            fx, fy = 0.0, 1.0
        right_x, right_y = fy, -fx
        row["fwd_h"] = [fx, fy]
        row["v_fwd_h"] = row["vel"][0] * fx + row["vel"][1] * fy
        row["v_lat_h"] = row["vel"][0] * right_x + row["vel"][1] * right_y
        row["slip_h_deg"] = math.degrees(
            math.atan2(row["v_lat_h"], row["v_fwd_h"])
        ) if abs(row["v_fwd_h"]) > 0.05 else None
        row["heading_deg"] = math.degrees(math.atan2(fy, fx))


def find_first_decel(rows, after_ms, window_ms, threshold):
    for before, after in zip(rows, rows[1:]):
        if after["ms"] < after_ms or after["ms"] > after_ms + window_ms:
            continue
        if before["speed"] - after["speed"] > threshold:
            return before, after
    return None


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--trace", required=True)
    parser.add_argument("--drive", required=True)
    parser.add_argument("--route", required=True)
    parser.add_argument("--out", required=True)
    parser.add_argument("--window-out", default=None)
    parser.add_argument("--window-seconds", type=float, default=4.0)
    args = parser.parse_args()

    rows = load_rows(args.trace)
    route = Route(args.route)
    annotate(rows, route)

    drivers = [json.loads(line) for line in open(args.drive, encoding="utf8")]
    markers = [
        item
        for item in drivers
        if item.get("marker")
        and (
            "phase" in item["marker"]
            or "abort" in item["marker"]
            or "done" in item["marker"]
        )
    ]
    turnin = next(
        (item["ms"] for item in markers if item["marker"].startswith("phase drift")),
        None,
    )
    if turnin is None:
        raise SystemExit("no 'phase drift' marker in drive log")

    window = [
        row
        for row in rows
        if turnin - 2500 <= row["ms"] <= turnin + args.window_seconds * 1000
    ]
    at_turnin = min(window, key=lambda row: abs(row["ms"] - turnin))
    hit = find_first_decel(rows, turnin, 3000, 4.0)

    def sample(row):
        return {
            "t": round((row["ms"] - turnin) / 1000.0, 3),
            "route_s": round(row["route_s"], 2),
            "offset": round(row["offset"], 2),
            "speed": round(row["speed"], 3),
            "fwd_h": [round(v, 4) for v in row["fwd_h"]],
            "v_fwd_h": round(row["v_fwd_h"], 3),
            "v_lat_h": round(row["v_lat_h"], 3),
            "slip_h_deg": None
            if row["slip_h_deg"] is None
            else round(row["slip_h_deg"], 1),
            "heading_deg": round(row["heading_deg"], 1),
            "yaw_rate": round(row["yaw_rate"], 3),
            "surface": row["surface"],
            "pos": [round(v, 2) for v in row["pos"]],
        }

    surface_counts = {}
    for row in rows:
        surface_counts[str(row["surface"])] = (
            surface_counts.get(str(row["surface"]), 0) + 1
        )

    summary = {
        "schema": "gf3044-p3a-trace-summary/v1",
        "build": "P3563",
        "trace": {
            "path": args.trace,
            "rows": len(rows),
            "duration_s": round((rows[-1]["ms"] - rows[0]["ms"]) / 1000.0, 3),
        },
        "markers": markers,
        "turnin": sample(at_turnin),
        "first_decel": None,
        "max_offset": None,
        "surface_counts": surface_counts,
    }
    if hit:
        before, after = hit
        summary["first_decel"] = {
            "before": sample(before),
            "after": sample(after),
            "delta_speed": round(before["speed"] - after["speed"], 3),
        }
    if window:
        extreme = max(window, key=lambda row: abs(row["offset"]))
        summary["max_offset"] = sample(extreme)

    with open(args.out, "w", encoding="utf8") as handle:
        json.dump(summary, handle, indent=2, ensure_ascii=False)
    print(json.dumps(summary, indent=2, ensure_ascii=False))

    if args.window_out:
        with open(args.window_out, "w", encoding="utf8") as handle:
            last_ms = None
            for row in window:
                if last_ms is not None and row["ms"] - last_ms < 50:
                    continue
                handle.write(json.dumps(sample(row), separators=(",", ":")) + "\n")
                last_ms = row["ms"]


if __name__ == "__main__":
    main()
