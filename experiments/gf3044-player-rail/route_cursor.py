"""Build a source-ordered course cursor for offline GF3044 rail comparison."""

from bisect import bisect_left
from math import dist, isfinite, sqrt
from pathlib import Path
from struct import pack, unpack
import sys

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts/gf3044"))
from route import course_roads, vector
from track_data import metadata


def f32(value):
    return unpack("<f", pack("<f", value))[0]


def arc_offsets(frames):
    offsets = [0.0]
    for first, second in zip(frames, frames[1:]):
        dx, dy, dz = [f32(right - left) for left, right in zip(first["position"], second["position"])]
        squared = f32(f32(f32(dx * dx) + f32(dy * dy)) + f32(dz * dz))
        offsets.append(f32(offsets[-1] + f32(sqrt(squared))))
    return offsets


def checked_gate(record):
    points = record.get("positions")
    gates = record.get("gates")
    if not points or not gates or not all(vector(point) for point in points):
        raise ValueError("missing or invalid authored gate")
    if any(len(triangle) != 3 or any(not 0 <= index < len(points) for index in triangle)
           for triangle in gates):
        raise ValueError("invalid authored gate indices")
    return {"positions": points, "gates": gates}


def authored_records(root, source_ids):
    course = metadata({"trackObjects": [obj for obj in root["trackObjects"]
                                        if obj["kind"] == "TrackObject"]}).get("course")
    if not course:
        raise ValueError("missing track.course")
    branch_choices = []
    sections = list(course_roads(course, branch_choices))
    roads = {}
    for road in root["trackObjects"]:
        if road["kind"] != "ToRoad" or not road.get("records"):
            continue
        name = road["name"].casefold()
        if name in roads:
            raise ValueError(f"ambiguous ToRoad {name}")
        roads[name] = road
    result = []
    implicit = []
    for section_index, section in enumerate(sections):
        if any(not section.get(key) for key in ("name", "start", "end")):
            raise ValueError("missing track.course section or gate name")
        road = roads.get(section["name"].casefold())
        if road is None:
            raise ValueError(f"unresolved ToRoad {section['name']}")
        if section.get("final") and section["final"] != section["end"]:
            raise ValueError("separate finish gate has no continuous cursor")
        reverse = section.get("reverse", "").casefold() in ("1", "true")
        records = list(enumerate(road["records"]))
        if reverse:
            records.reverse()
        names = [record["name"].casefold() for _, record in records]
        start_matches = [index for index, name in enumerate(names) if name == section["start"].casefold()]
        if len(start_matches) != 1:
            raise ValueError(f"unresolved start gate {section['start']}")
        start = start_matches[0]
        ends = [index for index, name in enumerate(names) if name == section["end"].casefold()]
        if not ends:
            if road["cyclic"]:
                raise ValueError(f"unresolved cyclic end gate {section['end']}")
            implicit.append({"section": section_index, "gate": section["end"]})
        end = min(ends, key=lambda index: (index - start) % len(records)) if ends else len(records) - 1
        if end < start and not road["cyclic"]:
            raise ValueError("noncyclic section cannot wrap to its end gate")
        chosen = records[start:end + 1] if end >= start else records[start:] + records[:end + 1]
        for record_index, record in chosen:
            label = f"{road['name']}[{record_index}]"
            frames = record.get("frames")
            if not frames or len(frames) < 2 or any(
                not all(vector(frame.get(key)) for key in ("position", "forward", "up")) for frame in frames
            ):
                raise ValueError(f"missing or invalid ToRoad frames at {label}")
            if "surface" not in record or not isinstance(record["surface"], str):
                raise ValueError(f"missing ToRoad surface at {label}")
            if reverse:
                frames = [dict(frame, forward=[-component for component in frame["forward"]])
                          for frame in reversed(frames)]
            offsets = arc_offsets(frames)
            if not offsets[-1]:
                raise ValueError(f"degenerate ToRoad record at {label}")
            result.append({
                "section": section_index, "toRoad": road["name"], "toRoadId": source_ids[id(road)],
                "record": record_index, "recordCount": len(records), "cyclic": road["cyclic"],
                "reverse": reverse, "name": record["name"], "surface": record["surface"],
                "frames": frames, "offsetsM": offsets, **checked_gate(record),
            })
    if not result:
        raise ValueError("track.course has no selected records")
    return result, branch_choices, implicit


def link_records(records, implicit):
    links = []
    implicit_sections = {item["section"] for item in implicit}
    for index, current in enumerate(records):
        following = (index + 1) % len(records)
        target = records[following]
        same_object = current["toRoadId"] == target["toRoadId"]
        gap = dist(current["frames"][-1]["position"], target["frames"][0]["position"])
        raw_successor = current["record"] + (-1 if current["reverse"] else 1)
        expected_ordinal = raw_successor % current["recordCount"]
        wrap = (same_object and current["cyclic"] and raw_successor != expected_ordinal
                and expected_ordinal == target["record"])
        if following == 0 and not (same_object and current["cyclic"] and
                                  expected_ordinal == target["record"] and len(records) > 1):
            status = "open-finish"
        elif current["section"] in implicit_sections and current["section"] != target["section"]:
            status = "implicit-section-end"
        elif "warpnext" in (current["surface"], target["surface"]):
            status = "warp-adjacent"
        else:
            status = "coincident" if gap == 0 else "unverified-gap"
        links.append({"to": following, "status": status, "gapM": gap,
                      "sourceWrap": wrap, "lapBoundary": following == 0})
    return links


def choose_events(records, links):
    events = []
    for index, link in enumerate(links):
        if link["status"] == "open-finish":
            continue
        following = link["to"]
        before, after = records[index], records[following]
        if (before["surface"] == "rail") == (after["surface"] == "rail"):
            continue
        events.append({
            "event": "in:next" if after["surface"] == "rail" else "out:next",
            "from": index, "to": following, "gateRecord": following,
            "basis": "authored-surface-transition",
            "gateStatus": "reverse-unverified" if after["reverse"] else "authored-forward-gate",
            "linkStatus": link["status"],
        })
    return events


def cursor_at(records, links, index, distance_m, offset_m):
    if not 0 <= index < len(records) or not isfinite(distance_m) or not isfinite(offset_m):
        raise ValueError("invalid course cursor")
    if not 0 <= distance_m <= records[index]["offsetsM"][-1] or offset_m < 0:
        raise ValueError("cursor outside its source record")
    local = f32(distance_m)
    advance = f32(offset_m)
    for _ in records:
        record = records[index]
        offsets = record["offsetsM"]
        if record["surface"] == "warpnext":
            return {"status": "warp-record", "record": index}
        target = f32(local + advance)
        if target <= offsets[-1]:
            end = max(1, bisect_left(offsets, target))
            span = f32(offsets[end] - offsets[end - 1])
            if not span:
                return {"status": "zero-frame-span", "record": index}
            fraction = f32(f32(target - offsets[end - 1]) / span)
            left, right = record["frames"][end - 1:end + 1]
            return {
                "status": "sampled", "record": index, "localM": target,
                "edge": end - 1, "fraction": fraction,
                **{key: [f32(a + f32(f32(b - a) * fraction)) for a, b in zip(left[key], right[key])]
                   for key in ("position", "forward", "up")},
            }
        link = links[index]
        if link["status"] != "coincident":
            return {"status": link["status"], "record": index, "next": link["to"]}
        advance = f32(advance - f32(offsets[-1] - local))
        local = 0.0
        index = link["to"]
    return {"status": "lap-limit", "record": index}
