import { Box3, Mesh, Triangle, Vector3 } from "three";
import type { GLTF } from "three/addons/loaders/GLTFLoader.js";
import roadRanges from "./road-mesh-ranges.json" with { type: "json" };
import sourceRanges from "./collision-mesh-ranges.json" with { type: "json" };
import type { Gf3044SceneRayRuntime, RayVector, SceneRayCandidate } from "./gf3044-scene-ray";
import {
  extractTrackMechanics,
  type CoreMechanicGeometry,
} from "./gf3044-track-mechanics-geometry";

export interface TrackWallContact {
  normalX: number;
  normalZ: number;
  depth: number;
}

interface Face {
  triangle: Triangle;
  normal: Vector3;
  minY: number;
  maxY: number;
  lastQuery: number;
  xzTolerance: number;
  overlay: boolean;
}

interface Cell {
  ground: Face[];
  walls: Face[];
  resets?: Triangle[];
}

const CELL_SIZE = 4;
const FLOOR_NORMAL_Y = 0.65;
const cellAt = (coordinate: number) => Math.floor(coordinate / CELL_SIZE);

// [first index, index count] recovers the .1s Road* nodes and their separate
// bridge, roadway, fence and handrail surfaces from material-batched glTFs.
const tracks: Record<string, Record<string, number[][]>> = roadRanges;

interface SourceRange {
  first: number;
  count: number;
  kind: "ground" | "wall" | "reset";
  node: number;
  source: string;
  clips?: number[][]; // Convex polygons inside one face, as (weight B, weight C) pairs.
  overlay?: boolean; // Explicit ground ramp proxy sitting directly over a lower deck.
}
export type CourseCollisionRanges = Record<string, SourceRange[]>;
export interface KartSimRoadSource {
  mesh: number;
  indexCount: number;
  node: number;
  ranges: number[][];
  attributes?: { name: string; value: string }[];
}
const authored = sourceRanges as Record<string, CourseCollisionRanges>;

function embeddedRanges(gltf: GLTF, trackId: string): CourseCollisionRanges | undefined {
  const extras = gltf.parser.json.extras as { gf3044Collision?: unknown } | undefined;
  if (!extras || typeof extras !== "object" || !Object.hasOwn(extras, "gf3044Collision")) return;
  const ranges = extras.gf3044Collision;
  if (!ranges || typeof ranges !== "object" || Array.isArray(ranges)) {
    throw new Error(`Invalid collision supplement ${trackId}`);
  }
  return ranges as CourseCollisionRanges;
}

const floatBits = new DataView(new ArrayBuffer(8));

// Every finite binary64 is an integer multiple of 2^-1074. The common
// positive scale preserves the orientation sign, including for subnormals.
function exactCoordinate(value: number): bigint {
  floatBits.setFloat64(0, value);
  const bits = floatBits.getBigUint64(0);
  const exponent = (bits >> 52n) & 0x7ffn;
  const fraction = bits & ((1n << 52n) - 1n);
  const magnitude = exponent === 0n ? fraction : ((1n << 52n) | fraction) << (exponent - 1n);
  return value < 0 ? -magnitude : magnitude;
}

function validateRanges(rows: SourceRange[], count: number, masked: boolean, location: string) {
  let end = 0;
  for (const row of rows) {
    if (!row || typeof row !== "object" || Array.isArray(row)) {
      throw new Error(`Invalid collision range ${location}`);
    }
    const { first, kind, clips, overlay } = row;
    if (!Number.isSafeInteger(first) || !Number.isSafeInteger(row.count) || first < end ||
        first % 3 !== 0 || row.count <= 0 || row.count % 3 !== 0 || first + row.count > count ||
        !["ground", "wall", "reset"].includes(kind) ||
        (overlay !== undefined && (typeof overlay !== "boolean" || kind !== "ground" || !masked))) {
      throw new Error(`Invalid collision range ${location}/${first}`);
    }
    end = first + row.count;
    if (masked && kind !== "reset") {
      if (row.count !== 3 || !Array.isArray(clips) || !clips.length) {
        throw new Error(`Missing single-face MASK clips ${location}/${first}`);
      }
      for (const polygon of clips) {
        if (!Array.isArray(polygon) || polygon.length < 6 || polygon.length % 2 !== 0) {
          throw new Error(`Invalid MASK polygon ${location}/${first}`);
        }
        for (let j = 0; j < polygon.length; j += 2) {
          const b = polygon[j], c = polygon[j + 1];
          if (!Number.isFinite(b) || !Number.isFinite(c) || b < 0 || c < 0 || b + c > 1 + 1e-9) {
            throw new Error(`Invalid MASK weights ${location}/${first}`);
          }
        }
        const exact = polygon.map(exactCoordinate);
        for (let j = 0; j < exact.length; j += 2) {
          const next = (j + 2) % exact.length;
          const b = exact[j], c = exact[j + 1];
          const dx = exact[next] - b, dy = exact[next + 1] - c;
          // Every edge must support the convex hull, with all other vertices
          // strictly to its left. This also excludes repeated vertices and stars.
          for (let k = 0; k < polygon.length; k += 2) {
            if (k === j || k === next) continue;
            if (dx * (exact[k + 1] - c) - dy * (exact[k] - b) <= 0n) {
              throw new Error(`Invalid MASK polygon boundary ${location}/${first}`);
            }
          }
        }
      }
    } else if (clips !== undefined) {
      throw new Error(`Unexpected collision clips ${location}/${first}`);
    }
  }
}

