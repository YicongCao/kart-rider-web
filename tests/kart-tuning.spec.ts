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

  // Replay the recorded P3563 Cotton C1 mini-boost speedometer curve (65 -> 107 km/h).
  const kart = new KartVehicle({ speed: 72 / 3.6, tuning: c1.tuning });
  drive(kart, 80, { steer: 1, drift: true });
  for (let elapsed = 0; elapsed < 2000 && kart.state.drifting; elapsed += 2) {
    kart.step(0.002, { steer: -1 });
  }
  expect(kart.state.drifting).toBe(false);
  expect(Math.abs(Math.hypot(kart.state.speed, kart.state.lateralSpeed) * 3.6 - 65)).toBeLessThan(1);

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
  // Arm a mini-boost opportunity cleanly, then reset to identical speed 40 m/s for exact force comparison.
  drive(srMini, 80, { throttle: 1, steer: 1, drift: true });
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
    const betweenDrifts = drive(dbl, 120, { throttle: 1, steer: 0, drift: false });
    const reentered = drive(dbl, 260, { throttle: 1, steer: 1, drift: true });
    drive(dbl, 320, { throttle: 1, steer: -1, drift: false });
    const dblEnd = drive(dbl, 440, { throttle: 1, steer: 0, drift: false });

    expect(betweenDrifts.driftPhase).toBe("none");
    expect(reentered.drifting).toBe(true);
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

interface NativeReplaySample {
  request: number;
  before: number;
  after: number;
  nativeKmh: number;
  phase: string;
}

interface NativeReplayFixture {
  car: string;
  track: string;
  channel: SpeedChannelId;
  perfectStartBoost: boolean;
  keys: [number, string, number][];
  samples: NativeReplaySample[];
}

async function replayNativeFixture(fixtureRelPath: string) {
  const fixturePath = path.resolve(process.cwd(), fixtureRelPath);
  const fixture = JSON.parse(readFileSync(fixturePath, "utf8")) as NativeReplayFixture;
  const track = await loadTrack(fixture.track);
  const resolved = resolveKartTuning(fixture.channel, fixture.car, loadKartMeta(fixture.car));

  const start = track.route.points[0];
  const yaw0 = Math.atan2(start.f[0], start.f[2]);
  const startY = track.collision.groundHeight(start.p[0], start.p[1], start.p[2]) ?? start.p[1];
  const sampler = {
    length: track.route.length,
    nearest: (px: number, pz: number, hint = -1, height?: number) => {
      const s = track.route.query(px, pz, hint, height);
      return {
        x: s.x,
        y: s.y,
        z: s.z,
        tangentX: s.forward[0],
        tangentZ: s.forward[2],
        rightX: s.right[0],
        rightZ: s.right[2],
        progress: s.s,
        lateral: s.lateral,
        segment: s.index,
      };
    },
  };

  // Match Game.resetRaceState() spawn, stationary well past GO (no perfect start boost).
  const vehicle = new KartVehicle({
    position: { x: start.p[0], y: startY, z: start.p[2] },
    yaw: yaw0,
    speed: 0,
    tuning: resolved.tuning,
    startAtSeconds: -10,
    route: sampler,
    sweepGround: track.collision.sweepGround.bind(track.collision),
    wallContactAt: track.collision.queryWall.bind(track.collision),
    groundHeightAt: (x, z, _progress, height, ceiling) =>
      track.collision.groundHeight(x, height, z, ceiling),
    surfaceAt: () => trackSurface(fixture.track),
  });
  drive(vehicle, 120, { throttle: 0, brake: 0, steer: 0, drift: false, boost: false });

  const steering = new SteeringOwnership();
  const held = { up: false, down: false, shift: false, ctrl: false };
  let evIdx = 0;
  const activeSamples = fixture.samples.filter((s) => s.request >= 0);
  const results = activeSamples.map((s) => ({
    request: s.request,
    before: s.before,
    after: s.after,
    nativeKmh: s.nativeKmh,
    phase: s.phase,
    webKmhBefore: NaN,
    webKmhMid: NaN,
    webKmhMin: Infinity,
    webKmhMax: -Infinity,
    progressM: 0,
    lateralOffsetM: 0,
    collisions: 0,
    n2oCharges: 0,
    boostKind: "none",
    gauge: 0,
  }));

  let firstCollisionTime: number | null = null;
  let prevColl = 0;
  const maxAfter = Math.max(...activeSamples.map((s) => s.after));
  const totalSteps = Math.round((maxAfter + 0.05) / FIXED_STEP_SECONDS);

  for (let step = 0; step <= totalSteps; step++) {
    const t = step * FIXED_STEP_SECONDS;
    while (evIdx < fixture.keys.length && fixture.keys[evIdx][0] <= t + 1e-9) {
      const [, key, down] = fixture.keys[evIdx++];
      if (key === "up") held.up = down === 1;
      else if (key === "down") held.down = down === 1;
      else if (key === "shift") held.shift = down === 1;
      else if (key === "ctrl") held.ctrl = down === 1;
      else if (key === "left") {
        if (down === 1) steering.press("left", -1);
        else steering.release("left");
      } else if (key === "right") {
        if (down === 1) steering.press("right", 1);
        else steering.release("right");
      }
    }

    const kmh = Math.hypot(vehicle.state.speed, vehicle.state.lateralSpeed) * 3.6;
    for (const row of results) {
      const mid = (row.before + row.after) / 2;
      if (Number.isNaN(row.webKmhBefore) && t >= row.before - 1e-9) {
        row.webKmhBefore = Number(kmh.toFixed(2));
        row.progressM = Number(vehicle.state.progress.toFixed(2));
        row.lateralOffsetM = Number(vehicle.state.lateralOffset.toFixed(2));
        row.collisions = vehicle.state.collisionCount;
        row.n2oCharges = vehicle.state.n2oCharges;
        row.boostKind = vehicle.state.boostKind;
        row.gauge = Number(vehicle.state.gauge.toFixed(3));
      }
      if (Number.isNaN(row.webKmhMid) && t >= mid - 1e-9) {
        row.webKmhMid = Number(kmh.toFixed(2));
      }
      if (t >= row.before - 1e-9 && t <= row.after + 1e-9) {
        if (kmh < row.webKmhMin) row.webKmhMin = Number(kmh.toFixed(2));
        if (kmh > row.webKmhMax) row.webKmhMax = Number(kmh.toFixed(2));
      }
    }

    if (step < totalSteps) {
      vehicle.step(FIXED_STEP_SECONDS, {
        throttle: held.up ? 1 : 0,
        brake: held.down ? 1 : 0,
        steer: -steering.steer, // mirrors game.ts line 234
        drift: held.shift,
        boost: held.ctrl,
      });
      if (vehicle.state.collisionCount > prevColl) {
        if (firstCollisionTime === null) {
          firstCollisionTime = Number((t + FIXED_STEP_SECONDS).toFixed(3));
        }
        prevColl = vehicle.state.collisionCount;
      }
    }
  }

  return { fixture, resolved, results, firstCollisionTime };
}

