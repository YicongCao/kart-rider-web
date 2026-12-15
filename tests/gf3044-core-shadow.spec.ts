import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Page } from "playwright";
import { expect, test } from "playwright/test";

import {
  DEFAULT_TUNING,
  FIXED_STEP_SECONDS,
  KartVehicle,
  type VehicleInput,
  type VehicleTuning,
} from "../src/game/vehicle";
import {
  bindGf3044CoreShadow,
  classifyGf3044CoreShadowF32,
  resetGf3044CoreShadowRuntimeStats,
  setSharedGf3044CoreShadow,
  type Gf3044CoreShadowModule,
} from "../src/game/gf3044-core-shadow";
import {
  setSharedGf3044Kernel,
} from "../src/game/gf3044-wasm-kernel";
import {
  setSharedGf3044Drivetrain,
} from "../src/game/gf3044-wasm-drivetrain";
import { setSharedGf3044Gauge } from "../src/game/gf3044-wasm-gauge";
import { resolveGf3044WasmFlags } from "../src/game/gf3044-wasm-flags";
import { startIsolatedViteServer } from "./support/isolated-vite";

const repo = join(import.meta.dirname, "..");
const sharedWasm = join(
  repo,
  "experiments",
  "gf3044-shared-state",
  "gf3044-core-shared.wasm",
);
const lateralWasm = join(repo, "experiments", "gf3044-core", "gf3044-core.wasm");
const drivetrainWasm = join(
  repo,
  "experiments",
  "gf3044-drivetrain",
  "gf3044-drivetrain.wasm",
);
const gaugeWasm = join(
  repo,
  "experiments",
  "gf3044-gauge",
  "gf3044-gauge.wasm",
);

function tuning(overrides: Partial<VehicleTuning> = {}): VehicleTuning {
  return {
    ...DEFAULT_TUNING,
    gf3044RoadForces: true,
    ...overrides,
  };
}

async function installShadow(): Promise<Gf3044CoreShadowModule> {
  const { instance } = await WebAssembly.instantiate(readFileSync(sharedWasm));
  const module = bindGf3044CoreShadow(instance.exports);
  setSharedGf3044CoreShadow(module);
  return module;
}

async function installLegacyKernels(): Promise<void> {
  const lateral = await WebAssembly.instantiate(readFileSync(lateralWasm));
  const le = lateral.instance.exports as Record<string, unknown>;
  setSharedGf3044Kernel({
    memory: new DataView((le.memory as WebAssembly.Memory).buffer),
    run: le.gf3044A39040Surface0 as (ptr: number) => number,
  });
  const drivetrain = await WebAssembly.instantiate(readFileSync(drivetrainWasm));
  const de = drivetrain.instance.exports as Record<string, unknown>;
  setSharedGf3044Drivetrain({
    memory: new DataView((de.memory as WebAssembly.Memory).buffer),
    run: de.gf3044A387C0Drivetrain as (ptr: number) => number,
  });
  const gauge = await WebAssembly.instantiate(readFileSync(gaugeWasm));
  const ge = gauge.instance.exports as Record<string, unknown>;
  setSharedGf3044Gauge({
    memory: new DataView((ge.memory as WebAssembly.Memory).buffer),
    run: ge.gf3044A35D60Gauge as (ptr: number) => number,
  });
}

function script(length: number): VehicleInput[] {
  const out: VehicleInput[] = [];
  for (let i = 0; i < length; i++) {
    if (i < 400) {
      out.push({ throttle: 1, steer: 0 });
    } else if (i < 600) {
      out.push({ throttle: 1, steer: 0.7, drift: true });
    } else {
      out.push({ throttle: 1, steer: 0.2 });
    }
  }
  return out;
}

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

async function launchPracticeFromMenu(page: Page): Promise<void> {
  await page.bringToFront();
  await page.waitForFunction(
    () => {
      const api = (window as any).kartGame;
      const start = document.querySelector<HTMLButtonElement>(
        '[data-menu-action="start"]',
      );
      return api?.snapshot().phase === "menu" && start && !start.disabled;
    },
    null,
    { timeout: 60_000 },
  );
  await page.keyboard.press("F5");
  await page.waitForFunction(
    () => (window as any).kartGame?.snapshot().phase === "racing",
    null,
    { timeout: 90_000 },
  );
}

