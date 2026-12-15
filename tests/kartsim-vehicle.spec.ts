import { deepStrictEqual, strictEqual } from "node:assert";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { expect, test } from "playwright/test";
import { AL } from "@kartsim/physics";
import { createKartSimTrack } from "../src/game/kartsim-track";
import { KartSimVehicle } from "../src/game/kartsim-vehicle";
import { GF3044_SUPPORT_GEOMETRY } from "../src/game/gf3044-support-geometry";
import type { KartCatalog, KartMeta } from "../src/types";
import { loadTrack } from "../scripts/support/track";

// Load the full client modules independently, bypassing the package's generated
// binding selection. Changes to either the package or host input mapping show up here.
async function loadReference(outfile: string): Promise<typeof import("@kartsim/physics")> {
  const directory = resolve("packages/kartsim-physics");
  const { gitHead } = JSON.parse(readFileSync(resolve(directory, "package.json"), "utf8"));
  await build({
    stdin: {
      contents: `export { AL } from "./generated/driving.js";
        export { cv as vehicleVisualParameters } from "./generated/vehicle.js";
        export { DrivingAction, DrivingInputAccumulator } from "./input/driving-input";
        export { vehiclePhysicsParameters } from "./driving/physics-parameters";
        export { createBodyParamSpec } from "./physics/body-param";`,
      resolveDir: resolve(directory, ".cache", gitHead, "client/src"),
    },
    bundle: true,
    platform: "node",
    format: "esm",
    outfile,
    plugins: [{
      name: "raw-resources",
      setup(builder) {
        builder.onLoad({ filter: /\.(csv|json)$/ }, args => {
          if (args.suffix === "?raw") return { contents: readFileSync(args.path), loader: "text" };
        });
      },
    }],
  });
  return import(pathToFileURL(outfile).href);
}

test("practice vehicles match the unmodified KartSim client through input edges, contact and flight", async ({}, info) => {
  test.setTimeout(60_000);
  const reference = await loadReference(info.outputPath("upstream.mjs"));
  const catalog: KartCatalog = JSON.parse(readFileSync("public/assets/karts/index.json", "utf8"));
  const action = reference.DrivingAction;
  const events = new Map<number, readonly [number, boolean]>([
    [0, [action.Forward, true]], [130, [action.SteerLeft, true]],
    [134, [action.Drift, true]], [155, [action.Drift, false]],
    [170, [action.SteerLeft, false]], [172, [action.Forward, false]],
    [180, [action.Forward, true]], [194, [action.UseItemOrBooster, true]],
    [220, [action.SteerRight, true]], [251, [action.SteerRight, false]],
    [420, [action.Forward, false]], [425, [action.Reverse, true]], [580, [action.Reverse, false]],
  ]);
  const intervals = [15.5, 16.5, 12, 33, 2, 1, 20, 20];
  const counts = { frames: 0, slices: 0, drifting: 0, airborne: 0, collisions: 0, nitro: 0 };
  for (const [trackId, kartId, version, speed, channel] of [
    ["village", "cotton6", "国服", 7, "cn-s7"],
    ["village_I04", "cotton1", "韩服复古", 2, "kr-retro-l3"],
    ["village_I02", "shefferV1", "国服复古", 3, "cn-retro-l2"],
    ["ice", "cottonX", "国服", 4, "cn-s4"],
  ] as const) {
    const { collision, route } = await loadTrack(trackId);
    const track = createKartSimTrack(collision, trackId);
    const kart = catalog.karts.find(entry => entry.id === kartId)!;
    const meta: KartMeta = JSON.parse(readFileSync("public" + kart.metaUrl, "utf8"));
    const { p: [x, height, z], f } = route.pointAt(0);
    const y = track.groundHeight(x, height, z) ?? height;
    const yaw = Math.atan2(f[0], f[2]);
    const car = new KartSimVehicle(track, kart, meta, channel, { x, y, z }, yaw);
    expect(car.physics).toBeInstanceOf(AL);

    const attributes = Object.entries(meta.parameters!).map(([name, value]) => ({ name, value: String(value) }));
    const document = { body: { attributes } };
    const spec = reference.createBodyParamSpec(document, speed, version);
    const visual = reference.vehicleVisualParameters(document);
    const tuning = reference.vehiclePhysicsParameters(spec, visual, kart.engineGrade!);
    const dimensions = GF3044_SUPPORT_GEOMETRY[kartId];
    const original = new reference.AL(tuning, {
      rawHalfWidth: dimensions.halfWidth, rawHalfLength: dimensions.halfLength,
      scaleX: 1, scaleY: 1, rawHeight: 1,
    });
    const input = new reference.DrivingInputAccumulator();
    let now = 10_000;
    original.reset(x, y, z, yaw);
    original.settle(0.002, track);
    original.synchronizeClock(now);
    original.startRaceBooster();
    car.primeStartBoost();

    for (let frame = 0; frame < 3000; frame++) {
      const event = events.get(frame % 600);
      if (event) {
        input.dispatchOne({ action: event[0], down: event[1] }, command =>
          original.handleDrivingCommand(command, input.snapshot()));
      }
      const keys = input.snapshot();
      const milliseconds = intervals[frame % intervals.length];
      now += milliseconds;
      const clock = original.update(now, keys, track);
      original.updateModeInventory();
      original.consumeCollisionAudioStrength();
      car.step(milliseconds / 1000, {
        throttle: keys.forward, brake: keys.reverse, steer: keys.steer,
        drift: keys.rawDriftHeld, boost: event?.[0] === action.UseItemOrBooster,
      });
      const label = `${trackId} ${kartId} frame ${frame}`;
      deepStrictEqual(car.physics.body, original.body, label);
      deepStrictEqual(car.physics.state, original.state, label);
      deepStrictEqual(car.physics.wheels, original.wheels, label);
      deepStrictEqual(car.physics.timeAttackResultCounts(), original.timeAttackResultCounts(), label);
      strictEqual(car.state.time, (Math.trunc(now) - 10_000) / 1000, label);
      counts.frames++;
      counts.slices += clock.slicesMs.length;
      counts.drifting += Number(original.state.drifting);
      counts.airborne += Number(!original.wheels.grounded);
    }
    counts.collisions += original.timeAttackResultCounts().crashCount;
    counts.nitro += original.timeAttackResultCounts().boosterCount;
  }
  console.log("KartSim parity", counts);
  for (const value of Object.values(counts)) expect(value).toBeGreaterThan(0);
});
