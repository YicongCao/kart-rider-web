import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { chromium, type Browser } from "playwright";
import { expect, test } from "playwright/test";
import { createServer, type ViteDevServer } from "vite";
import { SteeringOwnership } from "../src/game/input";
import {
  computeStartForwardAccelForce,
  DEFAULT_SPEED_CHANNEL_ID,
  isSpeedChannelId,
  resolveKartTuning,
  SPEED_CHANNEL_IDS,
  SPEED_CHANNELS,
  type SpeedChannelId,
} from "../src/game/kart-tuning";
import { quatFromYawRoll } from "../src/game/original-kinematics";
import { trackSurface } from "../src/game/track-surface";
import {
  DEFAULT_TUNING,
  FIXED_STEP_SECONDS,
  KartVehicle,
  type VehicleInput,
  type VehicleTuning,
} from "../src/game/vehicle";
import type { KartMeta } from "../src/types";
import { loadTrack, type TrackAssets } from "./support/drift-course";

const KARTS_ROOT = path.resolve(process.cwd(), "public/assets/karts");

function loadKartMeta(kartId: string): KartMeta {
  const filePath = path.join(KARTS_ROOT, kartId, "kart_meta.json");
  return JSON.parse(readFileSync(filePath, "utf8")) as KartMeta;
}

function drive(kart: KartVehicle, ms: number, input: VehicleInput) {
  const steps = Math.round(ms / (FIXED_STEP_SECONDS * 1000));
  for (let i = 0; i < steps; i++) {
    kart.step(FIXED_STEP_SECONDS, input);
  }
  return kart.state;
}

function createVillageVehicle(
  track: TrackAssets,
  startS: number,
  speedMs: number,
  tuning: Partial<VehicleTuning>,
) {
  const point = track.route.points.reduce((best, candidate) =>
    Math.abs(candidate.s - startS) < Math.abs(best.s - startS) ? candidate : best,
  );
  const yaw = Math.atan2(point.f[0], point.f[2]);
  const [x, h, z] = point.p;
  const y = track.collision.groundHeight(x, h, z);
  if (y === null) {
    throw new Error(`Missing village ground height near s=${startS}`);
  }
  const sampler = {
    length: track.route.length,
    nearest: (px: number, pz: number, hint = -1, height?: number) => {
      const sample = track.route.query(px, pz, hint, height);
      return {
        x: sample.x,
        y: sample.y,
        z: sample.z,
        tangentX: sample.forward[0],
        tangentZ: sample.forward[2],
        rightX: sample.right[0],
        rightZ: sample.right[2],
        progress: sample.s,
        lateral: sample.lateral,
        segment: sample.index,
      };
    },
  };
  return new KartVehicle({
    position: { x, y, z },
    yaw,
    speed: speedMs,
    tuning,
    route: sampler,
    sweepGround: track.collision.sweepGround.bind(track.collision),
    wallContactAt: track.collision.queryWall.bind(track.collision),
    groundHeightAt: (px, pz, _progress, height, ceiling) =>
      track.collision.groundHeight(px, height, pz, ceiling),
    surfaceAt: () => trackSurface("village"),
  });
}

function angleDeltaDeg(currentRad: number, originRad: number): number {
  const diff = Math.atan2(
    Math.sin(currentRad - originRad),
    Math.cos(currentRad - originRad),
  );
  return (diff * 180) / Math.PI;
}

test("channel table keeps GF3044 S7 distinct from retro L3 and KR retro L3", () => {
  expect(DEFAULT_SPEED_CHANNEL_ID).toBe("cn-s7");
  expect(SPEED_CHANNELS["cn-s7"].gf3044SpeedCode).toBe(7);
  expect(SPEED_CHANNELS["cn-s7"].gf3044LauncherSpeedType).toBe(7);
  expect(SPEED_CHANNELS["cn-s7"].source).toContain("zeta_00000.rho5");
  expect(SPEED_CHANNELS["cn-s7"].source).toContain("GF3044 Launcher.exe");
  expect(SPEED_CHANNELS["cn-s7"].forwardAccel).toBe(2150);
  expect(SPEED_CHANNELS["cn-s7"].dragFactor).toBe(0.75);
  expect(SPEED_CHANNELS["cn-s7"].driftEscapeForce).toBe(2600);
  expect(SPEED_CHANNELS["cn-s7"].cornerDrawFactor).toBe(0.18);
  expect(SPEED_CHANNELS["cn-s7"].steerConstraint).toBe(22.25);
  expect(SPEED_CHANNELS["cn-s7"].driftMaxGauge).toBe(4300);
  expect(SPEED_CHANNELS["cn-s7"].transAccelFactorDelta).toBe(-0.0045);
  expect(SPEED_CHANNELS["cn-s7"].boostAccelFactorDelta).toBe(-0.006);

  expect(SPEED_CHANNELS["cn-retro-l3"].gf3044SpeedCode).toBeNull();
  expect(SPEED_CHANNELS["cn-retro-l3"].gf3044LauncherSpeedType).toBe(11);
  expect(SPEED_CHANNELS["cn-retro-l3"].forwardAccel).toBe(2400);
  expect(SPEED_CHANNELS["cn-retro-l3"].dragFactor).toBe(0.763);
  expect(SPEED_CHANNELS["cn-retro-l3"].driftEscapeForce).toBe(3300);
  expect(SPEED_CHANNELS["cn-retro-l3"].cornerDrawFactor).toBe(0.2);
  expect(SPEED_CHANNELS["cn-retro-l3"].steerConstraint).toBe(22.8);
  expect(SPEED_CHANNELS["cn-retro-l3"].driftMaxGauge).toBe(5000);
  expect(SPEED_CHANNELS["cn-retro-l3"].transAccelFactorDelta).toBe(0);

  // GF3044 Launcher.exe SpeedType=13 (复古L1&S3) differs from P3563 Launcher.dll.
  expect(SPEED_CHANNELS["cn-retro-l1"].gf3044SpeedCode).toBeNull();
  expect(SPEED_CHANNELS["cn-retro-l1"].gf3044LauncherSpeedType).toBe(13);
  expect(SPEED_CHANNELS["cn-retro-l1"].dragFactor).toBe(0.801);
  expect(SPEED_CHANNELS["cn-retro-l1"].forwardAccel).toBe(2900);
  expect(SPEED_CHANNELS["cn-retro-l1"].backwardAccel).toBe(2175);
  expect(SPEED_CHANNELS["cn-retro-l1"].gripBrake).toBe(2610);
  expect(SPEED_CHANNELS["cn-retro-l1"].slipBrake).toBe(1740);
  expect(SPEED_CHANNELS["cn-retro-l1"].driftEscapeForce).toBe(3700);
  expect(SPEED_CHANNELS["cn-retro-l1"].driftMaxGauge).toBe(6000);

  expect(SPEED_CHANNELS["kr-retro-l3"].gf3044LauncherSpeedType).toBeNull();
  expect(SPEED_CHANNELS["kr-retro-l3"].forwardAccel).toBe(2395);
  expect(SPEED_CHANNELS["kr-retro-l3"].dragFactor).toBe(0.758);
  expect(SPEED_CHANNELS["kr-retro-l3"].driftEscapeForce).toBe(3450);
  expect(SPEED_CHANNELS["kr-retro-l3"].cornerDrawFactor).toBe(0.205);
  expect(SPEED_CHANNELS["kr-retro-l3"].steerConstraint).toBe(22.85);
  expect(SPEED_CHANNELS["kr-retro-l3"].transAccelFactorDelta).toBe(0.18);
  expect(SPEED_CHANNELS["kr-retro-l3"].source).toContain("P3563");
  expect(SPEED_CHANNELS["kr-retro-l3"].source).toContain("KR()");

  expect(isSpeedChannelId("cn-s7")).toBe(true);
  expect(isSpeedChannelId("cn-retro-l3")).toBe(true);
  expect(isSpeedChannelId("cotton6")).toBe(false);
});

