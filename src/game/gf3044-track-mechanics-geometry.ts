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
  texture: string;
}

interface BoostTrack {
  sourceSha256: string;
  gltfSha256: string;
  bufferSha256: string;
  rangeCount: number;
  triangleCount: number;
  ranges: BoostRange[];
}

interface BoostFile {
  version: number;
  source: string;
  generatedBy: string;
  tracks: Record<string, BoostTrack>;
}

interface DirectionRange {
  mesh: number;
  first: number;
  count: number;
  surface: string;
  node: number;
  texture: string;
  property: number | null;
  gltfNode: number;
}

interface DirectionTrack {
  sourceSha256: string;
  gltfSha256: string;
  bufferSha256: string;
  rangeCount: number;
  triangleCount: number;
  ranges: DirectionRange[];
}

interface DirectionFile {
  version: number;
  source: string;
  generatedBy: string;
  tracks: Record<string, DirectionTrack>;
}

const boostPads = boostPadData as BoostFile;
const directionJumps = directionJumpData as unknown as DirectionFile;

interface ExtractedRange {
  mesh: number;
  first: number;
  count: number;
  kind: number;
  surface: string;
  /** Published source-node name; only bcharge ranges carry one today. */
  texture?: string;
  /** Published glTF node index for direction-jump source identity. */
  gltfNode?: number;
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
  const boostTrack = boostPads.tracks[trackId];
  if (boostTrack !== undefined && !Array.isArray(boostTrack.ranges)) {
    throw new Error(`Invalid boost range group ${trackId}`);
  }
  if (boostTrack !== undefined &&
      (!Number.isSafeInteger(boostTrack.rangeCount) || boostTrack.rangeCount <= 0 ||
       !Number.isSafeInteger(boostTrack.triangleCount) || boostTrack.triangleCount <= 0)) {
    throw new Error(`Unconfirmed boost range group ${trackId}`);
  }
  if (boostTrack !== undefined && boostTrack.ranges.length !== boostTrack.rangeCount) {
    throw new Error(
      `Incomplete boost range group ${trackId}: ` +
      `${boostTrack.ranges.length}/${boostTrack.rangeCount} ranges`,
    );
  }
  let boostTriangles = 0;
  for (const row of boostTrack?.ranges ?? []) {
    if (!Number.isSafeInteger(row.mesh) || row.mesh < 0 ||
        !Number.isSafeInteger(row.first) || !Number.isSafeInteger(row.count) ||
        row.first < 0 || row.first % 3 !== 0 || row.count <= 0 || row.count % 3 !== 0) {
      throw new Error(`Invalid boost range ${trackId}/${row.mesh}/${row.first}/${row.count}`);
    }
    if (typeof row.surface !== "string" ||
        row.surface.trim().toLowerCase() !== "bcharge") {
      throw new Error(`Unsupported boost surface ${trackId}: ${String(row.surface)}`);
    }
    if (typeof row.texture !== "string" || !row.texture.trim()) {
      throw new Error(`Unconfirmed boost source ${trackId}/${row.mesh}/${row.first}`);
    }
    ranges.push({
      mesh: row.mesh,
      first: row.first,
      count: row.count,
      kind: GF3044_MECHANIC_KIND_BOOST_PAD,
      surface: row.surface,
      texture: row.texture.trim(),
      params: [0, 0, 0],
    });
    boostTriangles += row.count / 3;
  }
  if (boostTrack !== undefined && boostTriangles !== boostTrack.triangleCount) {
    throw new Error(
      `Incomplete boost range group ${trackId}: ` +
      `${boostTriangles}/${boostTrack.triangleCount} triangles`,
    );
  }
  if (includeDirectionJump) {
    const directionTrack = directionJumps.tracks[trackId];
    if (directionTrack !== undefined && !Array.isArray(directionTrack.ranges)) {
      throw new Error(`Invalid direction-jump range group ${trackId}`);
    }
    if (directionTrack !== undefined &&
        (!Number.isSafeInteger(directionTrack.rangeCount) || directionTrack.rangeCount <= 0 ||
         !Number.isSafeInteger(directionTrack.triangleCount) || directionTrack.triangleCount <= 0)) {
      throw new Error(`Unconfirmed direction-jump range group ${trackId}`);
    }
    if (directionTrack !== undefined &&
        directionTrack.ranges.length !== directionTrack.rangeCount) {
      throw new Error(
        `Incomplete direction-jump range group ${trackId}: ` +
        `${directionTrack.ranges.length}/${directionTrack.rangeCount} ranges`,
      );
    }
    let directionTriangles = 0;
    for (const row of directionTrack?.ranges ?? []) {
      if (row === null || typeof row !== "object" ||
          !Number.isSafeInteger(row.mesh) || row.mesh < 0 ||
          !Number.isSafeInteger(row.first) || !Number.isSafeInteger(row.count) ||
          row.first < 0 || row.first % 3 !== 0 || row.count <= 0 || row.count % 3 !== 0 ||
          typeof row.surface !== "string") {
        throw new Error(
          `Invalid direction-jump range ${trackId}/` +
          `${String(row?.mesh)}/${String(row?.first)}/${String(row?.count)}`,
        );
      }
      if (typeof row.texture !== "string" || !row.texture.trim()) {
        throw new Error(
          `Unconfirmed direction-jump source ${trackId}/${row.mesh}/${row.first}`,
        );
      }
      if (!Number.isSafeInteger(row.node) || row.node < 0 ||
          (row.property !== null &&
           (!Number.isSafeInteger(row.property) || row.property < 0)) ||
          !Number.isSafeInteger(row.gltfNode) || row.gltfNode < 0) {
        throw new Error(
          `Unconfirmed direction-jump source node ${trackId}/${row.mesh}/${row.first}`,
        );
      }
      ranges.push({
        mesh: row.mesh,
        first: row.first,
        count: row.count,
        kind: GF3044_MECHANIC_KIND_DIRECTION_JUMP,
        surface: row.surface,
        texture: row.texture.trim(),
        gltfNode: row.gltfNode,
        params: parseDirectionJumpSurface(trackId, row.surface),
      });
      directionTriangles += row.count / 3;
    }
    if (directionTrack !== undefined &&
        directionTriangles !== directionTrack.triangleCount) {
      throw new Error(
        `Incomplete direction-jump range group ${trackId}: ` +
        `${directionTriangles}/${directionTrack.triangleCount} triangles`,
      );
    }
  }
  return ranges;
}

