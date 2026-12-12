import { Mesh, Triangle, Vector3 } from "three";
import type { GLTF } from "three/addons/loaders/GLTFLoader.js";
import ranges from "./gf3044-direction-jump-ranges.json" with { type: "json" };
import type { DirectionJumpContact, DirectionJumpProbe } from "./gf3044-direction-jump";

interface SourceRange {
  mesh: number;
  first: number;
  count: number;
  surface: string;
  node: number;
  texture: string;
  property: number | null;
}

interface SourceTrack {
  rangeCount: number;
  triangleCount: number;
  ranges: SourceRange[];
}

interface SourceFile {
  tracks: Record<string, SourceTrack>;
}

const authored = (ranges as unknown as SourceFile).tracks;

interface Face {
  contact: DirectionJumpContact;
  triangle: Triangle;
  normal: Vector3;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export function directionJumpProbe(gltf: GLTF, trackId: string): DirectionJumpProbe | null {
  const rows = Object.hasOwn(authored, trackId) ? authored[trackId] : undefined;
  if (!rows?.ranges.length) return null;

  const faces: Face[] = [];
  gltf.scene.updateMatrixWorld(true);
  gltf.scene.traverse((mesh) => {
    if (!(mesh instanceof Mesh)) return;
    const meshId = gltf.parser.associations.get(mesh)?.meshes;
    const positions = mesh.geometry.getAttribute("position");
    const indices = mesh.geometry.index;
    for (const row of rows.ranges) {
      if (row.mesh !== meshId) continue;
      if (!indices || row.first + row.count > indices.count) {
        throw new Error(`Invalid DJ range ${trackId}/${row.mesh}/${row.first}`);
      }
      const [x, y, z] = row.surface.slice(2).split("/").map(value => Math.fround(Number(value)));
      const nativeVelocity = { x, y, z };
      const vertex = (index: number) => new Vector3()
        .fromBufferAttribute(positions, indices.getX(index))
        .applyMatrix4(mesh.matrixWorld);
      for (let index = row.first; index < row.first + row.count; index += 3) {
        const triangle = new Triangle(vertex(index), vertex(index + 1), vertex(index + 2));
        const normal = triangle.getNormal(new Vector3());
        if (Math.abs(normal.y) < 1e-8) continue;
        const { a, b, c } = triangle;
        faces.push({
          contact: { mesh: row.mesh, first: index, surface: row.surface, nativeVelocity },
          triangle,
          normal,
          minX: Math.min(a.x, b.x, c.x),
          maxX: Math.max(a.x, b.x, c.x),
          minZ: Math.min(a.z, b.z, c.z),
          maxZ: Math.max(a.z, b.z, c.z),
        });
      }
    }
  });

  const point = new Vector3();
  const weights = new Vector3();
  return (x, groundY, z, ceiling) => {
    let hit: DirectionJumpContact | null = null;
    // Authored jump plates can be embedded a few millimetres into the road
    // surface returned by the collision query.
    let top = groundY - 1e-2;
    for (const face of faces) {
      if (x < face.minX || x > face.maxX || z < face.minZ || z > face.maxZ) continue;
      const { triangle, normal } = face;
      const { a } = triangle;
      const y = a.y - (normal.x * (x - a.x) + normal.z * (z - a.z)) / normal.y;
      if (y <= top || y > ceiling) continue;
      if (!triangle.getBarycoord(point.set(x, y, z), weights) ||
          Math.min(weights.x, weights.y, weights.z) < -1e-7) continue;
      hit = face.contact;
      top = y;
    }
    return hit;
  };
}