test("shadow is off by default and never changes the active vehicle state", async () => {
  expect(resolveGf3044WasmFlags("").shadow).toBe(false);
  expect(resolveGf3044WasmFlags("?gf3044CoreShadow=1").shadow).toBe(true);
  expect(resolveGf3044WasmFlags("?gf3044CoreShadow=1")).toMatchObject({
    lateralKernel: false,
    drivetrain: false,
    gauge: false,
    shadow: true,
  });

  await installShadow();
  const base = new KartVehicle({ tuning: tuning() });
  const shadowed = new KartVehicle({
    tuning: tuning({ gf3044CoreShadow: true }),
  });
  for (const input of script(800)) {
    const expected = JSON.stringify(base.step(FIXED_STEP_SECONDS, input));
    const actual = shadowed.step(FIXED_STEP_SECONDS, input);
    expect(JSON.stringify(actual)).toBe(expected);
  }
  const stats = shadowed.gf3044CoreShadowStats();
  expect(stats).not.toBeNull();
  expect(stats!.steps).toBe(800);
  expect(stats!.coverage.oldLateralTs).toBe(800);
  expect(stats!.boundaryBytes.hostWrites).toBeGreaterThan(0);
  expect(stats!.boundaryBytes.hostReads).toBeGreaterThan(0);
  expect(stats!.boundaryBytes.cInternal).toBe(0);
});

test("shadow compares the same straight-step inputs against the legacy kernels", async () => {
  resetGf3044CoreShadowRuntimeStats();
  await installShadow();
  await installLegacyKernels();
  const vehicle = new KartVehicle({
    tuning: tuning({
      gf3044WasmKernel: true,
      gf3044WasmDrivetrain: true,
      gf3044CoreShadow: true,
    }),
  });
  for (let i = 0; i < 100; i++) {
    vehicle.step(FIXED_STEP_SECONDS, { throttle: 1, steer: 0 });
  }
  const stats = vehicle.gf3044CoreShadowStats()!;
  expect(stats.steps).toBe(100);
  expect(stats.coverage.oldLateralWasm).toBe(100);
  expect(stats.coverage.oldDrivetrainWasm).toBe(100);
  expect(stats.comparison.lateral.exact).toBe(
    stats.comparison.lateral.compared,
  );
  expect(stats.comparison.drivetrain.exact).toBe(
    stats.comparison.drivetrain.compared,
  );
  expect(stats.lastTrace?.drive_acc_z).toBeGreaterThan(0);
});

test("drift entry/release is bit-exact through exit and re-entry", async () => {
  resetGf3044CoreShadowRuntimeStats();
  await installShadow();
  await installLegacyKernels();
  const vehicle = new KartVehicle({
    tuning: tuning({
      gf3044WasmKernel: true,
      gf3044WasmDrivetrain: true,
      gf3044WasmGauge: true,
      gf3044CoreShadow: true,
    }),
  });
  for (const input of script(1200)) {
    vehicle.step(FIXED_STEP_SECONDS, input);
  }
  const stats = vehicle.gf3044CoreShadowStats()!;
  expect(stats.steps).toBe(1200);
  expect(stats.coverage.oldLateralWasm).toBe(1200);
  expect(stats.coverage.oldDrivetrainFallback).toBeGreaterThan(0);
  expect(stats.coverage.oldDrivetrainWasm).toBeGreaterThan(0);
  expect(stats.coverage.oldGaugeWasm).toBeGreaterThan(0);
  expect(vehicle.state.driftPhase).toBe("none");
  expect(stats.firstDivergence).toBeNull();
  for (const counter of Object.values(stats.comparison)) {
    expect(counter.mismatched).toBe(0);
    expect(counter.signedZero).toBe(0);
    expect(counter.exact).toBe(counter.compared);
  }
  expect(stats.coverage.nativeStateCompared).toBeGreaterThan(0);
  expect(stats.coverage.nativeStateSkipped).toBe(0);
  expect(stats.transitions.shadow).toEqual(stats.transitions.reference);
  expect(stats.transitions.shadow.windowGrant).toBeGreaterThan(0);
  expect(stats.transitions.shadow.driftEventSet).toBeGreaterThan(0);
  expect(stats.boundaryBytes.hostTotal).toBe(
    stats.boundaryBytes.hostWrites + stats.boundaryBytes.hostReads,
  );
  expect(stats.boundaryBytes.hostWrites).toBe(48 * 4);
  expect(stats.boundaryBytes.hostReads).toBe(27 * 4 + 35 * 4);
  expect(stats.boundaryBytes.hostTotal).toBe(440);
  expect(stats.boundaryBytes.cInternal).toBe(0);
});

