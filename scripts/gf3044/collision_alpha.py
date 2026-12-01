"""Conservative alpha-cutout geometry for the reviewed GF3044 MASK billboards."""
from fractions import Fraction
from functools import lru_cache
from hashlib import sha256
import io
from pathlib import Path

import numpy as np
from PIL import Image


def opaque_rectangles(alpha, cutoff, step=4):
    """Merge runs of fully accepted bilinear cells, in glTF UV (top-left image origin).

    Cell boundaries are texel centers. Every texel influencing every point in a
    retained rectangle passes cutoff, including the last row and column. Ignore
    partial boundary blocks, transparent holes and wrapped UVs conservatively.
    """
    height, width = alpha.shape
    active = {}
    rects = []
    for y in range(0, height-step, step):
        cells = [alpha[y:y+step+1, x:x+step+1].min() >= cutoff for x in range(0, width-step, step)]
        spans = np.flatnonzero(np.diff(np.r_[False, cells, False])).reshape(-1, 2) * step
        next_active = {}
        for x0, x1 in spans:
            key = (int(x0), int(x1))
            rect = active.pop(key, [x0, y, x1, y])
            rect[3] = y + step
            next_active[key] = rect
        rects.extend(active.values())
        active = next_active
    rects.extend(active.values())
    return [(np.array(r) + .5) / [width, height, width, height] for r in rects]


@lru_cache(maxsize=16)
def texture_rectangles(texture_dir, uri, cutoff):
    filename = Path(uri).name
    if uri != '../textures/' + filename or not filename.endswith('.png'):
        raise ValueError(f'unsupported GF3044 texture URI: {uri}')
    data = (texture_dir / filename).read_bytes()
    if sha256(data).hexdigest() + '.png' != filename:
        raise ValueError(f'published texture checksum mismatch: {filename}')
    with Image.open(io.BytesIO(data)) as im:
        return opaque_rectangles(np.array(im.convert('RGBA'))[:, :, 3], cutoff * 255)


def normalized_weights(weights):
    """Clean a rounded boundary without enlarging its footprint into a convex hull."""
    points = []
    for b, c in weights.round(9).tolist():
        if not (b >= 0 and c >= 0 and b + c <= 1 + 1e-9):
            raise ValueError('invalid rounded MASK weights')
        if not points or points[-1] != (b, c):
            points.append((b, c))
    if len(points) > 1 and points[-1] == points[0]:
        points.pop()

    # Detect collinearity on the decimal grid and also in the exact binary64
    # values a consumer gets after parsing the JSON numbers.
    grid = [(round(b * 10**9), round(c * 10**9)) for b, c in points]
    binary = [(Fraction(b), Fraction(c)) for b, c in points]

    def turn(vertices, i, j, k):
        a, b, c = vertices[i], vertices[j], vertices[k]
        return (b[0]-a[0])*(c[1]-a[1]) - (b[1]-a[1])*(c[0]-a[0])

    while len(points) >= 3:
        for i, point in enumerate(grid):
            j = (i+1) % len(points)
            # On a line lexicographic order also orders points along the line.
            if (min(grid[i-1], grid[j]) <= point <= max(grid[i-1], grid[j]) and
                    (turn(grid, i-1, i, j) == 0 or turn(binary, i-1, i, j) == 0)):
                for vertices in (points, grid, binary):
                    vertices.pop(i)
                break
        else:
            break
    if len(points) < 3:
        return []
    # Strictly left of every boundary edge implies simple, CCW and positive area.
    for i in range(len(points)):
        j = (i+1) % len(points)
        for k in range(len(points)):
            if k not in (i, j) and (turn(grid, i, j, k) <= 0 or turn(binary, i, j, k) <= 0):
                raise ValueError('invalid rounded MASK polygon boundary')
    return [weight for point in points for weight in point]


def clipped_polygons(uv, rectangles):
    """Return convex polygons as pairs of barycentric weights for corners B,C."""
    lo, hi = uv.min(axis=0), uv.max(axis=0)
    result = []
    for x0, y0, x1, y1 in rectangles:
        if x1 <= lo[0] or x0 >= hi[0] or y1 <= lo[1] or y0 >= hi[1]:
            continue
        polygon = list(np.column_stack((uv, [[0., 0.], [1., 0.], [0., 1.]])))
        for axis, bound, sign in ((0,x0,1), (0,x1,-1), (1,y0,1), (1,y1,-1)):
            clipped = []
            for a, b in zip(polygon[-1:] + polygon[:-1], polygon):
                da, db = (a[axis]-bound)*sign, (b[axis]-bound)*sign
                if (da < 0) != (db < 0):
                    clipped.append(a + (b-a)*(da/(da-db)))
                if db >= 0:
                    clipped.append(b)
            polygon = clipped
        if len(polygon) >= 3:
            weights = np.array(polygon)[:, 2:]
            area2 = np.sum(weights[:,0]*np.roll(weights[:,1],-1) - weights[:,1]*np.roll(weights[:,0],-1))
            if area2 > 1e-10:
                boundary = normalized_weights(weights)
                if boundary:
                    result.append(boundary)
    return result
