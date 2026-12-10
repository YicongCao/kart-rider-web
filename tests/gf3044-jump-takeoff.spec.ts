/*
 * TRK-C09 offline boundary.
 *
 * The source data contains 237 `ltejump` movable declarations, but no
 * published Web track contains one and P3563's `ltejump` contact path does not
 * expose a vertical impulse. These checks pin the evidence boundary instead of
 * turning the existing `JM` 1.5x distance state into a fake takeoff:
 *
 *  1. the audit fixture is reproducible from the local archives/image;
 *  2. `gf3044WasmTrackMechanics` off is bit-identical and never calls WASM;
 *  3. a missing module falls back without inventing vertical motion;
 *  4. jump contact only produces state 0xe / 1.5x, not airborne motion;
 *  5. three entry speeds reproduce the same vertical gap;
 *  6. the normal race entry still starts on an isolated port.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { expect, test } from "playwright/test";
import { createServer } from "vite";
import {
  GF3044_MECH_EVENT_JUMP_ZONE,
  GF3044_MECH_STATUS_JUMP_VERTICAL_UNRESOLVED,
  setSharedGf3044TrackMechanics,
  type Gf3044TrackMechanicsModule,
} from "../src/game/gf3044-wasm-track-mechanics";
import { resolveKartTuning } from "../src/game/kart-tuning";
import {
  FIXED_STEP_SECONDS,
  KartVehicle,
  type VehicleTuning,
} from "../src/game/vehicle";
import type { KartMeta } from "../src/types";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
const fixturePath = join(repo, "tests", "fixtures", "gf3044-jump-takeoff.json");
const fixture: any = JSON.parse(readFileSync(fixturePath, "utf8"));
const mechanicsDir = join(repo, "experiments", "gf3044-track-mechanics");
const mechanicsWasm = join(mechanicsDir, "gf3044-track-mechanics.wasm");
const auditScript = join(repo, "scripts", "gf3044", "audit_jump_takeoff.py");
const kartsRoot = join(repo, "public", "assets", "karts");

type Mode = "baseline" | "off" | "on" | "missing" | "no-trigger";

interface Frame {
  t: number;
  x: number;
  y: number;
  z: number;
  vy: number;
  grounded: boolean;
  event: number;
  multiplier: number;
  status: number;
  triggers: number;
}

interface RunSummary {
  contact: Frame | null;
  airborneFrames: number;
  flightSeconds: number;
  maxHeightAboveGround: number;
  maxAbsVerticalSpeed: number;
  distance: number;
  maxMultiplier: number;
  finalStatus: number;
  triggerCount: number;
}

interface RunResult {
  frames: Frame[];
  summary: RunSummary;
  wasmCalls: number;
  contactCalls: number;
}

let kernel: Gf3044TrackMechanicsModule | null = null;
let cotton6: VehicleTuning | null = null;

test.describe.configure({ mode: "serial" });

test.afterEach(() => {
  setSharedGf3044TrackMechanics(null);
});

function buildKernel(): Gf3044TrackMechanicsModule {
  if (kernel) return kernel;
  execFileSync("node", [join(repo, "wasm-src", "build-track-mechanics.mjs")], {
    stdio: "inherit",
  });
  const module = new WebAssembly.Module(readFileSync(mechanicsWasm));
  const instance = new WebAssembly.Instance(module);
  kernel = {
    memory: new DataView(
      (instance.exports.memory as WebAssembly.Memory).buffer,
    ),
    run: instance.exports.gf3044TrackMechanicsStep as (ptr: number) => number,
  };
  return kernel;
}

function cotton6Tuning(overrides: Partial<VehicleTuning> = {}): VehicleTuning {
  if (!cotton6) {
    const meta = JSON.parse(
      readFileSync(join(kartsRoot, "cotton6", "kart_meta.json"), "utf8"),
    ) as KartMeta;
    cotton6 = resolveKartTuning("cn-s7", "cotton6", meta).tuning;
  }
  return { ...cotton6, ...overrides };
}

function summarize(frames: Frame[], groundY: number): RunSummary {
  const first = frames[0];
  const last = frames[frames.length - 1];
  const airborne = frames.filter((frame) => !frame.grounded);
  const contact = frames.find(
    (frame) => (frame.event & GF3044_MECH_EVENT_JUMP_ZONE) !== 0,
  ) ?? null;
  return {
    contact,
    airborneFrames: airborne.length,
    flightSeconds: airborne.length * FIXED_STEP_SECONDS,
    maxHeightAboveGround: Math.max(
      0,
      ...frames.map((frame) => frame.y - groundY),
    ),
    maxAbsVerticalSpeed: Math.max(
      0,
      ...frames.map((frame) => Math.abs(frame.vy)),
    ),
    distance: Math.hypot(last.x - first.x, last.z - first.z),
    maxMultiplier: Math.max(...frames.map((frame) => frame.multiplier)),
    finalStatus: last.status,
    triggerCount: last.triggers,
  };
}

function runScenario(mode: Mode, speed: number): RunResult {
  const repro = fixture.reproducer;
  const pad = repro.pad as [number, number, number];
  const spawn = repro.spawn as [number, number, number];
  let wasmCalls = 0;
  let contactCalls = 0;
  if (mode === "baseline" || mode === "missing") {
    setSharedGf3044TrackMechanics(null);
  } else {
    const base = buildKernel();
    setSharedGf3044TrackMechanics({
      memory: base.memory,
      run: (ptr) => {
        wasmCalls += 1;
        return base.run(ptr);
      },
    });
  }
  const sampler = mode === "baseline"
    ? null
    : (x: number, _y: number, z: number) => {
        contactCalls += 1;
        const jump = mode !== "no-trigger" &&
          Math.abs(z - pad[2]) <= repro.contactWindowM &&
          Math.abs(x - pad[0]) <= 2;
        return { boost: false, rail: false, jump };
      };
  const vehicle = new KartVehicle({
    position: { x: spawn[0], y: spawn[1], z: spawn[2] },
    yaw: repro.yaw,
    speed,
    tuning: cotton6Tuning({
      gf3044WasmTrackMechanics:
        mode === "on" || mode === "missing" || mode === "no-trigger",
    }),
    groundHeightAt: () => repro.groundY,
    trackMechanicsAt: sampler,
  });
  const frames: Frame[] = [];
  let previous = vehicle.state;
  const steps = Math.ceil(repro.durationSeconds / FIXED_STEP_SECONDS);
  for (let step = 0; step < steps; step += 1) {
    const state = vehicle.step(FIXED_STEP_SECONDS, { throttle: 1 });
    const suspension = state.suspension;
    if (!suspension) throw new Error("expected a ground probe");
    const frame: Frame = {
      t: state.time,
      x: state.x,
      y: state.y,
      z: state.z,
      vy: (state.y - previous.y) / FIXED_STEP_SECONDS,
      grounded: suspension.grounded,
      event: state.trackMechanicEvent,
      multiplier: state.trackMechanicMultiplier,
      status: state.trackMechanicStatus,
      triggers: state.trackMechanicTriggerCount,
    };
    frames.push(frame);
    for (const [name, value] of Object.entries(frame)) {
      if (typeof value === "number" && !Number.isFinite(value)) {
        throw new Error(`non-finite ${name} at step ${step}`);
      }
    }
    previous = state;
  }
  return {
    frames,
    summary: summarize(frames, repro.groundY),
    wasmCalls,
    contactCalls,
  };
}

function physicalFrames(frames: Frame[]) {
  return frames.map((frame) => [frame.t, frame.x, frame.y, frame.z]);
}

test("source fixture records 237 ltejump declarations and the P3563 class boundary", () => {
  const counts = Object.values(fixture.tracks as Record<string, any>)
    .map((track) => track.ltejumpCount);
  expect(counts).toEqual([84, 73, 80]);
  expect(counts.reduce((sum, value) => sum + value, 0)).toBe(237);
  expect(fixture.tracks.beach_R05.firstInstance.name).toBe("mo_ltejump006");
  expect(fixture.tracks.beach_R05.firstInstance.declaredTypes).toEqual(["ltejump"]);
  expect(fixture.selected.track).toBe("beach_R05");
  expect(fixture.selected.instance.name).toBe("mo_ltejump041");
  expect(fixture.selected.pair.name).toBe("mo_ltejump040");
  expect(fixture.selected.pairDistance).toBeCloseTo(1.658, 2);
  expect(fixture.selected.instance.nearestRoad.roadObject).toBe("RoadObj01");
  expect(fixture.selected.instance.nearestRoad.distanceToCenterline)
    .toBeLessThan(0.05);
  expect(fixture.selected.instance.child.hasGeometry).toBe(false);
  expect(fixture.selected.instance.child.hasValidBounds).toBe(false);
  expect(fixture.nativeEvidence.addresses.contactFunction).toBe("0xac05d0");
  expect(fixture.nativeEvidence.classMapping).toContain("GoItemBanana");
  expect(fixture.nativeEvidence.contactBehavior).toContain("no direct write");
  expect(Object.values(fixture.nativeEvidence.checks).every(Boolean)).toBe(true);

  for (const track of ["beach_R05", "jurassic_R02", "moonhill_R06"]) {
    expect(existsSync(join(repo, "public", "assets", "tracks", track))).toBe(false);
  }
  const manifest = JSON.parse(
    readFileSync(join(repo, "docs", "track-export", "manifest.json"), "utf8"),
  );
  for (const track of ["beach_R05", "jurassic_R02", "moonhill_R06"]) {
    expect(manifest.excludedUnnamed).toContain(track);
    expect(manifest.tracks[track]).toBeUndefined();
  }

  expect(fixture.negativeControls.village_L03_03.ltejumpCount).toBe(0);
  expect(fixture.negativeControls.village_L03_03.strokeAttributeMatches).toBe(0);
  expect(fixture.negativeControls.mine_R03.ltejumpCount).toBe(0);
  expect(fixture.negativeControls.mine_R03.rawUtf16Counts.JUMP).toBe(3);
  const villageJump = JSON.parse(readFileSync(
    join(repo, "tests", "fixtures", "gf3044-jump-village_L03_03.json"),
    "utf8",
  ));
  expect(villageJump.strokeAttributes).toBeNull();
});

test("Audit fixture is reproducible from the local GF3044 archives and P3563 image", ({}, testInfo) => {
  const dataDir = process.env.GF3044_DATA_DIR ??
    join(repo, "..", "..", "work", "client", "Data");
  const image = process.env.GF3044_IMAGE ??
    join(repo, "..", "..", "work", "rea", "p3563_unpacked_image.exe");
  test.skip(
    !existsSync(dataDir) || !existsSync(image),
    "local GF3044 Data or P3563 image is not present",
  );
  const output = testInfo.outputPath("gf3044-jump-takeoff.json");
  execFileSync(
    "python3",
    ["-I", auditScript, "--data", dataDir, "--image", image, "--out", output],
    { stdio: "inherit" },
  );
  expect(readFileSync(output, "utf8")).toBe(readFileSync(fixturePath, "utf8"));
});

test("mechanics switch off is bit-identical and never calls the WASM module", () => {
  const baseline = runScenario("baseline", 20);
  const off = runScenario("off", 20);
  expect(off.wasmCalls).toBe(0);
  expect(off.contactCalls).toBe(0);
  expect(physicalFrames(off.frames)).toEqual(physicalFrames(baseline.frames));
  expect(off.frames.map((frame) => frame.status)).toEqual(
    baseline.frames.map((frame) => frame.status),
  );
});

test("missing mechanics module falls back without a vertical launch", () => {
  const baseline = runScenario("baseline", 20);
  const missing = runScenario("missing", 20);
  expect(missing.wasmCalls).toBe(0);
  expect(missing.contactCalls).toBe(0);
  expect(physicalFrames(missing.frames)).toEqual(physicalFrames(baseline.frames));
  expect(missing.summary.maxHeightAboveGround).toBe(0);
  expect(missing.summary.airborneFrames).toBe(0);
  expect(missing.summary.maxAbsVerticalSpeed).toBe(0);
});

test("no trigger keeps the flat path and reports the unresolved vertical bit", () => {
  const baseline = runScenario("baseline", 20);
  const noTrigger = runScenario("no-trigger", 20);
  expect(noTrigger.wasmCalls).toBeGreaterThan(0);
  expect(noTrigger.contactCalls).toBeGreaterThan(0);
  expect(physicalFrames(noTrigger.frames)).toEqual(physicalFrames(baseline.frames));
  expect(noTrigger.summary.contact).toBeNull();
  expect(noTrigger.summary.maxMultiplier).toBe(1);
  expect(noTrigger.summary.triggerCount).toBe(0);
  expect(
    noTrigger.summary.finalStatus &
      GF3044_MECH_STATUS_JUMP_VERTICAL_UNRESOLVED,
  ).toBe(GF3044_MECH_STATUS_JUMP_VERTICAL_UNRESOLVED);
  expect(noTrigger.summary.maxHeightAboveGround).toBe(0);
  expect(noTrigger.summary.airborneFrames).toBe(0);
});

test("jump contact reproduces the missing takeoff at 12/20/28 m/s", () => {
  const rows = [];
  for (const speed of [12, 20, 28]) {
    const on = runScenario("on", speed);
    const noTrigger = runScenario("no-trigger", speed);
    expect(on.summary.contact).not.toBeNull();
    expect(on.summary.contact!.multiplier).toBe(1.5);
    expect(on.summary.contact!.event & GF3044_MECH_EVENT_JUMP_ZONE)
      .toBe(GF3044_MECH_EVENT_JUMP_ZONE);
    expect(on.summary.maxMultiplier).toBe(1.5);
    expect(on.summary.triggerCount).toBe(1);
    expect(on.summary.airborneFrames).toBe(0);
    expect(on.summary.flightSeconds).toBe(0);
    expect(on.summary.maxHeightAboveGround).toBe(0);
    expect(on.summary.maxAbsVerticalSpeed).toBe(0);
    expect(on.summary.distance).toBeGreaterThan(noTrigger.summary.distance + 1);
    expect(
      on.summary.finalStatus & GF3044_MECH_STATUS_JUMP_VERTICAL_UNRESOLVED,
    ).toBe(GF3044_MECH_STATUS_JUMP_VERTICAL_UNRESOLVED);
    rows.push({
      speed,
      contactTime: on.summary.contact!.t,
      contactZ: on.summary.contact!.z,
      airborneFrames: on.summary.airborneFrames,
      flightSeconds: on.summary.flightSeconds,
      maxHeightAboveGround: on.summary.maxHeightAboveGround,
      maxAbsVerticalSpeed: on.summary.maxAbsVerticalSpeed,
      distanceOn: on.summary.distance,
      distanceNoTrigger: noTrigger.summary.distance,
      multiplier: on.summary.maxMultiplier,
      status: on.summary.finalStatus,
    });
  }
  console.log("JUMP_TAKEOFF_CURRENT", JSON.stringify(rows));
});

function chromeExecutable(): string | undefined {
  return [
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ].find((candidate): candidate is string => !!candidate && existsSync(candidate));
}

async function isolatedPort(): Promise<number> {
  for (;;) {
    const port = await new Promise<number>((resolve, reject) => {
      const server = createNetServer();
      server.unref();
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => {
        const address = server.address();
        if (!address || typeof address !== "object") {
          server.close();
          reject(new Error("failed to allocate an isolated test port"));
          return;
        }
        const allocated = address.port;
        server.close(() => resolve(allocated));
      });
    });
    if (port !== 5173 && port !== 4178) return port;
  }
}

test("normal race entry still starts on an isolated port", async () => {
  test.setTimeout(60_000);
  const executablePath = chromeExecutable();
  test.skip(!executablePath, "Chromium executable is not available");
  const port = await isolatedPort();
  const vite = await createServer({
    logLevel: "silent",
    optimizeDeps: { noDiscovery: true, include: [] },
    server: {
      host: "127.0.0.1",
      port,
      strictPort: true,
      hmr: false,
      watch: null,
    },
  });
  let browser: Awaited<ReturnType<typeof chromium.launch>> | null = null;
  try {
    await vite.listen();
    const address = vite.httpServer.address();
    expect(address && typeof address === "object").toBe(true);
    const boundPort = (address as { port: number }).port;
    expect(boundPort).toBe(port);
    expect(boundPort).toBeGreaterThan(0);
    expect(boundPort).not.toBe(5173);
    expect(boundPort).not.toBe(4178);
    console.log("GF3044_JUMP_TEST_PORT", boundPort);
    browser = await chromium.launch({
      executablePath,
      args: ["--ignore-gpu-blocklist"],
    });
    const page = await browser.newPage({
      viewport: { width: 390, height: 844 },
    });
    await page.goto(vite.resolvedUrls!.local[0]);
    await page.waitForFunction(
      () => (window as any).kartGame?.snapshot().phase === "menu",
      undefined,
      { timeout: 15_000 },
    );
    let started = false;
    for (let attempt = 0; attempt < 3 && !started; attempt += 1) {
      await page.keyboard.press("F5");
      try {
        await page.waitForFunction(
          () => (window as any).kartGame?.snapshot().phase === "racing",
          undefined,
          { timeout: 10_000 },
        );
        started = true;
      } catch {
        // The launch can be swallowed while the room is still becoming ready.
      }
    }
    expect(started).toBe(true);
    const search = await page.evaluate(() => window.location.search);
    expect(search).not.toContain("gf3044WasmTrackMechanics=1");
    const phase = await page.evaluate(
      () => (window as any).kartGame.snapshot().phase,
    );
    expect(phase).toBe("racing");
  } finally {
    await browser?.close();
    vite.httpServer?.closeAllConnections();
    await vite.close();
  }
});
