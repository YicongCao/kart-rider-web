import { expect, test } from "playwright/test";
import { DoubleSide, Group, Mesh, MeshBasicMaterial, PlaneGeometry, Raycaster, Vector3 } from "three";
import { TrackOcclusion } from "../src/online/race-occlusion";

test("name tag occlusion matches whole-mesh rays without changing rendered triangles", () => {
  const occlusion = new TrackOcclusion();
  for (const indexed of [true, false]) {
    const plane = new PlaneGeometry(20, 8, 10, 4);
    const geometry = indexed ? plane : plane.toNonIndexed();
    geometry.setDrawRange(6, 228);
    const mesh = new Mesh(geometry, new MeshBasicMaterial());
    mesh.position.set(12, 3, -18);
    mesh.rotation.y = .42;
    mesh.scale.set(1.5, 1, 2);
    mesh.updateMatrixWorld();
    occlusion.setTrack(mesh);

    const local = (x: number, y: number, z: number) => mesh.localToWorld(new Vector3(x, y, z));
    for (const z of [5, -5]) {
      const origin = local(0, 0, z);
      for (let x = -11; x <= 11; x += 2) {
        for (let y = -3; y <= 3; y += 2) {
          const target = local(x, y, -Math.sign(z) * .12);
          const direction = target.clone().sub(origin);
          const ray = new Raycaster(origin, direction.normalize(), 0, origin.distanceTo(target) - .15);
          expect(occlusion.blocked(origin, target)).toBe(ray.intersectObject(mesh, false).length > 0);
        }
      }
    }
    expect(geometry.drawRange).toEqual({ start: 6, count: 228 });
  }
});

test("occlusion respects the tag clearance, track changes and non-solid scenery", () => {
  const occlusion = new TrackOcclusion();
  const origin = new Vector3(0, 0, 5);
  const target = new Vector3(0, 0, -1);
  const wall = new Mesh(new PlaneGeometry(10, 10, 8, 8), new MeshBasicMaterial({ side: DoubleSide }));
  occlusion.setTrack(wall);
  expect(occlusion.blocked(origin, target)).toBe(true);
  expect(occlusion.blocked(origin, new Vector3(0, 0, -.1))).toBe(false);
  expect(occlusion.blocked(origin, new Vector3(0, 0, 1))).toBe(false);

  const decorations = new Group();
  for (const options of [{ alphaTest: .5 }, { transparent: true }, { depthWrite: false }, { visible: false }]) {
    decorations.add(new Mesh(wall.geometry, new MeshBasicMaterial(options)));
  }
  occlusion.setTrack(decorations);
  expect(occlusion.blocked(origin, target)).toBe(false);
});
