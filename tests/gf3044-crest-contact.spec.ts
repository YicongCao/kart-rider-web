import { expect, test } from "playwright/test";
import { KartSuspension } from "../src/game/suspension";
import { FIXED_STEP_SECONDS } from "../src/game/vehicle";
import { loadTrack } from "./support/drift-course";

const dt = FIXED_STEP_SECONDS;

test("Jurassic R03 reacquires the upper face without launching from the support height step", async () => {
  const { collision } = await loadTrack("jurassic_R03");
  const probe = (x: number, z: number, y: number, ceiling: number) =>
    collision.groundHeight(x, y, z, ceiling);
  const suspension = new KartSuspension();
  let y = 54.20000076293921;
  suspension.reset(y);

  const contactSteps = [
    { x: 295.92422939389957, z: -1166.4529153555306, yaw: -2.30095783607561, forward: 28.371756046620018, lateral: -7.856077654980219 },
    { x: 295.92005040364853, z: -1166.5380443955366, yaw: -2.3008938114246797, forward: 28.362124476027965, lateral: -7.847791116595172 },
    { x: 295.9158308385333, z: -1166.6230791629437, yaw: -2.3008311409882896, forward: 27.99788274271896, lateral: -6.957130081567392 },
    { x: 295.91159444794204, z: -1166.7080581586897, yaw: -2.3007698004609995, forward: 27.934762196743776, lateral: -6.822484217439317 },
  ];
  const centerHits = [];
  const heights = [];
  for (const { x, z, yaw, forward, lateral } of contactSteps) {
    centerHits.push(probe(x, z, y, y + 0.65));
    y = suspension.step(x, y, z, yaw, forward, lateral, probe, dt);
    heights.push(y);
    expect(suspension.grounded).toBe(true);
    expect(Math.abs(suspension.verticalSpeed)).toBeLessThan(10);
  }
  expect(centerHits[0]).toBeCloseTo(54.20, 2);
  expect(centerHits[1]).toBeNull();
  expect(heights[1]).toBeCloseTo(54.54224, 4);
  expect(centerHits[2]).toBeCloseTo(54.89178, 4);
  expect(centerHits[3]).toBeCloseTo(54.90856, 4);
});

test("consecutive centre hits on separate terraces do not supply crest momentum", () => {
  const suspension = new KartSuspension();
  suspension.reset(0);
  let y = 0;
  for (let step = 0; step < 60; step++) {
    const deckHeight = step < 10 ? 0 : 0.35;
    y = suspension.step(0, y, step * dt * 30, 0, 30, 0, () => deckHeight, dt);
    expect(suspension.grounded).toBe(true);
    expect(suspension.verticalSpeed).toBeCloseTo(0, 8);
  }
  expect(y).toBe(0.35);
});

test("a continuous steep approach gives a physical crest launch and downhill touchdown", () => {
  const suspension = new KartSuspension();
  const speed = 20;
  const approachSlope = 0.55;
  const probe = (_x: number, z: number) => z <= 0 ? z * approachSlope : -0.12 * z;
  let y = probe(0, -6);
  suspension.reset(y);

  let launch: { z: number; speed: number } | null = null;
  let landing: { z: number; speed: number } | null = null;
  for (let step = 0; step < 600; step++) {
    const z = -6 + speed * dt * step;
    const wasGrounded = suspension.grounded;
    const priorVerticalSpeed = suspension.verticalSpeed;
    y = suspension.step(0, y, z, 0, speed, 0, probe, dt);
    if (wasGrounded && !suspension.grounded && launch === null) {
      launch = { z, speed: suspension.verticalSpeed };
    } else if (!wasGrounded && suspension.grounded) {
      landing = { z, speed: priorVerticalSpeed };
      break;
    }
  }

  expect(launch).not.toBeNull();
  expect(launch!.z).toBeGreaterThan(0);
  expect(launch!.z).toBeLessThan(0.7);
  expect(launch!.speed).toBeGreaterThan(7);
  expect(launch!.speed).toBeLessThan(approachSlope * speed);
  expect(landing).not.toBeNull();
  expect(landing!.z).toBeGreaterThan(launch!.z + 4);
  expect(landing!.speed).toBeLessThan(0);
  expect(y).toBeCloseTo(probe(0, landing!.z), 4);
});