function containsXZ(a: Vector3, b: Vector3, c: Vector3, x: number, z: number, tolerance = 1e-7) {
  const ab = (b.x - a.x) * (z - a.z) - (b.z - a.z) * (x - a.x);
  const bc = (c.x - b.x) * (z - b.z) - (c.z - b.z) * (x - b.x);
  const ca = (a.x - c.x) * (z - c.z) - (a.z - c.z) * (x - c.x);
  return Math.min(ab, bc, ca) >= -tolerance || Math.max(ab, bc, ca) <= tolerance;
}

function planeHeight(a: Vector3, normal: Vector3, x: number, z: number) {
  return a.y - (normal.x * (x - a.x) + normal.z * (z - a.z)) / normal.y;
}

export interface GroundHit {
  x: number;
  y: number;
  z: number;
  slopeX: number;
  slopeZ: number;
}

export interface CoreTrackGeometry {
  /** Nine world-space floats per triangle. */
  vertices: Float32Array;
  /** Three floats per triangle. */
  normals: Float32Array;
  /** 0 ground, 1 wall, 2 reset, 3 overlay ground. */
  kinds: Int32Array;
  /** Native surface id, or -1 when the source has no evidence. */
  surfaces: Int32Array;
  count: number;
}

export class TrackCollision {
  private readonly gltf: GLTF;
  private readonly columns = new Map<number, Map<number, Cell>>();
  private readonly localTriangle = new Triangle();
  private readonly localBox = new Box3();
  private readonly coreFaces: Face[] = [];
  private readonly coreResetFaces: Triangle[] = [];
  private queryId = 0;
  private hasOverlay = false;

