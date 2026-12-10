"""Conservative alpha-cutout geometry for the reviewed GF3044 MASK billboards."""
from fractions import Fraction
from functools import lru_cache
from hashlib import sha256
from itertools import combinations
import io
from math import ceil, floor
from pathlib import Path

import numpy as np
from PIL import Image

from collision_lattice import complete_lattice_polygon, convex_hull


def opaque_rectangles(alpha, cutoff, step=4, *, repeat=False):
    """Merge runs of fully accepted bilinear cells, in glTF UV (top-left image origin).

    Cell boundaries are texel centers. Every texel influencing every point in a
    retained rectangle passes cutoff, including the last row and column. Ignore
    partial boundary blocks and transparent holes conservatively. For repeat
    sampling, include the cells that interpolate across the texture seam.
    """
    height, width = alpha.shape
    samples = np.pad(alpha, ((0, 1), (0, 1)), mode='wrap') if repeat else alpha
    sample_height, sample_width = samples.shape
    active = {}
    rects = []
    for y in range(0, sample_height-step, step):
        cells = [samples[y:y+step+1, x:x+step+1].min() >= cutoff
                 for x in range(0, sample_width-step, step)]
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
def texture_alpha(texture_dir, uri):
    filename = Path(uri).name
    if uri != '../textures/' + filename or not filename.endswith('.png'):
        raise ValueError(f'unsupported GF3044 texture URI: {uri}')
    data = (texture_dir / filename).read_bytes()
    if sha256(data).hexdigest() + '.png' != filename:
        raise ValueError(f'published texture checksum mismatch: {filename}')
    with Image.open(io.BytesIO(data)) as im:
        return np.array(im.convert('RGBA'))[:, :, 3]


@lru_cache(maxsize=16)
def texture_rectangles(texture_dir, uri, cutoff, *, repeat=False):
    return opaque_rectangles(texture_alpha(texture_dir, uri), cutoff * 255, repeat=repeat)


def normalized_weights(weights):
    """Clean a rounded boundary without enlarging its footprint into a convex hull."""
    points = []
    for b, c in weights.round(9).tolist():
        if not (b >= 0 and c >= 0 and b + c <= 1 + 1e-9):
            return []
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
                return []
    return [weight for point in points for weight in point]


def inside_intersection(uv, rect):
    """Build an exact membership test for the serialized binary64 weights."""
    source = [[Fraction(float(v)) for v in vertex] for vertex in uv]
    rect = tuple(Fraction(float(v)) for v in rect)

    def inside(point):
        b, c = map(Fraction, point)
        a = 1-b-c
        if min(a, b, c) < 0:
            return False
        for axis in range(2):
            value = a*source[0][axis] + b*source[1][axis] + c*source[2][axis]
            if not rect[axis] <= value <= rect[axis+2]:
                return False
        return True

    return inside


def interior_lattice_polygon(weights, inside):
    """Probe cross-sections along the longer barycentric axis of a narrow clip."""
    scale = 10**9
    grid = weights * scale
    axis = int(np.argmax(np.ptp(grid, axis=0)))
    major, minor = grid[:, axis], grid[:, 1-axis]
    first, last = int(np.ceil(major.min())), int(np.floor(major.max()))
    if first > last:
        return []

    # Cover distant parts of a long strip without walking up to 10**9 columns.
    # Adjacent columns sample different rounding offsets against an oblique edge.
    columns = {int(anchor) + offset for anchor in np.linspace(first, last, 17)
               for offset in range(-8, 9)}
    points = set()
    for x in sorted(columns):
        if not first <= x <= last:
            continue
        for i, end in enumerate(major):
            start = major[i-1]
            if end == start or not min(start, end) <= x <= max(start, end):
                continue
            y = minor[i-1] + (x-start)/(end-start) * (minor[i]-minor[i-1])
            for row in (int(np.floor(y)), int(np.ceil(y))):
                point = (x, row) if axis == 0 else (row, x)
                if inside((point[0]/scale, point[1]/scale)):
                    points.add(point)

    # The source intersection is convex. Its certified points can be joined in
    # hull order, using integer turns before certifying the serialized result.
    if len(points) < 3:
        return []
    hull = convex_hull(points)
    boundary = normalized_weights(np.array(hull) / scale)
    return boundary if all(inside(p) for p in zip(boundary[::2], boundary[1::2])) else []


def conservative_subpolygon(weights, inside):
    """Recover only rounded corners certified inside the original intersection."""
    center = weights.mean(axis=0)
    points = []
    for corner in weights:
        # Large UV spans can move the nearest lattice point outside the rect.
        # Check adjacent lattice points before trying more distant inward shifts.
        cell = np.rint(corner * 1e9).astype(np.int64)
        adjacent = [(cell + [i, j]) / 1e9 for i in (-1,0,1) for j in (-1,0,1)]
        candidates = sorted(adjacent, key=lambda p: np.sum((p-corner)**2))
        for fraction in (1e-8, 1e-7, 1e-6, 1e-5, 1e-4, 1e-3, .01, .1, 1.):
            candidates.append((corner + fraction*(center-corner)).round(9))
        for candidate in candidates:
            point = tuple(candidate.tolist())
            if inside(point):
                if point not in points:
                    points.append(point)
                break

    # A triangle clipped by a rectangle has at most seven distinct corners.
    # Pick the largest strictly convex cyclic subset; never join an outside point.
    best, best_area = [], 0.
    for size in range(3, len(points)+1):
        for subset in combinations(points, size):
            polygon = np.array(subset)
            b, c = polygon.T
            area = b @ np.roll(c, -1) - c @ np.roll(b, -1)
            if area > best_area:
                boundary = normalized_weights(polygon)
                if boundary and all(inside(point) for point in zip(boundary[::2], boundary[1::2])):
                    best, best_area = boundary, area
    return best or interior_lattice_polygon(weights, inside)


def repeated_rectangles(rectangles, lo, hi):
    for x0, y0, x1, y1 in rectangles:
        for u in range(ceil(lo[0] - x1), floor(hi[0] - x0) + 1):
            for v in range(ceil(lo[1] - y1), floor(hi[1] - y0) + 1):
                yield x0 + u, y0 + v, x1 + u, y1 + v


def clipped_polygons(uv, rectangles, *, repeat=False):
    """Return convex polygons as pairs of barycentric weights for corners B,C."""
    if uv.shape != (3, 2) or not np.isfinite(uv).all():
        raise ValueError('expected three finite TEXCOORD_0 pairs')
    uv = uv.astype(float, copy=False)
    lo, hi = uv.min(axis=0), uv.max(axis=0)
    if repeat:
        rectangles = repeated_rectangles(rectangles, lo, hi)
    result = []
    for x0, y0, x1, y1 in rectangles:
        if x1 < lo[0] or x0 > hi[0] or y1 < lo[1] or y0 > hi[1]:
            continue
        if x0 <= lo[0] and hi[0] <= x1 and y0 <= lo[1] and hi[1] <= y1:
            # Includes constant UVs on a shared edge. Emit the source face once.
            return [[0., 0., 1., 0., 0., 1.]]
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
                inside = inside_intersection(uv, (x0, y0, x1, y1))
                if not boundary or not all(inside(point) for point in zip(boundary[::2], boundary[1::2])):
                    boundary = conservative_subpolygon(weights, inside)
                if not boundary:
                    boundary = complete_lattice_polygon(uv, (x0, y0, x1, y1), inside)
                result.append(boundary)
    return result
