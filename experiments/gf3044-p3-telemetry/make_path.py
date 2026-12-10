"""Convert an official aiPath KAP into a P3563 waypoint file for the driver.

The KAP positions are already in the Web world space used by
public/assets/tracks/<track>/route.json.  P3563 uses X/Y as the ground plane
and Z as height, so a Web point (x, y_up, z) becomes (x, -z) for driving.

Usage:
  python make_path.py --kap <village_R01_1.kap> --track-id village_R01 \
      --route public/assets/tracks/village/route.json \
      --turnin-route-s 3546 --out capture/village_R01_ai1.path.json
"""
import argparse
import json
import math
import os
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
sys.path.insert(0, os.path.join(ROOT, "scripts", "gf3044"))

from ai_path import decode_kap  # noqa: E402


def first_lap(points, min_distance=3000.0):
    """Split at the first return to the start after min_distance."""
    distances = [math.dist(a, b) for a, b in zip(points, points[1:])]
    cumulative = [0.0]
    for distance in distances:
        cumulative.append(cumulative[-1] + distance)
    for index in range(1, len(points)):
        if cumulative[index] > min_distance and math.dist(points[index], points[0]) < 8:
            return points[: index + 1], cumulative[: index + 1]
    return points, cumulative


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--kap", required=True)
    parser.add_argument("--track-id", required=True)
    parser.add_argument("--route", required=True)
    parser.add_argument("--turnin-route-s", type=float, default=3546)
    parser.add_argument("--turnin-lead-m", type=float, default=8.0)
    parser.add_argument("--out", required=True)
    parser.add_argument("--single-lap", action="store_true")
    args = parser.parse_args()

    with open(args.kap, "rb") as handle:
        path = decode_kap(handle.read(), args.track_id)
    points, cumulative = first_lap(
        path.points, 800.0 if args.single_lap else 3000.0
    )

    with open(args.route, "r", encoding="utf8") as handle:
        route = json.load(handle)
    route_point = next(
        point for point in route["points"] if point["s"] >= args.turnin_route_s
    )

    nearest = min(
        range(len(points)), key=lambda index: math.dist(points[index], route_point["p"])
    )
    turnin_s = max(0.0, cumulative[nearest] - args.turnin_lead_m)

    payload = {
        "track": args.track_id,
        "source": os.path.basename(args.kap),
        "laps": path.laps,
        "lap_points": len(points),
        "lap_length": cumulative[-1],
        "turnin_route_s": args.turnin_route_s,
        "turnin_s": turnin_s,
        "route": [
            [round(p["p"][0], 4), round(-p["p"][2], 4), round(p["s"], 3)]
            for p in route["points"]
        ],
        "points": [
            [round(p[0], 4), round(-p[2], 4), round(cumulative[i], 3)]
            for i, p in enumerate(points)
        ],
    }
    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    with open(args.out, "w", encoding="utf8") as handle:
        json.dump(payload, handle, separators=(",", ":"))
    print(
        "WROTE",
        args.out,
        "points=%d length=%.1f turnin_s=%.1f"
        % (len(points), cumulative[-1], turnin_s),
    )


if __name__ == "__main__":
    main()
