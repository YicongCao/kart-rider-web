"""Build a browser RouteData and a JSON-serializable audit from GF3044 ToRoad frames."""
import math
from bisect import bisect_right
from collections import defaultdict
from itertools import accumulate
import json
import struct
from pathlib import Path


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


def course_roads(node, branches):
    """Follow the first authored branch (the others are explicitly alternative roads)."""
    if isinstance(node, list):  # Flat course from early extractors.
        yield from node
    elif node['name'] == 'road':
        yield {a['name']: a['value'] for a in node['attributes']}
    else:
        children = node.get('children') or []
        if node['name'] == 'branch':
            branches.append({'count': len(children), 'selected': 0})
            children = children[:1]
        for child in children:
            yield from course_roads(child, branches)


class RoadSurface:
    """Height queries against indexed, static roadRanges from our scene.py exporter only."""
    def __init__(self, gltf, *, recorded_materials=False):
        path = Path(gltf)
        g = json.loads(path.read_bytes())
        if g['asset'].get('generator') != 'GF3044 static scene' or g['buffers'][0]['uri'] != 'track.bin':
            raise ValueError('expected GF3044 static track with baked roadRanges')
        blob = (path.parent / 'track.bin').read_bytes()
        self.cells = defaultdict(list)

        def accessor(index, fmt):
            acc = g['accessors'][index]
            view = g['bufferViews'][acc['bufferView']]
            pos = view.get('byteOffset', 0) + acc.get('byteOffset', 0)
            return struct.iter_unpack(fmt, memoryview(blob)[pos:pos + struct.calcsize(fmt)*acc['count']])

        for mesh in g['meshes']:
            ranges = mesh.get('extras', {}).get('roadRanges', [])
            primitive = mesh['primitives'][0]
            material = ''
            if recorded_materials and 'material' in primitive:
                material = g['materials'][primitive['material']].get('name', '')
                if 'road' in material.casefold():
                    # Same extraGround as track-collision.ts on new exports. Only
                    # available to witnessed KAP spans, never a generated bend.
                    ranges = [(0, g['accessors'][primitive['indices']]['count'])]
                else:
                    material = ''
            if not ranges:
                continue
            pp = [world(v) for v in accessor(primitive['attributes']['POSITION'], '<3f')]
            idx = primitive['indices']
            indices = [v for v, in accessor(idx, {5123:'<H', 5125:'<I'}[g['accessors'][idx]['componentType']])]
            for start, count in ranges:
                for i in range(start, start+count, 3):
                    a, b, c = (pp[j] for j in indices[i:i+3])
                    ab, ac = delta(a, b), delta(a, c)
                    den = ab[0]*ac[2] - ab[2]*ac[0]
                    if abs(den) < 1e-5:
                        continue
                    normal = unit((ab[1]*ac[2]-ab[2]*ac[1], -den, ab[0]*ac[1]-ab[1]*ac[0]))
                    if abs(normal[1]) < .65:
                        continue
                    if normal[1] < 0:
                        normal = tuple(-v for v in normal)
                    tri = (a, ab, ac, den, normal, material)
                    ix = [math.floor(p[0]/32) for p in (a,b,c)]
                    iz = [math.floor(p[2]/32) for p in (a,b,c)]
                    for x in range(min(ix), max(ix)+1):
                        for z in range(min(iz), max(iz)+1):
                            self.cells[x,z].append(tri)

    def contact(self, p):
        best = None
        for a, ab, ac, den, normal, material in self.cells.get((math.floor(p[0]/32),math.floor(p[2]/32)), ()):
            x, z = p[0]-a[0], p[2]-a[2]
            u = (x*ac[2] - z*ac[0])/den
            v = (ab[0]*z - ab[2]*x)/den
            if min(u,v,1-u-v) < -1e-6:
                continue
            y = a[1] + u*ab[1] + v*ac[1]
            dist = abs(y-p[1])
            if dist <= 2.5 and (best is None or dist < best[0]):
                best = dist, y, normal, material
        return best


