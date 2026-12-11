import { test } from "playwright/test";
import { loadTrack } from "./support/drift-course";

test("tmp i01 height profile", async () => {
  const { collision } = await loadTrack("village_I01");
  for (const x of [273.2, 285.2]) {
    for (let z = -592; z <= -560; z += 2) {
      const low = collision.groundHeight(x, 30, z, 40);
      const high = collision.sweepGround(x, 40, z, x, 0, z);
      console.log({ x, z, low, high: high?.y ?? null, delta: low !== null && high ? high.y - low : null });
    }
  }
});