  constructor(gltf: GLTF, trackId: string,
    supplement = Object.hasOwn(authored, trackId) ? authored[trackId] : undefined) {
    this.gltf = gltf;
    const rangesByMesh = Object.hasOwn(tracks, trackId) ? tracks[trackId] : undefined;
    const additions = rangesByMesh ? undefined : supplement ?? embeddedRanges(gltf, trackId);
    // A reset-only or scenery-only sidecar cannot supply the course road deck.
    if (!rangesByMesh && !gltf.parser.json.meshes.some((m: { extras?: { roadRanges?: number[][] } }) => m.extras?.roadRanges?.length)) {
      throw new Error(`赛道缺少碰撞网格 ${trackId}`);
    }
    const unmatched = new Set(Object.keys(additions ?? {}));
    const resetFaces: Triangle[] = [];
    gltf.scene.updateMatrixWorld(true);
    gltf.scene.traverse((mesh) => {
      if (!(mesh instanceof Mesh)) return;
      const meshId = gltf.parser.associations.get(mesh)?.meshes;
      if (meshId === undefined) return;
      const ranges: number[][] = rangesByMesh ? rangesByMesh[meshId] ?? [] :
        gltf.parser.json.meshes[meshId].extras?.roadRanges ?? [];
      // Some course tiles are separate scene nodes (e.g. the landing on
      // ice). Their undersides and front skirts are scenery below the road.
      // Forest mesh 36 is the two-triangle riverbed underneath F_water. It
      // shares F_road00 with the track, but has no authored Road range.
      const riverbed = trackId === "forest" && meshId === 36;
      const extraGround = /road/i.test(mesh.material.name) && !riverbed;
      const rows = additions?.[meshId];
      if (additions && Object.hasOwn(additions, meshId) && (!Array.isArray(rows) || !rows.length)) {
        throw new Error(`Invalid collision rows ${trackId}/${meshId}`);
      }
      const sources = rows ?? [];
      if (!ranges.length && !extraGround && !sources.length) return;
      const positions = mesh.geometry.getAttribute("position");
      const indices = mesh.geometry.index;
      const vertex = (i: number) => new Vector3()
        .fromBufferAttribute(positions, indices ? indices.getX(i) : i)
        .applyMatrix4(mesh.matrixWorld);
      const count = indices?.count ?? positions.count;
      if (sources.length) {
        const primitives = gltf.parser.json.meshes[meshId].primitives;
        if (primitives.length !== 1) {
          throw new Error(`Collision supplement requires exactly one primitive ${trackId}/${meshId}`);
        }
        const [primitive] = primitives;
        const id = primitive.material;
        let masked = false;
        if (Object.hasOwn(primitive, "material")) {
          const materials = gltf.parser.json.materials;
          if (!Number.isSafeInteger(id) || id < 0 || !Array.isArray(materials) ||
              id >= materials.length || !materials[id] || typeof materials[id] !== "object" || Array.isArray(materials[id])) {
            throw new Error(`Invalid collision material ${trackId}/${meshId} material ${id}`);
          }
          masked = materials[id].alphaMode === "MASK";
        }
        validateRanges(sources, count, masked, `${trackId}/${meshId}`);
        unmatched.delete(String(meshId));
      }
      let rangeIndex = 0, sourceIndex = 0;
      for (let i = 0; i < count; i += 3) {
        const range = ranges[rangeIndex];
        const fromRoadMesh = range && i >= range[0];
        const source = sources[sourceIndex];
        const kind = source && i >= source.first ? source.kind : undefined;
        if (kind === "reset") {
          resetFaces.push(new Triangle(vertex(i), vertex(i + 1), vertex(i + 2)));
        } else if (kind || fromRoadMesh || extraGround) {
          const a = vertex(i), b = vertex(i + 1), c = vertex(i + 2);
          if (kind && source.clips) {
            const ab = b.sub(a), ac = c.sub(a);
            for (const polygon of source.clips) {
              const corner = (j: number) => a.clone().addScaledVector(ab, polygon[j])
                .addScaledVector(ac, polygon[j + 1]);
              const first = corner(0);
              let previous = corner(2);
              for (let j = 4; j < polygon.length; j += 2) {
                const next = corner(j);
                // An absolute edge tolerance can cover an entire narrow alpha gap.
                if (!this.addFace(new Triangle(first, previous, next), kind, 0, Boolean(source.overlay))) {
                  throw new Error(`Unqueryable collision clip ${trackId}/${meshId}/${i}`);
                }
                previous = next;
              }
            }
          } else {
            this.addFace(new Triangle(a, b, c), kind ?? (fromRoadMesh ? "auto" : "ground"));
          }
        }
        if (range && i + 3 >= range[0] + range[1]) rangeIndex++;
        if (source && i + 3 >= source.first + source.count) sourceIndex++;
      }
    });
    for (const key of unmatched) throw new Error(`Unmatched collision mesh ${trackId}/${key}`);
    // Resolve after traversal so exclusions work in either mesh order. Only
    // existing drivable cells need the mask (some reset planes span an entire map).
    for (const tri of resetFaces) {
      this.coreResetFaces.push(tri);
      if (Math.abs(tri.getNormal(new Vector3()).y) < FLOOR_NORMAL_Y) continue;
      const { a, b, c } = tri;
      const maxX = cellAt(Math.max(a.x, b.x, c.x));
      const minZ = cellAt(Math.min(a.z, b.z, c.z)), maxZ = cellAt(Math.max(a.z, b.z, c.z));
      for (let x = cellAt(Math.min(a.x, b.x, c.x)); x <= maxX; x++) {
        const column = this.columns.get(x);
        if (!column) continue;
        for (let z = minZ; z <= maxZ; z++) {
          const cell = column.get(z);
          if (cell?.ground.length) (cell.resets ??= []).push(tri);
        }
      }
    }
  }

