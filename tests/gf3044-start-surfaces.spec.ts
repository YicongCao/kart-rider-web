import { copyFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, test } from "playwright/test";
import { loadTrack, loadTrackUncached } from "./support/drift-course";

const startSurfaces = [
  {
    track: "nemo_I03", mesh: 122, height: 254, yaw: -Math.PI / 2,
    entry: [[684.34937, -205.00870], [684.34479, -160]],
    exit: [[670.00354, -205.00870], [670.09131, -160]],
    wall: { x: 695.83, y: 309.98, z: -519.8 },
    scenery: { x: 681.66, y: 254.824, z: -204.8 },
  },
  {
    track: "moonhill_I02", mesh: 124, height: 47.907, yaw: -2.761,
    entry: [[399.48145, -398.05157], [436.61804, -412.91336]],
    exit: [[394.32053, -410.94720], [431.45685, -425.80972]],
    wall: { x: 396.23, y: 48.320, z: -406.72 },
  },
];

for (const { track, mesh, height, yaw, entry, exit, wall, scenery } of startSurfaces) {
  test(`${track} authored start strip supports the full grid and joins the existing deck`, async () => {
    const original = new URL(`../public/assets/tracks/${track}/`, import.meta.url);
    const temporary = await mkdtemp(join(tmpdir(), `${track}-start-strip-`));
    try {
      const scene = JSON.parse(await readFile(new URL("track.gltf", original), "utf8"));
      expect(scene.meshes[mesh].extras.roadRanges).toEqual([[0, 18]]);
      delete scene.meshes[mesh].extras.roadRanges;
      await Promise.all([
        writeFile(join(temporary, "track.gltf"), JSON.stringify(scene)),
        copyFile(new URL("track.bin", original), join(temporary, "track.bin")),
        copyFile(new URL("route.json", original), join(temporary, "route.json")),
      ]);
      const [{ collision }, { collision: withoutStrip }] = await Promise.all([
        loadTrack(track), loadTrackUncached(track, pathToFileURL(`${temporary}/`)),
      ]);
      const position = (across: number, along: number) => entry[0].map((coordinate, axis) => {
        const front = coordinate + across * (entry[1][axis] - coordinate);
        const back = exit[0][axis] + across * (exit[1][axis] - exit[0][axis]);
        return front + along * (back - front);
      });

      const [middleX, middleZ] = position(0.5, 0.5);
      expect(withoutStrip.groundHeight(middleX, height, middleZ)).toBeNull();
      for (let lane = 0; lane < 21; lane++) {
        const across = (lane + 0.125) / 20.25;
        for (let step = 0; step < 21; step++) {
          const [x, z] = position(across, (step + 0.25) / 20.5);
          const label = `${track} lane ${lane}, sample ${step}`;
          expect(collision.groundHeight(x, height, z), label).toBeCloseTo(height, 2);
          expect(collision.sweepGround(x, height + 0.1, z, x, height - 0.1, z)?.y, label)
            .toBeCloseTo(height, 2);
          expect(collision.groundHeight(x, height - 1, z, height - 0.05), label)
            .toEqual(withoutStrip.groundHeight(x, height - 1, z, height - 0.05));
          expect(collision.sweepGround(x, height - 0.1, z, x, height + 0.1, z), label)
            .toEqual(withoutStrip.sweepGround(x, height - 0.1, z, x, height + 0.1, z));
          expect(collision.queryWall(x, height, z, yaw, 0.80756, 0.85441), label)
            .toEqual(withoutStrip.queryWall(x, height, z, yaw, 0.80756, 0.85441));
        }
      }

      for (const across of [0.15, 0.25, 0.35, 0.5, 0.65, 0.75, 0.85]) {
        for (const along of [-0.02, 1.02]) {
          const [x, z] = position(across, along);
          const base = withoutStrip.groundHeight(x, height, z);
          expect(base, `${track} seam ${across}/${along}`).toBeCloseTo(height, 2);
          expect(collision.groundHeight(x, height, z)).toBe(base);
        }
      }

      const existingWall = withoutStrip.queryWall(wall.x, wall.y, wall.z, yaw, 0.80756, 0.85441);
      expect(existingWall?.depth).toBeGreaterThan(0);
      expect(collision.queryWall(wall.x, wall.y, wall.z, yaw, 0.80756, 0.85441)).toEqual(existingWall);
      if (scenery) {
        expect(withoutStrip.queryWall(scenery.x, scenery.y, scenery.z, yaw, 0.80756, 0.85441)).toBeNull();
        expect(collision.queryWall(scenery.x, scenery.y, scenery.z, yaw, 0.80756, 0.85441)).toBeNull();
      }
    } finally {
      await rm(temporary, { recursive: true, force: true });
    }
  });
}
