import { existsSync } from "node:fs";
import { chromium, type Browser, type Page } from "playwright";
import { expect, test } from "playwright/test";
import { AdditiveBlending } from "three";
import { createServer } from "vite";
import { RIDER_CLIPS } from "../src/game/character-model";
import {
  FINISH_STOP_SPEED,
  FIXED_STEP_SECONDS,
  KartVehicle,
} from "../src/game/vehicle";

function chromeExecutable() {
  return [
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ].find((path): path is string => !!path && existsSync(path));
}

async function waitForPhase(page: Page, phase: string) {
  await page.waitForFunction(
    (expected) => (window as any).kartGame?.snapshot().phase === expected,
    phase,
  );
}

async function selectKartInRoom(page: Page, kartId: string) {
  await page.locator('[data-screen="room"] [data-menu-action="karts"]').first().click();
  await page.locator("[data-kart-search]").fill(kartId);
  await page.locator(`[data-kart-id="${kartId}"]`).click();
  await page.locator('[data-menu-action="apply"]').click();
}

test("deterministic finish coasting decelerates monotonically on 2 ms steps and parks without reversing", () => {
  const vehicle = new KartVehicle({ speed: 50, startAtSeconds: -10 });
  vehicle.beginFinishCoast();

  const initialX = vehicle.state.x;
  const initialZ = vehicle.state.z;
  const initialTime = vehicle.state.time;
  const samples: Array<{ t: number; speed: number; dist: number; parked: boolean }> = [
    { t: 0, speed: vehicle.state.planarSpeed, dist: 0, parked: false },
  ];

  let previousSpeed = vehicle.state.planarSpeed;
  let parkedAt: number | null = null;
  for (let step = 1; step <= 2000; step++) {
    const { state, parked } = vehicle.stepFinishCoast(FIXED_STEP_SECONDS, 0);
    const t = Number((step * FIXED_STEP_SECONDS).toFixed(3));
    expect(state.planarSpeed).toBeLessThanOrEqual(previousSpeed + 1e-6);
    expect(state.speed).toBeGreaterThanOrEqual(-1e-6);
    expect(state.time).toBe(initialTime);
    expect(state.boostKind).toBe("none");
    previousSpeed = state.planarSpeed;

    const dist = Math.hypot(state.x - initialX, state.z - initialZ);
    if (step === 250 || step === 500 || step === 1000) {
      samples.push({ t, speed: state.planarSpeed, dist, parked });
    }
    if (parked) {
      parkedAt = t;
      samples.push({ t, speed: state.planarSpeed, dist, parked });
      break;
    }
  }

  expect(parkedAt).not.toBeNull();
  expect(parkedAt!).toBeGreaterThan(1.0);
  expect(parkedAt!).toBeLessThan(2.5);
  const finalSample = samples[samples.length - 1];
  expect(finalSample.dist).toBeGreaterThan(30);
  expect(finalSample.speed).toBe(0);

  // Subsequent coast calls while parked must keep pose locked.
  const parkedPose = vehicle.state;
  const after = vehicle.stepFinishCoast(0.2, 0.5);
  expect(after.parked).toBe(true);
  expect(after.state.x).toBe(parkedPose.x);
  expect(after.state.z).toBe(parkedPose.z);
  expect(after.state.yaw).toBe(parkedPose.yaw);
  expect(after.state.planarSpeed).toBe(0);
  expect(FINISH_STOP_SPEED).toBeGreaterThanOrEqual(0.3);
  expect(FINISH_STOP_SPEED).toBeLessThanOrEqual(0.5);
});

