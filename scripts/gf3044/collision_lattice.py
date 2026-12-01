"""Exact lattice recovery for MASK clips after the inexpensive rounding paths fail."""
from fractions import Fraction
from itertools import combinations
from math import ceil, floor, gcd, lcm

SCALE = 10**9
MIN_AREA2 = Fraction(1, 10**10)
# Each integer coordinate in [0, SCALE] decodes to float(i/SCALE) with at
# most half an ulp of error (the spacing just below 1 is 2**-53).
ROUNDING = Fraction(1, 2**54)

# Per exact recovery of one source face / opaque rectangle.
MAX_LEVELS = 4096
MAX_PROBES = 16384
MAX_MATERIALIZED = 4096
MAX_POLYGON_POINTS = 128
MAX_POLYGON_STEPS = 50000


class SearchBudgetExceeded(ValueError):
    def __init__(self, resource):
        super().__init__(f'search budget exhausted: {resource}')


def turn(a, b, c):
    return (b[0]-a[0])*(c[1]-a[1]) - (b[1]-a[1])*(c[0]-a[0])


def convex_hull(points):
    def chain(ordered):
        hull = []
        for p in ordered:
            while len(hull) >= 2 and turn(hull[-2], hull[-1], p) <= 0:
                hull.pop()
            hull.append(p)
        return hull[:-1]

    ordered = sorted(set(points))
    if len(ordered) < 3:
        return ordered
    return chain(ordered) + chain(reversed(ordered))


def area2(points):
    return sum(turn(points[0], points[i-1], points[i]) for i in range(2, len(points)))


def decode(point):
    return tuple(i / SCALE for i in point)


def binary_point(point):
    return tuple(map(Fraction, decode(point)))


def uv_bands(uv, rect):
    for axis in range(2):
        a, b, c = (Fraction(float(pair[axis])) for pair in uv)
        yield b-a, c-a, Fraction(rect[axis])-a, Fraction(rect[axis+2])-a