test("cotton6 composes sourced GF3044 param@cn.xml values across S7, CN L3, and KR L3", () => {
  const meta = loadKartMeta("cotton6");

  const s7 = resolveKartTuning("cn-s7", "cotton6", meta);
  expect(s7.source).toBe("channel+kart-parameters");
  expect(s7.fallbackReason).toBeNull();
  expect(s7.useTransformBooster).toBe(true);
  expect(s7.tuning.mass).toBe(100);
  expect(s7.tuning.airFriction).toBe(3);
  expect(s7.tuning.forwardAccel).toBe(2280);
  expect(s7.tuning.backwardAccel).toBe(1825);
  expect(s7.tuning.dragFactor).toBe(0.68);
  expect(s7.tuning.steerConstraint).toBe(24.55);
  expect(s7.tuning.driftEscapeForce).toBe(3200);
  expect(s7.tuning.cornerDrawFactor).toBe(0.235);
  expect(s7.tuning.driftLeanFactor).toBe(0.07);
  expect(s7.tuning.steerLeanFactor).toBe(0.01);
  expect(s7.tuning.driftMaxGauge).toBe(4300);
  expect(s7.tuning.boostDuration).toBe(3);
  expect(s7.tuning.boostAccelFactor).toBe(1.494);
  expect(s7.tuning.nitroBoostAccelFactor).toBe(1.6155);
  expect(s7.tuning.n2oCapacity).toBe(2);
  expect(s7.tuning.driftGaugePreserveOnImpact).toBe(0);

  const l3 = resolveKartTuning("cn-retro-l3", "cotton6", meta);
  expect(l3.source).toBe("channel+kart-parameters");
  expect(l3.tuning.forwardAccel).toBe(2530);
  expect(l3.tuning.dragFactor).toBe(0.693);
  expect(l3.tuning.steerConstraint).toBe(25.1);
  expect(l3.tuning.driftEscapeForce).toBe(3900);
  expect(l3.tuning.cornerDrawFactor).toBe(0.255);
  expect(l3.tuning.driftMaxGauge).toBe(5000);
  expect(l3.tuning.boostAccelFactor).toBe(1.5);
  expect(l3.tuning.nitroBoostAccelFactor).toBe(1.62);

  const krL3 = resolveKartTuning("kr-retro-l3", "cotton6", meta);
  expect(krL3.tuning.forwardAccel).toBe(2525);
  expect(krL3.tuning.dragFactor).toBe(0.688);
  expect(krL3.tuning.steerConstraint).toBe(25.15);
  expect(krL3.tuning.driftEscapeForce).toBe(4050);
  expect(krL3.tuning.cornerDrawFactor).toBe(0.26);
  expect(krL3.tuning.nitroBoostAccelFactor).toBe(1.8);
});

test("cotton1 S7 synthesis matches GF3044 KartSpec <id11> and replays the P3563 C1 mini curve", () => {
  const c1 = resolveKartTuning("cn-s7", "cotton1", loadKartMeta("cotton1"));
  expect(c1.source).toBe("channel+kart-parameters");
  expect(c1.useTransformBooster).toBe(false);
  expect(c1.tuning.forwardAccel).toBe(2160);
  expect(c1.tuning.backwardAccel).toBe(1775);
  expect(c1.tuning.dragFactor).toBe(0.75);
  expect(c1.tuning.steerConstraint).toBe(22.25);
  expect(c1.tuning.driftEscapeForce).toBe(2600);
  expect(c1.tuning.cornerDrawFactor).toBe(0.18);
  expect(c1.tuning.driftLeanFactor).toBe(0.07);
  expect(c1.tuning.boostAccelFactor).toBe(1.494);
  expect(c1.tuning.nitroBoostAccelFactor).toBe(1.494);

  // Replay the recorded P3563 Cotton C1 mini-boost speedometer curve (65 -> 107 km/h)
  // after a drift that genuinely enters and exits GF3044 automatic slip and
  // straightens out inside the 0.5 s mini-boost window.
  const kart = new KartVehicle({ speed: 114 / 3.6, tuning: c1.tuning });
  drive(kart, 380, { steer: 1, drift: true });
  for (let elapsed = 0; elapsed < 2000 && kart.state.drifting; elapsed += 2) {
    kart.step(0.002, { steer: -1 });
  }
  drive(kart, 350, {});
  expect(kart.state.drifting).toBe(false);
  // GF3044 source support geometry moves the post-exit C1 speedometer from
  // ~65.0 to 63.59 km/h (-1.41). The incremental mini-boost samples below
  // still match the recorded P3563 curve inside its existing 2 km/h band.
  expect(Math.abs(Math.hypot(kart.state.speed, kart.state.lateralSpeed) * 3.6 - 65)).toBeLessThan(2);

  const samples = [
    [100, 74],
    [160, 80],
    [220, 87],
    [250, 90],
    [320, 96],
    [410, 104],
    [440, 107],
  ] as const;
  let previousMs = 0;
  for (const [ms, kmh] of samples) {
    const state = drive(kart, ms - previousMs, { throttle: 1 });
    expect(state.boostKind).toBe("drift");
    const displaySpeed = Math.hypot(state.speed, state.lateralSpeed) * 3.6;
    expect(Math.abs(displaySpeed - kmh), `C1 speed at +${ms} ms`).toBeLessThan(2);
    previousMs = ms;
  }
});