def supported_turn(end, start, surface):
    """Try a tangent-preserving bend; accept only with static road under the whole turn."""
    a, b = end['position'], start['position']
    gap = math.dist(a,b)
    if gap > 90 or dot(unit(end['forward']), unit(start['forward'])) < -.6:
        return None
    c = [v + d*gap/3 for v,d in zip(a, unit(end['forward']))]
    d = [v - e*gap/3 for v,e in zip(b, unit(start['forward']))]
    # The control polygon bounds the length and derivative. Keep checks <= 1 m apart.
    steps = math.ceil(3*max(math.dist(x,y) for x,y in [(a,c),(c,d),(d,b)]))
    rows, clearance = [], []
    for i in range(steps+1):
        t = i/steps
        p = [x*(1-t)**3 + 3*y*t*(1-t)**2 + 3*z*t*t*(1-t) + w*t**3 for x,y,z,w in zip(a,c,d,b)]
        hit = surface.contact(p)
        if hit is None:
            return None
        clearance.append(p[1]-hit[1]); p[1] = hit[1]
        rows.append(dict(position=p, up=hit[2], forward=mix(end['forward'],start['forward'],t)))
    for i, row in enumerate(rows):
        row['position'][1] += clearance[0] + (clearance[-1]-clearance[0])*i/steps
        if i and abs(row['position'][1] - rows[i-1]['position'][1]) > .8:
            return None
    return rows[1:-1], dict(source='static roadRanges', probes=len(rows), maxHeightError=round(max(map(abs,clearance)),4))


def checked_trace_span(span, end, start, width, surface):
    """Match the recorded lane to the two endpoints without appending a closing chord."""
    pts = span['points']
    if len(pts) < 3 or not all(vector(p) for p in pts):
        return None
    steps = [math.dist(a,b) for a,b in zip(pts, pts[1:])]
    offsets = list(accumulate(steps, initial=0.))
    if not 0 < offsets[-1] <= min(400., 3*math.dist(end['position'], start['position']) + 30.) or max(steps) > 22.:
        return None
    shift0 = delta(pts[0],end['position'])
    shift1 = delta(pts[-1],start['position'])
    seam = max(math.hypot(*shift0), math.hypot(*shift1))
    # A lane offset must be small enough to taper out along the witnessed path.
    if seam > min(6., width*.6, offsets[-1]/10):
        return None
    taper = min(offsets[-1]/2, max(8., 4*seam))
    rows, error, materials = [], 0., set()
    for i, step in enumerate(steps):
        count = max(1, math.ceil(step/.7))
        for j in range(count + (i == len(steps)-1)):
            t = j/count
            s = offsets[i] + step*t
            p = mix(pts[i],pts[i+1],t)
            l = max(0., 1-s/taper); r = max(0., 1-(offsets[-1]-s)/taper)
            p = [x+l*a+r*b for x,a,b in zip(p,shift0,shift1)]
            hit = surface.contact(p)
            if hit is None:
                return None
            error = max(error, hit[0])
            if hit[3]:
                materials.add(hit[3])
            rows.append(dict(position=p, up=hit[2], forward=unit(delta(pts[i],pts[i+1]))))
    source = 'KAP span + collision road materials' if materials else 'KAP span + static roadRanges'
    return rows[1:-1], dict(source=source, materials=sorted(materials), trace=span.get('trace'),
                           startSample=span.get('startSample'), endSample=span.get('endSample'),
                           maxStep=round(max(steps), 4), maxLaneShift=round(seam,4), probes=len(rows),
                           maxHeightError=round(error,4))


