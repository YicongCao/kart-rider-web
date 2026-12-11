"""Read GF3044 official aiPath/*.kap driving traces. Positions are in Web world space.

A trace is a recording, NOT a closed centerline. It may include several laps,
standing samples, alternate lines and an exit past the finish. Do not wrap the
last point to the first. `gate_laps` measures only witnessed gate-to-gate laps.
"""
from dataclasses import dataclass
import math
import struct
import zlib


@dataclass(frozen=True)
class AiPath:
    track_id: str
    laps: int
    points: tuple  # ordered (x, z, -y) positions, matching track_meta.json roads
    markers: tuple  # optional point indices; NOT always present or one per lap


def _stamp(text, encoding='ascii'):
    return zlib.adler32(text.encode(encoding), 0)


def decode_kap(data, track_id):
    """Decode bytes for an expected *logical* map id (not a physical folder alias)."""
    # The 2219 reference KAPs use the same mode-3 KRData envelope as KSV
    # (scripts/ksv_telemetry.py:decode_kr_data; KartLibrary/Data/DataProcessor.cs).
    if len(data) < 18:
        raise ValueError('truncated KRData header')
    size, magic, mode, checksum, key, raw_size = struct.unpack_from('<IBBIII', data)
    if size != len(data) - 4 or magic != 0x53 or mode != 3:
        raise ValueError('invalid KRData size, magic or mode')
    if not (21 <= raw_size <= 1 << 20 and size <= 2 << 20):
        raise ValueError('invalid KRData size limit')
    first = key ^ 0x8473FBC1
    mask = b''.join(struct.pack('<I', (first - i * 0x7B8C043F) & 0xFFFFFFFF) for i in range(16))
    compressed = bytes(byte ^ mask[i % 64] for i, byte in enumerate(memoryview(data)[18:]))
    stream = zlib.decompressobj()
    try:
        body = stream.decompress(compressed, raw_size + 1)
    except zlib.error as exc:
        raise ValueError('invalid KRData compression') from exc
    if len(body) != raw_size or not stream.eof or stream.unused_data or stream.unconsumed_tail:
        raise ValueError('invalid KRData compressed stream length')
    if zlib.adler32(body, 0) != checksum:
        raise ValueError('KRData checksum mismatch')

    header, map_stamp, laps, kind, count = struct.unpack_from('<IIBII', body)
    if header != _stamp('AiPathHeader') or kind != _stamp('AiPath'):
        raise ValueError('unknown AiPath class stamp')
    if map_stamp != _stamp(track_id, 'utf-16le'):
        raise ValueError(f'AiPath does not match track {track_id!r}: {map_stamp:#x}')
    end = 17 + count * 12
    if end + 4 > len(body) or count < 2:
        raise ValueError(f'invalid AiPath point count {count} @ 0xd')
    nmarks, = struct.unpack_from('<I', body, end)
    if end + 4 + nmarks * 2 != len(body):
        raise ValueError(f'invalid AiPath marker count {nmarks} @ {end:#x}')
    points = tuple((x, z, -y) for x, y, z in struct.iter_unpack('<3f', memoryview(body)[17:end]))
    if not all(math.isfinite(c) for p in points for c in p):
        raise ValueError('nonfinite AiPath point')
    markers = tuple(i for i, in struct.iter_unpack('<H', memoryview(body)[end + 4:]))
    if any(i >= count for i in markers) or any(a >= b for a, b in zip(markers, markers[1:])):
        raise ValueError(f'invalid AiPath marker indices @ {end + 4:#x}')
    return AiPath(track_id, laps, points, markers)


def _sub(a, b):
    return tuple(x - y for x, y in zip(a, b))


def _dot(a, b):
    return sum(x * y for x, y in zip(a, b))


def _cross(a, b):
    return (a[1]*b[2] - a[2]*b[1], a[2]*b[0] - a[0]*b[2], a[0]*b[1] - a[1]*b[0])


def _gate_planes(road, reverse):
    heading = road['frames'][0]['forward']
    vertices = road['positions']
    for tri in road['gates']:
        if len(tri) != 3 or any(not 0 <= i < len(vertices) for i in tri):
            raise ValueError('invalid ToRoad gate indices')
        a, b, c = (vertices[i] for i in tri)
        ab, ac = _sub(b, a), _sub(c, a)
        n = _cross(ab, ac)
        norm2 = _dot(n, n)
        if not norm2:
            continue
        orient = _dot(n, heading) * (-1 if reverse else 1)
        if abs(orient) < .5 * math.sqrt(norm2 * _dot(heading, heading)) or not orient:
            continue  # degenerate or not a gate facing the documented heading
        # Dual basis of the triangle for finite (not infinite-plane) membership.
        u = tuple(x / norm2 for x in _cross(ac, n))
        v = tuple(x / norm2 for x in _cross(n, ab))
        yield a, tuple(x if orient > 0 else -x for x in n), u, v


