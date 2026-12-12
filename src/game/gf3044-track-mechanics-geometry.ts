import { Mesh, Triangle, Vector3 } from "three";
import type { GLTF } from "three/addons/loaders/GLTFLoader.js";
import boostPadData from "./gf3044-boost-pad-ranges.json" with { type: "json" };
import directionJumpData from "./gf3044-direction-jump-ranges.json" with { type: "json" };

export const GF3044_MECHANIC_KIND_BOOST_PAD = 1;
export const GF3044_MECHANIC_KIND_DIRECTION_JUMP = 2;
export const GF3044_MECHANIC_KIND_SCALE_FLAG = 0x100;

export interface CoreMechanicGeometry {
  /** Nine world-space floats per uploaded trigger triangle. */
  vertices: Float32Array;
  /** Three floats per trigger triangle. */
  normals: Float32Array;
  /** One kind per trigger triangle. */
  kinds: Int32Array;
  /** Three native direction-jump velocity components per triangle. */
  params: Float32Array;
  count: number;
  skipped: number;
}

interface BoostRange {
  mesh: number;
  first: number;
  count: number;
  surface: string;
}

interface BoostTrack {
  sourceSha256: string;
  gltfSha256: string;
  bufferSha256: string;
  ranges: BoostRange[];
}

interface BoostFile {
  version: number;
  source: string;
  generatedBy: string;
  tracks: Record<string, BoostTrack>;
}

type DirectionRange = [mesh: number, first: number, count: number, surface: string];

const boostPads = boostPadData as BoostFile;
const directionJumps = directionJumpData as unknown as Record<string, DirectionRange[]>;

interface ExtractedRange {
  mesh: number;
  first: number;
  count: number;
  kind: number;
  surface: string;
  params: [number, number, number];
}

function parseDirectionJumpSurface(trackId: string, surface: string): [number, number, number] {
  const match = /^DJ([+-]?(?:\d+(?:\.\d*)?|\.\d+))\/([+-]?(?:\d+(?:\.\d*)?|\.\d+))\/([+-]?(?:\d+(?:\.\d*)?|\.\d+))$/.exec(surface);
  if (!match) throw new Error(`Invalid direction-jump surface ${trackId}: ${surface}`);
  const values = match.slice(1).map(Number);
  if (values.some((value) => !Number.isFinite(value))) {
    throw new Error(`Invalid direction-jump surface ${trackId}: ${surface}`);
  }
  return values as [number, number, number];
}

function authoredRanges(trackId: string, includeDirectionJump: boolean): ExtractedRange[] {
  const ranges: ExtractedRange[] = [];
  for (const row of boostPads.tracks[trackId]?.ranges ?? []) {
    if (row.surface.trim().toLowerCase() !== "bcharge") {
      throw new Error(`Unsupported boost surface ${trackId}: ${row.surface}`);
    }
    ranges.push({
      mesh: row.mesh,
      first: row.first,
      count: row.count,
      kind: GF3044_MECHANIC_KIND_BOOST_PAD,
      surface: row.surface,
      params: [0, 0, 0],
    });
  }
  if (includeDirectionJump) {
    for (const [mesh, first, count, surface] of directionJumps[trackId] ?? []) {
      ranges.push({
        mesh,
        first,
        count,
        kind: GF3044_MECHANIC_KIND_DIRECTION_JUMP,
        surface,
        params: parseDirectionJumpSurface(trackId, surface),
      });
    }
  }
  return ranges;
}

function validateRange(trackId: string, range: ExtractedRange, indexCount: number) {
  if (!Number.isSafeInteger(range.mesh) || range.mesh < 0 ||
      !Number.isSafeInteger(range.first) || !Number.isSafeInteger(range.count) ||
      range.first < 0 || range.count <= 0 || range.first % 3 !== 0 ||
      range.count % 3 !== 0 || range.first + range.count > indexCount) {
    throw new Error(
      `Invalid mechanic range ${trackId}/${range.mesh}/${range.first}/${range.count}`,
    );
  }
}