def authored_route(meta, width, grid, heading, scene_gltf, bridge_provider):
    branches = []
    spec = list(course_roads(meta['course'], branches))
    report = dict(status='invalid_course', source='track.course', startWorld=grid, startHeading=heading,
                  candidates=[], selected=None, branches=branches, ambiguous=False, implicitBounds=[])
    groups = defaultdict(list)
    for index, road in enumerate(meta['roads']):
        groups[(road.get('objName') or '').casefold()].append((index, road))
    # The end gate is a separate finish on these courses. Never silently add
    # a segment from the finish area back to the grid, or omit the finish.
    if any(s.get('final') and s['final'] != s['end'] for s in spec):
        report.update(status='separate_finish', course=spec)
        return {}, report
    sections = []
    records = []
    for s in spec:
        entries = groups.get(s['name'].casefold())
        if not entries:
            report.update(reason='missing_course_object', section=s)
            return {}, report
        reverse = s.get('reverse', '').lower() in ('1', 'true')
        if reverse:
            entries = entries[::-1]
        names = [(r.get('name') or '').casefold() for _, r in entries]
        limits = []
        for key, default in [('start', 0), ('end', len(entries) - 1)]:
            matches = [i for i, name in enumerate(names) if name == s[key].casefold()]
            if len(matches) > 1:
                if key == 'start':
                    report.update(reason='duplicate_start_gate', section=s)
                    return {}, report
                # Race advances through gates in the declared direction: the first
                # matching end AFTER this start, not an arbitrary homonymous gate.
                matches.sort(key=lambda i: (i-limits[0]) % len(entries))
                report.setdefault('repeatedEndGates', []).append(dict(section=s, selected=matches[0], matches=matches))
            if not matches:
                report['implicitBounds'].append(dict(object=s['name'], bound=key, gate=s[key]))
            limits.append(matches[0] if matches else default)
        a, b = limits
        chosen = entries[a:b+1] if a <= b else entries[a:] + entries[:b+1]
        sections.append(dict(object=s['name'], start=s['start'], end=s['end'], reverse=reverse,
                             records=[i for i, _ in chosen]))
        for i, road in chosen:
            frames = road.get('frames') or []
            if len(frames) < 2 or any(not all(vector(f.get(k)) for k in ('position', 'forward', 'up')) for f in frames):
                report.update(reason='missing_course_frames', record=i)
                return {}, report
            if reverse:
                frames = [dict(f, forward=[-v for v in f['forward']]) for f in reversed(frames)]
            records.append((i, road, frames))
    if not records:
        return {}, report
    joins, unsupported = [], []
    trimmed = []
    surface = kap_surface = None
    for (i, road, frames), (j, next_road, next_frames) in zip(records, records[1:] + records[:1]):
        start = next_frames[0]
        # Named gate records sometimes continue past their handoff to unused
        # geometry. Stop at the nearest actual frame in that terminal record.
        cross = road['objName'] != next_road['objName']
        if cross:
            k = min(range(len(frames)), key=lambda k: math.dist(frames[k]['position'], start['position']))
            if math.dist(frames[k]['position'], start['position']) + JOIN < math.dist(frames[-1]['position'], start['position']):
                frames = frames[:k+1]
        trimmed.extend(frames)
        end = frames[-1]
        diff = delta(end['position'], start['position'])
        gap = math.hypot(*diff)
        alignment = min(dot(unit(diff), unit(f['forward'])) for f in (end, start))
        # Noncoincident switch gates need either a small lateral offset or
        # a short forward continuation of an explicitly authored course link.
        supported = (gap <= JOIN or gap <= min(20., width * 1.5) or
                     (gap <= 80. and alignment >= .65) or
                     (not cross and road.get('cyclic') and gap <= 180. and alignment >= .92))
        if gap > .001 or cross:
            info = dict(fromRecord=i, toRecord=j, gap=round(gap, 4), alignment=round(alignment, 4),
                        forwardDot=round(dot(unit(end['forward']), unit(start['forward'])), 5))
            joins.append(info)
            if not supported and scene_gltf is not None and gap <= 90:
                if surface is None:
                    surface = RoadSurface(scene_gltf)
                bend = supported_turn(end, start, surface)
                if bend is not None:
                    patch, info['support'] = bend
                    trimmed.extend(patch)
                    supported = True
            if not supported and bridge_provider is not None and scene_gltf is not None:
                if surface is None:
                    surface = RoadSurface(scene_gltf)
                for span in bridge_provider(end, start):
                    verified = checked_trace_span(span, end, start, width, surface)
                    if verified is None:
                        if kap_surface is None:
                            kap_surface = RoadSurface(scene_gltf, recorded_materials=True)
                        verified = checked_trace_span(span, end, start, width, kap_surface)
                    if verified is not None:
                        patch, info['support'] = verified
                        trimmed.extend(patch)
                        supported = True
                        break
            if not supported:
                unsupported.append(info)
    geom = geometry([dict(frames=trimmed)], [0])
    if geom is None:
        report.update(reason='degenerate_course')
        return {}, report
    frames, offsets = geom
    distance, align, start = project(frames, offsets, grid if grid is not None else frames[0]['position'], heading)
    start_source = 'start.transform.position' if grid is not None else 'course.start'
    # Some start dummies are in the air above the start gate. Do not reject
    # the actual directed course just because of that vertical offset.
    if grid is not None and distance > max(30., 3 * width):
        ground = frames[0]['position']
        if math.hypot(grid[0] - ground[0], grid[2] - ground[2]) <= max(30., width * 3):
            start, start_source = 0., 'course.start (elevated dummy)'
        else:
            report['distantDummy'] = True
            start, start_source = 0., 'course.start (distant dummy)'
    candidate = dict(objects=list(dict.fromkeys(s['object'] for s in sections)), sections=sections,
                     direction='track.course (per-section reverse)', length=round(offsets[-1], 2), joins=joins,
                     startSource=start_source, startGap=round(distance, 4), startHeadingDot=round(align, 5),
                     startOffset=round(start, 4), maxFrameGap=round(max(b-a for a,b in zip(offsets, offsets[1:])), 4))
    report.update(selected=candidate, candidates=[candidate])
    if unsupported:
        report.update(status='unsupported_course_gap', unsupportedJoins=unsupported)
        return {}, report
    report['status'] = 'ok'
    route = sample(frames, offsets, start, width)
    candidate['spawnGap'] = round(math.dist(route['points'][0]['p'], grid), 4) if grid is not None else None
    return route, report


