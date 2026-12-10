import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

async function installWheelTrace() {
  const { ORIGINAL_REST_COMPRESSION } = await import("/src/game/contact-force.ts");
  const { game, world } = window.__kartDebug;
  const vehicle = game.vehicle;
  const collision = world.collision;
  const probe = world.directionJumpAt;
  const trace = { samples: [], launches: [], resets: [] };
  const original = {
    substep: vehicle.substep,
    computeSupport: vehicle.computeSupport,
    probeGround: vehicle.probeGround,
    resetPose: vehicle.resetPose,
  };
  if (!Object.values(original).every(method => typeof method === "function")) {
    throw new Error("Expected the integrated KartVehicle support path");
  }
  const point = () => ({
    time: vehicle.elapsedSeconds, s: vehicle.routeProgress, routeY: vehicle.routeSample?.y,
    x: vehicle.x, y: vehicle.y, z: vehicle.z, grounded: vehicle.suspension.grounded,
    vx: vehicle.velocityX, vy: vehicle.verticalSpeed, vz: vehicle.velocityZ,
  });
  let latest;
  let capture;
  let resetting;
  let sampledAt = -Infinity;
  let wheelCalls;
  let keys;
  const region = JSON.parse(window.sessionStorage.getItem("wheelTraceSpans"));
  const inRegion = s => region.some(([start, end]) => start <= s && s <= end);
  vehicle.probeGround = function (x, z, referenceY, ceiling) {
    const groundY = original.probeGround.call(this, x, z, referenceY, ceiling);
    if (wheelCalls) wheelCalls.push({ x, z, referenceY, ceiling, groundY });
    return groundY;
  };
  vehicle.computeSupport = function (axes, normal, ...rest) {
    wheelCalls = [];
    const before = point();
    const output = original.computeSupport.call(this, axes, normal, ...rest);
    const wheels = wheelCalls;
    wheelCalls = null;
    if (capture || output.jump || resetting) {
      const upDotNormal = axes.up.x * normal.x + axes.up.y * normal.y + axes.up.z * normal.z;
      for (const wheel of wheels) {
        const { x, z, groundY, referenceY, ceiling } = wheel;
        wheel.active = groundY !== null && upDotNormal > 0 &&
          (groundY - referenceY) * normal.y / upDotNormal >= -ORIGINAL_REST_COMPRESSION;
        wheel.surfaceInReach = groundY === null ? null : probe?.(x, groundY, z, ceiling) ?? null;
        wheel.authoredDjAtXZ = probe?.(x, -Infinity, z, Infinity) ?? null;
        wheel.routeLayerY = collision.groundHeight(x, before.routeY ?? referenceY, z);
      }
      latest = { before, keys, wheels, contact: output.jump };
    }
    return output;
  };
  vehicle.substep = function (input, ...rest) {
    const beforeJump = this.lastDirectionJump;
    capture = this.elapsedSeconds - sampledAt >= 0.04;
    keys = input;
    original.substep.call(this, input, ...rest);
    const after = point();
    if (capture) {
      sampledAt = after.time;
      if (inRegion(after.s)) trace.samples.push({ ...latest, after });
    }
    if (this.lastDirectionJump && beforeJump !== this.lastDirectionJump) {
      trace.launches.push({ ...latest, after, event: this.lastDirectionJump, execution: this.directionJumpExecution });
    }
    if (resetting && latest) {
      resetting.firstSupportAfter = { ...latest, after };
      resetting = null;
    }
  };
  vehicle.resetPose = function (...args) {
    const before = point();
    original.resetPose.apply(this, args);
    resetting = { before, lastSample: latest, after: point() };
    trace.resets.push(resetting);
  };
  window.__wheelPathTrace = trace;
}

const [observer, ...args] = process.argv.slice(2);
const source = await readFile(observer, "utf8");
const digest = createHash("sha256").update(source).digest("hex");
if (digest !== "e09c29f291fe9777413d89b3857d2fcaa5ca4120a6abfe9dcf669cf88cc32c15") {
  throw new Error(`Unexpected direction jump observer digest ${digest}`);
}
const spans = JSON.parse(process.env.GF3044_WHEEL_SPANS ?? "[]");
if (!Array.isArray(spans) || !spans.every(range =>
  Array.isArray(range) && range.length === 2 && range.every(Number.isFinite) && range[0] <= range[1]
)) {
  throw new Error("GF3044_WHEEL_SPANS must be an array of metre ranges");
}
const beforeRoute = "    const routeLength = await page.evaluate`)";
const execution = "          directionJumpExecution: game.vehicle.directionJumpExecution,";
for (const anchor of [beforeRoute, execution]) {
  if (source.split(anchor).length !== 2) throw new Error(`Expected one observer anchor ${anchor}`);
}
const injected = installWheelTrace.toString().replaceAll("`", "\\`").replaceAll("${", "\\${");
const instrumented = source
  .replace('"34ed5b54",', '"34ed5b54",\n  "a4021ac71caadfc9f26a411491cf4f199bb9c9ddb0f4aa29798bd07e6362e57f": "a364ac4a",')
  .replace('import.meta.resolve("playwright")', JSON.stringify(import.meta.resolve("playwright")))
  .replace(beforeRoute, `    await page.evaluate(() => sessionStorage.setItem("wheelTraceSpans", ${JSON.stringify(JSON.stringify(spans))}));
    await page.evaluate(${injected});
${beforeRoute}`)
  .replace(execution, `${execution}\n          wheelPathTrace: window.__wheelPathTrace,`);
const temp = await mkdtemp(join(tmpdir(), "gf3044-wheel-observer-"));
try {
  const script = join(temp, "observe.mjs");
  await writeFile(script, instrumented);
  process.argv = [process.argv[0], script, ...args];
  await import(script);
} finally {
  await rm(temp, { recursive: true, force: true });
}