test("GetScaledValue offset rules, S4 special case, and unsourced fallbacks behave cleanly", () => {
  const kcl = resolveKartTuning("cn-s7", "2021kclV1", loadKartMeta("2021kclV1"));
  expect(kcl.tuning.driftLeanFactor).toBe(0.06); // -0.01 + 0.07
  expect(kcl.tuning.boostDuration).toBe(2.92); // (3000 - 80) / 1000
  expect(kcl.tuning.driftMaxGauge).toBe(3700); // 4300 - 600
  expect(kcl.tuning.driftGaugePreserveOnImpact).toBe(0.5);
  expect(kcl.tuning.startBoostDuration).toBe(1.5);
  expect(kcl.tuning.startBoostAccelFactor).toBeCloseTo(
    computeStartForwardAccelForce(2150, 154, 1.7) / 2304,
    6,
  );

  const s4 = resolveKartTuning("cn-s4", "2021kclV1", loadKartMeta("2021kclV1"));
  expect(s4.tuning.driftMaxGauge).toBe(1);

  const plasma3 = resolveKartTuning("cn-s7", "plasma3", loadKartMeta("plasma3"));
  expect(plasma3.tuning.boostDuration).toBe(2.2); // (3000 - 800) / 1000
  expect(plasma3.tuning.n2oCapacity).toBe(3);

  const plasma4 = resolveKartTuning("cn-s7", "plasma4", loadKartMeta("plasma4"));
  expect(plasma4.tuning.boostDuration).toBe(4.8); // (3000 + 1800) / 1000

  // Transforming karts that omit TransAccelFactor (e.g. formula2 / GF3044 <id109>) default to 1.8.
  const formula2S7 = resolveKartTuning("cn-s7", "formula2", loadKartMeta("formula2"));
  expect(formula2S7.useTransformBooster).toBe(true);
  expect(formula2S7.tuning.nitroBoostAccelFactor).toBe(1.7955);
  expect(formula2S7.tuning.boostAccelFactor).toBe(1.494);
  const formula2L3 = resolveKartTuning("cn-retro-l3", "formula2", loadKartMeta("formula2"));
  expect(formula2L3.tuning.nitroBoostAccelFactor).toBe(1.8);

  // Anomalous negative TransAccelFactor (-0.01) on bike32 must guard against non-positive thrust.
  const bike32 = resolveKartTuning("cn-s7", "bike32", loadKartMeta("bike32"));
  expect(bike32.tuning.nitroBoostAccelFactor).toBe(bike32.tuning.boostAccelFactor);

  // Unsourced karts fall back cleanly without inventing parameters.
  const practiceS7 = resolveKartTuning("cn-s7", "practice0", loadKartMeta("practice0"));
  expect(practiceS7.source).toBe("fallback-default-tuning");
  expect(practiceS7.fallbackReason).toBe("missing-kart-parameters");
  expect(practiceS7.tuning).toEqual(DEFAULT_TUNING);

  const missingMetaS7 = resolveKartTuning("cn-s7", "unknown-kart", null);
  expect(missingMetaS7.source).toBe("fallback-default-tuning");
  expect(missingMetaS7.fallbackReason).toBe("missing-kart-meta");
  expect(missingMetaS7.tuning).toEqual(DEFAULT_TUNING);

  const practiceL3 = resolveKartTuning("cn-retro-l3", "practice0", loadKartMeta("practice0"));
  expect(practiceL3.source).toBe("fallback-channel-base");
  expect(practiceL3.tuning.forwardAccel).toBe(2400);
  expect(practiceL3.tuning.dragFactor).toBe(0.763);
});

test("all exported GF3044 kart_meta.json files resolve to finite, safe VehicleTuning", () => {
  const dirs = readdirSync(KARTS_ROOT, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name !== "textures")
    .map((entry) => entry.name)
    .sort();
  expect(dirs.length).toBeGreaterThan(1400);

  let sourcedCount = 0;
  let fallbackCount = 0;
  for (const id of dirs) {
    const meta = loadKartMeta(id);
    for (const channelId of ["cn-s7", "cn-retro-l3"] as SpeedChannelId[]) {
      const resolved = resolveKartTuning(channelId, id, meta);
      const t = resolved.tuning;
      if (channelId === "cn-s7") {
        if (resolved.source === "channel+kart-parameters") sourcedCount++;
        else fallbackCount++;
      }
      expect(Number.isFinite(t.mass) && t.mass >= 10, `${id}/${channelId} mass`).toBe(true);
      expect(Number.isFinite(t.dragFactor) && t.dragFactor >= 0.05, `${id}/${channelId} drag`).toBe(true);
      expect(Number.isFinite(t.forwardAccel) && t.forwardAccel >= 100, `${id}/${channelId} fwd`).toBe(true);
      expect(Number.isFinite(t.driftEscapeForce) && t.driftEscapeForce >= 100, `${id}/${channelId} esc`).toBe(true);
      expect(Number.isFinite(t.driftMaxGauge) && t.driftMaxGauge >= 1, `${id}/${channelId} gauge`).toBe(true);
      expect(Number.isFinite(t.boostDuration) && t.boostDuration >= 0.1, `${id}/${channelId} boostDur`).toBe(true);
      expect(Number.isFinite(t.boostAccelFactor) && t.boostAccelFactor >= 1, `${id}/${channelId} boostF`).toBe(true);
      const effectiveNitroF = t.nitroBoostAccelFactor ?? t.boostAccelFactor;
      expect(
        Number.isFinite(effectiveNitroF) && effectiveNitroF >= 1,
        `${id}/${channelId} nitroF`,
      ).toBe(true);
    }
  }
  expect(sourcedCount).toBe(1449);
  expect(fallbackCount).toBe(7);
});