def build_kap_route(lap, half_width, *, scene_gltf):
    """Convert ONE previously verified gate_laps result, not a raw multi-lap recording.

    Caller verifies logical ID, catalog lap count and directed start gate. This
    function independently refuses unsupported ground, jumps and a loose seam.
    Never selected automatically in place of an authored ToRoad route.
    """
    report = dict(status='invalid_kap_lap', startSource='KAP directed gate crossing',
                  startSample=lap.get('startSample'), endSample=lap.get('endSample'))
    pts = lap.get('points') or []
    if (not math.isfinite(half_width) or half_width <= 0 or len(pts) < 4 or not all(vector(p) for p in pts)
            or not isinstance(report['startSample'], (int,float)) or not isinstance(report['endSample'], (int,float))
            or not report['startSample'] < report['endSample']):
        return {}, report
    steps = [math.dist(a,b) for a,b in zip(pts,pts[1:])]
    length = sum(steps)
    gap = math.dist(pts[0], pts[-1])
    report.update(maxStep=round(max(steps),4), seamGap=round(gap,4))
    if length <= 0 or max(steps) > 15. or gap > min(2.5, half_width*.25):
        report['status'] = 'unsupported_kap_step_or_seam'
        return {}, report
    # Align the last lane over a measured distance, not a lateral closing edge;
    # every adjusted position must still be supported by the recorded road.
    shift = delta(pts[-1], pts[0]); taper = min(length/4, max(10., 5*gap))
    surface = RoadSurface(scene_gltf)
    frames = []
    along = 0.; error = 0.
    for i, step in enumerate(steps):
        count = max(1, math.ceil(step/.7))
        for j in range(count + (i == len(steps)-1)):
            t = j/count
            p = mix(pts[i], pts[i+1], t)
            weight = max(0., 1-(length-along-step*t)/taper)
            p = [v+w*weight for v,w in zip(p,shift)]
            hit = surface.contact(p)
            if hit is None:
                report.update(status='unsupported_kap_surface', atSample=i)
                return {}, report
            error = max(error,hit[0]); frames.append(dict(position=p,up=hit[2]))
        along += step
    geom = geometry([dict(frames=frames)], [0])
    if geom is None:
        return {}, report
    frames, offsets = geom
    result = sample(frames, offsets, 0., half_width)
    report.update(status='ok', length=result['length'], maxHeightError=round(error,4), startWorld=list(pts[0]))
    return result, report


def build_route(meta, half_width, *, scene_gltf=None, bridge_provider=None):
    """Return ({}, report) when the input cannot establish a directed cycle."""
    if not math.isfinite(half_width) or half_width <= 0:
        raise ValueError('half_width must be positive and finite')
    transform = (meta.get('start') or {}).get('transform') or {}
    raw = transform.get('position')
    grid = world(raw) if vector(raw) else None
    basis = transform.get('basis') or []
    heading = unit(world([-v for v in basis[1]])) if len(basis) == 3 and vector(basis[1]) else (0., 0., 0.)
    if meta.get('course'):
        return authored_route(meta, half_width, grid, heading, scene_gltf, bridge_provider)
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
