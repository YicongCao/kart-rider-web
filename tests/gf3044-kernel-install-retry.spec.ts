/*
 * P2-D: the lazy WASM install must be retryable. A failed fetch clears the
 * cached loader promise and the vehicle re-attempts the install after a
 * 2 s throttle, so a transient network/bundle failure is not permanent.
 *
 * This exercises the production path: KartVehicle substeps trigger the
 * dynamic import of gf3044-wasm-browser.ts, which fetches the kernel wasm
 * through the Vite dev server. The first wasm request is aborted; after
 * the retry window the second substep must install the kernel and keep
 * using it without further fetches.
 */
import { existsSync } from "node:fs";
import path, { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { expect, test } from "playwright/test";
import { createServer } from "vite";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");

function chromeExecutable() {
  return [
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ].find((candidate): candidate is string =>
    !!candidate && existsSync(candidate));
}

test("failed lazy kernel install retries on the next substep", async () => {
  const vite = await createServer({
    logLevel: "silent",
    server: { host: "127.0.0.1", port: 41854, strictPort: true },
  });
  await vite.listen();
  const browser = await chromium.launch({
    executablePath: chromeExecutable(),
  });
  try {
    const page = await browser.newPage();
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(String(error)));

    let wasmRequests = 0;
    const requestLog: Array<{ t: number; url: string }> = [];
    let abortNext = true;
    await page.route(/gf3044-core\.wasm$/, (route) => {
      wasmRequests++;
      requestLog.push({ t: Date.now(), url: route.request().url() });
      if (abortNext) {
        abortNext = false;
        return route.abort("failed");
      }
      return route.continue();
    });

    await page.goto(vite.resolvedUrls!.local[0]);
    const result = await page.evaluate(async () => {
      const kernel = await import("/src/game/gf3044-wasm-kernel.ts");
      const { KartVehicle, FIXED_STEP_SECONDS } = await import(
        "/src/game/vehicle.ts"
      );
      const { resolveKartTuning } = await import("/src/game/kart-tuning.ts");
      const metaResponse = await fetch("/assets/karts/cotton6/kart_meta.json");
      const meta = await metaResponse.json();
      const cotton6 = resolveKartTuning("cn-s7", "cotton6", meta).tuning;
      const vehicle = new KartVehicle({
        tuning: {
          ...cotton6,
          gf3044RoadForces: true,
          gf3044WasmKernel: true,
        },
      });
      const input = { throttle: 1, steer: 0, drift: false, brake: 0 };
      const installed = () => kernel.getSharedGf3044Kernel() !== null;

      // First substep: the install is triggered and the fetch is aborted.
      vehicle.step(FIXED_STEP_SECONDS, input);
      await new Promise((resolve) => setTimeout(resolve, 300));
      const afterFailedFetch = installed();

      // Second substep after the 2 s throttle: the fetch is allowed now.
      await new Promise((resolve) => setTimeout(resolve, 2500));
      vehicle.step(FIXED_STEP_SECONDS, input);
      await new Promise((resolve) => setTimeout(resolve, 300));
      const afterRetry = installed();

      // A few more substeps keep using the installed module, no more fetches.
      for (let i = 0; i < 5; i++) vehicle.step(FIXED_STEP_SECONDS, input);
      await new Promise((resolve) => setTimeout(resolve, 200));
      return { afterFailedFetch, afterRetry };
    });

    expect(result.afterFailedFetch, "install must fail cleanly").toBe(false);
    expect(result.afterRetry, "install must succeed on the retry").toBe(true);
    expect(
      wasmRequests,
      `exactly two wasm fetch attempts: ${JSON.stringify(requestLog)}`,
    ).toBe(2);
    expect(pageErrors).toEqual([]);
  } finally {
    await browser.close();
    await vite.close();
  }
});
