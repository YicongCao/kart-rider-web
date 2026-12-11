import os
from pathlib import Path
import unittest

import numpy as np

from export_route import export_track, material_candidates
from route_cursor import ROOT, authored_records, choose_events, cursor_at, link_records
from ai_path import gate_crossings


def record(name, start, end, surface=""):
    return {
        "name": name, "surface": surface,
        "frames": [{"position": [value, 0, 0], "forward": [1, 0, 0], "up": [0, 0, 1]}
                   for value in (start, end)],
        "positions": [[start, -1, -1], [start, 1, -1], [start, -1, 1], [start, 1, 1]],
        "gates": [[0, 1, 3], [0, 3, 2]],
    }


def course(records, *, start="start", end="end", reverse=False, cyclic=False):
    def node(kind, children=(), **attrs):
        return {"name": kind, "children": children, "attributes": [
            {"name": name, "value": value} for name, value in attrs.items()
        ]}

    section = node("road", name="main", start=start, end=end, reverse=str(reverse).lower())
    track = {"kind": "TrackObject", "name": "track",
             "property": {"value": {"children": [node("course", [section])]}}}
    road = {"kind": "ToRoad", "name": "main", "cyclic": cyclic, "records": records}
    root = {"trackObjects": [track, road]}
    rows, _, implicit = authored_records(root, {id(road): 17})
    return rows, link_records(rows, implicit)


class RouteCursorTest(unittest.TestCase):
    def test_entry_and_exit_are_ordered_by_the_authored_course(self):
        rows, links = course([record("end", 2, 3), record("start", 0, 1),
                              record("", 1, 2, "rail")], cyclic=True)
        self.assertEqual([row["record"] for row in rows], [1, 2, 0])
        self.assertTrue(links[1]["sourceWrap"])
        self.assertEqual([(row["event"], row["from"], row["to"]) for row in choose_events(rows, links)],
                         [("in:next", 0, 1), ("out:next", 1, 2)])

    def test_zero_offset_keeps_end_and_one_metre_carries_into_next_record(self):
        rows, links = course([record("start", 0, 2, "rail"), record("end", 2, 4)])
        self.assertEqual(cursor_at(rows, links, 0, 2, 0)["record"], 0)
        sample = cursor_at(rows, links, 0, 1.5, 1)
        self.assertEqual((sample["record"], sample["localM"], sample["position"]), (1, .5, [2.5, 0, 0]))
        self.assertEqual(cursor_at(rows, links, 0, 1, 1)["record"], 0)

    def test_reverse_records_keep_authored_indices_and_reverse_cursor_direction(self):
        rows, links = course([record("end", 0, 2), record("start", 2, 4, "rail")], reverse=True)
        sample = cursor_at(rows, links, 0, 1.5, 1)
        self.assertEqual((sample["position"], sample["forward"], sample["up"]),
                         ([1.5, 0, 0], [-1, 0, 0], [0, 0, 1]))
        self.assertEqual(choose_events(rows, links)[0]["gateStatus"], "reverse-unverified")

    def test_cursor_refuses_gaps_and_warp_even_at_shared_endpoint(self):
        rows, links = course([record("start", 0, 2, "rail"), record("end", 2.125, 4)])
        self.assertEqual(cursor_at(rows, links, 0, 2, 1)["status"], "unverified-gap")
        rows, links = course([record("start", 0, 2), record("end", 2, 4, "warpnext")])
        self.assertEqual(cursor_at(rows, links, 0, 2, 1)["status"], "warp-adjacent")
        self.assertEqual(cursor_at(rows, links, 1, 0, 0)["status"], "warp-record")

    def test_coincident_finish_without_authored_cyclic_link_stays_open(self):
        rows, links = course([record("start", 0, 2), record("end", 2, 0)])
        self.assertEqual(cursor_at(rows, links, 1, 2, 1)["status"], "open-finish")
        rows, links = course([record("start", 0, 2), record("end", 2, 0)], cyclic=True)
        self.assertEqual(cursor_at(rows, links, 1, 2, 1)["position"], [1, 0, 0])
        self.assertEqual(cursor_at(rows, links, 1, 2, 10)["status"], "lap-limit")

    def test_missing_cyclic_end_cannot_invent_a_wrap(self):
        with self.assertRaisesRegex(ValueError, "unresolved cyclic end"):
            course([record("start", 0, 2)], end="missing", cyclic=True)

    def test_missing_surface_frame_or_gate_is_explicit(self):
        for key, message in (("surface", "ToRoad surface"), ("frames", "ToRoad frames"),
                             ("gates", "authored gate")):
            with self.subTest(key=key), self.assertRaisesRegex(ValueError, message):
                broken = record("start", 0, 2)
                del broken[key]
                course([broken, record("end", 2, 4)])

    def test_directed_gate_rejects_reverse_and_underdeck_crossings(self):
        gate = record("start", 0, 2, "rail")
        self.assertEqual(gate_crossings([(-1, 0, 0), (1, 0, 0)], gate), [(0.5, (0, 0, 0))])
        self.assertEqual(gate_crossings([(1, 0, 0), (-1, 0, 0)], gate), [])
        self.assertEqual(gate_crossings([(-1, 0, -2), (1, 0, -2)], gate), [])

    def test_missing_and_ambiguous_material_never_become_a_single_rail_id(self):
        rows, _ = course([record("start", 0, 1, "rail"), record("end", 1, 2)])
        self.assertEqual(material_candidates(rows, [], [])[0]["candidateRailIds"], [])
        first = np.array([[[-3, -2, -1], [4, -2, -1], [0, 3, -1]]])
        second = first + np.array([0, 0, 2])
        parts = [{"railId": rail_id, "firstIndex": 0, "indexCount": 3}
                 for rail_id in ("highSpeed", "kazamaspeed01")]
        match = material_candidates(rows, parts, [first, second])[0]
        self.assertEqual(match["candidateRailIds"], ["highSpeed", "kazamaspeed01"])
        self.assertEqual(match["matchedFrames"], 2)

    @unittest.skipUnless(os.environ.get("GF3044_UNPACKED"), "requires original track data")
    def test_original_tracks_and_kap(self):
        data = Path(os.environ["GF3044_UNPACKED"])
        for track, record_count, rail_count, statuses in (
            ("jurassic_R03", 54, 6, ["implicit-section-end", "coincident"]),
            ("nemo_I03", 27, 1, ["warp-adjacent", "coincident"]),
            ("village_I15", 23, 3, ["unverified-gap", "unverified-gap"]),
            ("beach_I01", 36, 0, []),
        ):
            with self.subTest(track=track):
                result = export_track(track, data, ROOT / "public/assets",
                                      {"highSpeed", "kazamaspeed01", "normal"})
                self.assertEqual(len(result["records"]), record_count)
                self.assertEqual(len(result["materialMatches"]), rail_count)
                self.assertEqual([event["linkStatus"] for event in result["events"]], statuses)
                if track == "jurassic_R03":
                    self.assertEqual(len(result["kap"]), 8)
                    for replay in result["kap"]:
                        self.assertEqual([row["event"] for row in replay["crossings"]], [0, 1, 0, 1])
                if track == "village_I15":
                    self.assertEqual(result["events"][0]["materialCandidateRailIds"],
                                     ["highSpeed", "kazamaspeed01"])
                if track == "beach_I01":
                    self.assertEqual(result["sourceRailParts"], [])