def constraints(uv, rect):
    """Necessary integer half-planes for the *decoded* weights to be inside."""
    planes = [(-1, 0, 0), (0, -1, 0), (1, 1, SCALE)]
    for p, q, low, high in uv_bands(uv, rect):
        if not (p or q):
            if not low <= 0 <= high:
                return [(0, 0, -1)]
            continue
        # A point rounded into the rectangle could lie just outside it on
        # the ideal decimal grid. Expand before clearing denominators.
        slack = (abs(p)+abs(q))*ROUNDING
        factor = lcm(p.denominator, q.denominator)
        m, n = int(p*factor), int(q*factor)
        divisor = gcd(m, n)
        unit = Fraction(SCALE*factor, divisor)
        planes.append((m//divisor, n//divisor, floor((high+slack)*unit)))
        planes.append((-m//divisor, -n//divisor, floor((-low+slack)*unit)))
    return planes


def lattice_rows(planes):
    """Yield all integer solutions as bounded runs (x, y, dx, dy, length)."""
    vertices = set()
    for (a, b, r), (c, d, s) in combinations(planes, 2):
        det = a*d-b*c
        if det:
            x, y = Fraction(d*r-b*s, det), Fraction(a*s-c*r, det)
            if all(p*x + q*y <= h for p, q, h in planes):
                vertices.add((x, y))
    if not vertices:
        return

    # The fewest integer levels need not be along a coordinate axis or the
    # exact UV gradient. Its rational approximants can be much narrower.
    # This choice affects traversal cost only; every level is visited.
    normals = {(1, 0), (0, 1)}
    for p, q, _ in planes:
        if p and q:
            ratio = Fraction(p, q)
            normals.add((ratio.numerator, ratio.denominator))
            for power in range(SCALE.bit_length()):
                approx = ratio.limit_denominator(1 << power)
                normals.add((approx.numerator, approx.denominator))

    def levels(normal):
        p, q = normal
        values = [p*x+q*y for x, y in vertices]
        low, high = ceil(min(values)), floor(max(values))
        return high-low, low, high, p, q

    width, low, high, p, q = min(map(levels, normals))
    if width < 1:  # At most one integer line: no strictly convex grid polygon.
        return
    # Bezout particular solution p*h+q*j=1. All normal vectors are primitive.
    h = pow(p, -1, abs(q)) if q else 1
    j = (1-p*h)//q if q else 0
    limits = [(a*h+b*j, a*q-b*p, r) for a, b, r in planes]
    # Visit both ends early. Unlike a fixed set of probes this exhausts [low, high].
    visited = 0
    while low <= high:
        for k in ((low, high) if low < high else (low,)):
            visited += 1
            if visited > MAX_LEVELS:
                raise SearchBudgetExceeded('integer levels')
            lower, upper = None, None
            for level, step, limit in limits:
                rhs = limit-level*k
                if step > 0:
                    bound = rhs//step
                    upper = bound if upper is None else min(upper, bound)
                elif step < 0:
                    bound = -(rhs//-step)
                    lower = bound if lower is None else max(lower, bound)
                elif rhs < 0:
                    break
            else:
                # The source simplex bounds both directions along this line.
                if lower <= upper:
                    yield h*k+q*lower, j*k-p*lower, q, -p, upper-lower+1
        low += 1
        high -= 1


def largest_common_polygon(points):
    """Last resort when binary rounding spoils a decimal hull turn or area.

    A strictly convex polygon has a lexicographically least vertex o. Its
    remaining vertices have increasing polar angle about o in both grids.
    For each directed last edge keep the chain of greatest binary fan area:
    extending it depends only on that edge and o. Enumerating every o and
    admissible next vertex covers every common strictly convex polygon.
    """
    if len(points) > MAX_POLYGON_POINTS:
        raise SearchBudgetExceeded('polygon points')
    remaining = MAX_POLYGON_STEPS
    ordered = sorted(points)
    binary = {p: binary_point(p) for p in ordered}
    for i, o in enumerate(ordered[:-2]):
        def slope(p):
            dx = p[0]-o[0]
            return (False, Fraction(p[1]-o[1], dx)) if dx else (True, 0)

        others = sorted(ordered[i+1:], key=slope)
        endings = {a: {} for a in others}
        for ai, a in enumerate(others):
            for b in others[ai+1:]:
                remaining -= 1
                if remaining < 0:
                    raise SearchBudgetExceeded('polygon transitions')
                triangle = turn(binary[o], binary[a], binary[b])
                if turn(o, a, b) <= 0 or triangle <= 0:
                    continue
                best, parent = triangle, o
                remaining -= len(endings[a])
                if remaining < 0:
                    raise SearchBudgetExceeded('polygon transitions')
                for prev, (area, _) in endings[a].items():
                    if (area+triangle > best and turn(prev, a, b) > 0 and
                            turn(binary[prev], binary[a], binary[b]) > 0):
                        best, parent = area+triangle, prev
                endings[b][a] = best, parent
                if best > MIN_AREA2:
                    chain = [b, a]
                    while parent != o:
                        chain.append(parent)
                        parent = endings[chain[-2]][parent][1]
                    return [o, *reversed(chain)]
    return []


def decoded_grid_interval(low, high):
    """Invert low <= float(i/SCALE) <= high, for integers in [0, SCALE]."""
    low, high = max(0, low), min(1, high)
    if low > high:
        return 1, 0
    first, last = ceil(low*SCALE), floor(high*SCALE)
    # Decoding is monotone, with error much smaller than one grid step. At
    # either threshold only the nearest grid point can cross on rounding.
    if first > 0 and Fraction((first-1)/SCALE) >= low:
        first -= 1
    elif Fraction(first/SCALE) < low:
        first += 1
    if last < SCALE and Fraction((last+1)/SCALE) <= high:
        last += 1
    elif Fraction(last/SCALE) > high:
        last -= 1
    return first, last


def intersect_parameter(interval, base, step, low, high):
    """Intersect integer t with the exact band low <= base+step*t <= high."""
    if not step:
        return interval if low <= base <= high else (1, 0)
    if step < 0:
        low, high, base, step = -high, -low, -base, -step
    return max(interval[0], ceil(Fraction(low-base, step))), min(interval[1], floor(Fraction(high-base, step)))


def run_intervals(run, bands):
    """Necessary and sufficient parameter bounds, equal for axis-aligned runs."""
    x, y, dx, dy, length = run
    outer = inner = (0, length-1)
    for p, q, low, high in bands:
        # A fixed grid coordinate has one exact decoded value for the whole run.
        fixed = (p*Fraction(x/SCALE) if not dx else 0) + (q*Fraction(y/SCALE) if not dy else 0)
        low, high = low-fixed, high-fixed
        px, qy = p if dx else 0, q if dy else 0
        if x == y and dx == dy:
            px, qy = px+qy, 0  # Both coordinates decode to the same binary64 value.
        if px and qy:
            # Two independent binary roundings can make the feasible t set
            # disconnected. Bound it from outside and inside; never drop the fringe.
            base, step = Fraction(px*x+qy*y, SCALE), Fraction(px*dx+qy*dy, SCALE)
            slack = (abs(px)+abs(qy))*ROUNDING
            outer = intersect_parameter(outer, base, step, low-slack, high+slack)
            inner = intersect_parameter(inner, base, step, low+slack, high-slack)
        elif px or qy:
            coef, coord, stride = (px, x, dx) if px else (qy, y, dy)
            lo, hi = (low/coef, high/coef) if coef > 0 else (high/coef, low/coef)
            first, last = decoded_grid_interval(lo, hi)
            outer = intersect_parameter(outer, coord, stride, first, last)
            inner = intersect_parameter(inner, coord, stride, first, last)
        elif not low <= 0 <= high:
            return (1, 0), (1, 0)
        if outer[0] > outer[1]:
            break
    return outer, inner


def complete_lattice_polygon(uv, rect, inside):
    planes = constraints(uv, rect)
    # The integer simplex already enforces nonnegative B and C. Their
    # decoded sum still needs its own upper bound.
    bands = [(Fraction(1), Fraction(1), 0, 1), *uv_bands(uv, rect)]
    remaining = MAX_PROBES

    def probe(point):
        nonlocal remaining
        if remaining == 0:
            raise SearchBudgetExceeded('point probes')
        remaining -= 1
        return inside(decode(point))

    candidates = set()
    outer_ends = set()
    runs = []
    for run in lattice_rows(planes):
        (first, last), (inner_first, inner_last) = run_intervals(run, bands)
        if first > last:
            continue
        x, y, dx, dy, _ = run
        start = (x+first*dx, y+first*dy)
        outer_ends.update((start, (x+last*dx, y+last*dy)))
        runs.append((*start, dx, dy, last-first+1))
        offsets = {first, last, min(first+1, last), (first+last)//2}
        if inner_first <= inner_last:
            offsets.update((inner_first, inner_last))
        for t in sorted(offsets):
            point = (x+t*dx, y+t*dy)
            if probe(point):
                candidates.add(point)
        if len(runs) & (len(runs)-1) == 0:
            hull = convex_hull(candidates)
            if certified_hull(hull):
                return [v for p in hull for v in decode(p)]
            candidates = set(hull)

    hull = convex_hull(candidates)
    if certified_hull(hull):
        return [v for p in hull for v in decode(p)]
    outer = convex_hull(outer_ends)
    if len(outer) >= 3:
        # Include unresolved rounding fringes in the area bound.
        x, y = zip(*outer)
        span = max(x)-min(x) + max(y)-min(y)
        upper = Fraction(area2(outer), SCALE**2) + 4*ROUNDING*span/SCALE + 8*ROUNDING**2
        if upper > MIN_AREA2:
            if sum(n for *_, n in runs) > MAX_MATERIALIZED:
                raise SearchBudgetExceeded('run materialization')
            points = set()
            for x, y, dx, dy, n in runs:
                for t in range(n):
                    point = (x+t*dx, y+t*dy)
                    if probe(point):
                        points.add(point)
            polygon = largest_common_polygon(points)
            if polygon:
                return [v for p in polygon for v in decode(p)]
    raise ValueError('no strictly convex nine-decimal clip above the doubled-area threshold')


def certified_hull(hull):
    if len(hull) < 3:
        return False
    binary = list(map(binary_point, hull))
    # The lexicographic order is preserved at 1e-9 spacing. Equality with
    # the exact binary hull certifies a strictly convex CCW boundary there too.
    return area2(binary) > MIN_AREA2 and convex_hull(binary) == binary