test("cotton6 applies TransAccelFactor only to N2O while mini-boost uses regular boostAccelFactor", () => {
  const sr = resolveKartTuning("cn-s7", "cotton6", loadKartMeta("cotton6")).tuning;
  const c1 = resolveKartTuning("cn-s7", "cotton1", loadKartMeta("cotton1")).tuning;

  // Same starting speed (40 m/s): compare N2O vs mini-boost on cotton6.
  const srNitro = new KartVehicle({ speed: 40, initialN2oCharges: 1, tuning: sr });
  const srMini = new KartVehicle({ speed: 40, tuning: sr });
  // Arm a mini-boost opportunity cleanly via automatic slip recovery, then reset
  // to identical speed 40 m/s for exact force comparison.
  drive(srMini, 360, { throttle: 1, steer: 1, drift: true });
  for (let i = 0; i < 1000 && srMini.state.drifting; i++) srMini.step(0.002, { throttle: 1, steer: -1 });
  const beforeMini = srMini.physicsSnapshot;
  srMini.restorePhysicsSnapshot({
    ...beforeMini,
    velocity: { x: 0, y: 0, z: 40 },
    angularVelocity: { x: 0, y: 0, z: 0 },
    orientation: { w: 1, x: 0, y: 0, z: 0 },
  });
  // Trigger mini-boost by releasing throttle for one step then pressing throttle.
  srMini.step(0.002, { throttle: 0 });
  srMini.restorePhysicsSnapshot({
    ...srMini.physicsSnapshot,
    velocity: { x: 0, y: 0, z: 40 },
  });
  const miniFired = srMini.step(0.002, { throttle: 1 });
  const nitroFired = srNitro.step(0.002, { throttle: 1, boost: true });

  expect(miniFired.boostKind).toBe("drift");
  expect(nitroFired.boostKind).toBe("nitro");

  // Single 2 ms step delta-v difference should match (1.6155 - 1.494) * 2280 / 100 * 0.002.
  const expectedDeltaV = (1.6155 - 1.494) * 2280 / 100 * 0.002;
  expect(nitroFired.speed - miniFired.speed).toBeCloseTo(expectedDeltaV, 5);

  // Over 1.0 s of straight N2O from 40 m/s, cotton6 outruns cotton1 cleanly.
  const c1Nitro = new KartVehicle({ speed: 40, initialN2oCharges: 1, tuning: c1 });
  c1Nitro.step(0.002, { throttle: 1, boost: true });
  drive(srNitro, 1000, { throttle: 1 });
  drive(c1Nitro, 1000, { throttle: 1 });
  expect(srNitro.state.speed * 3.6).toBeGreaterThan(c1Nitro.state.speed * 3.6 + 15);
});

test("GF3044 throttle, coast, and brake use the ordinary-road force selection", () => {
  for (const kartId of ["cotton1", "cotton6"]) {
    const { tuning } = resolveKartTuning("cn-s7", kartId, loadKartMeta(kartId));
    const speed = 30;
    const dt = FIXED_STEP_SECONDS;
    const coast = new KartVehicle({ speed, tuning });
    const throttle = new KartVehicle({ speed, tuning });
    const brake = new KartVehicle({ speed, tuning });
    const drag = (tuning.airFriction + speed * tuning.dragFactor) * speed;
    const coastSpeed = speed - drag * dt / tuning.mass;
    expect(coast.step(dt).speed).toBeCloseTo(coastSpeed, 10);
    expect(throttle.step(dt, { throttle: 1, brake: 1 }).speed)
      .toBeCloseTo(coastSpeed + tuning.forwardAccel * dt / tuning.mass, 10);
    expect(brake.step(dt, { brake: 1 }).speed)
      .toBeCloseTo(coastSpeed - tuning.gripBrake * dt / tuning.mass, 10);

    const sideways = new KartVehicle({ tuning });
    const sidewaysBrake = new KartVehicle({ tuning });
    const snapshot = { ...sideways.physicsSnapshot, velocity: { x: 24, y: 0, z: 18 } };
    sideways.restorePhysicsSnapshot(snapshot);
    sidewaysBrake.restorePhysicsSnapshot(snapshot);
    sideways.step(dt);
    sidewaysBrake.step(dt, { brake: 1 });
    const alongTravel = tuning.slipBrake * dt / tuning.mass;
    expect(sideways.physicsSnapshot.velocity.x - sidewaysBrake.physicsSnapshot.velocity.x)
      .toBeCloseTo(0.8 * alongTravel, 10);
    expect(sideways.physicsSnapshot.velocity.z - sidewaysBrake.physicsSnapshot.velocity.z)
      .toBeCloseTo(0.6 * alongTravel, 10);

    const reverse = new KartVehicle({ tuning });
    expect(reverse.step(0.18, { brake: 1 }).speed).toBe(0);
    expect(reverse.step(0.06, { brake: 1 }).speed).toBeLessThan(-0.5);
  }
});

test("GF3044 automatic slip uses speed projected into the chassis plane", () => {
  const { tuning } = resolveKartTuning("cn-s7", "cotton6", loadKartMeta("cotton6"));
  const kart = new KartVehicle({ tuning });
  const roll = quatFromYawRoll(0, Math.PI / 3);
  const pose = { ...kart.physicsSnapshot, orientation: roll };

  // Both have enough horizontal world speed, but the 60-degree roll halves
  // the lateral component seen by the tires.
  kart.restorePhysicsSnapshot({ ...pose, velocity: { x: 20, y: 0, z: 3 } });
  expect(kart.step(FIXED_STEP_SECONDS).driftPhase).toBe("none");
  kart.restorePhysicsSnapshot({ ...pose, velocity: { x: 32, y: 0, z: 3 } });
  expect(kart.step(FIXED_STEP_SECONDS).driftPhase).toBe("active");
});