  /**
   * Static collision geometry for the WASM race core. The core owns its own
   * spatial grid, so this is only the triangle soup and its classification.
   */
  coreGeometry(): CoreTrackGeometry {
    const count = this.coreFaces.length + this.coreResetFaces.length;
    const vertices = new Float32Array(count * 9);
    const normals = new Float32Array(count * 3);
    const kinds = new Int32Array(count);
    const surfaces = new Int32Array(count);
    let index = 0;
    const write = (triangle: Triangle, normal: Vector3, kind: number) => {
      const points = [triangle.a, triangle.b, triangle.c] as const;
      for (let i = 0; i < 3; i++) {
        vertices[index * 9 + i * 3] = points[i].x;
        vertices[index * 9 + i * 3 + 1] = points[i].y;
        vertices[index * 9 + i * 3 + 2] = points[i].z;
      }
      normals[index * 3] = normal.x;
      normals[index * 3 + 1] = normal.y;
      normals[index * 3 + 2] = normal.z;
      kinds[index] = kind;
      surfaces[index] = -1;
      index += 1;
    };
    for (const face of this.coreFaces) {
      const kind = face.overlay ? 3 :
        Math.abs(face.normal.y) >= FLOOR_NORMAL_Y ? 0 : 1;
      write(face.triangle, face.normal, kind);
    }
    for (const triangle of this.coreResetFaces) {
      write(triangle, triangle.getNormal(new Vector3()), 2);
    }
    return { vertices, normals, kinds, surfaces, count };
  }

  /**
   * Static authored mechanic triggers for the WASM race core. The WASM owns
   * detection and state; this method only turns published source ranges into
   * world-space geometry. A malformed range throws so the caller can keep the
   * TypeScript kernel.
   */
  mechanicGeometry(trackId: string, includeDirectionJump = false): CoreMechanicGeometry {
    return extractTrackMechanics(this.gltf, trackId, {
      directionJump: includeDirectionJump,
    });
  }

  /** Read the original static road ranges once, outside the shared collision grid. */
  kartSimRoadTriangles(sources: KartSimRoadSource[]) {
    const byMesh = new Map<number, KartSimRoadSource[]>();
    for (const source of sources) {
      const group = byMesh.get(source.mesh);
      if (group) group.push(source);
      else byMesh.set(source.mesh, [source]);
    }
    const faces: {
      a: Vector3; b: Vector3; c: Vector3; normal: Vector3;
      attributes?: KartSimRoadSource["attributes"];
    }[] = [];
    const { scene, parser } = this.gltf;
    scene.traverse(mesh => {
      if (!(mesh instanceof Mesh)) return;
      const meshId = parser.associations.get(mesh)?.meshes;
      if (meshId === undefined) return;
      const group = byMesh.get(meshId);
      if (!group) return;
      byMesh.delete(meshId);
      const positions = mesh.geometry.getAttribute("position");
      const indices = mesh.geometry.index;
      if (parser.json.meshes[meshId].primitives.length !== 1 || !positions || !indices) {
        throw new Error(`Invalid KartSim road mesh ${meshId}`);
      }
      const vertex = (i: number) => new Vector3()
        .fromBufferAttribute(positions, indices.getX(i))
        .applyMatrix4(mesh.matrixWorld);
      let end = 0;
      for (const { node, indexCount, ranges, attributes } of group) {
        if (indices.count !== indexCount || !ranges.length) throw new Error(`Invalid KartSim road node ${node}`);
        for (const [first, count] of ranges) {
          if (first < end || first % 3 || count <= 0 || count % 3 || first + count > indexCount) {
            throw new Error(`Invalid KartSim road range ${meshId}/${first}/${count}`);
          }
          end = first + count;
          for (let i = first; i < end; i += 3) {
            const a = vertex(i), b = vertex(i + 1), c = vertex(i + 2);
            const normal = Triangle.getNormal(a, b, c, new Vector3());
            if (!(normal.y >= FLOOR_NORMAL_Y)) throw new Error(`Invalid KartSim road triangle ${meshId}/${i}`);
            faces.push({ a, b, c, normal, attributes });
          }
        }
      }
    });
    if (byMesh.size) throw new Error(`Missing KartSim road meshes ${[...byMesh.keys()]}`);
    return faces;
  }