def gate_crossings(points, road, *, reverse=False):
    """Find forward crossings of finite authored gate triangles in a recorded path."""
    if not points or not road.get('frames'):
        return []
    hits = []
    for a, normal, u, v in _gate_planes(road, reverse):
        prev = _dot(_sub(points[0], a), normal)
        for i, (p, q) in enumerate(zip(points, points[1:])):
            cur = _dot(_sub(q, a), normal)
            if prev <= 0 < cur:
                t = -prev / (cur - prev)
                pt = tuple(x + t * (y - x) for x, y in zip(p, q))
                rel = _sub(pt, a)
                s1, s2 = _dot(u, rel), _dot(v, rel)
                if s1 >= -1e-7 and s2 >= -1e-7 and s1 + s2 <= 1 + 1e-7:
                    hits.append((i + t, pt))
            prev = cur
    crossings = []
    for hit in sorted(hits):
        if not crossings or hit[0] - crossings[-1][0] > 1e-6:
            crossings.append(hit)
    return crossings


def gate_laps(path, road, *, reverse=False):
    """Witness directed crossings of a supplied authored start gate in Web space.

    `road` is a track_meta.json road record (gates index positions). Caller must
    resolve the correct record/direction from the official course, not pick the
    nearest plane on a different part of the track. Only adjacent crossings in
    source order are returned; their positions need NOT coincide across lanes.
    No interpolation beyond an observed sample segment; no artificial closing
    edge. Gate count alone does not validate shortcuts/teleports or road banks.
    """
    if not path.laps:
        return []
    crossings = gate_crossings(path.points, road, reverse=reverse)
    # The recording may begin already past the start line, in which case the
    # leading partial lap has no bounded start and must not be invented.
    if len(crossings) not in (path.laps, path.laps + 1):
        return []
    result = []
    for (lo, p), (hi, q) in zip(crossings, crossings[1:]):
        points = (p,) + path.points[math.floor(lo) + 1:math.ceil(hi)] + (q,)
        steps = [math.dist(a, b) for a, b in zip(points, points[1:])]
        result.append(dict(points=points, startSample=lo, endSample=hi,
                           length=sum(steps), maxStep=max(steps), seamGap=math.dist(p, q)))
    return result


def _unit(v):
    length = math.hypot(*v)
    if not math.isfinite(length) or length < 1e-8:
        raise ValueError('degenerate ToRoad frame')
    return tuple(c / length for c in v)


def _frame_crossings(points, frame, lateral, height, max_step):
    center = frame['position']
    forward = _unit(frame['forward'])
    right = _unit(_cross(frame['up'], forward))
    up = _cross(forward, right)
    d0 = _dot(_sub(points[0], center), forward)
    for i, (a, b) in enumerate(zip(points, points[1:])):
        d1 = _dot(_sub(b, center), forward)
        if d0 <= 0 < d1:
            step = math.dist(a, b)
            if step <= max_step and d1 - d0 >= .5 * step:
                t = -d0 / (d1 - d0)
                pt = tuple(x + t*(y-x) for x, y in zip(a, b))
                diff = _sub(pt, center)
                if abs(_dot(diff, right)) <= lateral and abs(_dot(diff, up)) <= height:
                    yield i+t, pt
        d0 = d1


def bridge_spans(path, end_frame, next_frame, *, lateral, height, max_step, max_length):
    """Candidate real trace spans only for a caller-identified unsupported join.

    Both endpoint planes must be crossed in the documented forward direction
    (dot >= .5), inside the caller's lateral/vertical bounds, in the SAME
    recording, with no wrap or long source steps. Returned points are NOT
    snapped to centerline endpoints. `entryGap`/`exitGap` describe the residual
    lane displacement: never prepend/append a straight segment to hide it.
    Ground/contact and legal checkpoint traversal require independent checks.
    """
    if any(not math.isfinite(x) or x <= 0 for x in (lateral, height, max_step, max_length)):
        raise ValueError('bridge limits must be finite and positive')
    pts = path.points
    exits = list(_frame_crossings(pts, next_frame, lateral, height, max_step))
    result = []
    for lo, p in _frame_crossings(pts, end_frame, lateral, height, max_step):
        for hi, q in exits:
            if hi <= lo:
                continue
            segment = (p,) + pts[math.floor(lo)+1:math.ceil(hi)] + (q,)
            if len(segment) < 3:
                continue  # no interior KAP sample to support this join
            steps = [math.dist(a, b) for a, b in zip(segment, segment[1:])]
            length = sum(steps)
            if length > max_length:
                break  # subsequent exits in this recording are even farther
            if max(steps) > max_step:
                continue
            result.append(dict(points=segment, startSample=lo, endSample=hi,
                               length=length, maxStep=max(steps),
                               entryGap=math.dist(p, end_frame['position']),
                               exitGap=math.dist(q, next_frame['position'])))
    return result
