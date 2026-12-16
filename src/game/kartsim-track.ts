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
import supplementalRoads from "./kartsim-road-ranges.json" with { type: "json" };
import type { CoreTrackGeometry, KartSimRoadSource, TrackCollision } from "./track-collision";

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
const deckRays = [{ x: 0, y: -deckRange, z: 0 }, { x: 0, y: deckRange, z: 0 }];
const roadSources: Record<string, KartSimRoadSource[]> = supplementalRoads;

export type KartSimRoad = Pick<StaticTrackTriangle, "a" | "b" | "c" | "normal"> & {
  attributes?: KartSimRoadSource["attributes"];
};

export function kartSimRoads(collision: TrackCollision, trackId: string): KartSimRoad[] {
  return Object.hasOwn(roadSources, trackId) ? collision.kartSimRoadTriangles(roadSources[trackId]) : [];
}

type Geometry = Pick<CoreTrackGeometry, "count" | "vertices" | "normals" | "kinds">;
type Mechanics = Geometry & Pick<CoreMechanicGeometry, "params">;

function vector(values: Float32Array, offset: number): Vector3 {
  return { x: values[offset], y: values[offset + 1], z: values[offset + 2] };
}

function triangle(geometry: Geometry, index: number,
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

function mechanicFaces(geometry: Mechanics) {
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

export function createKartSimSurface(geometry: Geometry, triggers: Mechanics, roads: readonly KartSimRoad[]) {
  const mechanics = mechanicFaces(triggers);
  const triangles: StaticTrackTriangle[] = [];
  const resets: StaticTrackTriangle[] = [];
  for (let i = 0; i < geometry.count; i++) {
    if (geometry.kinds[i] === 2) {
      resets.push(triangle(geometry, i, reset));
    } else if (!mechanics.size || !mechanics.has(faceKey(geometry.vertices, i))) {
      triangles.push(triangle(geometry, i, road));
    }
  }
  // StaticTrackSurface returns descriptors by reference. Only the additional
  // authored decks can supply a new checkpoint height.
  const decks = new Set<unknown>();
  if (roads.length) {
    const plain = roadDescriptor();
    for (const { attributes, ...face } of roads) {
      const descriptor = attributes ? { road: { ...plain.road, attributes } } : plain;
      decks.add(descriptor);
      triangles.push({ ...face, roadDescriptor: descriptor, auxiliaryDirection: up });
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
  const track = {
    rayQuery(origin: Vector3, movement: Vector3, includeWalls: boolean): StaticTrackHit | undefined {
      return queryTrackRay(world, origin, movement, includeWalls);
    },
    queryObb(box: CollisionBox) {
      return surface.queryObb(box);
    },
  };
  return { track, decks };
}

export function createKartSimTrack(collision: TrackCollision, trackId: string) {
  const { track, decks } = createKartSimSurface(
    collision.coreGeometry(), collision.mechanicGeometry(trackId, true), kartSimRoads(collision, trackId),
  );
  return {
    ...track,
    groundHeight(x: number, y: number, z: number): number | null {
      let height = collision.groundHeight(x, y, z);
      if (!decks.size) return height;
      // Cast from the requested level in both directions so an upper crossing
      // cannot occlude the closer lower deck. KartSim reuses the hit object.
      for (const movement of deckRays) {
        const hit = track.rayQuery({ x, y, z }, movement, false);
        if (!hit || !decks.has(hit.roadDescriptor)) continue;
        const nearest = height === null ? deckRange : Math.abs(height - y);
        if (Math.abs(hit.point.y - y) < nearest) height = hit.point.y;
      }
      return height;
    },
  };
}
