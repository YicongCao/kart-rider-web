import { copyFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, test } from "playwright/test";
import { loadTrack, loadTrackUncached } from "./support/drift-course";

const strips = [
  {
    track: "world_I03", ranges: [[154, 36], [155, 36]], height: 49.99934,
    entry: [[341.20401, -92.99995], [341.20453, -56.99995]],
    exit: [[367.61453, -92.99966], [367.61456, -56.99966]],
  },
  {
    track: "moonhill_I05", ranges: [[54, 18]], height: 38.058,
    entry: [[540.23602, -707.12805], [540.20715, -677.12805]],
    exit: [[555.39520, -707.11322], [555.36493, -677.11328]],
  },
];

for (const { track, ranges, height, entry, exit } of strips) {
  test(`${track} start support stays inside its authored footprint`, async () => {
    const folder = new URL(`../public/assets/tracks/${track}/`, import.meta.url);
    const control = await mkdtemp(join(tmpdir(), `${track}-no-start-strip-`));
    try {
      const scene = JSON.parse(await readFile(new URL("track.gltf", folder), "utf8"));
      for (const [mesh, count] of ranges) {
        expect(scene.meshes[mesh].extras.roadRanges).toEqual([[0, count]]);
        delete scene.meshes[mesh].extras.roadRanges;
      }
      await Promise.all([
        writeFile(join(control, "track.gltf"), JSON.stringify(scene)),
        copyFile(new URL("track.bin", folder), join(control, "track.bin")),
        copyFile(new URL("route.json", folder), join(control, "route.json")),
      ]);
      const [{ collision }, { collision: withoutStrip }] = await Promise.all([
        loadTrack(track), loadTrackUncached(track, pathToFileURL(`${control}/`)),
      ]);
      const position = (across: number, along: number) => entry[0].map((coordinate, axis) => {
        const front = coordinate + across * (entry[1][axis] - coordinate);
        const back = exit[0][axis] + across * (exit[1][axis] - exit[0][axis]);
        return front + along * (back - front);
      });
      const wall = (surface: typeof collision, x: number, z: number) =>
        surface.queryWall(x, height, z, Math.PI / 2, 0.80756, 0.85441);

      for (const across of [0.25, 0.75]) {
        const [x, z] = position(across, 0.5);
        expect(withoutStrip.groundHeight(x, height, z)).toBeNull();
      }
      for (let lane = 0; lane < 21; lane++) {
        const across = lane / 20.5 + 0.01;
        for (let step = 0; step < 21; step++) {
          const [x, z] = position(across, step / 20.5 + 0.01);
          const label = `${track} lane ${lane}, step ${step}`;
          expect(collision.groundHeight(x, height, z), label).toBeCloseTo(height, 3);
          expect(collision.sweepGround(x, height + 0.1, z, x, height - 0.1, z)?.y, label)
            .toBeCloseTo(height, 3);
          expect(collision.groundHeight(x, height - 1, z, height - 0.05), label)
            .toEqual(withoutStrip.groundHeight(x, height - 1, z, height - 0.05));
          expect(collision.sweepGround(x, height - 0.1, z, x, height + 0.1, z), label)
            .toEqual(withoutStrip.sweepGround(x, height - 0.1, z, x, height + 0.1, z));
          expect(wall(collision, x, z), label).toEqual(wall(withoutStrip, x, z));
        }
      }
      for (const across of [0.02, 0.15, 0.35, 0.5, 0.65, 0.85, 0.98]) {
        for (const along of [-0.015, 1.015]) {
          const [x, z] = position(across, along);
          const base = withoutStrip.groundHeight(x, height, z);
          expect(base, `${track} seam ${across}/${along}`).toBeCloseTo(height, 2);
          expect(collision.groundHeight(x, height, z)).toBe(base);
        }
      }
      for (const across of [-0.02, 1.02]) {
        for (let step = 0; step <= 20; step++) {
          const [x, z] = position(across, step / 20);
          expect(collision.groundHeight(x, height, z)).toBe(withoutStrip.groundHeight(x, height, z));
          expect(wall(collision, x, z)).toEqual(wall(withoutStrip, x, z));
        }
      }
    } finally {
      await rm(control, { recursive: true, force: true });
    }
  });
}

test("northeu_I04 read-only start probe distinguishes the published lower layer", async () => {
  const { collision } = await loadTrack("northeu_I04");
  const x = 516.2, z = -704.44;
  expect(collision.groundHeight(x, 334.692, z)).toBeCloseTo(331.02942, 4);
  expect(collision.sweepGround(x, 335, z, x, 333, z)).toBeNull();
  expect(collision.sweepGround(x, 333, z, x, 330, z)?.y).toBeCloseTo(331.02942, 4);
});
