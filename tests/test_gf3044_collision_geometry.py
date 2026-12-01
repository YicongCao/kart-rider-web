"""Small UV masks and stacked start grids with known geometry."""
from pathlib import Path
import sys
import unittest

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts/gf3044'))
from collision_alpha import clipped_polygons, opaque_rectangles
from export_collision import supports_grid


class AlphaGeometryTest(unittest.TestCase):
    def test_transparency_threshold_and_boundary_texel(self):
        alpha = np.zeros((9, 9), dtype=np.uint8)
        self.assertEqual(opaque_rectangles(alpha, 127), [])
        alpha[:] = 127
        np.testing.assert_allclose(opaque_rectangles(alpha, 127), [[.5/9, .5/9, 8.5/9, 8.5/9]])
        # A single texel shared by four blocks influences all four by interpolation.
        alpha[4, 4] = 126
        self.assertEqual(opaque_rectangles(alpha, 127), [])
        alpha[4, 4] = 255
        alpha[0, 8] = 0
        np.testing.assert_allclose(np.array(opaque_rectangles(alpha, 127))*9,
                                   [[.5, .5, 4.5, 4.5], [.5, 4.5, 8.5, 8.5]])

    def test_partial_image_block_and_out_of_range_uv(self):
        rects = opaque_rectangles(np.full((6, 7), 255), 127)
        np.testing.assert_allclose(rects, [[.5/7, .5/6, 4.5/7, 4.5/6]])
        uv = np.array([[-1., -1.], [3., -1.], [-1., 3.]])
        poly, = clipped_polygons(uv, rects)
        u, v = np.array(poly).reshape(-1, 2).T
        xy = uv[0] + u[:, None]*(uv[1]-uv[0]) + v[:, None]*(uv[2]-uv[0])
        lo, hi = xy.min(axis=0), xy.max(axis=0)
        np.testing.assert_allclose([*lo, *hi], rects[0], atol=1e-8)
        self.assertAlmostEqual(abs(np.sum(xy[:, 0]*np.roll(xy[:, 1], -1) - xy[:, 1]*np.roll(xy[:, 0], -1)))/2,
                               np.prod(hi-lo))
        self.assertEqual(clipped_polygons(uv + 5, rects), [])
        # Touching just the left edge has no area.
        self.assertEqual(clipped_polygons(np.array([[0, 0], [lo[0], 0], [lo[0], 1]]),
                                          [(lo[0], 0, 1, 1)]), [])


class StartGridTest(unittest.TestCase):
    def test_slope_connected_edge_and_disconnected_faces(self):
        a, b, c, d = [0,0,0], [4,2,0], [0,0,4], [4,2,4]
        seed = np.array([a,b,c])
        tris = np.array([seed, [b,d,c], seed + [10,0,0], seed + [0,.1,0],
                         [d, [8,2,4], [4,2,8]]])
        # Interpolated height .5 while every vertex is outside the .25 tolerance.
        self.assertEqual(supports_grid(tris, [1,.5,1]).tolist(), [True,True,False,False,False])
        self.assertEqual(supports_grid(tris, [1,.6,1]).tolist(), [False,False,False,True,False])

    def test_edge_vertex_height_tolerance_and_degenerate(self):
        tris = np.array([[[0,0,0], [1,0,0], [0,0,1]], [[0,0,0], [0,1,0], [0,2,0]]])
        for grid in ([0,0,0], [.5,0,.5], [.1,.249,.1]):
            self.assertEqual(supports_grid(tris, grid).tolist(), [True,False])
        for grid in ([.5,0,.501], [.1,.25,.1], [2,0,2]):
            self.assertFalse(supports_grid(tris, grid).any())
