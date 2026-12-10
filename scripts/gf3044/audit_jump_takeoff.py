#!/usr/bin/env python3
"""Audit GF3044 ltejump source declarations against the P3563 scene image.

Read-only. The script extracts track.1s from legacy .rho archives, counts
ToMovableObject declarations whose property has object@type=ltejump, binds the
nearest authored RoadObj frame, and re-checks the P3563 scene-factory/contact
addresses byte-for-byte. It does not launch the game, unpack into the repository,
or infer trigger/vertical physics from the Web implementation.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
from pathlib import Path
import struct
import sys

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
WORK_ROOT = REPO.parent.parent if REPO.parent.name == ".worktrees" else REPO.parent
sys.path.insert(0, str(HERE))

from kt_s1_parse import parse_auto  # noqa: E402
from rho_extract import RhoArchive  # noqa: E402
from track_data import metadata  # noqa: E402

TRACKS = ("beach_R05", "jurassic_R02", "moonhill_R06")
NEGATIVE_CONTROLS = ("village_L03_03", "mine_R03")
P3563_FILE_OFFSET_TO_VA = 0x400C00


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def track1s(archive: Path) -> tuple[bytes, str]:
    rho = RhoArchive(archive)
    entry = next(
        (row for row in rho.entries() if row["path"].lower().endswith("track.1s")),
        None,
    )
    if entry is None:
        raise ValueError(f"{archive.name}: no track.1s member")
    return rho.read_entry(entry["index"], entry["key"], entry["size"]), entry["path"]


def track_body(archive: Path):
    data, _ = track1s(archive)
    root, _graph = parse_auto(data)
    body = root.get("value") if isinstance(root, dict) else None
    if not isinstance(body, dict) or body.get("kind") != "track":
        raise ValueError(f"{archive.name}: expected one complete TrackContainer")
    return data, body


def properties(obj) -> list[dict]:
    return obj.get("property", {}).get("value", {}).get("children", [])


def declared_types(obj) -> list[str]:
    return [
        attr["value"]
        for prop in properties(obj)
        if prop.get("name") == "object"
        for attr in prop.get("attributes", [])
        if attr.get("name") == "type"
    ]


def world(value: list[float]) -> list[float]:
    return [float(value[0]), float(value[2]), -float(value[1])]


def nearest_centerline(meta: dict, point: list[float]) -> dict | None:
    best = None
    for road_index, road in enumerate(meta.get("roads") or []):
        frames = road.get("frames") or []
        for segment, (a, b) in enumerate(zip(frames, frames[1:])):
            origin = a["position"]
            delta = [b["position"][i] - origin[i] for i in range(3)]
            length2 = sum(v * v for v in delta)
            t = 0.0 if length2 == 0 else max(0.0, min(1.0, sum(
                (point[i] - origin[i]) * delta[i] for i in range(3)
            ) / length2))
            closest = [origin[i] + delta[i] * t for i in range(3)]
            distance = math.dist(point, closest)
            if best is None or distance < best["distanceToCenterline"]:
                best = {
                    "roadIndex": road_index,
                    "roadObject": road.get("objName"),
                    "recordName": road.get("name") or "",
                    "segment": segment,
                    "segmentT": t,
                    "centerlinePoint": [round(v, 6) for v in closest],
                    "forward": [round(float(v), 8) for v in a.get("forward") or []],
                    "up": [round(float(v), 8) for v in a.get("up") or []],
                    "distanceToCenterline": round(distance, 6),
                    "heightDelta": round(point[1] - closest[1], 6),
                }
    return best


def course_sections(meta: dict) -> list[dict]:
    sections = []
    course = meta.get("course") or {}
    for child in course.get("children") or []:
        if child.get("name") != "road":
            continue
        attrs = {attr["name"]: attr["value"] for attr in child.get("attributes", [])}
        sections.append(attrs)
    return sections


def describe_instance(obj, meta: dict) -> dict:
    native = [float(v) for v in obj["transform"]["position"]]
    web = world(native)
    child = obj.get("child", {}).get("value") or {}
    bounds0 = child.get("bounds0") or {}
    bounds1 = child.get("bounds1") or {}
    minimum = bounds0.get("min") or []
    maximum = bounds0.get("max") or []
    bounds_valid = (
        len(minimum) == 3
        and len(maximum) == 3
        and all(math.isfinite(float(v)) for v in minimum + maximum)
        and all(float(minimum[i]) <= float(maximum[i]) for i in range(3))
    )
    return {
        "name": obj.get("name"),
        "declaredTypes": declared_types(obj),
        "nativePosition": [round(v, 6) for v in native],
        "webPosition": [round(v, 6) for v in web],
        "basis": [[round(float(v), 8) for v in row] for row in obj["transform"]["basis"]],
        "scale": [round(float(v), 8) for v in obj["transform"]["scale"]],
        "instanceOrdinal": obj.get("instanceOrdinal"),
        "child": {
            "name": child.get("name"),
            "className": child.get("className"),
            "hasGeometry": bool("geometry" in child or "vertexData" in child),
            "hasValidBounds": bool(bounds_valid),
            "childCount": len(child.get("children") or []),
        },
        "nearestRoad": nearest_centerline(meta, web),
    }


def audit_track(archive: Path) -> dict:
    data, body = track_body(archive)
    meta = metadata(body)
    movables = [
        obj for obj in body.get("trackObjects", [])
        if obj.get("kind") == "ToMovableObject"
    ]
    ltejumps = [obj for obj in movables if "ltejump" in declared_types(obj)]
    rows = [describe_instance(obj, meta) for obj in ltejumps]
    rows.sort(key=lambda row: (
        row["nearestRoad"]["distanceToCenterline"]
        if row["nearestRoad"] else math.inf,
        row["name"],
    ))
    for row in rows[:3]:
        pair = None
        for other in rows:
            if other["name"] == row["name"]:
                continue
            distance = math.dist(row["nativePosition"], other["nativePosition"])
            if 0.5 <= distance <= 2.5 and (pair is None or distance < pair[0]):
                pair = (distance, other)
        if pair:
            row["pair"] = {
                "name": pair[1]["name"],
                "nativePosition": pair[1]["nativePosition"],
                "webPosition": pair[1]["webPosition"],
                "instanceOrdinal": pair[1]["instanceOrdinal"],
            }
            row["pairDistance"] = round(pair[0], 6)
    return {
        "archive": archive.name,
        "archiveSha256": sha256_bytes(archive.read_bytes()),
        "track1sSha256": sha256_bytes(data),
        "track1sSize": len(data),
        "trackObjects": len(body.get("trackObjects", [])),
        "movableObjects": len(movables),
        "ltejumpCount": len(ltejumps),
        "firstInstance": describe_instance(ltejumps[0], meta) if ltejumps else None,
        "closestToRoad": rows[:3],
    }


def raw_utf16_counts(data: bytes, needles: tuple[str, ...]) -> dict[str, int]:
    return {
        needle: data.count(needle.encode("utf-16-le"))
        for needle in needles
    }


def audit_negative_control(archive: Path) -> dict:
    data, body = track_body(archive)
    stroke_attributes = []
    ltejump_count = 0
    for obj in body.get("trackObjects", []):
        if obj.get("kind") != "ToMovableObject":
            continue
        if "ltejump" in declared_types(obj):
            ltejump_count += 1
        for prop in properties(obj):
            for attr in prop.get("attributes", []):
                if (
                    attr.get("name") in {"JM", "BS", "DJ", "J", "B", "D"}
                    or attr.get("value") in {"JM", "BS", "DJ"}
                ):
                    stroke_attributes.append({
                        "object": obj.get("name"),
                        "property": prop.get("name"),
                        "name": attr.get("name"),
                        "value": attr.get("value"),
                    })
    return {
        "archive": archive.name,
        "archiveSha256": sha256_bytes(archive.read_bytes()),
        "track1sSha256": sha256_bytes(data),
        "track1sSize": len(data),
        "ltejumpCount": ltejump_count,
        "strokeAttributeMatches": len(stroke_attributes),
        "strokeAttributes": stroke_attributes[:5],
        "rawUtf16Counts": raw_utf16_counts(data, ("JUMP", "jump", "withoutJump")),
    }


def read_u32(image: bytes, va: int) -> int:
    offset = va - P3563_FILE_OFFSET_TO_VA
    if offset < 0 or offset + 4 > len(image):
        raise ValueError(f"VA {va:#x} is outside the image")
    return struct.unpack_from("<I", image, offset)[0]


def read_bytes(image: bytes, va: int, size: int) -> bytes:
    offset = va - P3563_FILE_OFFSET_TO_VA
    if offset < 0 or offset + size > len(image):
        raise ValueError(f"VA {va:#x} is outside the image")
    return image[offset:offset + size]


def read_c_string(image: bytes, va: int, *, encoding: str) -> str:
    raw = read_bytes(image, va, 128)
    if encoding == "utf-16-le":
        search = 0
        while True:
            end = raw.find(b"\0\0", search)
            if end < 0 or end % 2 == 0:
                break
            search = end + 1
    else:
        end = raw.find(b"\0")
    if end >= 0:
        raw = raw[:end]
    return raw.decode(encoding)


def verify_p3563(image_path: Path) -> dict:
    image = image_path.read_bytes()
    ltejump_string = read_c_string(image, 0x12615C0, encoding="utf-16-le")
    factory_head = read_bytes(image, 0xBFCC7F, 5)
    call_opcode = read_bytes(image, 0xBFCCBD, 1)[0]
    call_offset = struct.unpack_from("<i", read_bytes(image, 0xBFCCBE, 4), 0)[0]
    call_target = 0xBFCCBD + 5 + call_offset
    constructor_head = read_bytes(image, 0xABF840, 3)
    contact_head = read_bytes(image, 0xAC05D0, 9)
    vtable_first = read_u32(image, 0x12561CC)
    vtable_slot13 = read_u32(image, 0x12561CC + 13 * 4)
    rtti_name = read_c_string(image, 0x13D3FC4 + 8, encoding="ascii")
    checks = {
        "ltejumpString": ltejump_string == "ltejump",
        "sceneFactoryPushesLtejump": factory_head == bytes.fromhex("68 c0 15 26 01"),
        "sceneFactoryCallsConstructor": call_opcode == 0xE8 and call_target == 0xABF840,
        "constructorPrologue": constructor_head == bytes.fromhex("55 8b ec"),
        "vtableFirstSlot": vtable_first == 0xAC1C00,
        "vtableSlot13Contact": vtable_slot13 == 0xAC05D0,
        "rttiGoItemBanana": rtti_name == ".?AUGoItemBanana@@",
        "contactPrologue": contact_head == bytes.fromhex("55 8b ec 81 ec fc 00 00 00"),
    }
    failed = [name for name, ok in checks.items() if not ok]
    if failed:
        raise ValueError(f"{image_path.name}: P3563 address checks failed: {failed}")
    return {
        "image": image_path.name,
        "imageSha256": sha256_bytes(image),
        "imageSize": len(image),
        "mapping": "VA = fileOffset + 0x400c00; image base 0x400000",
        "addresses": {
            "ltejumpString": "0x12615c0",
            "sceneFactoryLtejumpBranch": "0xbfcc7f",
            "constructor": "0xabf840",
            "vtable": "0x12561cc",
            "rttiName": "0x13d3fc4",
            "contactSlotIndex": 13,
            "contactSlotOffset": "0x34",
            "contactFunction": "0xac05d0",
            "variantCall": "0xabf890(1) sets this+0x20=6",
            "eventConstants": ["0x8b", "0xc"],
        },
        "classMapping": (
            "The ltejump factory branch allocates 0x130 bytes, calls 0xABF840, "
            "and the resulting vtable/RTTI is .?AUGoItemBanana@@. This is a "
            "runtime-class fact, not proof that ltejump is the active takeoff "
            "impulse."
        ),
        "contactBehavior": (
            "0xAC05D0 performs player/distance checks, calls 0xAB7D30(2/5), and "
            "dispatches event constants 0x8B/0xC. The decompiled body contains "
            "no direct write to the kart vertical velocity, gravity, or position "
            "height; the event consumer was not located."
        ),
        "checks": checks,
    }


def select_candidate(track_rows: dict[str, dict]) -> dict:
    best = None
    for track, row in track_rows.items():
        for candidate in row["closestToRoad"]:
            road = candidate.get("nearestRoad")
            if road is None:
                continue
            item = {
                "track": track,
                "instance": candidate,
                "pair": candidate.get("pair"),
                "pairDistance": candidate.get("pairDistance"),
            }
            key = road["distanceToCenterline"]
            if best is None or key < best[0]:
                best = (key, item)
    if best is None:
        raise ValueError("no ltejump instance with an authored road frame")
    return best[1]


def build_fixture(data_dir: Path, image_path: Path, *, include_native: bool) -> dict:
    tracks = {
        track: audit_track(data_dir / f"track_{track}.rho")
        for track in TRACKS
    }
    negatives = {
        track: audit_negative_control(data_dir / f"track_{track}.rho")
        for track in NEGATIVE_CONTROLS
    }
    selected = select_candidate(tracks)
    candidate = selected["instance"]
    road = candidate["nearestRoad"]
    forward = road["forward"]
    spawn = [
        candidate["webPosition"][0] - forward[0] * 20.0,
        road["centerlinePoint"][1],
        candidate["webPosition"][2] - forward[2] * 20.0,
    ]
    sections = course_sections(metadata(track_body(
        data_dir / f"track_{selected['track']}.rho"
    )[1]))
    sections = [row for row in sections if row.get("name") == road["roadObject"]]
    fixture = {
        "schema": 1,
        "status": "vertical-launch-unresolved",
        "generatedBy": "scripts/gf3044/audit_jump_takeoff.py",
        "tracks": tracks,
        "negativeControls": negatives,
        "selected": {
            "track": selected["track"],
            "instance": candidate,
            "pair": selected["pair"],
            "pairDistance": selected["pairDistance"],
            "courseSections": sections,
        },
        "nativeEvidence": (
            verify_p3563(image_path) if include_native else {
                "status": "skipped; pass --image to re-check the P3563 image",
            }
        ),
        "missing": [
            "whether ltejump is an active takeoff trigger or an item/pickup proxy",
            "native trigger shape/radius/activation predicate",
            "grounded -> airborne transition and vertical impulse source",
            "airborne gravity integration and apex time",
            "landing criterion, touchdown compression and speed retention",
            "consumer of event 0x8B/0xC and whether it writes kart vertical state",
            "same-frame kart state around the trigger in P3563",
        ],
        "reproducer": {
            "kart": "cotton6",
            "channel": "cn-s7",
            "track": selected["track"],
            "routeObject": road["roadObject"],
            "roadIndex": road["roadIndex"],
            "segment": road["segment"],
            "segmentT": round(road["segmentT"], 8),
            "groundY": round(road["centerlinePoint"][1], 6),
            "pad": [
                round(candidate["webPosition"][0], 6),
                round(candidate["webPosition"][1], 6),
                round(candidate["webPosition"][2], 6),
            ],
            "spawn": [round(v, 6) for v in spawn],
            "yaw": round(math.atan2(forward[0], forward[2]), 8),
            "entrySpeeds": [12, 20, 28],
            "durationSeconds": 3.0,
            "contactWindowM": 1.5,
            "contactNote": (
                "The test stages jump=true on the substeps whose XZ lies within "
                "the source pad +/-1.5 m. This is a deterministic sampling window, "
                "not a native trigger radius."
            ),
            "expectedCurrent": (
                "No vertical impulse: grounded stays true, world vertical speed "
                "stays zero, and y follows the flat road. The only observed effect "
                "is native state 0xe and the 1.5x distance multiplier."
            ),
        },
        "note": (
            "The three ltejump maps are in manifest.excludedUnnamed, not in "
            "public/assets/tracks. They are source candidates for P3563 capture, "
            "not a published Web race entry. Do not synthesize a trigger radius, "
            "vertical impulse, gravity, or landing value from the Web path."
        ),
    }
    return fixture


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--data",
        type=Path,
        default=WORK_ROOT / "work" / "client" / "Data",
        help="GF3044 Data directory containing track_*.rho",
    )
    parser.add_argument(
        "--image",
        type=Path,
        default=WORK_ROOT / "work" / "rea" / "p3563_unpacked_image.exe",
        help="P3563 unpacked PE image (read-only)",
    )
    parser.add_argument("--out", type=Path, help="write JSON here instead of stdout")
    parser.add_argument(
        "--no-native",
        action="store_true",
        help="skip the P3563 image check (source-only audit)",
    )
    args = parser.parse_args()
    if not args.data.is_dir():
        raise SystemExit(f"missing data directory: {args.data}")
    if not args.no_native and not args.image.is_file():
        raise SystemExit(f"missing P3563 image: {args.image}")
    fixture = build_fixture(
        args.data,
        args.image,
        include_native=not args.no_native,
    )
    text = json.dumps(fixture, ensure_ascii=False, indent=2, sort_keys=True) + "\n"
    if args.out:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(text, encoding="utf-8")
    else:
        sys.stdout.write(text)


if __name__ == "__main__":
    main()