test("GF3044 evaluates the tires and traction when either axle still has road support", () => {
  const { tuning } = resolveKartTuning("cn-s7", "cotton6", loadKartMeta("cotton6"));
  const dt = FIXED_STEP_SECONDS;
  const fullRoad = new KartVehicle({ speed: 30, tuning, groundHeightAt: () => 0 });
  const rearOnly = new KartVehicle({ speed: 30, tuning, groundHeightAt: (_, z) => z <= 0.3 ? 0 : null });
  const frontOnly = new KartVehicle({ speed: 30, tuning, groundHeightAt: (_, z) => z >= -0.3 ? 0 : null });

  fullRoad.step(dt);
  expect(rearOnly.step(dt).suspension).toMatchObject({ grounded: true, frontContact: 0, rearContact: 1 });
  expect(frontOnly.step(dt).suspension).toMatchObject({ grounded: true, frontContact: 1, rearContact: 0 });

  const input = { throttle: 1, steer: 1 };
  const full = fullRoad.step(dt, input);
  const rearOnlyStep = rearOnly.step(dt, input);
  const frontOnlyStep = frontOnly.step(dt, input);
  expect(full.yawRate).toBeGreaterThan(0);
  expect(rearOnlyStep.yawRate).toBeCloseTo(full.yawRate, 5);
  // A 1-substep support pitch shifts frontOnly planarSpeed by ~1e-5 m/s, while
  // losing rear traction would drop speed by forwardAccel * dt / mass (~0.0456 m/s).
  expect(frontOnlyStep.planarSpeed).toBeCloseTo(full.planarSpeed, 4);
  expect(frontOnlyStep.planarSpeed).toBeGreaterThan(30);
});

test("GF3044 arms mini-boost only on leaving automatic slip, not on linger-only Shift taps", () => {
  const { tuning } = resolveKartTuning("cn-s7", "cotton6", loadKartMeta("cotton6"));

  // Short Shift tap: linger expires without ever entering automatic slip -> no mini-boost.
  const lingerOnly = new KartVehicle({ speed: 40, tuning });
  drive(lingerOnly, 120, { throttle: 1, steer: 1, drift: true });
  for (let i = 0; i < 600 && lingerOnly.state.drifting; i++) {
    lingerOnly.step(FIXED_STEP_SECONDS, { throttle: 1, steer: -1 });
  }
  expect(lingerOnly.state.drifting).toBe(false);
  drive(lingerOnly, 20, { throttle: 0 });
  expect(drive(lingerOnly, 10, { throttle: 1 }).boostKind).toBe("none");

  // Full drift that enters and exits automatic slip -> arms the 0.5 s mini-boost window.
  const autoSlip = new KartVehicle({ speed: 40, tuning });
  drive(autoSlip, 360, { throttle: 1, steer: 1, drift: true });
  for (let i = 0; i < 1000 && autoSlip.state.drifting; i++) {
    autoSlip.step(FIXED_STEP_SECONDS, { throttle: 1, steer: -1 });
  }
  expect(autoSlip.state.drifting).toBe(false);
  drive(autoSlip, 20, { throttle: 0 });
  expect(drive(autoSlip, 10, { throttle: 1 }).boostKind).toBe("drift");
});

