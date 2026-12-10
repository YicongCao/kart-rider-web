import { expect, test } from "playwright/test";
import { loadTrack } from "./support/drift-course";

test("both fairy authored downhill faces catch wheels and descending sweeps", async () => {
  const { collision } = await loadTrack("fairy_I02");
  for (const [x, y, z] of [[894.897, 115.913, -948.055], [899.389, 109.339, -952.214]]) {
    expect(collision.groundHeight(x, y, z, y + 0.02)).toBeCloseTo(y, 2);
    const hit = collision.sweepGround(x, y + 0.2, z, x, y - 0.2, z);
    expect(hit?.y).toBeCloseTo(y, 2);
    expect(hit?.slopeX).toBeCloseTo(-1.46, 1);
    expect(collision.sweepGround(x, y - 0.2, z, x, y + 0.2, z)).toBeNull();
    expect(collision.groundHeight(x, y - 3, z, y - 2)).toBeNull();
  }
});

test("the Nemo lower-layer wall and independent upper deck retain their collision", async () => {
  const { collision } = await loadTrack("nemo_I01");
  const yaw = Math.PI / 2;
  expect(collision.queryWall(514.6, 70, -840.3, yaw, 0.7, 0.9)?.normalX).toBeLessThan(-0.99);
  expect(collision.queryWall(514.6, 85, -840.3, yaw, 0.7, 0.9)).toBeNull();
  expect(collision.groundHeight(523, 70, -840, 70.65)).toBeCloseTo(70, 2);
  expect(collision.groundHeight(523, 85, -840, 85.65)).toBeCloseTo(85, 2);
});
