import {
  StaticTrackSurface,
  orientedBoxBounds,
  queryTrackRay,
  staticRoadIssue,
  triangleIntersectsOrientedBox,
  type CollisionBox,
  type OrientedBox,
  type StaticTrackHit,
  type StaticTrackTriangle,
  type Vector3,
} from "@kartsim/physics";
import {
  GF3044_MECHANIC_KIND_BOOST_PAD,
  GF3044_MECHANIC_KIND_DIRECTION_JUMP,
  type CoreMechanicGeometry,
} from "./gf3044-track-mechanics-geometry";
import type { CoreTrackGeometry, TrackCollision } from "./track-collision";

function roadDescriptor(surface?: string) {
  const attributes = surface === undefined ? [] : [{ name: "surface", value: surface }];
  return { road: { name: "road", text: "", children: [], attributes } };
}

const road = roadDescriptor();
const reset = roadDescriptor("리셋");
const charge = roadDescriptor("bcharge");
const up = { x: 0, y: 1, z: 0 };

// Same nearest-deck window as TrackCollision.groundHeight. On ice_R02
// the route descends faster than the starting deck.
const deckRange = 4;
const deckRay = { x: 0, y: -2 * deckRange, z: 0 };

// Original static road triangles missing from coreGeometry. Source nodes,
// effective TexProperty and selected index spans: docs/playtests/kartsim-start-surfaces.md.
type StartRange = [mesh: number, first: number, count: number, meshIndexCount: number];
const startRanges = new Map<string, StartRange[]>([
  ["china_I04", [[33, 18, 6, 168], [34, 18, 6, 30]]],
  ["ice_I02", [[22, 204, 6, 714]]],
  ["ice_R02", [[3, 1206, 18, 2652]]],
  ["moonhill_I01", [[18, 0, 6, 6]]],
  ["moonhill_R01", [[38, 0, 18, 18]]],
  ["northeu_I04", [[57, 0, 6, 18]]],
  ["world_I04", [[153, 0, 36, 36], [154, 0, 36, 36]]],
]);

function vector(values: Float32Array, offset: number): Vector3 {
  return { x: values[offset], y: values[offset + 1], z: values[offset + 2] };
}

function triangle(geometry: CoreTrackGeometry | CoreMechanicGeometry, index: number,
  descriptor: ReturnType<typeof roadDescriptor>): StaticTrackTriangle {
  // Both loaders already use (native X, native Z, -native Y). Keep the winding
  // and the authored wall normal for AL's incident-speed test.
  const offset = index * 9;
  return {
    a: vector(geometry.vertices, offset),
    b: vector(geometry.vertices, offset + 3),
    c: vector(geometry.vertices, offset + 6),
    normal: vector(geometry.normals, index * 3),
    auxiliaryDirection: up,
    roadDescriptor: descriptor,
  };
}

function faceKey(vertices: Float32Array, index: number) {
  return vertices.subarray(index * 9, index * 9 + 9).join(",");
}

function mechanicFaces(geometry: CoreMechanicGeometry) {
  const faces = new Map<string, StaticTrackTriangle>();
  for (let i = 0; i < geometry.count; i++) {
    let descriptor;
    switch (geometry.kinds[i]) {
      case GF3044_MECHANIC_KIND_BOOST_PAD:
        descriptor = charge;
        break;
      case GF3044_MECHANIC_KIND_DIRECTION_JUMP: {
        // AL parses DJ in native axis order and converts it to world velocity.
        const params = geometry.params.subarray(i * 3, i * 3 + 3);
        descriptor = roadDescriptor(`DJ${params.join("/")}`);
        break;
      }
      default:
        continue;
    }
    faces.set(faceKey(geometry.vertices, i), triangle(geometry, i, descriptor));
  }
  return faces;
}

export function createKartSimTrack(collision: TrackCollision, trackId: string) {
  const geometry = collision.coreGeometry();
  const mechanics = mechanicFaces(collision.mechanicGeometry(trackId, true));
  const triangles: StaticTrackTriangle[] = [];
  const resets: StaticTrackTriangle[] = [];
  for (let i = 0; i < geometry.count; i++) {
    if (geometry.kinds[i] === 2) {
      resets.push(triangle(geometry, i, reset));
    } else if (!mechanics.size || !mechanics.has(faceKey(geometry.vertices, i))) {
      triangles.push(triangle(geometry, i, road));
    }
  }
  const ranges = startRanges.get(trackId);
  // StaticTrackSurface returns this descriptor by reference. Keep it distinct
  // so a reset, wall or existing road can never stand in for a missing deck.
  const startRoad = roadDescriptor();
  if (trackId === "moonhill_R01") {
    startRoad.road.attributes.push({ name: "dust", value: "citywaterspark" });
  }
  for (const range of ranges ?? []) {
    for (const face of collision.kartSimStartTriangles(...range)) {
      triangles.push({ ...face, roadDescriptor: startRoad, auxiliaryDirection: up });
    }
  }
  // Some authored road surfaces also occur in coreGeometry. Register each
  // once. StaticTrackSurface picks the last triangle on equal ray fractions.
  for (const face of mechanics.values()) triangles.push(face);
  for (const face of resets) triangles.push(face);

  // The generic surface accepts unknown boxes. AL supplies the three axes and extents.
  const intersects = (face: Parameters<typeof triangleIntersectsOrientedBox>[0], box: unknown) =>
    triangleIntersectsOrientedBox(face, box as OrientedBox);
  const surface = new StaticTrackSurface(triangles, intersects, {
    p3553ObbQuery: intersects,
    p3553ObbBounds: (box, result) => orientedBoxBounds(box as OrientedBox, result),
    roadDescriptorIssue: staticRoadIssue,
  });
  const world = { surface };
  return {
    groundHeight(x: number, y: number, z: number): number | null {
      const hit = ranges && queryTrackRay(world, { x, y: y + deckRange, z }, deckRay, false);
      const existing = collision.groundHeight(x, y, z);
      if (hit?.roadDescriptor !== startRoad) return existing;
      // At northeu_I04 the lower deck is also within reach of this ray.
      const nearest = existing === null ? deckRange : Math.abs(existing - y);
      return Math.abs(hit.point.y - y) < nearest ? hit.point.y : existing;
    },
    rayQuery(origin: Vector3, movement: Vector3, includeWalls: boolean): StaticTrackHit | undefined {
      return queryTrackRay(world, origin, movement, includeWalls);
    },
    queryObb(box: CollisionBox) {
      return surface.queryObb(box);
    },
  };
}