test("same-input village straight, first right bend, and reverse second bend produce deterministic replay numbers", async () => {
  const track = await loadTrack("village");
  const configs = {
    cotton6_s7: resolveKartTuning("cn-s7", "cotton6", loadKartMeta("cotton6")).tuning,
    cotton6_l3: resolveKartTuning("cn-retro-l3", "cotton6", loadKartMeta("cotton6")).tuning,
    cotton1_s7: resolveKartTuning("cn-s7", "cotton1", loadKartMeta("cotton1")).tuning,
    default_s7_ctor: DEFAULT_TUNING,
  };

  // 1. Straight acceleration from start line for 5.6 s (full throttle).
  const straightResults: Record<string, { speedKmh: number; progressM: number; lateralM: number; collisions: number }> = {};
  for (const [name, tuning] of Object.entries(configs)) {
    const kart = createVillageVehicle(track, 0, 0, tuning);
    const s = drive(kart, 5600, { throttle: 1 });
    straightResults[name] = {
      speedKmh: Number((Math.hypot(s.speed, s.lateralSpeed) * 3.6).toFixed(3)),
      progressM: Number(s.progress.toFixed(3)),
      lateralM: Number(s.lateralOffset.toFixed(3)),
      collisions: s.collisionCount,
    };
    expect(s.collisionCount).toBe(0);
    expect(s.suspension?.grounded).toBe(true);
  }
  expect(straightResults.cotton6_l3.speedKmh).toBeGreaterThan(straightResults.cotton6_s7.speedKmh + 7);
  expect(straightResults.cotton6_s7.speedKmh).toBeGreaterThan(straightResults.cotton1_s7.speedKmh + 12);

  // 2. First right bend from identical initial state (s=216 m, 200 km/h) with fixed
  //    drift/countersteer input (416 ms Right+Shift, 208 ms Right, 416 ms Left, 1072 ms straight).
  const firstBendResults: Record<string, {
    t416Kmh: number;
    t624Kmh: number;
    t1040Kmh: number;
    endKmh: number;
    headingTurnDeg: number;
    endProgressM: number;
    endLateralM: number;
    collisions: number;
  }> = {};
  for (const [name, tuning] of Object.entries(configs)) {
    const kart = createVillageVehicle(track, 216, 200 / 3.6, tuning);
    const originYaw = kart.state.yaw;
    // In vehicle physics, steer=-1 turns right (matching game.ts `steer: -keys.steer`).
    const s416 = drive(kart, 416, { throttle: 1, steer: -1, drift: true });
    const s624 = drive(kart, 208, { throttle: 1, steer: -1, drift: false });
    const s1040 = drive(kart, 416, { throttle: 1, steer: 1, drift: false });
    const sEnd = drive(kart, 1072, { throttle: 1, steer: 0, drift: false });
    firstBendResults[name] = {
      t416Kmh: Number((Math.hypot(s416.speed, s416.lateralSpeed) * 3.6).toFixed(3)),
      t624Kmh: Number((Math.hypot(s624.speed, s624.lateralSpeed) * 3.6).toFixed(3)),
      t1040Kmh: Number((Math.hypot(s1040.speed, s1040.lateralSpeed) * 3.6).toFixed(3)),
      endKmh: Number((Math.hypot(sEnd.speed, sEnd.lateralSpeed) * 3.6).toFixed(3)),
      headingTurnDeg: Number((-angleDeltaDeg(sEnd.yaw, originYaw)).toFixed(3)),
      endProgressM: Number(sEnd.progress.toFixed(3)),
      endLateralM: Number(sEnd.lateralOffset.toFixed(3)),
      collisions: sEnd.collisionCount,
    };
    expect(sEnd.collisionCount, `${name} first bend collisions`).toBe(0);
    expect(sEnd.suspension?.grounded, `${name} first bend grounded`).toBe(true);
  }
  // Higher DriftEscapeForce on cotton6_l3 (3900) vs cotton6_s7 (3200) vs cotton1_s7 (2600)
  // produces strictly higher corner-exit speed under identical initial state and inputs.
  expect(firstBendResults.cotton6_l3.endKmh).toBeGreaterThan(firstBendResults.cotton6_s7.endKmh);
  expect(firstBendResults.cotton6_s7.endKmh).toBeGreaterThan(firstBendResults.cotton1_s7.endKmh);

  // 2b. Also measure the exact docs/playtests/l3-cotton-sr/first-turn.json entry (s=232.43 m)
  //     pre-contact checkpoints (416/624/1040 ms) and end state for direct before/after comparison.
  const firstTurnRefResults: Record<string, {
    t416Kmh: number;
    t624Kmh: number;
    t1040Kmh: number;
    endKmh: number;
    endLateralM: number;
    collisionsAt1040: number;
    collisionsAtEnd: number;
  }> = {};
  for (const [name, tuning] of Object.entries(configs)) {
    const kart = createVillageVehicle(track, 232.43, 200 / 3.6, tuning);
    const s416 = drive(kart, 416, { throttle: 1, steer: -1, drift: true });
    const s624 = drive(kart, 208, { throttle: 1, steer: -1, drift: false });
    const s1040 = drive(kart, 416, { throttle: 1, steer: 1, drift: false });
    const sEnd = drive(kart, 1072, { throttle: 1, steer: 0, drift: false });
    firstTurnRefResults[name] = {
      t416Kmh: Number((Math.hypot(s416.speed, s416.lateralSpeed) * 3.6).toFixed(3)),
      t624Kmh: Number((Math.hypot(s624.speed, s624.lateralSpeed) * 3.6).toFixed(3)),
      t1040Kmh: Number((Math.hypot(s1040.speed, s1040.lateralSpeed) * 3.6).toFixed(3)),
      endKmh: Number((Math.hypot(sEnd.speed, sEnd.lateralSpeed) * 3.6).toFixed(3)),
      endLateralM: Number(sEnd.lateralOffset.toFixed(3)),
      collisionsAt1040: s1040.collisionCount,
      collisionsAtEnd: sEnd.collisionCount,
    };
    expect(s1040.collisionCount, `${name} pre-exit collisions at 1040 ms`).toBe(0);
  }

  // 3. Reverse (left) second bend on Town Highway (s=445 m, 195 km/h):
  //    distinguish single drift vs double (re-initiated) drift under fixed inputs.
  const reverseBendResults: Record<string, {
    singleEndKmh: number;
    singleHeadingDeg: number;
    singleCollisions: number;
    doubleEndKmh: number;
    doubleHeadingDeg: number;
    doubleCollisions: number;
    doubleReenteredDrift: boolean;
  }> = {};
  for (const name of ["cotton6_s7", "cotton6_l3", "cotton1_s7"] as const) {
    const tuning = configs[name];

    // Single left drift (steer=+1 turns left in physics).
    const single = createVillageVehicle(track, 445, 195 / 3.6, tuning);
    const singleOriginYaw = single.state.yaw;
    drive(single, 420, { throttle: 1, steer: 1, drift: true });
    drive(single, 200, { throttle: 1, steer: 1, drift: false });
    drive(single, 380, { throttle: 1, steer: -1, drift: false });
    const singleEnd = drive(single, 800, { throttle: 1, steer: 0, drift: false });

    // Double left drift: brief first drift -> recover past linger (0.2 trigger + 0.4 linger) -> re-initiate Shift!
    const dbl = createVillageVehicle(track, 445, 195 / 3.6, tuning);
    const dblOriginYaw = dbl.state.yaw;
    drive(dbl, 300, { throttle: 1, steer: 1, drift: true });
    drive(dbl, 360, { throttle: 1, steer: -1, drift: false });
    drive(dbl, 120, { throttle: 1, steer: 0, drift: false });
    const reentered = drive(dbl, 2, { throttle: 1, steer: 1, drift: true });
    drive(dbl, 258, { throttle: 1, steer: 1, drift: true });
    drive(dbl, 320, { throttle: 1, steer: -1, drift: false });
    const dblEnd = drive(dbl, 440, { throttle: 1, steer: 0, drift: false });

    // A new trigger distinguishes a second shift from a continuing auto-slip.
    expect(reentered.driftPhase).toBe("trigger");
    expect(singleEnd.collisionCount, `${name} reverse single collisions`).toBe(0);
    expect(dblEnd.collisionCount, `${name} reverse double collisions`).toBe(0);

    reverseBendResults[name] = {
      singleEndKmh: Number((Math.hypot(singleEnd.speed, singleEnd.lateralSpeed) * 3.6).toFixed(3)),
      singleHeadingDeg: Number(angleDeltaDeg(singleEnd.yaw, singleOriginYaw).toFixed(3)),
      singleCollisions: singleEnd.collisionCount,
      doubleEndKmh: Number((Math.hypot(dblEnd.speed, dblEnd.lateralSpeed) * 3.6).toFixed(3)),
      doubleHeadingDeg: Number(angleDeltaDeg(dblEnd.yaw, dblOriginYaw).toFixed(3)),
      doubleCollisions: dblEnd.collisionCount,
      doubleReenteredDrift: reentered.drifting,
    };
  }

  console.log("KART_TUNING_REPLAY_STRAIGHT", JSON.stringify(straightResults));
  console.log("KART_TUNING_REPLAY_FIRST_BEND_216", JSON.stringify(firstBendResults));
  console.log("KART_TUNING_REPLAY_FIRST_BEND_232", JSON.stringify(firstTurnRefResults));
  console.log("KART_TUNING_REPLAY_REVERSE_BEND", JSON.stringify(reverseBendResults));
});

