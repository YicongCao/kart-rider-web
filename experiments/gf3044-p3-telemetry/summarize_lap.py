"""Summarize a free-run/lap P3563 trace, including teleports and stalls.

Unlike analyze_trace.py this does not need a scripted "phase drift" marker.
It is meant for full-lap attempts where the interesting event is a jump,
teleport, respawn or a frozen kart.

Usage:
  python summarize_lap.py --trace capture/bell_lap2.jsonl.gz \
      --route public/assets/tracks/village_I01/route.json \
      --out capture/bell_lap2.summary.json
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
            if payload.get("kind") != "p3563":
                continue
            if rows and rows[-1]["ms"] == payload["ms"]:
                rows[-1] = payload
            else:
                rows.append(payload)
    return rows


class Route:
    """Web route.json -> P3563 ground plane (x, y)."""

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


def sample(row, t0):
    return {
        "t": round((row["ms"] - t0) / 1000.0, 3),
        "ms": row["ms"],
        "route_s": round(row["route_s"], 2),
        "offset": round(row["offset"], 2),
        "path_distance": round(row.get("path_distance", 0.0), 2),
        "pos": [round(v, 3) for v in row["pos"]],
        "height": round(row["pos"][2], 3),
        "speed": round(row["speed"], 3),
        "surface": row["surface"],
        "yaw_rate": round(row.get("yaw_rate", 0.0), 3),
    }


def ground_distance(a, b):
    return math.hypot(a["pos"][0] - b["pos"][0], a["pos"][1] - b["pos"][1])


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--trace", required=True)
    parser.add_argument("--route", required=True)
    parser.add_argument("--out", required=True)
    parser.add_argument("--route-jump-m", type=float, default=50.0)
    parser.add_argument("--jump-dt", type=float, default=3.0)
    args = parser.parse_args()

    rows = load_rows(args.trace)
    if not rows:
        raise SystemExit("no p3563 rows")
    route = Route(args.route)
    for row in rows:
        row["route_s"], row["offset"], row["path_distance"] = route.project(
            row["pos"][0], row["pos"][1]
        )

    t0 = rows[0]["ms"]
    total_s = route.points[-1][2]
    wraps = []
    discontinuities = []
    for before, after in zip(rows, rows[1:]):
        dt = (after["ms"] - before["ms"]) / 1000.0
        distance = ground_distance(before, after)
        delta_s = after["route_s"] - before["route_s"]
        if dt > args.jump_dt or abs(delta_s) < args.route_jump_m:
            continue
        if before["route_s"] > total_s - 30 and after["route_s"] < 30:
            wraps.append(
                {
                    "dt": round(dt, 4),
                    "before": sample(before, t0),
                    "after": sample(after, t0),
                }
            )
            continue
        implied_speed = distance / dt if dt > 1e-6 else float("inf")
        discontinuities.append(
            {
                "kind": "stacked_route"
                if distance < 30.0
                else "teleport",
                "dt": round(dt, 4),
                "delta_route_s": round(delta_s, 2),
                "ground_distance": round(distance, 2),
                "implied_ground_speed": round(implied_speed, 2),
                "height_delta": round(
                    after["pos"][2] - before["pos"][2], 3
                ),
                "ends_stopped": after["speed"] < 0.5,
                "before": sample(before, t0),
                "after": sample(after, t0),
            }
        )

    cut_rows = [0]
    for discontinuity in discontinuities:
        after_ms = discontinuity["after"]["ms"]
        index = next(
            index for index, row in enumerate(rows) if row["ms"] >= after_ms
        )
        cut_rows.append(index)
    cut_rows.append(len(rows))
    segments = []
    for start, end in zip(cut_rows, cut_rows[1:]):
        chunk = rows[start:end]
        if not chunk:
            continue
        segment_max_height = max(chunk, key=lambda row: row["pos"][2])
        segment_max_speed = max(chunk, key=lambda row: row["speed"])
        segments.append(
            {
                "rows": len(chunk),
                "start": sample(chunk[0], t0),
                "end": sample(chunk[-1], t0),
                "max_route_s": round(
                    max(row["route_s"] for row in chunk), 2
                ),
                "max_height": sample(segment_max_height, t0),
                "max_speed": sample(segment_max_speed, t0),
            }
        )

    first_move = next((row for row in rows if row["speed"] > 1.0), rows[0])
    max_height = max(rows, key=lambda row: row["pos"][2])
    max_speed = max(rows, key=lambda row: row["speed"])
    max_route = max(rows, key=lambda row: row["route_s"])
    final = rows[-1]
    tail = [row for row in rows if row["ms"] >= final["ms"] - 2000]
    tail_speed = max(row["speed"] for row in tail)
    tail_pos = [
        max(row["pos"][axis] for row in tail) - min(row["pos"][axis] for row in tail)
        for axis in range(3)
    ]
    surface_counts = {}
    for row in rows:
        key = str(row["surface"])
        surface_counts[key] = surface_counts.get(key, 0) + 1

    summary = {
        "schema": "gf3044-p3a-lap-summary/v1",
        "build": "P3563",
        "trace": {
            "path": args.trace,
            "rows": len(rows),
            "duration_s": round((rows[-1]["ms"] - rows[0]["ms"]) / 1000.0, 3),
        },
        "route": args.route,
        "start": sample(rows[0], t0),
        "first_move": sample(first_move, t0),
        "max_height": sample(max_height, t0),
        "max_speed": sample(max_speed, t0),
        "max_route_s": sample(max_route, t0),
        "lap_line_wraps": wraps,
        "discontinuities": discontinuities,
        "segments": segments,
        "final": sample(final, t0),
        "final_2s": {
            "max_speed": round(tail_speed, 3),
            "pos_span": [round(v, 3) for v in tail_pos],
        },
        "completed_lap": False,
        "surface_counts": surface_counts,
    }

    with open(args.out, "w", encoding="utf8") as handle:
        json.dump(summary, handle, indent=2, ensure_ascii=False)
    print(json.dumps(summary, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
