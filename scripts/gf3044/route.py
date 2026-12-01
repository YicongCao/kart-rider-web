"""Build a browser RouteData and a JSON-serializable audit from GF3044 ToRoad frames."""
import math
from bisect import bisect_right
from collections import defaultdict
from itertools import accumulate


# Exact shared endpoints often differ by a few centimetres after export.
JOIN = 2.0


def delta(a, b):
    return tuple(y - x for x, y in zip(a, b))


def unit(v):
    length = math.hypot(*v)
    return tuple(x / length for x in v) if length else (0., 0., 0.)


def dot(a, b):
    return sum(x * y for x, y in zip(a, b))


def mix(a, b, t):
    return [x + (y - x) * t for x, y in zip(a, b)]


def world(v):
    return v[0], v[2], -v[1]


def vector(v):
    return isinstance(v, (list, tuple)) and len(v) == 3 and all(
        isinstance(x, (float, int)) and math.isfinite(x) for x in v)


def collect(meta):
    """Keep the authored record order inside each object. Break at missing records or gaps."""
    groups = defaultdict(list)
    for index, road in enumerate(meta.get('roads') or []):
        groups[road.get('objName')].append((index, road))
    chains, invalid = [], []
    for name, roads in groups.items():
        chain = None
        for index, road in roads:
            frames = road.get('frames') or []
            if len(frames) < 2 or not all(vector(f.get(k)) for f in frames for k in ('position', 'up', 'forward')):
                invalid.append(index)
                chain = None
                continue
            if chain is None or math.dist(chain['frames'][-1]['position'], frames[0]['position']) > JOIN:
                chain = dict(object=name, records=[], frames=[], starts=[], cyclic=False)
                chains.append(chain)
            chain['records'].append(index)
            if (road.get('name') or '').lower() == 'start':
                chain['starts'].append(frames[0]['position'])
            chain['frames'].extend(frames)
            chain['cyclic'] = bool(road.get('cyclic')) and len(chain['records']) == len(roads)
    return chains, invalid


def endpoints(chains):
    links = [[] for _ in chains]
    nearest = []
    for i, chain in enumerate(chains):
        frames = chain['frames']
        length = sum(math.dist(a['position'], b['position']) for a, b in zip(frames, frames[1:]))
        end = frames[-1]
        gaps = []
        for j, target in enumerate(chains):
            start = target['frames'][0]
            diff = delta(end['position'], start['position'])
            gap = math.hypot(*diff)
            tangent = unit(diff)
            alignment = min(dot(unit(f['forward']), tangent) for f in (end, start))
            gaps.append((gap, j))
            # A flagged loop may omit a straight stretch spanning its start grid.
            # Both endpoint tangents must support it, and it must be short on lap scale.
            if gap <= JOIN or (i == j and chain['cyclic'] and gap <= min(80., .025 * length) and alignment >= .8):
                links[i].append(j)
        gap, target = min(gaps)
        nearest.append(dict(to=target, gap=round(gap, 4)))
    return links, nearest


def cycles(links):
    # Start only at the lowest chain index on the cycle to avoid repeated rotations.
    for root in range(len(links)):
        stack = [(root, [root])]
        while stack:
            last, path = stack.pop()
            for nxt in links[last]:
                if nxt == root:
                    yield path
                elif nxt > root and nxt not in path:
                    stack.append((nxt, path + [nxt]))


def geometry(chains, path):
    frames = []
    for i in path:
        for frame in chains[i]['frames']:
            if not frames or math.dist(frames[-1]['position'], frame['position']) > .001:
                frames.append(frame)
    if len(frames) > 1 and math.dist(frames[0]['position'], frames[-1]['position']) < .001:
        frames.pop()
    if len(frames) < 3:
        return None
    lengths = [math.dist(f['position'], frames[(i + 1) % len(frames)]['position']) for i, f in enumerate(frames)]
    return frames, list(accumulate(lengths, initial=0.))


def project(frames, offsets, point, heading):
    hits = []
    for i, a in enumerate(frames):
        b = frames[(i + 1) % len(frames)]
        origin = a['position']
        tangent = unit(delta(origin, b['position']))
        length = offsets[i + 1] - offsets[i]
        along = min(length, max(0., dot(delta(origin, point), tangent)))
        pos = mix(origin, b['position'], along / length)
        hits.append((math.dist(point, pos), dot(tangent, heading), offsets[i] + along))
    nearest = min(h[0] for h in hits)
    # At a crossing several directions can be equally near the spawn dummy.
    return min((h for h in hits if h[0] <= nearest + .05), key=lambda h: (-h[1], h[0], h[2]))