  private addFace(triangle: Triangle, kind: "auto" | "wall" | "ground", xzTolerance = 1e-7, overlay = false) {
    const { a, b, c } = triangle;
    const normal = triangle.getNormal(new Vector3());
    const isGround = Math.abs(normal.y) >= FLOOR_NORMAL_Y;
    const lengthSq = normal.lengthSq();
    if (!Number.isFinite(lengthSq) || lengthSq < 0.5 || (kind !== "auto" && (kind === "ground") !== isGround)) return false;
    const face: Face = {
      triangle, normal, xzTolerance, overlay, lastQuery: 0,
      minY: Math.min(a.y, b.y, c.y),
      maxY: Math.max(a.y, b.y, c.y),
    };
    this.coreFaces.push(face);
    if (overlay) this.hasOverlay = true;
    const group = isGround ? "ground" : "walls";
    const minX = cellAt(Math.min(a.x, b.x, c.x));
    const maxX = cellAt(Math.max(a.x, b.x, c.x));
    const minZ = cellAt(Math.min(a.z, b.z, c.z));
    const maxZ = cellAt(Math.max(a.z, b.z, c.z));
    for (let x = minX; x <= maxX; x++) {
      let column = this.columns.get(x);
      if (!column) this.columns.set(x, column = new Map());
      for (let z = minZ; z <= maxZ; z++) {
        let cell = column.get(z);
        if (!cell) column.set(z, cell = { ground: [], walls: [] });
        cell[group].push(face);
      }
    }
    return true;
  }

  private resetAt(cell: Cell, face: Face, x: number, z: number) {
    if (!cell.resets) return false;
    const origin = face.triangle.a;
    const onPlane = (p: Vector3) => Math.abs(p.y - planeHeight(origin, face.normal, p.x, p.z)) <= 1e-4;
    return cell.resets.some(({ a, b, c }) => containsXZ(a, b, c, x, z) && onPlane(a) && onPlane(b) && onPlane(c));
  }

  /** Select the deck closest to the kart's current height at crossings. */
  groundHeight(x: number, y: number, z: number, ceiling = Infinity): number | null {
    const cell = this.columns.get(cellAt(x))?.get(cellAt(z));
    if (!cell) return null;
    let height: number | null = null;
    let nearest = 4;
    // When an authored ramp or overlay deck rises directly above a flat terrace
    // within the step-up ceiling, wheels must climb the top surface rather than
    // staying pinned to the flat deck underneath it.
    let overlay: number | null = null;
    const overlayCeiling = this.hasOverlay && Number.isFinite(ceiling) ? Math.min(ceiling, y + 0.65) : -Infinity;
    for (const face of cell.ground) {
      const { triangle: { a, b, c }, normal, minY, maxY } = face;
      const topLimit = face.overlay ? Math.min(Math.max(y + nearest, overlayCeiling), ceiling) : Math.min(y + nearest, ceiling);
      if (minY > topLimit || maxY < y - nearest) continue;
      if (!containsXZ(a, b, c, x, z, face.xzTolerance)) continue;
      const surfaceY = planeHeight(a, normal, x, z);
      if (surfaceY > ceiling) continue;
      const delta = Math.abs(surfaceY - y);
      const isOverlayHit = face.overlay && surfaceY >= y - 0.02 && surfaceY <= overlayCeiling;
      if (delta >= nearest && !isOverlayHit) continue;
      if (this.resetAt(cell, face, x, z)) continue;
      if (isOverlayHit && (overlay === null || surfaceY > overlay)) {
        overlay = surfaceY;
      }
      if (delta < nearest) {
        height = surfaceY;
        nearest = delta;
      }
    }
    return overlay ?? height;
  }

  groundHeightWithSceneRay(observer: Gf3044SceneRayRuntime, x: number, y: number, z: number, ceiling: number) {
    const height = this.groundHeight(x, y, z, ceiling);
    const top = Math.min(y + 4, ceiling);
    const bottom = y - 4;
    observer.observe([x, -z, top], [0, 0, Math.min(0, bottom - top)], () => {
      const cell = this.columns.get(cellAt(x))?.get(cellAt(z));
      if (!cell || top <= bottom) return [];
      const native = (p: Vector3): RayVector => [p.x, -p.z, p.y];
      const zero: RayVector = [0, 0, 0];
      const candidates: SceneRayCandidate[] = [];
      for (const [index, face] of cell.ground.entries()) {
        if (this.resetAt(cell, face, x, z)) continue;
        const { a, b, c } = face.triangle;
        candidates.push({
          group: 1, a: native(a), b: native(b), c: native(c), normal: native(face.normal),
          material: index + 1, surface: zero, motion: zero,
        });
      }
      return candidates;
    }, height);
    return height;
  }