test.describe("Finish coasting, parked sway, headlamps, and start boost controls", () => {
  test.describe.configure({ mode: "serial" });
  let vite: Awaited<ReturnType<typeof createServer>>;
  let browser: Browser;

  test.beforeAll(async () => {
    vite = await createServer({
      logLevel: "silent",
      server: { host: "127.0.0.1", port: 5196, strictPort: true, hmr: false },
    });
    await vite.listen();
    browser = await chromium.launch({
      executablePath: chromeExecutable(),
      args: ["--ignore-gpu-blocklist"],
    });
  });

  test.afterAll(async () => {
    await browser?.close();
    await vite?.close();
  });

  test("post-finish coasts naturally to a stop, allows parked rider sway without moving, and keeps finish timeline", async ({}, testInfo) => {
    test.setTimeout(120_000);
    const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));

    try {
      await page.goto(vite.resolvedUrls!.local[0]);
      await selectKartInRoom(page, "cotton6");
      await page.locator('[data-menu-action="start"]').click();
      await waitForPhase(page, "countdown");

      const report = await page.evaluate(() => {
        const { game, kartView, world } = (window as any).__kartDebug;
        cancelAnimationFrame(game.animationFrame);
        game.updateGrid(10);

        const { route, collision } = world;
        const { vehicle } = game;
        const setAtProgress = (progress: number, speed: number, time?: number) => {
          const index = route.points.findIndex(
            (point: { s: number }) => point.s >= progress * route.length,
          );
          const { p: [x, height, z], f: forward } = route.points[index];
          const y = collision.groundHeight(x, height, z);
          if (y === null) throw new Error(`Missing road at ${progress}`);
          game.routeHint = index;
          vehicle.resetPose(x, y, z, Math.atan2(forward[0], forward[2]), speed);
          if (time !== undefined) vehicle.elapsedSeconds = time;
          game.updateRace(vehicle.state, 0.002);
        };

        // Complete lap 1, then cross lap 2 finish line at ~50 m/s (180 km/h) with active N2O to ensure boost cuts on finish.
        setAtProgress(0.48, 35, 30);
        setAtProgress(0.96, 45, 58);
        setAtProgress(0.02, 48, 60);
        setAtProgress(0.48, 48, 90);
        setAtProgress(0.96, 50, 118);
        vehicle.n2oChargesValue = 1;
        vehicle.step(0.002, { throttle: 1, boost: true });
        game.updateRace(vehicle.state, 0.002);
        setAtProgress(0.02, 50, 120.5);

        const atFinish = (window as any).kartGame.snapshot();
        const finishX = atFinish.x;
        const finishZ = atFinish.z;
        const finishTime = atFinish.time;
        const finishCollisions = vehicle.state.collisionCount;
        const finishNitros = atFinish.nitroCount;
        const stageTimeline: Array<{ stage: string; at: number }> = [
          { stage: game.finishPlayback.stage, at: 0 },
        ];

        const checkpoints = new Map<number, Record<string, unknown>>();
        checkpoints.set(0, {
          t: 0,
          x: atFinish.x,
          y: atFinish.y,
          z: atFinish.z,
          speedMs: vehicle.state.planarSpeed,
          speedKmh: atFinish.speedKmh,
          grounded: atFinish.suspension?.grounded ?? null,
          phase: atFinish.phase,
          parked: atFinish.finishParked,
          dist: 0,
        });

        let previousSpeed = vehicle.state.planarSpeed;
        let monotonic = true;
        let allGrounded = Boolean(atFinish.suspension?.grounded);
        let parkedSample: Record<string, unknown> | null = null;
        let lastStage = game.finishPlayback.stage;

        // Advance in exact 2 ms fixed steps through parking and up to 2.85 s (stats reveal).
        for (let step = 1; step <= 1450; step++) {
          game.updateFinish(0.002, 0.002);
          const snap = (window as any).kartGame.snapshot();
          const speedMs = vehicle.state.planarSpeed;
          if (speedMs > previousSpeed + 1e-4) monotonic = false;
          previousSpeed = speedMs;
          if (snap.suspension && !snap.suspension.grounded) allGrounded = false;
          const t = Number((step * 0.002).toFixed(3));
          const dist = Math.hypot(snap.x - finishX, snap.z - finishZ);
          if (game.finishPlayback && game.finishPlayback.stage !== lastStage) {
            lastStage = game.finishPlayback.stage;
            stageTimeline.push({ stage: lastStage, at: t });
          }
          if (step === 250 || step === 500 || step === 1000) {
            checkpoints.set(t, {
              t,
              x: snap.x,
              y: snap.y,
              z: snap.z,
              speedMs,
              speedKmh: snap.speedKmh,
              grounded: snap.suspension?.grounded ?? null,
              phase: snap.phase,
              parked: snap.finishParked,
              dist,
            });
          }
          if (snap.finishParked && !parkedSample) {
            parkedSample = {
              t,
              x: snap.x,
              y: snap.y,
              z: snap.z,
              yaw: snap.yaw,
              speedMs,
              speedKmh: snap.speedKmh,
              grounded: snap.suspension?.grounded ?? null,
              phase: snap.phase,
              parked: snap.finishParked,
              dist,
            };
          }
        }

        // Verify parked left/right rider sway without moving vehicle root or yaw.
        const parkedBefore = (window as any).kartGame.snapshot();
        const rootBefore = kartView.root.position.toArray();
        const handleZBefore = kartView.handle.matrix.elements[1];
        const readPose = () => ({
          x: vehicle.state.x,
          y: vehicle.state.y,
          z: vehicle.state.z,
          yaw: vehicle.state.yaw,
          root: kartView.root.position.toArray(),
          visualSteer: kartView.visualSteer,
          riderClip: kartView.activeRiderAction?.getClip().name ?? null,
          handleM01: kartView.handle.matrix.elements[1],
        });

        window.dispatchEvent(new KeyboardEvent("keydown", { code: "ArrowLeft", key: "ArrowLeft" }));
        for (let i = 0; i < 150; i++) game.updateFinish(0.002, 0.002);
        const swayLeft = readPose();
        window.dispatchEvent(new KeyboardEvent("keyup", { code: "ArrowLeft", key: "ArrowLeft" }));

        window.dispatchEvent(new KeyboardEvent("keydown", { code: "ArrowRight", key: "ArrowRight" }));
        for (let i = 0; i < 200; i++) game.updateFinish(0.002, 0.002);
        const swayRight = readPose();
        window.dispatchEvent(new KeyboardEvent("keyup", { code: "ArrowRight", key: "ArrowRight" }));

        for (let i = 0; i < 300; i++) game.updateFinish(0.002, 0.002);
        const swayNeutral = readPose();

        // Advance past FINISH_ROOM_AT (8.15 s) to verify automatic room return still occurs on schedule.
        let returnedAt: number | null = null;
        let elapsed = game.finishPlayback.elapsed;
        for (let i = 0; i < 3000; i++) {
          game.updateFinish(0.002, 0.002);
          elapsed += 0.002;
          if ((window as any).kartGame.snapshot().phase === "menu") {
            returnedAt = Number(elapsed.toFixed(3));
            break;
          }
        }

        return {
          atFinish,
          finishTime,
          finishCollisions,
          finishNitros,
          afterCollisions: vehicle.state.collisionCount,
          afterNitros: vehicle.state.nitroCount,
          afterTime: vehicle.state.time,
          monotonic,
          allGrounded,
          checkpoints: Array.from(checkpoints.values()),
          parkedSample,
          parkedBefore,
          rootBefore,
          handleZBefore,
          swayLeft,
          swayRight,
          swayNeutral,
          stageTimeline,
          returnedAt,
        };
      });

      await testInfo.attach("finish-coast-report", {
        body: JSON.stringify(report, null, 2),
        contentType: "application/json",
      });

      expect(report.atFinish.phase).toBe("finished");
      expect(report.atFinish.boostKind).toBe("none");
      expect(report.monotonic).toBe(true);
      expect(report.allGrounded).toBe(true);
      expect(report.parkedSample).not.toBeNull();
      expect((report.parkedSample as any).dist).toBeGreaterThan(25);
      expect((report.parkedSample as any).speedMs).toBe(0);
      expect(report.afterCollisions).toBe(report.finishCollisions);
      expect(report.afterNitros).toBe(report.finishNitros);
      expect(report.afterTime).toBeCloseTo(report.finishTime, 4);

      // Verify parked sway keeps position and yaw strictly locked (<= 1e-6) while articulating rider & handle.
      for (const pose of [report.swayLeft, report.swayRight, report.swayNeutral]) {
        expect(Math.abs(pose.x - report.parkedBefore.x)).toBeLessThanOrEqual(1e-6);
        expect(Math.abs(pose.y - report.parkedBefore.y)).toBeLessThanOrEqual(1e-6);
        expect(Math.abs(pose.z - report.parkedBefore.z)).toBeLessThanOrEqual(1e-6);
        expect(Math.abs(pose.yaw - report.parkedBefore.yaw)).toBeLessThanOrEqual(1e-6);
        expect(Math.abs(pose.root[0] - report.rootBefore[0])).toBeLessThanOrEqual(1e-6);
        expect(Math.abs(pose.root[2] - report.rootBefore[2])).toBeLessThanOrEqual(1e-6);
      }
      expect(report.swayLeft.riderClip).toBe(RIDER_CLIPS.steerLeft);
      expect(report.swayLeft.visualSteer).toBeLessThan(-0.7);
      expect(report.swayRight.riderClip).toBe(RIDER_CLIPS.steerRight);
      expect(report.swayRight.visualSteer).toBeGreaterThan(0.7);
      expect(report.swayLeft.handleM01).not.toBeCloseTo(report.swayRight.handleM01, 2);
      expect(report.swayNeutral.riderClip).toBe(RIDER_CLIPS.forward);
      expect(Math.abs(report.swayNeutral.visualSteer)).toBeLessThan(0.05);

      // Verify callout (1.2s) -> stats (2.8s) -> room (8.15s) timeline is unchanged.
      expect(report.stageTimeline.map((entry: { stage: string }) => entry.stage)).toEqual([
        "callout",
        "camera",
        "stats",
      ]);
      expect(report.stageTimeline[0].at).toBe(0);
      expect(report.stageTimeline[1].at).toBeCloseTo(1.2, 2);
      expect(report.stageTimeline[2].at).toBeCloseTo(2.8, 2);
      expect(report.returnedAt).not.toBeNull();
      expect(report.returnedAt!).toBeCloseTo(8.15, 1);
      expect(errors).toEqual([]);
    } finally {
      await page.close();
    }
  });

  test("headlamps glow warm-white on throttle for lamp-equipped karts and stay absent on non-lamp karts", async ({}, testInfo) => {
    test.setTimeout(120_000);
    const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));

    try {
      await page.goto(vite.resolvedUrls!.local[0]);

      // 1. cotton6 has lamp0 and lamp1.
      await selectKartInRoom(page, "cotton6");
      await page.locator('[data-menu-action="start"]').click();
      await waitForPhase(page, "countdown");

      // Position grid camera head-on so both headlights are directly visible in screenshots.
      const inspectLamps = () =>
        page.evaluate(() => {
          const { kartView, game } = (window as any).__kartDebug;
          const lamps = kartView.headlamps.map((lamp: any) => ({
            name: lamp.name,
            overlayCount: lamp.overlays.length,
            overlaysVisible: lamp.overlays.every((mesh: any) => mesh.visible),
            overlayBlending: lamp.overlays.map((mesh: any) => mesh.material.blending),
            haloVisible: lamp.halo.visible,
            haloBlending: lamp.halo.material.blending,
            haloColor: lamp.halo.material.color.getHex(),
          }));
          let glowNodesInTree = 0;
          kartView.model.traverse((node: any) => {
            if (typeof node.name === "string" && node.name.includes("-glow-")) glowNodesInTree++;
          });
          return {
            kart: game.currentKart?.id ?? null,
            rigLamps: kartView.rigInfo?.lamps ?? [],
            rigLampCount: kartView.rigInfo?.lampCount ?? 0,
            headlampsLit: kartView.headlampsLit,
            snapshotHeadlampsLit: (window as any).kartGame.snapshot().headlampsLit,
            lamps,
            glowNodesInTree,
          };
        });

      await page.evaluate(() => {
        const { game } = (window as any).__kartDebug;
        game.gridElapsed = 2.4; // Head-on close-up on the starting grid.
      });
      await page.waitForTimeout(80);
      const offState = await inspectLamps();
      const offShot = await page.screenshot();
      await testInfo.attach("cotton6-grid-lamps-off", { body: offShot, contentType: "image/png" });

      await page.keyboard.down("ArrowUp");
      await expect.poll(async () => (await inspectLamps()).headlampsLit).toBe(true);
      const onState = await inspectLamps();
      const onShot = await page.screenshot();
      await testInfo.attach("cotton6-grid-lamps-on", { body: onShot, contentType: "image/png" });

      await page.keyboard.up("ArrowUp");
      await expect.poll(async () => (await inspectLamps()).headlampsLit).toBe(false);
      const releasedState = await inspectLamps();

      expect(offState.rigLamps).toEqual(["lamp0", "lamp1"]);
      expect(offState.rigLampCount).toBe(2);
      expect(offState.headlampsLit).toBe(false);
      expect(offState.lamps.every((lamp: any) => !lamp.overlaysVisible && !lamp.haloVisible)).toBe(true);

      expect(onState.headlampsLit).toBe(true);
      expect(onState.snapshotHeadlampsLit).toBe(true);
      expect(onState.lamps).toHaveLength(2);
      for (const lamp of onState.lamps) {
        expect(lamp.overlayCount).toBeGreaterThan(0);
        expect(lamp.overlaysVisible).toBe(true);
        expect(lamp.haloVisible).toBe(true);
        expect(lamp.overlayBlending.every((b: number) => b === AdditiveBlending)).toBe(true);
        expect(lamp.haloBlending).toBe(AdditiveBlending);
        expect(lamp.haloColor).toBe(0xfff3d4);
      }
      expect(Buffer.compare(offShot, onShot)).not.toBe(0);
      expect(releasedState.headlampsLit).toBe(false);
      expect(releasedState.lamps.every((lamp: any) => !lamp.overlaysVisible && !lamp.haloVisible)).toBe(true);

      // Verify headlamps also respond while racing and turn off on pause/restart.
      await waitForPhase(page, "racing");
      await page.keyboard.down("ArrowUp");
      await expect.poll(async () => (await inspectLamps()).headlampsLit).toBe(true);
      await page.keyboard.press("Escape");
      await waitForPhase(page, "paused");
      expect((await inspectLamps()).headlampsLit).toBe(false);
      await page.keyboard.up("ArrowUp");

      // Quit back to room and switch to cotton1 (no lamp0/lamp1).
      await page.getByRole("button", { name: "菜单，返回练习房" }).click();
      await waitForPhase(page, "menu");
      await selectKartInRoom(page, "cotton1");
      await page.locator('[data-menu-action="start"]').click();
      await waitForPhase(page, "countdown");

      await page.keyboard.down("ArrowUp");
      await page.waitForTimeout(100);
      const noLampState = await inspectLamps();
      await page.keyboard.up("ArrowUp");

      expect(noLampState.kart).toBe("cotton1");
      expect(noLampState.rigLamps).toEqual([]);
      expect(noLampState.rigLampCount).toBe(0);
      expect(noLampState.headlampsLit).toBe(false);
      expect(noLampState.lamps).toEqual([]);
      expect(noLampState.glowNodesInTree).toBe(0);
      expect(errors).toEqual([]);
    } finally {
      await page.close();
    }
  });

  test("throttle-only start boost fires once in the start window; Shift remains compatible", async ({}, testInfo) => {
    test.setTimeout(120_000);
    const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));

    try {
      await page.goto(vite.resolvedUrls!.local[0]);
      await selectKartInRoom(page, "cotton6");
      await page.locator('[data-menu-action="start"]').click();
      await waitForPhase(page, "countdown");

      // Run A: throttle held from the 3 s intro (outside the ±100 ms window)
      // -> headlamps lit, NO start boost. This is the no-boost control.
      const earlyHoldResult = await page.evaluate(() => {
        const { game, kartView } = (window as any).__kartDebug;
        cancelAnimationFrame(game.animationFrame);
        window.dispatchEvent(new KeyboardEvent("keydown", { code: "ArrowUp", key: "ArrowUp" }));
        game.updateGrid(3.6);
        const gridLamps = kartView.headlampsLit;
        const gridFlames = kartView.exhaust.flames.filter((f: any) => f.root.visible).length;
        game.updateGrid(4.0); // Transitions to racing (startAt = 0).

        for (let step = 0; step < 150; step++) {
          game.vehicle.step(0.002, { throttle: 1, drift: false, boost: false, steer: 0 });
          game.updateRace(game.vehicle.state, 0.002);
        }
        const snap = (window as any).kartGame.snapshot();
        const flames = kartView.exhaust.flames.filter((f: any) => f.root.visible).map((f: any) => f.port.name);
        window.dispatchEvent(new KeyboardEvent("keyup", { code: "ArrowUp", key: "ArrowUp" }));
        return {
          gridLamps,
          gridFlames,
          boostKind: snap.boostKind,
          boostCount: game.vehicle.state.boostCount,
          speedKmh: snap.speedKmh,
          flames,
          waveVisible: kartView.exhaust.wave.root.visible,
        };
      });

      expect(earlyHoldResult.gridLamps).toBe(true);
      expect(earlyHoldResult.gridFlames).toBe(0);
      expect(earlyHoldResult.boostKind).toBe("none");
      expect(earlyHoldResult.boostCount).toBe(0);
      expect(earlyHoldResult.flames).toEqual([]);
      expect(earlyHoldResult.waveVisible).toBe(false);

      // Run A2: throttle-only press after GO -> one start boost with flames.
      const throttleStartResult = await page.evaluate(() => {
        const { game, kartView } = (window as any).__kartDebug;
        game.resetRaceState(game.currentTrack, game.currentTuning.channelId);
        game.updateGrid(10); // Transition to racing (startAt = 0).
        window.dispatchEvent(new KeyboardEvent("keydown", { code: "ArrowUp", key: "ArrowUp" }));
        let peakStartSnap: Record<string, unknown> | null = null;
        let startFlames: string[] = [];
        let startJets: string[] = [];
        let startWave = false;
        let startTransform = "";
        let startImage = "";

        for (let step = 0; step < 150; step++) {
          // Release and re-press Up at 20-30 ms inside the start window: must not double-trigger.
          const hold = step < 10 || step >= 15;
          game.vehicle.step(0.002, { throttle: hold ? 1 : 0, drift: false, boost: false, steer: 0 });
          game.updateRace(game.vehicle.state, 0.002);
          if (step === 40) {
            peakStartSnap = {
              ...(window as any).kartGame.snapshot(),
              boostCount: game.vehicle.state.boostCount,
            };
            startFlames = kartView.exhaust.flames.filter((f: any) => f.root.visible).map((f: any) => f.port.name);
            startJets = kartView.exhaust.lightJets.filter((j: any) => j.root.visible).map((j: any) => j.port.name);
            startWave = kartView.exhaust.wave.root.visible;
            startTransform = kartView.animator.state;
            game.world.render();
            startImage = game.world.renderer.domElement.toDataURL("image/png").split(",")[1];
          }
        }
        const after300ms = {
          speedKmh: (window as any).kartGame.snapshot().speedKmh,
          boostCount: game.vehicle.state.boostCount,
          boostKind: game.vehicle.state.boostKind,
        };
        window.dispatchEvent(new KeyboardEvent("keyup", { code: "ArrowUp", key: "ArrowUp" }));
        return {
          peakStartSnap,
          startFlames,
          startJets,
          startWave,
          startTransform,
          startImage,
          after300ms,
        };
      });

      await testInfo.attach("cotton6-throttle-start-flame", {
        body: Buffer.from(throttleStartResult.startImage, "base64"),
        contentType: "image/png",
      });

      expect(throttleStartResult.peakStartSnap).toMatchObject({
        boostKind: "start",
        boostCount: 1,
        drifting: false,
        miniBoostCount: 0,
        nitroCount: 0,
        headlampsLit: true,
      });
      expect(throttleStartResult.startFlames).toEqual(["mod1c", "mod1d"]);
      expect(throttleStartResult.startJets).toEqual([]);
      expect(throttleStartResult.startWave).toBe(true);
      expect(throttleStartResult.startTransform).toBe("idle");
      expect(throttleStartResult.after300ms.boostCount).toBe(1);
      expect(throttleStartResult.after300ms.speedKmh).toBeGreaterThan(
        earlyHoldResult.speedKmh + 8,
      );

      // Run B: Shift+throttle at start -> triggers start boost once with visible flames, speed gain, and intact drift/N2O.
      const shiftStartResult = await page.evaluate(() => {
        const { game, kartView } = (window as any).__kartDebug;
        game.resetRaceState(game.currentTrack, game.currentTuning.channelId);
        game.updateGrid(10); // Transition to racing (startAt = 0).

        window.dispatchEvent(new KeyboardEvent("keydown", { code: "ShiftLeft", key: "Shift" }));
        window.dispatchEvent(new KeyboardEvent("keydown", { code: "ArrowUp", key: "ArrowUp" }));
        let peakStartSnap: Record<string, unknown> | null = null;
        let startFlames: string[] = [];
        let startJets: string[] = [];
        let startWave = false;
        let startTransform = "";
        let startImage = "";

        for (let step = 0; step < 150; step++) {
          // Simulate brief release and re-press of Shift+Up at 30 ms inside start window: must not double-trigger.
          const hold = step < 10 || step >= 15;
          game.vehicle.step(0.002, { throttle: hold ? 1 : 0, drift: hold, boost: false, steer: 0 });
          game.updateRace(game.vehicle.state, 0.002);
          if (step === 40) {
            peakStartSnap = {
              ...(window as any).kartGame.snapshot(),
              boostCount: game.vehicle.state.boostCount,
            };
            startFlames = kartView.exhaust.flames.filter((f: any) => f.root.visible).map((f: any) => f.port.name);
            startJets = kartView.exhaust.lightJets.filter((j: any) => j.root.visible).map((j: any) => j.port.name);
            startWave = kartView.exhaust.wave.root.visible;
            startTransform = kartView.animator.state;
            game.world.render();
            startImage = game.world.renderer.domElement.toDataURL("image/png").split(",")[1];
          }
        }
        const after300ms = {
          speedKmh: (window as any).kartGame.snapshot().speedKmh,
          boostCount: game.vehicle.state.boostCount,
          boostKind: game.vehicle.state.boostKind,
        };

        // Finish start boost and accelerate further, then test normal Shift drift and Ctrl N2O.
        window.dispatchEvent(new KeyboardEvent("keyup", { code: "ShiftLeft", key: "Shift" }));
        for (let step = 0; step < 450; step++) {
          game.vehicle.step(0.002, { throttle: 1, drift: false, boost: false, steer: 0 });
          game.updateRace(game.vehicle.state, 0.002);
        }
        const beforeDriftCount = game.vehicle.state.boostCount;
        // Normal Shift drift while racing (> 1.2s).
        for (let step = 0; step < 80; step++) {
          game.vehicle.step(0.002, { throttle: 1, drift: true, boost: false, steer: 1 });
          game.updateRace(game.vehicle.state, 0.002);
        }
        const duringDrift = {
          drifting: game.vehicle.state.drifting,
          boostKind: game.vehicle.state.boostKind,
          boostCount: game.vehicle.state.boostCount,
        };
        // Normal Ctrl N2O while racing.
        game.vehicle.n2oChargesValue = 1;
        game.vehicle.step(0.002, { throttle: 1, drift: false, boost: true, steer: 0 });
        game.updateRace(game.vehicle.state, 0.002);
        for (let step = 0; step < 350; step++) {
          game.vehicle.step(0.002, { throttle: 1, drift: false, boost: false, steer: 0 });
          game.updateRace(game.vehicle.state, 0.002);
        }
        const duringNitro = {
          boostKind: game.vehicle.state.boostKind,
          nitroCount: game.vehicle.state.nitroCount,
          transform: kartView.animator.state,
          jets: kartView.exhaust.lightJets.filter((j: any) => j.root.visible).map((j: any) => j.port.name),
        };
        window.dispatchEvent(new KeyboardEvent("keyup", { code: "ArrowUp", key: "ArrowUp" }));

        return {
          peakStartSnap,
          startFlames,
          startJets,
          startWave,
          startTransform,
          startImage,
          after300ms,
          beforeDriftCount,
          duringDrift,
          duringNitro,
        };
      });

      await testInfo.attach("cotton6-shift-start-flame", {
        body: Buffer.from(shiftStartResult.startImage, "base64"),
        contentType: "image/png",
      });

      expect(shiftStartResult.peakStartSnap).toMatchObject({
        boostKind: "start",
        boostCount: 1,
        drifting: false,
        miniBoostCount: 0,
        nitroCount: 0,
        headlampsLit: true,
      });
      expect(shiftStartResult.startFlames).toEqual(["mod1c", "mod1d"]);
      expect(shiftStartResult.startJets).toEqual([]);
      expect(shiftStartResult.startWave).toBe(true);
      expect(shiftStartResult.startTransform).toBe("idle");
      expect(shiftStartResult.after300ms.boostCount).toBe(1);
      expect(shiftStartResult.after300ms.speedKmh).toBeGreaterThan(earlyHoldResult.speedKmh + 8);

      // Driving Shift drift and Ctrl N2O remain intact.
      expect(shiftStartResult.beforeDriftCount).toBe(1);
      expect(shiftStartResult.duringDrift).toEqual({
        drifting: true,
        boostKind: "none",
        boostCount: 1,
      });
      expect(shiftStartResult.duringNitro.boostKind).toBe("nitro");
      expect(shiftStartResult.duringNitro.nitroCount).toBe(1);
      expect(shiftStartResult.duringNitro.transform).toBe("boost");
      expect(shiftStartResult.duringNitro.jets).toEqual(["mod1a1", "mod1a2", "mod1a3", "mod2a", "mod2b"]);

      const startWindowCases = await page.evaluate(async () => {
        const { game, kartView } = (window as any).__kartDebug;
        const reset = () => {
          game.resetRaceState(game.currentTrack, game.currentTuning.channelId);
          cancelAnimationFrame(game.animationFrame);
        };
        const step = (count: number, input: Record<string, unknown>) => {
          for (let i = 0; i < count; i++) {
            game.vehicle.step(0.002, input);
            game.updateRace(game.vehicle.state, 0.002);
          }
        };
        const press = () =>
          window.dispatchEvent(new KeyboardEvent("keydown", { code: "ArrowUp", key: "ArrowUp" }));
        const release = () =>
          window.dispatchEvent(new KeyboardEvent("keyup", { code: "ArrowUp", key: "ArrowUp" }));
        const read = () => ({
          boostKind: game.vehicle.state.boostKind,
          boostCount: game.vehicle.state.boostCount,
          drifting: game.vehicle.state.drifting,
          flames: kartView.exhaust.flames
            .filter((f: any) => f.root.visible)
            .map((f: any) => f.port.name),
        });

        // A press 50 ms before GO is captured by the input timestamp and primes.
        reset();
        press();
        await new Promise((resolve) => setTimeout(resolve, 50));
        game.updateGrid(6.6);
        step(20, { throttle: 1, drift: false, boost: false, steer: 0 });
        const preGo = read();
        release();

        // A press after the clock reaches GO but before the countdown frame
        // transitions to racing must not be lost in the discarded transition.
        reset();
        press();
        await new Promise((resolve) => setTimeout(resolve, 10));
        game.updateGrid(6.62); // GO clock ran 20 ms ago; press landed 10 ms after GO.
        step(20, { throttle: 1, drift: false, boost: false, steer: 0 });
        const postGoBridge = read();
        release();

        // The same pre-transition bridge must reject a press beyond +100 ms.
        reset();
        press();
        await new Promise((resolve) => setTimeout(resolve, 10));
        game.updateGrid(6.75); // GO clock ran 150 ms ago; press landed 140 ms after GO.
        step(20, { throttle: 1, drift: false, boost: false, steer: 0 });
        const postGoBridgeLate = read();
        release();

        // A press 120 ms after GO is outside the start window.
        reset();
        game.updateGrid(6.6);
        step(60, { throttle: 0, drift: false, boost: false, steer: 0 });
        press();
        step(20, { throttle: 1, drift: false, boost: false, steer: 0 });
        const late = read();
        release();

        // Pausing at 50 ms must not consume the start window.
        reset();
        game.updateGrid(6.6);
        step(25, { throttle: 0, drift: false, boost: false, steer: 0 });
        game.pause();
        game.resume();
        press();
        step(20, { throttle: 1, drift: false, boost: false, steer: 0 });
        const paused = read();
        release();

        // Restarting from pause creates a fresh start and must allow another boost.
        reset();
        game.updateGrid(6.6);
        press();
        step(20, { throttle: 1, drift: false, boost: false, steer: 0 });
        const firstRestartBoost = read();
        release();
        game.pause();
        game.restart();
        game.updateGrid(6.6);
        press();
        step(20, { throttle: 1, drift: false, boost: false, steer: 0 });
        const restarted = read();
        release();

        return { preGo, postGoBridge, postGoBridgeLate, late, paused, firstRestartBoost, restarted };
      });

      expect(startWindowCases.preGo).toMatchObject({
        boostKind: "start",
        boostCount: 1,
        drifting: false,
        flames: ["mod1c", "mod1d"],
      });
      expect(startWindowCases.postGoBridge).toMatchObject({
        boostKind: "start",
        boostCount: 1,
        flames: ["mod1c", "mod1d"],
      });
      expect(startWindowCases.postGoBridgeLate).toMatchObject({
        boostKind: "none",
        boostCount: 0,
        flames: [],
      });
      expect(startWindowCases.late).toMatchObject({
        boostKind: "none",
        boostCount: 0,
        flames: [],
      });
      expect(startWindowCases.paused).toMatchObject({
        boostKind: "start",
        boostCount: 1,
      });
      expect(startWindowCases.firstRestartBoost.boostCount).toBe(1);
      expect(startWindowCases.restarted).toMatchObject({
        boostKind: "start",
        boostCount: 1,
      });
      expect(errors).toEqual([]);
    } finally {
      await page.close();
    }
  });

  test("throttle start boost still fires with the unified WASM switch", async ({}, testInfo) => {
    test.setTimeout(120_000);
    const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));

    try {
      await page.goto(vite.resolvedUrls!.local[0] + "?gf3044Wasm=1");
      await selectKartInRoom(page, "cotton6");
      await page.locator('[data-menu-action="start"]').click();
      await waitForPhase(page, "countdown");

      const result = await page.evaluate(() => {
        const { game, kartView } = (window as any).__kartDebug;
        cancelAnimationFrame(game.animationFrame);
        game.updateGrid(6.6);
        window.dispatchEvent(new KeyboardEvent("keydown", { code: "ArrowUp", key: "ArrowUp" }));
        for (let step = 0; step < 40; step++) {
          game.vehicle.step(0.002, { throttle: 1, drift: false, boost: false, steer: 0 });
          game.updateRace(game.vehicle.state, 0.002);
        }
        const state = game.vehicle.state;
        const image = game.world.renderer.domElement.toDataURL("image/png").split(",")[1];
        return {
          boostKind: state.boostKind,
          boostCount: state.boostCount,
          flames: kartView.exhaust.flames
            .filter((f: any) => f.root.visible)
            .map((f: any) => f.port.name),
          tuning: { ...game.vehicle.tuning },
          image,
        };
      });

      await testInfo.attach("cotton6-wasm-throttle-start-flame", {
        body: Buffer.from(result.image, "base64"),
        contentType: "image/png",
      });
      expect(result.tuning.gf3044WasmKernel ||
        result.tuning.gf3044WasmDrivetrain ||
        result.tuning.gf3044WasmGauge).toBe(true);
      expect(result.boostKind).toBe("start");
      expect(result.boostCount).toBe(1);
      expect(result.flames).toEqual(["mod1c", "mod1d"]);
      expect(errors).toEqual([]);
    } finally {
      await page.close();
    }
  });
});
