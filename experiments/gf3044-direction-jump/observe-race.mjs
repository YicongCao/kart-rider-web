import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const [driver, cruise, ...args] = process.argv.slice(2);
const source = await readFile(driver, "utf8");
const sha = createHash("sha256").update(source).digest("hex");
const driverRevisions = {
  "5f442e04a3bd218d8aa54b86e170e02991a6a9244c105873091b77a18ce54351": "812bf88f",
  "917893934268e7f7c308e35f6228992bfa40c9c1a68f00efa756ec42087ed65f": "34ed5b54",
};
if (!driverRevisions[sha]) {
  throw new Error(`Unexpected upstream driver digest ${sha}`);
}
if (![23, 44].includes(Number(cruise))) throw new Error("Choose cruise 23 or 44");

for (const anchor of [
  'from "playwright";',
  "  const page = await context.newPage();",
  "  const laps = [];",
  "          expectedLaps: snapshot.totalLaps ?? null,",
  "    const routeLength = await page.evaluate",
  "    if (report.reason ===",
  "    ...report,\n    cruise,",
  "          const driving = game.phase",
  "for (const cruise of [44, 23].slice(0, options.attempts))",
]) {
  if (source.split(anchor).length !== 2) throw new Error(`Expected one driver anchor ${anchor}`);
}

const instrumented = source
  .replace('from "playwright";', `from ${JSON.stringify(import.meta.resolve("playwright"))};`)
  .replace("  const page = await context.newPage();", `  const page = await context.newPage();
  let blockedMechanicsRequests = 0;
  if (process.env.GF3044_DJ_BLOCK_WASM === "1") {
    await page.route("**/*gf3044-track-mechanics*.wasm*", async (route) => {
      blockedMechanicsRequests++;
      await route.abort("failed");
    });
  }`)
  .replace("  const laps = [];", `  const laps = [];
  const directionJumps = [];
  let activeJump;`)
  .replace("          expectedLaps: snapshot.totalLaps ?? null,", `          expectedLaps: snapshot.totalLaps ?? null,
          directionJumps,
          directionJumpExecution: game.vehicle.directionJumpExecution,`)
  .replace("    const routeLength = await page.evaluate", `    if (process.env.GF3044_DJ_COMPARE_LIVE === "1") {
      await page.evaluate(async () => {
        const { getSharedGf3044TrackMechanics } = await import("/src/game/gf3044-wasm-track-mechanics.ts");
        const { advanceDirectionJumpCooldown, directionJumpVelocity, DIRECTION_JUMP_COOLDOWN } =
          await import("/src/game/gf3044-direction-jump.ts");
        const kernel = getSharedGf3044TrackMechanics()?.directionJump;
        if (!kernel) throw new Error("Expected active DJ WASM for live comparison");
        const results = { assignments: 0, cooldownSteps: 0, values: 0, firstMismatch: null };
        const compare = (field, actual, expected) => {
          results.values++;
          if (!Object.is(actual, expected)) results.firstMismatch ??= { field, actual, expected };
        };
        const { assign, advanceCooldown } = kernel;
        kernel.assign = (native, scaleFlag) => {
          const actual = assign(native, scaleFlag);
          const expected = directionJumpVelocity(native, scaleFlag);
          results.assignments++;
          for (const axis of ["x", "y", "z"]) compare(axis, actual.velocity[axis], expected[axis]);
          compare("assignedCooldown", actual.cooldown, DIRECTION_JUMP_COOLDOWN);
          return actual;
        };
        kernel.advanceCooldown = (remaining, dt) => {
          const actual = advanceCooldown(remaining, dt);
          results.cooldownSteps++;
          compare("nextCooldown", actual, advanceDirectionJumpCooldown(remaining, dt));
          return actual;
        };
        window.__djLiveComparison = results;
      });
    }
    const routeLength = await page.evaluate`)
  .replace("    if (report.reason ===", `    if (process.env.GF3044_DJ_COMPARE_LIVE === "1") {
      report.directionJumpLiveComparison = await page.evaluate(() => window.__djLiveComparison);
    }
    if (report.reason ===`)
  .replace("    ...report,\n    cruise,", `    ...report,
    blockedMechanicsRequests,
    upstreamDriverRevision: ${JSON.stringify(driverRevisions[sha])},
    upstreamDriverSha256: ${JSON.stringify(sha)},
    cruise,`)
  .replace("          const driving = game.phase", `          const launch = state.directionJump?.last;
          if (launch && activeJump?.time !== launch.time) {
            activeJump = { ...launch, cooldown: state.directionJump.cooldown,
              execution: game.vehicle.directionJumpExecution, samples: [], s: sample.s };
            directionJumps.push(activeJump);
            evidence({ kind: "direction-jump", phase: "launch", ...activeJump, frame: frameNumber });
          }
          if (activeJump && !activeJump.landing) {
            const sampleRow = { time, s: sample.s, x, y, z, grounded, speed, cooldown: state.directionJump?.cooldown };
            if (grounded) {
              activeJump.landing = sampleRow;
              evidence({ kind: "direction-jump", phase: "landing", ...sampleRow, frame: frameNumber });
            } else if (activeJump.samples.length < 60 &&
                time - (activeJump.samples.at(-1)?.time ?? -Infinity) >= 0.08) {
              activeJump.samples.push(sampleRow);
            }
          }

          const driving = game.phase`)
  .replace("for (const cruise of [44, 23].slice(0, options.attempts))", `for (const cruise of [${Number(cruise)}])`);

const temp = await mkdtemp(join(tmpdir(), "gf3044-direction-jump-"));
try {
  const script = join(temp, "driver.mjs");
  await writeFile(script, instrumented);
  process.argv = [process.argv[0], script, ...args];
  await import(pathToFileURL(script));
} finally {
  await rm(temp, { recursive: true, force: true });
}