test("GF3044 native village_R01 cotton6 cn-s7 exact-key replay stays within ±5 km/h pre-collision and records post-6.65s divergence", async () => {
  const { fixture, resolved, results, firstCollisionTime } = await replayNativeFixture(
    "tests/fixtures/gf3044-village-cotton6-s7.json",
  );
  expect(fixture.car).toBe("cotton6");
  expect(fixture.track).toBe("village");
  expect(fixture.channel).toBe("cn-s7");
  expect(fixture.perfectStartBoost).toBe(false);
  expect(resolved.source).toBe("channel+kart-parameters");

  // All 14 pre-collision samples (0.50 s .. 6.65 s) stay within ±5 km/h of GF3044 native HUD.
  const preCollision = results.filter((r) => r.phase !== "post-collision");
  expect(preCollision.length).toBe(14);
  let maxPreCollisionAbsErr = 0;
  for (const row of preCollision) {
    const absErr = Math.abs(row.webKmhBefore - row.nativeKmh);
    if (absErr > maxPreCollisionAbsErr) maxPreCollisionAbsErr = absErr;
    expect(absErr, `GF3044 speed error at t=${row.request}s`).toBeLessThanOrEqual(5);
    expect(row.collisions, `No collision expected before 6.65s at t=${row.request}s`).toBe(0);
  }

  // Documented post-6.65 s divergence: Native hits inside curb before 7.00 s (101 km/h, 撞击1次 / 加速0次);
  // Web has not collided yet at 7.00 s, glances the curb at ~7.586 s, and prematurely earns 1 N2O card by 6.43 s.
  const at643 = results.find((r) => r.request === 6.43)!;
  const at700 = results.find((r) => r.request === 7.0)!;
  const at800 = results.find((r) => r.request === 8.0)!;
  expect(at643.n2oCharges).toBe(1);
  expect(at700.collisions).toBe(0);
  expect(at700.webKmhBefore - at700.nativeKmh).toBeGreaterThan(30);
  expect(firstCollisionTime).not.toBeNull();
  expect(firstCollisionTime!).toBeGreaterThan(7.0);
  expect(at800.boostKind).toBe("nitro");

  console.log(
    "GF3044_NATIVE_COTTON6_REPLAY",
    JSON.stringify({
      preCollisionCount: preCollision.length,
      maxPreCollisionAbsErrKmh: Number(maxPreCollisionAbsErr.toFixed(2)),
      firstWebCollisionSeconds: firstCollisionTime,
      at624: results.find((r) => r.request === 6.24),
      at665: results.find((r) => r.request === 6.65),
      at700,
      at800,
    }),
  );
});