/**
 * Extract the authored static mechanic faces from a published track scene.
 * This only turns source ranges into world-space trigger triangles; trigger
 * detection, timing and velocity writeback stay in the WASM race core.
 */
export function extractTrackMechanics(
  gltf: GLTF,
  trackId: string,
  options: { directionJump?: boolean } = {},
): CoreMechanicGeometry {
  const ranges = authoredRanges(trackId, options.directionJump === true);
  if (!ranges.length) {
    return {
      vertices: new Float32Array(0),
      normals: new Float32Array(0),
      kinds: new Int32Array(0),
      params: new Float32Array(0),
      count: 0,
      skipped: 0,
    };
  }

  const byMesh = new Map<number, ExtractedRange[]>();
  for (const range of ranges) {
    const rows = byMesh.get(range.mesh);
    if (rows) rows.push(range);
    else byMesh.set(range.mesh, [range]);
  }

  const vertices: number[] = [];
  const normals: number[] = [];
  const kinds: number[] = [];
  const params: number[] = [];
  const seen = new Map<string, number>();
  const foundMeshes = new Set<number>();
  let skipped = 0;

  gltf.scene.updateMatrixWorld(true);
  gltf.scene.traverse((mesh) => {
    if (!(mesh instanceof Mesh)) return;
    const meshId = gltf.parser.associations.get(mesh)?.meshes;
    if (meshId === undefined) return;
    const rows = byMesh.get(meshId);
    if (!rows) return;
    foundMeshes.add(meshId);
    const positions = mesh.geometry.getAttribute("position");
    const indices = mesh.geometry.index;
    const indexCount = indices?.count ?? positions.count;
    const vertex = (index: number) => new Vector3()
      .fromBufferAttribute(positions, index)
      .applyMatrix4(mesh.matrixWorld);

    for (const range of rows) {
      validateRange(trackId, range, indexCount);
      for (let first = range.first; first < range.first + range.count; first += 3) {
        const key = `${meshId}:${first}`;
        const existing = seen.get(key);
        if (existing !== undefined) {
          if ((kinds[existing] & 0xff) !== range.kind) {
            throw new Error(`Mechanic kind conflict ${trackId}/${meshId}/${first}`);
          }
          continue;
        }
        const aIndex = indices ? indices.getX(first) : first;
        const bIndex = indices ? indices.getX(first + 1) : first + 1;
        const cIndex = indices ? indices.getX(first + 2) : first + 2;
        if (aIndex >= positions.count || bIndex >= positions.count || cIndex >= positions.count) {
          throw new Error(`Mechanic index outside mesh ${trackId}/${meshId}/${first}`);
        }
        const a = vertex(aIndex);
        const b = vertex(bIndex);
        const c = vertex(cIndex);
        const triangle = new Triangle(a, b, c);
        const normal = triangle.getNormal(new Vector3());
        if (!Number.isFinite(normal.x) || !Number.isFinite(normal.y) ||
            !Number.isFinite(normal.z) || normal.lengthSq() < 1e-12 ||
            (range.kind === GF3044_MECHANIC_KIND_BOOST_PAD && Math.abs(normal.y) < 0.65) ||
            (range.kind === GF3044_MECHANIC_KIND_DIRECTION_JUMP && Math.abs(normal.y) < 1e-6)) {
          skipped += 1;
          continue;
        }
        const index = kinds.length;
        seen.set(key, index);
        vertices.push(...a.toArray(), ...b.toArray(), ...c.toArray());
        normals.push(normal.x, normal.y, normal.z);
        kinds.push(range.kind);
        params.push(...range.params);
      }
    }
  });

  for (const meshId of byMesh.keys()) {
    if (!foundMeshes.has(meshId)) {
      throw new Error(`Mechanic mesh missing ${trackId}/${meshId}`);
    }
  }

  return {
    vertices: new Float32Array(vertices),
    normals: new Float32Array(normals),
    kinds: new Int32Array(kinds),
    params: new Float32Array(params),
    count: kinds.length,
    skipped,
  };
}
