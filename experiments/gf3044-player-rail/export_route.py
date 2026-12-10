"""Export read-only GF3044 rail cursor, material candidates and KAP crossings."""

import argparse
from hashlib import sha256
import json
from math import dist, floor
from pathlib import Path

import numpy as np

from route_cursor import ROOT, authored_records, choose_events, cursor_at, link_records
from ai_path import decode_kap, gate_crossings
from collision_evidence import export
from export_characters import parse_bml
from kt_s1_parse import parse_auto

RAIL_PROBE_METRES = 2


def tagged_faces(source, scene, definitions):
    parts = []
    triangles = []

    def visit(row, _path, positions, indices, _material, movable, _gltf, _buffer):
        if movable:
            return
        ids = sorted({
            attribute["value"]
            for road in row["road"]
            for attribute in road["attributes"]
            if attribute["name"] == "rail"
        })
        if not ids:
            return
        if len(ids) != 1 or ids[0] not in definitions:
            raise ValueError(f"unresolved source rail ID at {row['path'][-1]}: {ids!r}")
        parts.append({
            "railId": ids[0], "mesh": row["mesh"], "firstIndex": row["firstIndex"],
            "indexCount": row["indexCount"], "propertyId": row["propertyId"],
            "sourceNode": row["node"][0], "name": row["path"][-1],
        })
        triangles.append(np.asarray(positions[indices.reshape(-1, 3)], dtype=np.float64))

    provenance = export(source, scene, visit_part=visit)
    return parts, triangles, {key: provenance[key] for key in ("sourceSha256", "gltfSha256", "bufferSha256")}


def line_hits(frame, triangles):
    if not len(triangles):
        return np.array([]), np.array([], dtype=np.intp)
    origin = np.array(frame["position"])
    orientation = np.array(frame["up"])
    length = np.linalg.norm(orientation)
    if not length:
        raise ValueError("degenerate authored up frame")
    direction = orientation / length
    start, second, third = triangles.transpose(1, 0, 2)
    edge1, edge2 = second - start, third - start
    plane = np.cross(direction, edge2)
    determinant = np.sum(edge1 * plane, axis=1)
    nonparallel = np.flatnonzero(np.abs(determinant) > 1e-12)
    offset = origin - start[nonparallel]
    denominator = determinant[nonparallel]
    first_weight = np.sum(offset * plane[nonparallel], axis=1) / denominator
    cross = np.cross(offset, edge1[nonparallel])
    second_weight = cross @ direction / denominator
    height = np.sum(edge2[nonparallel] * cross, axis=1) / denominator
    inside = ((first_weight >= -1e-7) & (second_weight >= -1e-7) &
              (first_weight + second_weight <= 1 + 1e-7) & (np.abs(height) <= RAIL_PROBE_METRES))
    return height[inside], nonparallel[inside]


def material_candidates(records, parts, triangles):
    triangles = np.concatenate(triangles) if triangles else np.empty((0, 3, 3))
    owners = np.repeat(np.arange(len(parts)), [part["indexCount"] // 3 for part in parts])
    bounds = np.cumsum([0, *[part["indexCount"] // 3 for part in parts]])
    result = {}
    for index, record in enumerate(records):
        if record["surface"] != "rail":
            continue
        matched_frames = 0
        ids = set()
        examples = {}
        for frame_index, frame in enumerate(record["frames"]):
            heights, faces = line_hits(frame, triangles)
            matched_frames += int(len(faces) > 0)
            for height, face in zip(heights, faces):
                owner = owners[face]
                part = parts[owner]
                rail_id = part["railId"]
                ids.add(rail_id)
                if rail_id not in examples or abs(height) < abs(examples[rail_id]["signedUpM"]):
                    examples[rail_id] = {
                        "frame": frame_index, "part": int(owner),
                        "firstIndex": part["firstIndex"] + 3 * int(face - bounds[owner]),
                        "signedUpM": float(height),
                    }
        result[index] = {
            "candidateRailIds": sorted(ids), "matchedFrames": matched_frames,
            "frameCount": len(record["frames"]), "nearestExampleById": examples,
        }
    return result


def directed_crossings(track, data, records, links, events):
    reports = []
    for path in sorted((data / "track_common" / "aiPath").glob(f"{track}_*.kap")):
        raw = path.read_bytes()
        points = [(x, -z, y) for x, y, z in decode_kap(raw, track).points]
        crossings = []
        for event_index, event in enumerate(events):
            if event["gateStatus"] != "authored-forward-gate":
                continue
            index = event["gateRecord"]
            for sample_index, point in gate_crossings(points, records[index]):
                edge = min(floor(sample_index), len(points) - 2)
                crossings.append({
                    "event": event_index, "sampleIndex": sample_index,
                    "nativePosition": point,
                    "spanM": dist(points[edge], points[edge + 1]),
                    "recordStartOffset0": cursor_at(records, links, index, 0, 0),
                    "recordStartOffset1": cursor_at(records, links, index, 0, 1),
                })
        reports.append({"file": path.name, "sha256": sha256(raw).hexdigest(),
                        "crossings": sorted(crossings, key=lambda row: row["sampleIndex"])})
    return reports


def export_track(track, data, assets, definitions):
    source = data / f"track_{track}" / "track.1s"
    scene = assets / "tracks" / track / "track.gltf"
    parsed, graph = parse_auto(source.read_bytes())
    records, branches, implicit = authored_records(parsed["value"], {
        id(value): source_id for source_id, value in graph.objects.items()
    })
    links = link_records(records, implicit)
    events = choose_events(records, links)
    parts, triangles, provenance = tagged_faces(source, scene, definitions)
    matches = material_candidates(records, parts, triangles)
    for event in events:
        rail_record = event["to"] if event["event"] == "in:next" else event["from"]
        event["materialCandidateRailIds"] = matches.get(rail_record, {}).get("candidateRailIds", [])
    probes = []
    for index, record in enumerate(records):
        if record["surface"] != "rail":
            continue
        length = record["offsetsM"][-1]
        for marker, distance in (("start", 0), ("beforeEnd", max(0, length - 0.5)), ("end", length)):
            probes.append({
                "record": index, "marker": marker, "localM": distance,
                "offset0": cursor_at(records, links, index, distance, 0),
                "offset1": cursor_at(records, links, index, distance, 1),
            })
    return {
        **provenance, "courseBranches": branches, "implicitEnds": implicit,
        "records": records, "links": links, "events": events, "sourceRailParts": parts,
        "materialMatches": matches, "probes": probes,
        "kap": directed_crossings(track, data, records, links, events) if events else [],
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data", required=True, type=Path)
    parser.add_argument("--assets", type=Path, default=ROOT / "public/assets")
    parser.add_argument("--out", required=True, type=Path)
    parser.add_argument("tracks", nargs="*")
    args = parser.parse_args()
    config = (args.data / "track_common/rail.bml").read_bytes()
    definitions = {row["attrs"]["id"]: row["attrs"] for row in parse_bml(config)["children"]}
    tracks = args.tracks or ["jurassic_R03", "nemo_I03", "village_I15", "beach_I01"]
    output = {
        "schema": 1, "coordinates": "native-xyz-z-up", "mode": "offline-shadow",
        "railConfigSha256": sha256(config).hexdigest(), "railDefinitions": definitions,
        "maxMaterialProbeM": RAIL_PROBE_METRES,
        "tracks": {track: export_track(track, args.data, args.assets, definitions) for track in tracks},
    }
    args.out.write_text(json.dumps(output, ensure_ascii=False, allow_nan=False, separators=(",", ":")) + "\n")


if __name__ == "__main__":
    main()
