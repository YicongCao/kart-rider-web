import { Mesh, Vector3 } from "three";
import type { GLTF } from "three/addons/loaders/GLTFLoader.js";

export type TrackMechanicKind = "boost" | "rail" | "jump";

export interface TrackMechanicRange {
  mesh: number;
  first: number;
  count: number;
  kind: TrackMechanicKind;
  attribute: "surface" | "rail" | "stroke";
  value: string;
  source: string;
}

export interface TrackMechanicData {
  schema: 1;
  track: string;
  sourceSha256: string;
  gltfSha256: string;
  bufferSha256: string;
  ranges: TrackMechanicRange[];
}

export interface TrackMechanicContact {
  boost: boolean;
  rail: boolean;
  jump: boolean;
}

interface Face {
  a: Vector3;
  b: Vector3;
  c: Vector3;
  minY: number;
  maxY: number;
  kind: TrackMechanicKind;
}

function containsXZ(a: Vector3, b: Vector3, c: Vector3, x: number, z: number) {
  const ab = (b.x - a.x) * (z - a.z) - (b.z - a.z) * (x - a.x);
  const bc = (c.x - b.x) * (z - b.z) - (c.z - b.z) * (x - b.x);
  const ca = (a.x - c.x) * (z - c.z) - (a.z - c.z) * (x - c.x);
  return Math.min(ab, bc, ca) >= -1e-7 || Math.max(ab, bc, ca) <= 1e-7;
}

function validateRange(
  row: TrackMechanicRange, count: number, location: string,
): void {
  if (!row || typeof row !== "object" || Array.isArray(row) ||
      !Number.isSafeInteger(row.mesh) || row.mesh < 0 ||
      !Number.isSafeInteger(row.first) || !Number.isSafeInteger(row.count) ||
      row.first < 0 || row.count <= 0 || row.first % 3 !== 0 ||
      row.count % 3 !== 0 || row.first + row.count > count ||
      !["boost", "rail", "jump"].includes(row.kind) ||
      !["surface", "rail", "stroke"].includes(row.attribute) ||
      typeof row.value !== "string" || typeof row.source !== "string") {
    throw new Error(`Invalid track mechanics range ${location}`);
  }
}

/**
 * Read-only index for the authored source ranges published in mechanics.json.
 * It never infers an attribute from a texture or node name: only reviewed
 * ranges are queried. Jump remains available in the ABI but no checked-in map
 * yet exports an authored J-stroke range.
 */
export class TrackMechanicsSurface {
  private readonly faces: Face[] = [];

  constructor(gltf: GLTF, readonly data: TrackMechanicData) {
    if (data.schema !== 1 || !Array.isArray(data.ranges)) {
      throw new Error(`Invalid track mechanics data ${data.track}`);
    }
    const byMesh = new Map<number, TrackMechanicRange[]>();
    for (const row of data.ranges) {
      if (!Number.isSafeInteger(row.mesh) || row.mesh < 0) {
        throw new Error(`Invalid track mechanics mesh ${data.track}`);
      }
      const list = byMesh.get(row.mesh) ?? [];
      list.push(row);
      byMesh.set(row.mesh, list);
    }
    const unmatched = new Set(byMesh.keys());
    gltf.scene.updateMatrixWorld(true);
    gltf.scene.traverse((mesh) => {
      if (!(mesh instanceof Mesh)) return;
      const meshId = gltf.parser.associations.get(mesh)?.meshes;
      if (meshId === undefined || !byMesh.has(meshId)) return;
      const positions = mesh.geometry.getAttribute("position");
      const indices = mesh.geometry.index;
      const count = indices?.count ?? positions.count;
      const vertex = (index: number) => new Vector3()
        .fromBufferAttribute(positions, indices ? indices.getX(index) : index)
        .applyMatrix4(mesh.matrixWorld);
      for (const row of byMesh.get(meshId)!) {
        validateRange(row, count, `${data.track}/${meshId}/${row.first}`);
        for (let index = row.first; index < row.first + row.count; index += 3) {
          const a = vertex(index);
          const b = vertex(index + 1);
          const c = vertex(index + 2);
          this.faces.push({
            a, b, c, kind: row.kind,
            minY: Math.min(a.y, b.y, c.y),
            maxY: Math.max(a.y, b.y, c.y),
          });
        }
      }
      unmatched.delete(meshId);
    });
    if (unmatched.size) {
      throw new Error(
        `Unmatched track mechanics mesh ${data.track}/${[...unmatched][0]}`,
      );
    }
  }

  query(x: number, y: number, z: number, tolerance = 1.25): TrackMechanicContact {
    const contact: TrackMechanicContact = {
      boost: false, rail: false, jump: false,
    };
    for (const face of this.faces) {
      if (y < face.minY - tolerance || y > face.maxY + tolerance) continue;
      if (!containsXZ(face.a, face.b, face.c, x, z)) continue;
      contact[face.kind] = true;
      if (contact.boost && contact.rail && contact.jump) break;
    }
    return contact;
  }
}