  /** First drivable triangle crossed from its top side during one physics step. */
  sweepGround(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): GroundHit | null {
    const id = ++this.queryId;
    let earliest = Infinity;
    let hitFace: Face | null = null;
    for (let cx = cellAt(Math.min(x0, x1)); cx <= cellAt(Math.max(x0, x1)); cx++) {
      const column = this.columns.get(cx);
      if (!column) continue;
      for (let cz = cellAt(Math.min(z0, z1)); cz <= cellAt(Math.max(z0, z1)); cz++) {
        const cell = column.get(cz);
        if (!cell) continue;
        for (const face of cell.ground) {
          if (face.lastQuery === id) continue;
          face.lastQuery = id;
          if (face.maxY < Math.min(y0, y1) || face.minY > Math.max(y0, y1)) continue;
          const { a, b, c } = face.triangle;
          const from = y0 - planeHeight(a, face.normal, x0, z0);
          const to = y1 - planeHeight(a, face.normal, x1, z1);
          if (from < -1e-7 || to > 0 || from <= to) continue;
          const t = Math.max(0, from / (from - to));
          const x = x0 + (x1 - x0) * t, z = z0 + (z1 - z0) * t;
          if (t < earliest && containsXZ(a, b, c, x, z, face.xzTolerance)) {
            const hitCell = this.columns.get(cellAt(x))?.get(cellAt(z));
            if (hitCell && this.resetAt(hitCell, face, x, z)) continue;
            earliest = t;
            hitFace = face;
          }
        }
      }
    }
    return !hitFace ? null : {
      x: x0 + (x1 - x0) * earliest,
      y: y0 + (y1 - y0) * earliest,
      z: z0 + (z1 - z0) * earliest,
      slopeX: -hitFace.normal.x / hitFace.normal.y,
      slopeZ: -hitFace.normal.z / hitFace.normal.y,
    };
  }

  queryWall(
    x: number, y: number, z: number, yaw: number, halfWidth: number, halfLength: number,
  ): TrackWallContact | null {
    const forwardX = Math.sin(yaw);
    const forwardZ = Math.cos(yaw);
    const spanX = Math.abs(forwardZ) * halfWidth + Math.abs(forwardX) * halfLength;
    const spanZ = Math.abs(forwardX) * halfWidth + Math.abs(forwardZ) * halfLength;
    // y is the wheel contact height. The chassis clears low curb lips.
    const centerY = y + 0.52;
    const halfHeight = 0.38;
    this.localBox.min.set(-halfWidth, -halfHeight, -halfLength);
    this.localBox.max.set(halfWidth, halfHeight, halfLength);
    const local = (world: Vector3, target: Vector3) => {
      const dx = world.x - x;
      const dz = world.z - z;
      target.set(dx * forwardZ - dz * forwardX, world.y - centerY, dx * forwardX + dz * forwardZ);
    };
    const queryId = ++this.queryId;
    let best: TrackWallContact | null = null;
    for (let cx = cellAt(x - spanX); cx <= cellAt(x + spanX); cx++) {
      const column = this.columns.get(cx);
      if (!column) continue;
      for (let cz = cellAt(z - spanZ); cz <= cellAt(z + spanZ); cz++) {
        const cell = column.get(cz);
        if (!cell) continue;
        for (const face of cell.walls) {
          if (face.lastQuery === queryId) continue;
          face.lastQuery = queryId;
          if (face.minY > centerY + halfHeight || face.maxY < centerY - halfHeight) continue;
          const { triangle: { a, b, c }, normal } = face;
          local(a, this.localTriangle.a);
          local(b, this.localTriangle.b);
          local(c, this.localTriangle.c);
          if (!this.localBox.intersectsTriangle(this.localTriangle)) continue;
          const sideways = normal.x * forwardZ - normal.z * forwardX;
          const forward = normal.x * forwardX + normal.z * forwardZ;
          const radius = Math.abs(sideways) * halfWidth + Math.abs(forward) * halfLength
            + Math.abs(normal.y) * halfHeight;
          const distance = normal.x * (x - a.x) + normal.y * (centerY - a.y) + normal.z * (z - a.z);
          const horizontal = Math.hypot(normal.x, normal.z);
          const depth = (radius - Math.abs(distance)) / horizontal;
          if (depth <= (best?.depth ?? 0)) continue;
          const sign = distance < 0 ? -1 : 1;
          best = { normalX: sign * normal.x / horizontal, normalZ: sign * normal.z / horizontal, depth };
        }
      }
    }
    return best;
  }
}
