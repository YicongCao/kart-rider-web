"""Summarize a P3563 camera JSONL window.

The orientation rows are empirically [left, back, up] in world space
(world X lateral, Y forward, Z up).  Derived yaw/pitch/roll below follow
that convention; the raw 3x3 matrix stays in the JSONL for consumers
that need a different basis.
"""
import argparse
import json
import math


def stats(values):
    if not values:
        return None
    return {
        "min": min(values),
        "max": max(values),
        "mean": sum(values) / len(values),
    }


def orientation(row):
    o = row["orientation"]
    fx, fy, fz = -o[3], -o[4], -o[5]
    yaw = math.degrees(math.atan2(fx, fy))
    pitch = math.degrees(math.asin(max(-1.0, min(1.0, fz))))
    roll = math.degrees(math.atan2(-o[2], o[8]))
    return yaw, pitch, roll


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--in", dest="path", required=True)
    ap.add_argument("--out", required=True)
    args = ap.parse_args()

    rows = []
    with open(args.path, "r", encoding="utf8") as fh:
        for line in fh:
            if line.strip():
                rows.append(json.loads(line))

    header = rows[0].get("header") if rows and rows[0].get("header") else None
    counts = {}
    for row in rows:
        kind = row.get("kind") or ("marker" if "marker" in row else "unknown")
        counts[kind] = counts.get(kind, 0) + 1

    camera = [row for row in rows if row.get("kind") == "camera"]
    kart = [row for row in rows if row.get("kind") == "p3563"]
    fovs = [row["fov"] for row in camera]
    yaws, pitches, rolls = [], [], []
    for row in camera:
        yaw, pitch, roll = orientation(row)
        yaws.append(yaw)
        pitches.append(pitch)
        rolls.append(roll)

    offsets = {"behind": [], "lateral": [], "height": []}
    if kart:
        kart_sorted = sorted(kart, key=lambda row: row["ms"])
        times = [row["ms"] for row in kart_sorted]
        for row in camera:
            index = min(
                range(len(times)), key=lambda i: abs(times[i] - row["ms"])
            )
            frame = kart_sorted[index]
            if abs(frame["ms"] - row["ms"]) > 60:
                continue
            fwd = frame.get("fwd") or [0, 1, 0]
            dx = row["pos"][0] - frame["pos"][0]
            dy = row["pos"][1] - frame["pos"][1]
            dz = row["pos"][2] - frame["pos"][2]
            norm = math.hypot(fwd[0], fwd[1]) or 1.0
            fx, fy = fwd[0] / norm, fwd[1] / norm
            offsets["behind"].append(-(dx * fx + dy * fy))
            offsets["lateral"].append(dx * fy - dy * fx)
            offsets["height"].append(dz)

    speeds = [row.get("speed", 0.0) for row in kart]
    summary = {
        "kind": "camera_summary",
        "source": args.path,
        "header": header,
        "counts": counts,
        "startMs": camera[0]["ms"] if camera else None,
        "endMs": camera[-1]["ms"] if camera else None,
        "durationS": (
            round((camera[-1]["ms"] - camera[0]["ms"]) / 1000.0, 3)
            if camera
            else None
        ),
        "cameraRows": len(camera),
        "cameraHz": (
            round(
                len(camera)
                / max((camera[-1]["ms"] - camera[0]["ms"]) / 1000.0, 1e-9),
                2,
            )
            if len(camera) > 1
            else None
        ),
        "fov": stats(fovs),
        "yawDeg": stats(yaws),
        "pitchDeg": stats(pitches),
        "rollDeg": stats(rolls),
        "cameraKartOffset": {
            key: stats(values) for key, values in offsets.items()
        },
        "kart": {
            "rows": len(kart),
            "speedMax": max(speeds) if speeds else None,
            "driftInputMax": max((row.get("drift_input", 0) for row in kart), default=0),
            "triggerMax": max(
                (row.get("trigger_window", 0) for row in kart), default=0
            ),
            "surfaces": sorted(set(row.get("surface") for row in kart)),
        },
        "note": (
            "P3563 DriveCameraman is a behavioural proxy. It is not the "
            "GF3044 ChaseCameraman class/ABI and cannot be used as a "
            "bit-exact GF3044 oracle."
        ),
    }
    with open(args.out, "w", encoding="utf8") as fh:
        json.dump(summary, fh, indent=2, ensure_ascii=False)
        fh.write("\n")
    print(json.dumps(summary, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