function chromeExecutable() {
  return [
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ].find((candidate): candidate is string => !!candidate && existsSync(candidate));
}

interface NativeSpeedFixture {
  car: string;
  track: string;
  channel: SpeedChannelId;
  perfectStartBoost: boolean;
  keys: [number, string, number][];
  samples: { request: number; before: number; after: number; nativeKmh: number }[];
}

for (const { file, through, count } of [
  { file: "gf3044-village-cotton6-s7.json", through: 6.65, count: 14 },
  { file: "gf3044-village-cotton6-later-turn.json", through: 9.5, count: 15 },
]) {
  test(`GF3044 speed stays within ±5 km/h through ${through} seconds (${file})`, async () => {
    const fixture = JSON.parse(readFileSync(path.join("tests/fixtures", file), "utf8")) as NativeSpeedFixture;
    expect(fixture).toMatchObject({ car: "cotton6", track: "village", channel: "cn-s7", perfectStartBoost: false });
    const tuning = resolveKartTuning(fixture.channel, fixture.car, loadKartMeta(fixture.car));
    expect(tuning.source).toBe("channel+kart-parameters");

    const tracked = fixture.samples.filter(({ request }) => request >= 0 && request <= through);
    expect(tracked).toHaveLength(count);

    // Use the production spawn and collision mesh with a stationary, settled chassis after GO.
    const vehicle = createVillageVehicle(await loadTrack(fixture.track), 0, 0, tuning.tuning);
    drive(vehicle, 120, {});
    const steering = new SteeringOwnership();
    const held = new Set<string>();
    const states = [vehicle.state];
    const stepAt = (seconds: number) => Math.round(seconds / FIXED_STEP_SECONDS);
    let edge = 0;
    const last = stepAt(tracked.at(-1)!.after);
    for (let step = 0; step < last; step++) {
      const time = step * FIXED_STEP_SECONDS;
      while (edge < fixture.keys.length && fixture.keys[edge][0] <= time + 1e-9) {
        const [, key, value] = fixture.keys[edge++];
        if (value) held.add(key);
        else held.delete(key);
        if (key === "left" || key === "right") {
          if (value) steering.press(key, key === "left" ? -1 : 1);
          else steering.release(key);
        }
      }
      states.push(vehicle.step(FIXED_STEP_SECONDS, {
        throttle: Number(held.has("up")),
        brake: Number(held.has("down")),
        steer: -steering.steer,
        drift: held.has("shift"),
        boost: held.has("ctrl"),
      }));
    }

    for (const { request, before, after, nativeKmh } of tracked) {
      const first = stepAt(before);
      const final = stepAt(after);
      const midpoint = states[stepAt((before + after) / 2)];
      const window = states.slice(first, final + 1);
      const error = Math.max(...window.map((state) => Math.abs(state.worldSpeed * 3.6 - nativeKmh)));
      expect(error, `${request}s capture window (${midpoint.worldSpeed * 3.6} at midpoint)`).toBeLessThanOrEqual(5);
      expect(states[final].collisionCount, `${request}s collision count`).toBe(0);
      expect(states[final].boostCount, `${request}s boost count`).toBe(0);
    }
  });
}

