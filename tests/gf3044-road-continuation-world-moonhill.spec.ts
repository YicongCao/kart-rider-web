import { copyFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, test } from "playwright/test";
import { loadTrack, loadTrackUncached } from "./support/drift-course";

const continuations = [
  {
    track: "world_I03",
    meshes: [53],
    probes: [
      [580, -161, 49.99933, false],
      [580, -174, 49.99964],
      [580, -180, 47.56046],
      [580, -185, 46.34635],
      [580, -190.5, 45.11574],
      [580, -196, 43.88323],
      [580, -202, 42.65449],
      [580, -208.5, 42.01199],
      [580, -220, 40.61287],
      [580, -225.5, 39.24718],
      [580, -231, 37.85853],
      [580, -236.5, 36.46634],
      [580, -242, 35.07493],
      [580, -247.5, 33.68342],
      [580, -253.5, 32.31441],
      [580, -259, 32.20439],
      [580, -261, 32.00125],
    ],
  },
  {
    track: "moonhill_I05",
    meshes: [132, 134, 135, 75, 61],
    probes: [
      [713, -691.95, 38.05933],
      [720, -691.95, 38.05874],
      [728, -691.95, 38.05807],
      [736, -691.95, 38.05759],
      [770, -691.95, 38.058],
      [780, -691.95, 38.058],
      [790, -691.95, 38.058],
      [800, -691.95, 38.058],
      [787.3, -675, 38.058],
      [787.3, -670, 38.203],
      [787.3, -665, 38.747],
      [787.3, -660, 39.291],
      [787.3, -645, 39.46],
      [787.3, -630, 39.46],
    ],
  },
] as const;

for (const { track, meshes, probes } of continuations) {
  test(`${track} restored authored continuation supports the full gap`, async () => {
    const folder = new URL(`../public/assets/tracks/${track}/`, import.meta.url);
    const control = await mkdtemp(join(tmpdir(), `${track}-no-continuation-`));
    try {
      const scene = JSON.parse(await readFile(new URL("track.gltf", folder), "utf8"));
      for (const mesh of meshes) {
        expect(scene.meshes[mesh].extras.roadRanges.length).toBeGreaterThan(0);
        delete scene.meshes[mesh].extras.roadRanges;
      }
      await Promise.all([
        writeFile(join(control, "track.gltf"), JSON.stringify(scene)),
        copyFile(new URL("track.bin", folder), join(control, "track.bin")),
        copyFile(new URL("route.json", folder), join(control, "route.json")),
      ]);
      const [{ collision }, { collision: withoutContinuation }] = await Promise.all([
        loadTrack(track), loadTrackUncached(track, pathToFileURL(`${control}/`)),
      ]);
      for (const [x, z, y, checkUncovered = true] of probes) {
        const label = `${track} ${x},${z}`;
        const supported = collision.groundHeight(x, y + 0.2, z);
        expect(supported !== null && Math.abs(supported - y) < 0.1, label).toBe(true);
        const swept = collision.sweepGround(x, y + 0.5, z, x, y - 0.5, z)?.y;
        expect(swept !== undefined && Math.abs(swept - y) < 0.1, label).toBe(true);
        if (checkUncovered) {
          const uncovered = withoutContinuation.groundHeight(x, y + 0.2, z);
          expect(uncovered === null || Math.abs(uncovered - y) > 0.5, label).toBe(true);
        }
      }
    } finally {
      await rm(control, { recursive: true, force: true });
    }
  });
}