test("f32 comparison keeps signed zero separate from numeric mismatch", () => {
  expect(classifyGf3044CoreShadowF32(0, 0)).toBe("exact");
  expect(classifyGf3044CoreShadowF32(-0, -0)).toBe("exact");
  expect(classifyGf3044CoreShadowF32(-0, 0)).toBe("signedZero");
  expect(classifyGf3044CoreShadowF32(0, -0)).toBe("signedZero");
  expect(classifyGf3044CoreShadowF32(1, 2)).toBe("numericMismatch");
});

test("native latch/window/event transitions agree and TS owns consumption", async () => {
  resetGf3044CoreShadowRuntimeStats();
  await installShadow();
  await installLegacyKernels();
  const vehicle = new KartVehicle({
    speed: 25,
    tuning: tuning({
      gf3044WasmKernel: true,
      gf3044WasmDrivetrain: true,
      gf3044WasmGauge: true,
      gf3044CoreShadow: true,
    }),
  });
  for (let i = 0; i < 120; i++) {
    vehicle.step(FIXED_STEP_SECONDS, {
      throttle: 1,
      steer: 0.7,
      drift: true,
    });
  }
  for (let i = 0; i < 8; i++) {
    vehicle.step(FIXED_STEP_SECONDS, { throttle: 0, steer: 0.2 });
  }
  vehicle.step(FIXED_STEP_SECONDS, { throttle: 1, steer: 0.2 });
  for (let i = 0; i < 40; i++) {
    vehicle.step(FIXED_STEP_SECONDS, { throttle: 1, steer: 0.2 });
  }

  const stats = vehicle.gf3044CoreShadowStats()!;
  expect(vehicle.state.miniBoostCount).toBe(1);
  expect(vehicle.state.boostKind).toBe("drift");
  expect(stats.transitions.host.windowConsumed).toBe(1);
  expect(stats.transitions.host.latchSetByInput).toBe(1);
  expect(stats.transitions.shadow.windowGrant).toBeGreaterThanOrEqual(1);
  expect(stats.transitions.shadow).toEqual(stats.transitions.reference);
  expect(stats.coverage.nativeStateCompared).toBe(stats.steps);
  expect(stats.comparison.nativeState.signedZero).toBe(0);
  expect(stats.comparison.nativeState.numericMismatch).toBe(0);
  expect(stats.comparison.nativeState.exact).toBe(
    stats.comparison.nativeState.compared,
  );
  expect(stats.firstDivergence).toBeNull();
});

test("airborne TS fallback records signed zeros without numeric mismatch", async () => {
  resetGf3044CoreShadowRuntimeStats();
  await installShadow();
  await installLegacyKernels();
  const vehicle = new KartVehicle({
    speed: 25,
    tuning: tuning({
      gf3044WasmKernel: true,
      gf3044WasmDrivetrain: true,
      gf3044WasmGauge: true,
      gf3044CoreShadow: true,
    }),
    followRouteHeight: false,
    groundHeightAt: (_x, z) => (z < 18 ? 0 : null),
  });
  for (let i = 0; i < 400; i++) {
    vehicle.step(FIXED_STEP_SECONDS, { throttle: 1, steer: 0 });
  }
  const stats = vehicle.gf3044CoreShadowStats()!;
  const lateral = stats.comparison.lateral;
  expect(stats.coverage.oldLateralTs).toBeGreaterThan(0);
  expect(lateral.signedZero).toBeGreaterThan(0);
  expect(lateral.numericMismatch).toBe(0);
  expect(lateral.mismatched).toBe(0);
  expect(lateral.exact + lateral.signedZero).toBe(lateral.compared);
  expect(stats.firstDivergence).toBeNull();
  expect(stats.firstSignedZero).not.toBeNull();
  expect(stats.firstSignedZero!.kind).toBe("signedZero");
});

