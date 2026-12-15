import { Box3, BufferGeometry, Mesh, Raycaster, Vector3, type Intersection, type Object3D } from "three";

// Track meshes batch distant scenery by material. Keep the original triangle
// order and share the vertex buffers, but raycast only nearby ranges.
const rangeSize = 32 * 3;

interface Occluder {
  mesh: Mesh;
  box: Box3;
  range?: { start: number; count: number };
}

function trackOccluders(root: Object3D) {
  const solids: Occluder[] = [];
  const vertex = new Vector3();
  root.traverseVisible(mesh => {
    if (!(mesh instanceof Mesh) || ![mesh.material].flat().every(material =>
      material.visible && material.depthWrite && !material.transparent && !material.alphaTest)) return;
    const source = mesh.geometry;
    const { index, drawRange, attributes: { position } } = source;
    const end = Math.min(index?.count ?? position.count, drawRange.start + drawRange.count);
    if (end - drawRange.start <= rangeSize || Array.isArray(mesh.material) ||
        mesh.morphTargetInfluences || mesh.raycast !== Mesh.prototype.raycast) {
      if (!source.boundingBox) source.computeBoundingBox();
      solids.push({ mesh, box: source.boundingBox.clone().applyMatrix4(mesh.matrixWorld) });
      return;
    }

    // Only this private mesh changes draw range. The rendered mesh is shared
    // with the world and must always draw its full original range.
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", position);
    geometry.setIndex(index);
    const proxy = new Mesh(geometry, mesh.material);
    proxy.matrixWorld.copy(mesh.matrixWorld);
    proxy.layers.mask = mesh.layers.mask;
    for (let start = drawRange.start; start < end; start += rangeSize) {
      const count = Math.min(rangeSize, end - start);
      const box = new Box3();
      for (let i = start; i < start + count; ++i) {
        box.expandByPoint(vertex.fromBufferAttribute(position, index ? index.getX(i) : i));
      }
      solids.push({ mesh: proxy, box: box.applyMatrix4(mesh.matrixWorld), range: { start, count } });
    }
  });
  return solids;
}

export class TrackOcclusion {
  private solids: Occluder[] = [];
  private readonly ray = new Raycaster();
  private readonly sightline = new Box3();
  private readonly hits: Intersection[] = [];

  setTrack(root: Object3D) {
    this.hits.length = 0;
    this.solids = trackOccluders(root);
  }

  blocked(origin: Vector3, point: Vector3) {
    const { ray } = this.ray;
    ray.origin.copy(origin);
    ray.direction.subVectors(point, ray.origin);
    this.ray.far = ray.direction.length() - .15;
    ray.direction.normalize();
    this.sightline.set(ray.origin, ray.origin).expandByPoint(point);
    for (const { mesh, box, range } of this.solids) {
      if (!this.sightline.intersectsBox(box) || !ray.intersectsBox(box)) continue;
      if (range) mesh.geometry.setDrawRange(range.start, range.count);
      this.hits.length = 0;
      if (this.ray.intersectObject(mesh, false, this.hits).length) return true;
    }
    return false;
  }
}