function publishedNodeNames(gltf: GLTF, mesh: Mesh): Set<string> {
  const names = new Set<string>();
  const add = (value: unknown) => {
    if (typeof value !== "string") return;
    const name = value.trim();
    if (name) names.add(name);
  };
  add(mesh.name);
  for (let parent = mesh.parent; parent; parent = parent.parent) add(parent.name);
  const association = gltf.parser.associations.get(mesh) as { nodes?: number } | undefined;
  const node = association?.nodes === undefined
    ? undefined
    : gltf.parser.json.nodes?.[association.nodes];
  add(node?.name);
  return names;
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

  gltf.scene.updateMatrixWorld(true);

  const byMesh = new Map<number, ExtractedRange[]>();
  for (const range of ranges) {
    const rows = byMesh.get(range.mesh);
    if (rows) rows.push(range);
    else byMesh.set(range.mesh, [range]);
  }
  for (const [meshId, rows] of byMesh) {
    const sortedRows = [...rows].sort((a, b) => a.first - b.first);
    for (let index = 1; index < sortedRows.length; index++) {
      const previous = sortedRows[index - 1];
      const current = sortedRows[index];
      if (current.first < previous.first + previous.count) {
        throw new Error(
          `Overlapping mechanic ranges ${trackId}/${meshId}/${previous.first}/${previous.count}/${current.first}/${current.count}`,
        );
      }
    }
  }

  const vertices: number[] = [];
  const normals: number[] = [];
  const kinds: number[] = [];
  const params: number[] = [];
  const seen = new Map<string, number>();
  const produced = new Map<ExtractedRange, number>();
  const sourceProduced = new Map<ExtractedRange, number>();
  const foundMeshes = new Set<number>();
  let skipped = 0;

  gltf.scene.traverse((mesh) => {
    if (!(mesh instanceof Mesh)) return;
    const association = gltf.parser.associations.get(mesh) as
      { meshes?: number; nodes?: number } | undefined;
    const meshId = association?.meshes;
    if (meshId === undefined) return;
    const rows = byMesh.get(meshId);
    if (!rows) return;
    foundMeshes.add(meshId);
    const positions = mesh.geometry.getAttribute("position");
    if (!positions) throw new Error(`Mechanic mesh has no positions ${trackId}/${meshId}`);
    const indices = mesh.geometry.index;
    const indexCount = indices?.count ?? positions.count;
    const sourceNames = rows.some((range) => range.texture !== undefined)
      ? publishedNodeNames(gltf, mesh)
      : null;
    const vertex = (index: number) => new Vector3()
      .fromBufferAttribute(positions, index)
      .applyMatrix4(mesh.matrixWorld);

    for (const range of rows) {
      validateRange(trackId, range, indexCount);
      if (range.kind === GF3044_MECHANIC_KIND_DIRECTION_JUMP && range.texture) {
        if (association?.nodes !== range.gltfNode ||
            !sourceNames?.has(range.texture)) {
          throw new Error(
            `Unconfirmed direction-jump source node ${trackId}/${meshId}/${range.first}: ` +
            `expected node ${range.gltfNode} ${range.texture}`,
          );
        }
      } else if (range.texture && !sourceNames?.has(range.texture)) {
        throw new Error(
          `Mechanic source mismatch ${trackId}/${meshId}/${range.first}: ` +
          `expected ${range.texture}, published ${Array.from(sourceNames ?? []).join("|") || "<unnamed>"}`,
        );
      }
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
        if (!Number.isSafeInteger(aIndex) || !Number.isSafeInteger(bIndex) ||
            !Number.isSafeInteger(cIndex) ||
            aIndex < 0 || bIndex < 0 || cIndex < 0 ||
            aIndex >= positions.count || bIndex >= positions.count || cIndex >= positions.count) {
          throw new Error(`Mechanic index outside mesh ${trackId}/${meshId}/${first}`);
        }
        const a = vertex(aIndex);
        const b = vertex(bIndex);
        const c = vertex(cIndex);
        const triangle = new Triangle(a, b, c);
        const normal = triangle.getNormal(new Vector3());
        if (!Number.isFinite(normal.x) || !Number.isFinite(normal.y) ||
            !Number.isFinite(normal.z) || normal.lengthSq() < 1e-12) {
          skipped += 1;
          continue;
        }
        sourceProduced.set(range, (sourceProduced.get(range) ?? 0) + 1);
        if ((range.kind === GF3044_MECHANIC_KIND_BOOST_PAD && Math.abs(normal.y) < 0.65) ||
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
        produced.set(range, (produced.get(range) ?? 0) + 1);
      }
    }
  });

  for (const meshId of byMesh.keys()) {
    if (!foundMeshes.has(meshId)) {
      throw new Error(`Mechanic mesh missing ${trackId}/${meshId}`);
    }
  }
  for (const range of ranges) {
    const expected = range.count / 3;
    const boost = range.kind === GF3044_MECHANIC_KIND_BOOST_PAD;
    const actual = (boost ? produced : sourceProduced).get(range) ?? 0;
    if (actual !== expected) {
      throw new Error(
        boost
          ? `Incomplete mechanic range ${trackId}/${range.mesh}/${range.first}: ` +
            `${actual}/${expected} triangles`
          : `Incomplete direction-jump range ${trackId}/${range.mesh}/${range.first}: ` +
            `${actual}/${expected} non-degenerate triangles`,
      );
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