test("GF3044 second independent linked capture matches straight/entry and preserves pre-collision exit-recovery residuals", async () => {
  const { fixture, resolved, results, firstCollisionTime } = await replayNativeFixture(
    "tests/fixtures/gf3044-village-cotton6-s7-linked.json",
  );
  expect(fixture.car).toBe("cotton6");
  expect(fixture.track).toBe("village");
  expect(fixture.channel).toBe("cn-s7");
  expect(fixture.perfectStartBoost).toBe(false);
  expect(resolved.source).toBe("channel+kart-parameters");

  // Straight and bend-1 entry (1.0 .. 6.3 s) stay within ±5 km/h with zero collisions.
  for (const t of [1, 3, 5, 5.6, 5.85, 6.1, 6.3]) {
    const row = results.find((r) => r.request === t)!;
    expect(Math.abs(row.webKmhMid - row.nativeKmh), `linked speed at t=${t}s`).toBeLessThanOrEqual(5);
    expect(row.collisions).toBe(0);
  }

  // Preserved pre-collision handling residuals (intentionally not tuned away):
  // - 6.50 s mid-drift countersteer dip: ~169.42 vs 176 km/h (-6.58 km/h)
  // - 8.00 s post-exit recovery before any wall hit: ~153.05 vs 142 km/h (+11.05 km/h, coll=0, boost=none)
  const at650 = results.find((r) => r.request === 6.5)!;
  const at750 = results.find((r) => r.request === 7.5)!;
  const at800 = results.find((r) => r.request === 8.0)!;
  const at850 = results.find((r) => r.request === 8.5)!;
  const at900 = results.find((r) => r.request === 9.0)!;
  const at950 = results.find((r) => r.request === 9.5)!;
  const at990 = results.find((r) => r.request === 9.9)!;

  expect(at650.collisions).toBe(0);
  expect(at650.webKmhMid - at650.nativeKmh).toBeLessThan(-5);
  expect(Math.abs(at750.webKmhMid - at750.nativeKmh)).toBeLessThanOrEqual(3);
  expect(at800.collisions).toBe(0);
  expect(at800.boostKind).toBe("none");
  expect(at800.webKmhMid).toBeCloseTo(153.05, 1);
  expect(at800.webKmhMid - at800.nativeKmh).toBeGreaterThan(8);
  expect(at850.collisions).toBe(0);
  expect(at900.collisions).toBe(0);
  expect(at950.collisions).toBe(0);

  // Native hits tunnel-arch pillar before 9.90 s (14 km/h); Web clears arch (coll=0) and hits bend-2 outer wall ~11.23 s.
  expect(at990.collisions).toBe(0);
  expect(at990.webKmhMid - at990.nativeKmh).toBeGreaterThan(150);
  expect(firstCollisionTime).not.toBeNull();
  expect(firstCollisionTime!).toBeGreaterThan(11.0);

  console.log(
    "GF3044_NATIVE_COTTON6_LINKED_REPLAY",
    JSON.stringify({
      firstWebCollisionSeconds: firstCollisionTime,
      at650: { native: at650.nativeKmh, webMid: at650.webKmhMid, delta: Number((at650.webKmhMid - at650.nativeKmh).toFixed(2)) },
      at750: { native: at750.nativeKmh, webMid: at750.webKmhMid, delta: Number((at750.webKmhMid - at750.nativeKmh).toFixed(2)) },
      at800: { native: at800.nativeKmh, webMid: at800.webKmhMid, delta: Number((at800.webKmhMid - at800.nativeKmh).toFixed(2)), coll: at800.collisions, boost: at800.boostKind },
      at850: { native: at850.nativeKmh, webMid: at850.webKmhMid, delta: Number((at850.webKmhMid - at850.nativeKmh).toFixed(2)) },
      at900: { native: at900.nativeKmh, webMid: at900.webKmhMid, delta: Number((at900.webKmhMid - at900.nativeKmh).toFixed(2)) },
      at950: { native: at950.nativeKmh, webMid: at950.webKmhMid, delta: Number((at950.webKmhMid - at950.nativeKmh).toFixed(2)) },
      at990: { native: at990.nativeKmh, webMid: at990.webKmhMid, coll: at990.collisions },
    }),
  );
});

test.describe("production browser entry kart tuning integration", () => {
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

  test("normal menu loads cotton6 tuning, persists across restart, switches to cotton1/practice0, and separates channel from kart", async () => {
    test.setTimeout(120_000);
    const page = await browser!.newPage({ viewport: { width: 1280, height: 720 } });
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    try {

    await page.goto(baseUrl, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => Boolean((window as any).kartGame), null, { timeout: 30_000 });

    // 1. Normal menu entry: practice room -> village -> cotton6 -> start race.
    await page.locator('[data-menu-action="room"]').first().click();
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

    // Step 5.0 s straight acceleration on cotton6 in the live production vehicle.
    const driveStraight = async () =>
      page.evaluate(() => {
        const { game } = (window as any).__kartDebug;
        cancelAnimationFrame(game.animationFrame);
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
    await page.evaluate(() => (window as any).__kartDebug.game.restart());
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
