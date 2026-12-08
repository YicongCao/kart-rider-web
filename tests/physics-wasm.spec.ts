import { existsSync } from "node:fs";
import { chromium, type Browser } from "playwright";
import { expect, test } from "playwright/test";
import { createServer } from "vite";

test("the browser runs the standalone lateral kernel over fixed steering steps", async ({}, testInfo) => {
  const vite = await createServer({
    logLevel: "silent",
    server: { host: "127.0.0.1", port: 5369, strictPort: true, hmr: false },
  });
  let browser: Browser | undefined;
  try {
    await vite.listen();
    const executablePath = [
      process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/usr/bin/google-chrome",
      "/usr/bin/chromium",
    ].find((path): path is string => Boolean(path && existsSync(path)));
    browser = await chromium.launch({ executablePath });
    const page = await browser.newPage();
    await page.goto(vite.resolvedUrls!.local[0]);
    const sample = await page.evaluate(async () => {
      const { module, instance } = await WebAssembly.instantiateStreaming(fetch("/experiments/lateral-step.wasm"));
      const step = instance.exports.stepLateral as
        (forward: number, lateral: number, yawRate: number, steer: number, grip: number, seconds: number) => [number, number];
      const run = (steering: number, grip: number) => {
        let lateral = 0;
        let yawRate = 0;
        let angle = 0;
        let finite = true;
        for (let frame = 0; frame < 500; frame++) {
          [lateral, yawRate] = step(15, lateral, yawRate, steering, grip, 0.002);
          angle += yawRate * 0.002;
          finite &&= [lateral, yawRate, angle].every(Number.isFinite);
        }
        return { lateral, yawRate, angle, finite };
      };
      return {
        imports: WebAssembly.Module.imports(module),
        straight: run(0, 1),
        left: run(-0.12, 1),
        right: run(0.12, 1),
        lowGrip: run(0.12, 0.35),
      };
    });
    expect(sample.imports).toEqual([]);
    expect(sample.straight).toEqual({ lateral: 0, yawRate: 0, angle: 0, finite: true });
    expect(sample.right.finite && sample.left.finite && sample.lowGrip.finite).toBe(true);
    expect(sample.right.angle).toBeGreaterThan(0.05);
    expect(sample.left.angle).toBeCloseTo(-sample.right.angle, 12);
    expect(sample.left.lateral).toBeCloseTo(-sample.right.lateral, 12);
    expect(sample.lowGrip.angle).toBeGreaterThan(0);
    expect(sample.lowGrip.angle).toBeLessThan(sample.right.angle);
    await testInfo.attach("1-second-steering-samples", { body: JSON.stringify(sample), contentType: "application/json" });
  } finally {
    await browser?.close();
    await vite.close();
  }
});
