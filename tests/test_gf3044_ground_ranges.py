"""Unit tests for the authored ground-range patcher."""

import math
from pathlib import Path
import sys
import unittest

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts/gf3044"))
from patch_ground_ranges import (  # noqa: E402
    ground_normal,
    in_range,
    merged_ranges,
    range_triangles,
    triangle_height,
    world_positions,
)


class GroundRangeTest(unittest.TestCase):
    def test_merge_splits_removal_and_merges_adjacent_triangles(self):
        self.assertEqual(
            merged_ranges([(0, 9), (12, 6)], {3, 18}, {6}),
            [[0, 6], [12, 9]],
        )
        self.assertEqual(range_triangles([(0, 9), (12, 6)]), {0, 3, 6, 12, 15})

    def test_range_membership_requires_a_whole_triangle(self):
        rows = [(0, 9)]
        self.assertTrue(in_range(0, rows))
        self.assertTrue(in_range(6, rows))
        self.assertFalse(in_range(9, rows))

    def test_source_axes_map_to_web_axes_with_negated_y(self):
        values = np.array([[1.0, 2.0, 3.0], [-4.0, 5.0, -6.0]])
        self.assertEqual(world_positions(values).tolist(), [[1.0, 3.0, -2.0], [-4.0, -6.0, -5.0]])

    def test_triangle_height_interpolates_and_rejects_outside_points(self):
        triangle = np.array([[0.0, 2.0, 0.0], [2.0, 4.0, 0.0], [0.0, 4.0, 2.0]])
        self.assertAlmostEqual(triangle_height(triangle, 0.5, 0.5), 3.0)
        self.assertIsNone(triangle_height(triangle, 3.0, 3.0))

    def test_floor_normal_threshold_is_the_runtime_065_limit(self):
        flat = np.array([[0.0, 0.0, 0.0], [1.0, 0.0, 0.0], [0.0, 0.0, 1.0]])
        fairy_ramp = np.array([
            [890.402, 122.486, -956.689],
            [890.405, 122.486, -943.222],
            [903.883, 102.767, -944.255],
        ])
        self.assertTrue(ground_normal(flat))
        angle = math.degrees(math.acos(0.5643))
        self.assertAlmostEqual(angle, 55.65, places=2)
        self.assertFalse(ground_normal(fairy_ramp))


if __name__ == "__main__":
    unittest.main()
