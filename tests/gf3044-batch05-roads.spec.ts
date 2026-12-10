import { expect, test } from "playwright/test";
import { loadTrack } from "./support/drift-course";

test("China supports both wheel lines across the cement seams", async () => {
  const { route, collision } = await loadTrack("china_C01");
  for (const [start, end] of [[1668, 1790], [1883, 1953]]) {
    for (const { s, p: [x, y, z], f } of route.points) {
      if (s < start || s > end) continue;
      for (const offset of [-1, 0, 1]) {
        const px = x - offset * f[2], pz = z + offset * f[0];
        const ground = collision.groundHeight(px, y, pz);
        expect(ground, `s=${s}, offset=${offset}`).not.toBeNull();
        expect(Math.abs(ground! - y)).toBeLessThan(.04);
      }
    }
  }
  // At the first fall, the original reset sheet lies 6.59 m below the road.
  expect(collision.groundHeight(712.8, 25.085, -885.23, 25.5)).toBeNull();
  expect(collision.sweepGround(712.8, 30, -885.23, 712.8, 24, -885.23)).toBeNull();
});

test("China upper road joins the ramp while retaining the separate road below it", async () => {
  const { collision } = await loadTrack("china_C01");
  for (const [x, z, y] of [[1097.34, -428.67, 31.67], [1103.63, -422.15, 31.67],
    [1241.5896, -343.6287, 45.788], [1233.2055, -397.452, 45.788],
    [1338.7307, -680.5096, 45.797], [1323.7603, -691.9356, 45.823]]) {
    expect(collision.groundHeight(x, y, z)).toBeCloseTo(y, 2);
    expect(collision.sweepGround(x, y + .2, z, x, y - .2, z)?.y).toBeCloseTo(y, 2);
  }
  expect(collision.groundHeight(1241.5896, 33, -343.6287, 34)).toBeCloseTo(33.07, 2);
  expect(collision.sweepGround(1241.5896, 40, -343.6287, 1241.5896, 32, -343.6287)?.y)
    .toBeCloseTo(33.07, 2);
  expect(collision.groundHeight(1323.7603, 36.5, -691.9356, 37)).toBeCloseTo(36.466, 2);
});

test("Beach sand, wooden deck and exit strip support the original route, with open water underneath", async () => {
  const { collision } = await loadTrack("beach_I03");
  expect(collision.groundHeight(735, 34.68, -942, 34.9)).toBeCloseTo(34.685, 2);
  for (const [x, z] of [[735, -942], [723.09, -941.51], [719.6, -940.94], [713, -941],
    [705, -925.1], [705, -924.9], [705, -923.1], [705, -922.9], [705, -916.6]]) {
    expect(collision.sweepGround(x, 35.4, z, x, 34.5, z)?.y).toBeCloseTo(35, 2);
  }
  expect(collision.sweepGround(713, 34.4, -941, 713, 28, -941)).toBeNull();
  for (const x of [690, 705]) {
    expect(collision.groundHeight(x, 35, -990)).toBeNull();
    expect(collision.sweepGround(x, 36, -990, x, 28, -990)).toBeNull();
  }
});

test("Beach selects the upper ramp caps and authored landing surface", async () => {
  const { collision } = await loadTrack("beach_I03");
  for (const [x, z, y] of [[705, -897, 35], [705, -802, 47.5], [1050, -630, 66],
    [1100, -630, 68.4], [1124, -630, 70]]) {
    expect(collision.groundHeight(x, y, z)).toBeCloseTo(y, 2);
    expect(collision.sweepGround(x, y + .3, z, x, y - .3, z)?.y).toBeCloseTo(y, 2);
  }
  expect(collision.sweepGround(705, 34.8, -897, 705, 33, -897)).toBeNull();
  expect(collision.sweepGround(1050, 65.7, -630, 1050, 60, -630)).toBeNull();
});