test.describe("GF3044 browser entry kart tuning integration", () => {
  let server: ViteDevServer | null = null;
  let browser: Browser | null = null;
  let baseUrl = "";

  test.beforeAll(async () => {
    server = await createServer({
      root: process.cwd(),
      logLevel: "error",
      server: { host: "127.0.0.1", port: 5197, strictPort: false, hmr: false },
    });
    await server.listen();
    const resolved = server.resolvedUrls?.local[0];
    if (!resolved) throw new Error("Failed to resolve Vite dev server URL");
    baseUrl = resolved;
    browser = await chromium.launch({
      executablePath: chromeExecutable(),
      args: ["--ignore-gpu-blocklist"],
    });
  });

  test.afterAll(async () => {
    if (browser) {
      await browser.close();
      browser = null;
    }
    if (server) {
      await server.close();
      server = null;
    }
  });

  test("normal menu loads cotton6 tuning, preserves it on restart, switches to cotton1, and isolates speed channels", async () => {
    test.setTimeout(120_000);
    const page = await browser!.newPage({ viewport: { width: 1280, height: 720 } });
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    try {

    await page.goto(baseUrl + "?gf3044Wasm=0", { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "单人计时赛" }).click();
    await page.waitForFunction(() => Boolean((window as any).kartGame), null, { timeout: 30_000 });

    // 1. Normal menu entry: practice room -> village -> cotton6 -> start race.
    await page.locator('[data-menu-action="tracks"]').first().click();
    await page.locator('[data-track-id="village"]').click();
    await page.locator('[data-menu-action="apply"]').click();
    await page.locator('[data-menu-action="karts"]').first().click();
    await page.locator("[data-kart-search]").fill("cotton6");
    await page.locator('[data-kart-id="cotton6"]').click();
    await page.locator('[data-menu-action="apply"]').click();
    await page.locator('[data-menu-action="start"]').click();
    await page.waitForFunction(() => (window as any).kartGame?.snapshot().phase === "countdown", null, {
      timeout: 60_000,
    });

    const cotton6Snap = await page.evaluate(() => (window as any).kartGame.snapshot());
    expect(cotton6Snap.kart).toBe("cotton6");
    expect(cotton6Snap.speedChannel).toBe("cn-s7");
    expect(cotton6Snap.tuningSource).toBe("channel+kart-parameters");
    expect(cotton6Snap.tuning).toMatchObject({
      forwardAccel: 2280,
      dragFactor: 0.68,
      driftEscapeForce: 3200,
      steerConstraint: 24.55,
      cornerDrawFactor: 0.235,
      boostAccelFactor: 1.494,
      nitroBoostAccelFactor: 1.6155,
      boostDuration: 3,
      n2oCapacity: 2,
    });

    // Sample five seconds on the production vehicle before player input starts.
    const driveStraight = async () =>
      page.evaluate(() => {
        const { game } = (window as any).__kartDebug;
        if (game.phase !== "countdown") throw new Error("Expected the starting grid");
        const vehicle = game.vehicle;
        for (let i = 0; i < 2500; i++) {
          vehicle.step(0.002, { throttle: 1 });
        }
        const s = vehicle.state;
        return {
          speedKmh: Math.hypot(s.speed, s.lateralSpeed) * 3.6,
          x: s.x,
          z: s.z,
          yaw: s.yaw,
          progress: s.progress,
          tuning: { ...vehicle.tuning },
        };
      });

    const run1 = await driveStraight();

    // 2. Restart / retry race with cotton6: tuning and same-input outcome must match identically.
    await page.waitForFunction(() => (window as any).kartGame.snapshot().phase === "racing");
    await page.keyboard.press("Escape");
    await page.locator('[data-pause-overlay] [data-modal-action="restart"]').click();
    await page.waitForFunction(() => (window as any).kartGame?.snapshot().phase === "countdown", null, {
      timeout: 30_000,
    });
    const restartSnap = await page.evaluate(() => (window as any).kartGame.snapshot());
    expect(restartSnap.kart).toBe("cotton6");
    expect(restartSnap.tuning.forwardAccel).toBe(2280);
    expect(restartSnap.tuning.nitroBoostAccelFactor).toBe(1.6155);
    const run2 = await driveStraight();
    expect(run2.speedKmh).toBeCloseTo(run1.speedKmh, 6);
    expect(run2.x).toBeCloseTo(run1.x, 6);
    expect(run2.z).toBeCloseTo(run1.z, 6);
    expect(run2.yaw).toBeCloseTo(run1.yaw, 6);

    // 3. Switch kart to cotton1 via normal menu UI -> start race -> verify S7+cotton1 tuning & lower speed.
    await page.evaluate(() => (window as any).kartGame.quit());
    await page.locator('[data-menu-action="karts"]').first().click();
    await page.locator("[data-kart-search]").fill("cotton1");
    await page.locator('[data-kart-id="cotton1"]').click();
    await page.locator('[data-menu-action="apply"]').click();
    await page.locator('[data-menu-action="start"]').click();
    await page.waitForFunction(() => (window as any).kartGame?.snapshot().phase === "countdown", null, {
      timeout: 60_000,
    });
    const cotton1Snap = await page.evaluate(() => (window as any).kartGame.snapshot());
    expect(cotton1Snap.kart).toBe("cotton1");
    expect(cotton1Snap.speedChannel).toBe("cn-s7");
    expect(cotton1Snap.tuningSource).toBe("channel+kart-parameters");
    expect(cotton1Snap.tuning).toMatchObject({
      forwardAccel: 2160,
      dragFactor: 0.75,
      driftEscapeForce: 2600,
      steerConstraint: 22.25,
      cornerDrawFactor: 0.18,
      boostAccelFactor: 1.494,
      nitroBoostAccelFactor: 1.494,
    });
    const runC1 = await driveStraight();
    expect(run1.speedKmh).toBeGreaterThan(runC1.speedKmh + 12);

    // 4. Switch to selectable unsourced-parameter kart rudolf8 -> verify clean fallback to DEFAULT_TUNING.
    await page.evaluate(() => (window as any).kartGame.startTrack("village", "rudolf8"));
    await page.waitForFunction(
      () =>
        (window as any).kartGame?.snapshot().phase === "countdown" &&
        (window as any).kartGame?.snapshot().kart === "rudolf8",
      null,
      { timeout: 60_000 },
    );
    const fallbackSnap = await page.evaluate(() => (window as any).kartGame.snapshot());
    expect(fallbackSnap.tuningSource).toBe("fallback-default-tuning");
    expect(fallbackSnap.tuning.forwardAccel).toBe(DEFAULT_TUNING.forwardAccel);
    expect(fallbackSnap.tuning.dragFactor).toBe(DEFAULT_TUNING.dragFactor);
    const runFallback = await driveStraight();
    expect(runFallback.speedKmh).toBeGreaterThan(190);

    // 5. Explicitly select channel cn-retro-l3 with cotton6 (channel independent of kart).
    const availableChannels = await page.evaluate(() => (window as any).kartGame.speedChannels());
    expect(availableChannels).toEqual(SPEED_CHANNEL_IDS);
    await page.evaluate(() => (window as any).kartGame.startTrack("village", "cotton6", "cn-retro-l3"));
    await page.waitForFunction(
      () =>
        (window as any).kartGame?.snapshot().phase === "countdown" &&
        (window as any).kartGame?.snapshot().kart === "cotton6" &&
        (window as any).kartGame?.snapshot().speedChannel === "cn-retro-l3",
      null,
      { timeout: 60_000 },
    );
    const l3Snap = await page.evaluate(() => (window as any).kartGame.snapshot());
    expect(l3Snap.tuningSource).toBe("channel+kart-parameters");
    expect(l3Snap.tuning).toMatchObject({
      forwardAccel: 2530,
      dragFactor: 0.693,
      driftEscapeForce: 3900,
      steerConstraint: 25.1,
      cornerDrawFactor: 0.255,
      boostAccelFactor: 1.5,
      nitroBoostAccelFactor: 1.62,
    });
    const runL3 = await driveStraight();
    expect(runL3.speedKmh).toBeGreaterThan(run1.speedKmh + 7);

    console.log(
      "BROWSER_KART_TUNING_STRAIGHT_5S",
      JSON.stringify({
        cotton6_s7_kmh: Number(run1.speedKmh.toFixed(3)),
        cotton6_s7_restart_kmh: Number(run2.speedKmh.toFixed(3)),
        cotton1_s7_kmh: Number(runC1.speedKmh.toFixed(3)),
        cotton6_l3_kmh: Number(runL3.speedKmh.toFixed(3)),
      }),
    );

    expect(errors).toEqual([]);
    } finally {
      await page.close();
    }
  });
});
