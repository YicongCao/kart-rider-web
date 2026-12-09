"""Extract the visible first-stage objectives of the GF3044 CN offline practice room."""

import argparse
import json
from pathlib import Path
import sys
import xml.etree.ElementTree as ET

sys.path.insert(0, str(Path(__file__).resolve().parent))
from export_ui import archive_reader


def first_stage_targets(archives, aliases):
    read = archive_reader(archives / "zeta_00000.rho5")
    table = ET.fromstring(read("zeta_/cn/content/timeAttack/timeAttackMission.xml"))
    targets = {}
    for track in table.findall("./trainingMissionListSet/trainingMissionList"):
        identifier = track.attrib["trackId"]
        sets = {row.get("type", "finish"): row.find("mission") for row in track.findall("missionSet")
                if row.get("isHidden") != "true"}
        finish, booster, safety = (sets[key] for key in ("finish", "0", "1"))
        targets[aliases.get(identifier, identifier)] = [
            int(finish.attrib["count"]), int(booster.attrib["count"]),
            int(safety.attrib["count"]), int(safety.attrib["requirementValue"]),
        ]
    return "{\n" + ",\n".join(
        f'  {json.dumps(key)}: {json.dumps(value)}' for key, value in sorted(targets.items())
    ) + "\n}\n"


if __name__ == "__main__":
    root = Path(__file__).resolve().parents[2]
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archives", required=True, type=Path)
    parser.add_argument("--output", type=Path, default=root / "src/ui/practice-missions.json")
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    aliases = json.loads((root / "docs/track-export/manifest.json").read_bytes())["legacy"]
    content = first_stage_targets(args.archives, aliases)
    if args.check:
        if args.output.read_bytes() != content.encode():
            raise SystemExit("Practice room objectives differ from the client table")
    else:
        args.output.write_text(content, encoding="utf-8")