def sample(frames, offsets, start, half_width):
    length = offsets[-1]
    count = max(64, int(length / 2.4))
    points = []
    for i in range(count):
        s = length * i / count
        pos = (start + s) % length
        j = bisect_right(offsets, pos) - 1
        a, b = frames[j], frames[(j + 1) % len(frames)]
        t = (pos - offsets[j]) / (offsets[j + 1] - offsets[j])
        points.append(dict(p=[round(x, 4) for x in mix(a['position'], b['position'], t)],
                           u=[round(x, 5) for x in unit(mix(a['up'], b['up'], t))], s=round(s, 4)))
    for i, p in enumerate(points):
        p['f'] = [round(x, 5) for x in unit(delta(p['p'], points[(i + 1) % count]['p']))]
    for i, p in enumerate(points):
        cosine = dot(points[i - 2]['f'], points[(i + 2) % count]['f'])
        p['curvature'] = round(math.acos(min(1., max(-1., cosine))), 5)
    return dict(points=points, length=round(length, 2), halfWidth=half_width)


def build_route(meta, half_width):
    """Return ({}, report) when the input cannot establish a directed cycle."""
    if not math.isfinite(half_width) or half_width <= 0:
        raise ValueError('half_width must be positive and finite')
    transform = (meta.get('start') or {}).get('transform') or {}
    raw = transform.get('position')
    grid = world(raw) if vector(raw) else None
    basis = transform.get('basis') or []
    heading = unit(world([-v for v in basis[1]])) if len(basis) == 3 and vector(basis[1]) else (0., 0., 0.)
    chains, invalid = collect(meta)
    links, nearest = endpoints(chains)
    report = dict(status='no_closed_route', startWorld=grid, startHeading=heading, invalidRecords=invalid,
                  chains=[dict(object=c['object'], records=c['records'], nearest=nearest[i], links=links[i])
                          for i, c in enumerate(chains)], candidates=[], ambiguous=False, selected=None)
    best = None
    for path in cycles(links):
        geom = geometry(chains, path)
        if geom is None:
            continue
        frames, offsets = geom
        marks = [pos for i in path for pos in chains[i]['starts']]
        if grid is not None:
            anchor, source = grid, 'start.transform.position'
        elif marks:
            anchor, source = marks[0], 'ToRoad.start'
        else:
            anchor, source = frames[0]['position'], 'first_frame'
        distance, alignment, start = project(frames, offsets, anchor, heading)
        seams = []
        for i, j in zip(path, path[1:] + path[:1]):
            a, b = chains[i]['frames'][-1], chains[j]['frames'][0]
            seams.append(dict(fromChain=i, toChain=j, gap=round(math.dist(a['position'], b['position']), 4),
                              forwardDot=round(dot(unit(a['forward']), unit(b['forward'])), 5)))
        candidate = dict(chains=path, objects=[chains[i]['object'] for i in path], length=round(offsets[-1], 2),
                         joins=seams, startSource=source, startGap=round(distance, 4), startOffset=round(start, 4),
                         startHeadingDot=round(alignment, 5), maxFrameGap=round(max(b-a for a,b in zip(offsets, offsets[1:])), 4),
                         direction='ToRoad frame order')
        report['candidates'].append(candidate)
        # Equivalent grid distances (including duplicate authored variants) favour the
        # line with a start record, then the longer lap. Preserve source order on ties.
        rank = (round(distance, 1), not marks, -round(alignment, 2), -offsets[-1])
        if best is None or rank < best[0]:
            best = rank, candidate, frames, offsets, start
    if best is None:
        return {}, report
    _, chosen, frames, offsets, start = best
    report['ambiguous'] = any(c is not chosen and abs(c['startGap'] - chosen['startGap']) <= 2.
                              for c in report['candidates'])
    report['selected'] = chosen
    if grid is not None and chosen['startGap'] > max(30., 3 * half_width):
        report['status'] = 'no_cycle_near_start'
        return {}, report
    report['status'] = 'ok'
    return sample(frames, offsets, start, half_width), report
