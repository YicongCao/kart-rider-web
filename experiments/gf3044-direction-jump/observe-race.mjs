import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const [driver, cruise, ...args] = process.argv.slice(2);
const source = await readFile(driver, "utf8");
const sha = createHash("sha256").update(source).digest("hex");
if (sha !== "5f442e04a3bd218d8aa54b86e170e02991a6a9244c105873091b77a18ce54351") {
  throw new Error(`Unexpected upstream driver digest ${sha}`);
}
if (![23, 44].includes(Number(cruise))) throw new Error("Choose cruise 23 or 44");

const instrumented = source
  .replace('from "playwright";', `from ${JSON.stringify(import.meta.resolve("playwright"))};`)
  .replace("  const laps = [];", `  const laps = [];
  const directionJumps = [];
  let activeJump;`)
  .replace("          expectedLaps: snapshot.totalLaps ?? null,", `          expectedLaps: snapshot.totalLaps ?? null,
          directionJumps,`)
  .replace("          const driving = game.phase", `          const launch = state.directionJump?.last;
          if (launch && activeJump?.time !== launch.time) {
            activeJump = { ...launch, cooldown: state.directionJump.cooldown, samples: [], s: sample.s };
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