test("reset clears shadow history and a missing module is a no-op", async () => {
  resetGf3044CoreShadowRuntimeStats();
  await installShadow();
  const vehicle = new KartVehicle({
    tuning: tuning({ gf3044CoreShadow: true }),
  });
  for (let i = 0; i < 20; i++) {
    vehicle.step(FIXED_STEP_SECONDS, { throttle: 1 });
  }
  expect(vehicle.gf3044CoreShadowStats()!.steps).toBe(20);
  vehicle.resetPose(0, 0, 0, 0, 0);
  expect(vehicle.gf3044CoreShadowStats()!.steps).toBe(0);

  setSharedGf3044CoreShadow(null);
  const baseline = new KartVehicle({ tuning: tuning() });
  const missing = new KartVehicle({
    tuning: tuning({ gf3044CoreShadow: true }),
  });
  for (let i = 0; i < 20; i++) {
    const input = { throttle: 1, steer: 0.3 };
    expect(JSON.stringify(missing.step(FIXED_STEP_SECONDS, input))).toBe(
      JSON.stringify(baseline.step(FIXED_STEP_SECONDS, input)),
    );
  }
  expect(missing.gf3044CoreShadowStats()).toBeNull();
});

test("practice room keyboard input drives the shadow one-for-one per substep", async ({}, testInfo) => {
  test.setTimeout(180_000);
  const vite = await startIsolatedViteServer("core-shadow-practice");
  const browser = await chromium.launch({
    executablePath: chromeExecutable(),
  });
  try {
    const page = await browser.newPage({
      viewport: { width: 1024, height: 768 },
    });
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(String(error)));
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });
    page.on("response", (response) => {
      if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`);
    });
    await page.goto(
      `${vite.resolvedUrls!.local[0]}?gf3044Wasm=1&gf3044CoreShadow=1`,
      { waitUntil: "domcontentloaded" },
    );
    await page.getByRole("button", { name: "单人计时赛" }).click();
    await page.waitForFunction(
      () => Boolean((window as any).kartGame && (window as any).__kartDebug),
      null,
      { timeout: 30_000 },
    );
    await launchPracticeFromMenu(page);
    expect(
      await page.evaluate(
        () =>
          (window as any).__kartDebug.game.vehicle.configuration
            .gf3044CoreShadow === true,
      ),
    ).toBe(true);

    const read = () =>
      page.evaluate(() => {
        const api = (window as any).kartGame;
        const game = (window as any).__kartDebug.game;
        const snapshot = api.snapshot();
        return {
          phase: snapshot.phase,
          track: snapshot.track,
          kart: snapshot.kart,
          time: snapshot.time,
          speedKmh: snapshot.speedKmh,
          gauge: snapshot.gauge,
          driftPhase: snapshot.driftPhase,
          shadowEnabled:
            game.vehicle.configuration.gf3044CoreShadow === true,
          stats: api.gf3044CoreShadowStats(),
        };
      });

    await page.keyboard.down("ArrowUp");
    try {
      await page.waitForFunction(
        () => (window as any).kartGame.snapshot().speedKmh >= 40,
        null,
        { timeout: 20_000 },
      );
      const straightStart = await read();
      await page.waitForFunction(
        () => (window as any).kartGame.snapshot().speedKmh >= 105,
        null,
        { timeout: 40_000 },
      );
      const straightEnd = await read();

      await page.keyboard.down("ShiftLeft");
      await page.keyboard.down("ArrowRight");
      try {
        await page.waitForFunction(
          () => {
            const api = (window as any).kartGame;
            const shadow = api.gf3044CoreShadowStats();
            return api.snapshot().drifting &&
              api.snapshot().gauge > 0 &&
              shadow.coverage.oldGaugeWasm > 0;
          },
          null,
          { timeout: 20_000 },
        );
      } finally {
        await page.keyboard.up("ShiftLeft");
        await page.keyboard.up("ArrowRight");
      }
      const drift = await read();
      await page.screenshot({ path: testInfo.outputPath("shared-f5-drift.png") });
      await page.waitForFunction(
        () => (window as any).kartGame.snapshot().driftPhase === "none",
        null,
        { timeout: 20_000 },
      );
      const release = await read();

      await page.keyboard.up("ArrowUp");
      await page.keyboard.press("Escape");
      const pause = page.getByRole("dialog", { name: "菜单", exact: true });
      await expect(pause).toBeVisible();
      await pause.getByRole("button", { name: "重新开始" }).click();
      await page.waitForFunction(
        () => (window as any).kartGame.snapshot().phase === "racing",
        null,
        { timeout: 60_000 },
      );
      const reset = await read();
      await page.keyboard.down("ArrowUp");
      try {
        await page.waitForFunction(
          () => (window as any).kartGame.snapshot().speedKmh >= 30,
          null,
          { timeout: 20_000 },
        );
      } finally {
        await page.keyboard.up("ArrowUp");
      }
      const afterRestart = await read();

      const substeps =
        (straightEnd.time - straightStart.time) / FIXED_STEP_SECONDS;
      const shadowSteps = straightEnd.stats.steps - straightStart.stats.steps;
      const result = {
        straightStart,
        straightEnd,
        drift,
        release,
        reset,
        afterRestart,
        oneToOne: {
          vehicleSubsteps: substeps,
          shadowSteps,
          delta: Math.abs(shadowSteps - substeps),
        },
      };
      writeFileSync(testInfo.outputPath("shared-f5.json"), JSON.stringify(result, null, 2));

      expect(errors).toEqual([]);
      expect(straightStart.phase).toBe("racing");
      expect(straightStart.shadowEnabled).toBe(true);
      expect(Math.abs(shadowSteps - substeps)).toBeLessThanOrEqual(1);
      expect(straightEnd.stats.coverage.oldLateralWasm +
        straightEnd.stats.coverage.oldLateralTs).toBe(straightEnd.stats.steps);
      expect(straightEnd.stats.comparison.lateral.mismatched).toBe(0);
      expect(straightEnd.stats.comparison.drivetrain.mismatched).toBe(0);
      expect(straightEnd.stats.comparison.accumulator.mismatched).toBe(0);
      expect(straightEnd.stats.boundaryBytes).toEqual({
        hostWrites: 192,
        hostReads: 248,
        hostTotal: 440,
        cInternal: 0,
      });

      expect(drift.stats.shared.completeSteps).toBeGreaterThan(0);
      expect(drift.stats.shared.continuityMismatches).toBe(0);
      expect(drift.stats.shared.calls).toEqual({
        drivetrain: drift.stats.steps,
        lateral: drift.stats.steps,
        window: drift.stats.steps,
        gauge: drift.stats.steps,
      });
      expect(drift.stats.shared.gaugeApplied).toBeGreaterThan(0);
      expect(drift.stats.coverage.oldLateralWasm).toBe(drift.stats.steps);
      expect(drift.stats.coverage.oldDrivetrainFallback).toBeGreaterThan(0);
      expect(drift.stats.coverage.oldGaugeWasm).toBeGreaterThan(0);
      expect(drift.stats.comparison.lateral.mismatched).toBe(0);
      expect(drift.stats.comparison.gauge.mismatched).toBe(0);
      expect(drift.stats.firstDivergence).toBeNull();

      expect(release.driftPhase).toBe("none");
      expect(release.stats.coverage.oldGaugeWasm).toBeGreaterThan(
        drift.stats.coverage.oldGaugeWasm,
      );
      expect(release.stats.comparison.gauge.mismatched).toBe(0);
      expect(release.stats.comparison.accumulator.mismatched).toBe(0);
      expect(release.stats.coverage.nativeStateCompared).toBe(release.stats.steps);
      expect(release.stats.comparison.nativeState.mismatched).toBe(0);
      expect(release.stats.transitions.shadow).toEqual(
        release.stats.transitions.reference,
      );
      expect(release.stats.transitions.shadow.windowGrant).toBeGreaterThan(0);
      expect(release.stats.transitions.shadow.driftEventSet).toBeGreaterThan(0);
      expect(release.stats.firstDivergence).toBeNull();

      expect(reset.stats === null || reset.stats.steps <= 1).toBe(true);
      expect(afterRestart.stats.resets).toBe(1);
      expect(
        Math.abs(
          afterRestart.stats.steps -
            afterRestart.time / FIXED_STEP_SECONDS,
        ),
      ).toBeLessThanOrEqual(1);
      expect(afterRestart.stats.comparison.lateral.compared).toBe(
        afterRestart.stats.steps * 11,
      );
      expect(afterRestart.stats.comparison.drivetrain.compared).toBe(
        afterRestart.stats.coverage.oldDrivetrainWasm * 4,
      );
      expect(afterRestart.stats.comparison.nativeState.compared).toBe(
        afterRestart.stats.steps * 3,
      );
      expect(afterRestart.stats.comparison.lateral.mismatched).toBe(0);
      expect(afterRestart.stats.comparison.drivetrain.mismatched).toBe(0);
      expect(afterRestart.stats.comparison.nativeState.mismatched).toBe(0);
      expect(afterRestart.stats.firstDivergence).toBeNull();
    } finally {
      await page.keyboard.up("ArrowUp").catch(() => {});
      await page.keyboard.up("ShiftLeft").catch(() => {});
      await page.keyboard.up("ArrowRight").catch(() => {});
    }
  } finally {
    await browser.close();
    await vite.close();
  }
});

test("practice room throttle press consumes the A39040-armed window", async ({}, testInfo) => {
  test.setTimeout(180_000);
  const vite = await startIsolatedViteServer("core-shadow-consume");
  const browser = await chromium.launch({
    executablePath: chromeExecutable(),
  });
  try {
    const page = await browser.newPage({
      viewport: { width: 1024, height: 768 },
    });
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(String(error)));
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });
    page.on("response", (response) => {
      if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`);
    });
    await page.goto(
      `${vite.resolvedUrls!.local[0]}?gf3044Wasm=1&gf3044CoreShadow=1`,
      { waitUntil: "domcontentloaded" },
    );
    await page.getByRole("button", { name: "单人计时赛" }).click();
    await page.waitForFunction(
      () => Boolean((window as any).kartGame && (window as any).__kartDebug),
      null,
      { timeout: 30_000 },
    );
    await launchPracticeFromMenu(page);

    await page.keyboard.down("ArrowUp");
    await page.waitForFunction(
      () => (window as any).kartGame.snapshot().speedKmh >= 105,
      null,
      { timeout: 40_000 },
    );
    await page.keyboard.down("ShiftLeft");
    await page.keyboard.down("ArrowRight");
    try {
      await page.waitForFunction(
        () => (window as any).kartGame.snapshot().drifting,
        null,
        { timeout: 20_000 },
      );
    } finally {
      await page.keyboard.up("ShiftLeft");
      await page.keyboard.up("ArrowRight");
      await page.keyboard.up("ArrowUp");
    }
    await page.waitForFunction(
      () => {
        const stats = (window as any).kartGame.gf3044CoreShadowStats?.();
        return stats?.transitions?.shadow?.windowGrant > 0;
      },
      null,
      { timeout: 10_000 },
    );
    await page.waitForTimeout(20);
    await page.keyboard.down("ArrowUp");
    await page.waitForFunction(
      () => (window as any).__kartDebug.game.vehicle.state.miniBoostCount > 0,
      null,
      { timeout: 10_000 },
    );
    const observed = await page.evaluate(() => {
      const state = (window as any).__kartDebug.game.vehicle.state;
      return {
        miniBoostCount: state.miniBoostCount,
        boostKind: state.boostKind,
        stats: (window as any).kartGame.gf3044CoreShadowStats(),
      };
    });
    writeFileSync(testInfo.outputPath("shared-f5-boost.json"), JSON.stringify({ observed, errors }, null, 2));
    await page.screenshot({ path: testInfo.outputPath("shared-f5-boost.png") });

    expect(errors).toEqual([]);
    expect(observed.miniBoostCount).toBeGreaterThanOrEqual(1);
    expect(observed.boostKind).toBe("drift");
    expect(observed.stats.events.counts.boost).toBeGreaterThanOrEqual(1);
    expect(observed.stats.events.last?.kind).toBe("boost");
    expect(observed.stats.shared.continuityMismatches).toBe(0);
    expect(observed.stats.transitions.host.windowConsumed).toBeGreaterThanOrEqual(1);
    expect(observed.stats.transitions.shadow).toEqual(
      observed.stats.transitions.reference,
    );
    expect(observed.stats.comparison.nativeState.mismatched).toBe(0);
    expect(observed.stats.firstDivergence).toBeNull();
  } finally {
    await browser.close();
    await vite.close();
  }
});
