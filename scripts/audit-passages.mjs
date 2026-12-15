import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { build } from "esbuild";
import sirv from "sirv";
import { auditPlan } from "./support/passage-drive.mjs";
import { branchPlans, probeRoad, routePlans, scanRoute, unlistedPlans } from "./support/passage-geometry.mjs";
import { renderReport } from "./support/passage-report.mjs";

const { values } = parseArgs({ options: {
  out: { type: "string" }, ids: { type: "string" }, jobs: { type: "string", default: "3" },
  races: { type: "string" }, meta: { type: "string", multiple: true }, "local-only": { type: "boolean" },
  help: { type: "boolean" },
} });
if (values.help) {
  console.log("npm run audit:passability -- [--out=DIR] [--ids=village,ice] [--jobs=3] [--meta=SCENES] [--races=DIR | --local-only]");
  process.exit(0);
}
const json = path => JSON.parse(readFileSync(path, "utf8"));
const digest = path => createHash("sha256").update(readFileSync(path)).digest("hex");
const catalog = json("public/assets/tracks.json");
const manifest = json("docs/track-export/manifest.json").tracks;
const playable = new Set(catalog.map(track => track.id));
const ids = values.ids?.split(",") ?? [...playable, ...Object.keys(manifest).filter(id => !playable.has(id))];
assert(ids.length && new Set(ids).size === ids.length && ids.every(id => playable.has(id) || Object.hasOwn(manifest, id)),
  "Unknown, duplicate or empty track id");
assert(!values.races || !values["local-only"], "Choose either --races or --local-only");
assert(/^[1-6]$/.test(values.jobs), "Use 1–6 jobs");
const tracks = catalog.filter(track => ids.includes(track.id));
const visual = ids.filter(id => !playable.has(id)).map(id => ({
  id, name: manifest[id].name, reason: manifest[id].reason ?? manifest[id].route?.explanation ?? manifest[id].status,
}));
const out = values.out ? resolve(values.out) : mkdtempSync(join(tmpdir(), "track-passability-"));
const revision = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const common = execFileSync("git", ["rev-parse", "--git-common-dir"], { encoding: "utf8" }).trim();
const metaRoots = values.meta ?? [join(common, "../../work/gf-tracks-cache/scenes")];
const races = values.races ? resolve(values.races) : join(out, "races");
const write = (name, data) => writeFileSync(join(out, name), JSON.stringify(data, null, 2) + "\n");
const tally = (rows, field = "status") => {
  const counts = {};
  for (const row of rows) counts[row[field]] = (counts[row[field]] ?? 0) + 1;
  return counts;
};
mkdirSync(out, { recursive: true });
mkdirSync(join(out, "tracks"));
console.log("Passability", revision, out);

async function runBrowser() {
  execFileSync(process.execPath, ["scripts/build-time-trial.mjs"], { stdio: "inherit" });
  const server = createServer(sirv("dist-time-trial", { dev: true }));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const { address, port } = server.address();
    assert(address === "127.0.0.1" && port > 0 && ![5173, 5188, 14080].includes(port));
    const child = spawn(process.execPath, ["scripts/audit-course-finish.mjs", `--url=http://${address}:${port}/?gf3044Wasm=1`,
      "--accelerated", `--jobs=${values.jobs}`, `--out=${races}`, `--revision=${revision}`,
      `--ids=${tracks.map(track => track.id).join(",")}`], { stdio: "inherit" });
    const [code] = await once(child, "exit");
    assert([0, 1].includes(code) && existsSync(join(races, "summary.json")), "Course audit did not complete");
  } finally {
    server.close();
  }
}

function raceDetails(track, run) {
  if (!run) return { status: "unrun", attempts: [] };
  const row = json(join(races, `${track.id}.json`));
  assert(row.id === track.id && row.revision === revision &&
    row.driverSha256 === run.driverSha256 && run.ids.includes(track.id));
  const requiredLaps = practiceLapRule(track.id).laps;
  const attempts = row.attempts.map((attempt, index) => {
    const { reason, cruise, laps, expectedLaps, collisions, errors, finishDisplayed, returnedToRoom } = attempt;
    const reset = attempt.resets?.[0];
    const last = attempt.finishExtra?.lastPoint ?? attempt.trace?.at(-1);
    const first = [
      attempt.firstCollision,
      attempt.anomalies?.[0]?.samples?.[0],
      reset?.from && { ...reset.from, frame: reset.frame },
    ].filter(Boolean).sort((a, b) => a.frame - b.frame)[0];
    const location = first ?? last;
    const point = location && { s: location.s, xyz: [location.x, location.y, location.z] };
    const fullRace = expectedLaps === requiredLaps && laps?.length === requiredLaps &&
      laps.every((item, index) => item.lap === index + 1 && Number.isFinite(item.time) &&
        item.time > (laps[index - 1]?.time ?? 0));
    const completed = reason === "finish" && fullRace && finishDisplayed && returnedToRoom &&
      Number.isFinite(attempt.time) && attempt.time > 0 && !errors.length;
    const executed = attempt.wasm && {
      lateral: attempt.wasm.lateral.executedByMode.reduce((sum, count) => sum + count, 0),
      drivetrain: attempt.wasm.drivetrain.executed, gauge: attempt.wasm.gauge.executed,
    };
    const travel = attempt.travel ?? [];
    if (travel.length) {
      assert(attempt.track === track.id && attempt.kart === "cotton1" && attempt.channel === "cn-s7"
        && attempt.frameMs === 20 && travel.every(point => point.length === 8 && point.every(Number.isFinite)));
    }
    let outcome = reason;
    if (reason === "finish" && !fullRace) outcome = "missing-laps";
    else if (reason === "finish" && !finishDisplayed) outcome = "missing-results";
    else if (reason === "finish" && !returnedToRoom) outcome = "missing-room";
    return { index, cruise, reason: outcome, completed: Boolean(completed), laps: laps?.length ?? 0, expectedLaps,
      collisions, resets: attempt.evidence.resetCount, anomalies: attempt.evidence.anomalyCount,
      point: !completed || first ? point : undefined, executed, errors: [...new Set(errors)], travel };
  });
  const result = attempts.find(attempt => attempt.completed) ??
    attempts.find(attempt => attempt.errors.length) ??
    attempts.find(attempt => attempt.reason === "reset-loop") ?? attempts.at(-1);
  const status = result.errors.length ? "error" : !result.completed ? result.reason
    : result.index > 0 ? "finish-retry"
    : result.resets || result.collisions || result.anomalies ? "finish-observed" : "finish-clean";
  return { status, selected: result.index, attempts };
}

function asTsv(name, rows, fields) {
  const cell = value => String(value ?? "").replace(/[\r\n\t]/g, " ");
  writeFileSync(join(out, name), [fields.join("\t"), ...rows.map(row =>
    fields.map(field => cell(row[field])).join("\t"))].join("\n") + "\n");
}

const audit = spawnSync(process.execPath, ["scripts/audit-tracks.mjs"], { encoding: "utf8" });
writeFileSync(join(out, "assets.log"), audit.stdout + audit.stderr);
assert.equal(audit.status, 0, "Asset audit failed, see assets.log");
if (!values.races && !values["local-only"] && tracks.length) await runBrowser();
const run = !values["local-only"] && tracks.length ? json(join(races, "summary.json")) : null;
if (run) {
  assert(run.accelerated && run.driverSha256 === digest("scripts/audit-course-finish.mjs") &&
    run.revision === revision && new URL(run.url).search === "?gf3044Wasm=1", "Mismatched race evidence");
}
const bundle = join(out, "runtime.mjs");
await build({ entryPoints: ["scripts/support/passage-runtime.ts"], bundle: true, platform: "node",
  format: "esm", outfile: bundle, loader: { ".wasm": "empty" } });
const { loadScene, practiceLapRule } = await import(pathToFileURL(bundle));
const reports = [];
const allPassages = [];
const faults = [];
for (const track of tracks) {
  const { id, name } = track;
  const race = raceDetails(track, run);
  const scene = await loadScene(track);
  const { route, collision, tuning, wheels } = scene;
  const probe = (position, forward) => probeRoad(collision, tuning, wheels, position, forward);
  const metaFile = metaRoots.map(root => join(root, id, "track_meta.json")).find(file => existsSync(file));
  const meta = metaFile ? json(metaFile) : null;
  const scan = scanRoute(route, probe);
  const plans = [...branchPlans(route, manifest[id], meta), ...routePlans(route, scan), ...unlistedPlans(meta)];
  const attempts = race.attempts.map(attempt => attempt.errors.length ? { travel: [] } : attempt);
  const passages = plans.map((plan, index) => {
    const passage = auditPlan(scene, plan, attempts);
    if (["branch", "unlisted"].includes(passage.kind) && !plan.error) {
      const issues = plan.gates.map(gate => probe(gate.position, gate.forward));
      passage.centre = tally(issues.map(value => ({ status: typeof value === "number" ? "supported" : value })));
    }
    for (const probe of passage.probes ?? []) {
      if (probe.reason === "non-finite-state") {
        faults.push({ id, number: index + 1, kind: passage.kind, ...probe });
      }
    }
    return { number: index + 1, ...passage };
  });
  const branches = passages.filter(passage => passage.kind === "branch");
  const grade = race.status === "finish-clean" ? "A" :
    ["finish-observed", "finish-retry"].includes(race.status) ? "B" : "C";
  const row = { id, name, grade, status: race.status, selected: race.selected, samples: scan.rows.length,
    sourceCourse: Boolean(meta?.course), passages: tally(passages.filter(item => item.kind !== "unlisted")),
    branches: tally(branches), attempts: race.attempts.map(({ travel, ...detail }) => detail) };
  reports.push(row);
  allPassages.push(...passages.map(passage => ({ id, ...passage })));
  write(`tracks/${id}.json`, { ...row, length: route.length, halfWidth: route.halfWidth,
    metaSha256: meta && digest(metaFile), localStats: scene.stats(), checks: passages });
  console.log(id, row.status, JSON.stringify(row.passages), "branches", JSON.stringify(row.branches));
}
const branches = allPassages.filter(row => row.kind === "branch");
const unlisted = allPassages.filter(row => row.kind === "unlisted");
const passages = allPassages.filter(row => row.kind !== "unlisted");
const counts = { grades: tally(reports, "grade"), races: tally(reports), visual: visual.length,
  passages: tally(passages), localFaults: faults.length,
  branches: tally(branches), unlisted: tally(unlisted), kinds: tally(passages, "kind") };
write("summary.json", { revision, driver: run?.driverSha256, runtime: digest(bundle), counts, reports, visual });
asTsv("tracks.tsv", [...reports.map(row => {
  const attempt = row.attempts[row.selected];
  return { ...row, ...attempt, at: attempt?.point?.s, xyz: attempt?.point?.xyz, ...row.passages };
}), ...visual.map(row => ({ ...row, status: "assets-only" }))],
["id", "name", "grade", "status", "reason", "cruise", "laps", "expectedLaps", "collisions", "resets", "anomalies",
  "at", "xyz", "race", "local", "interior", "review", "unverified"]);
asTsv("branches.tsv", branches, ["id", "number", "fork", "choice", "object", "start", "end", "reverse",
  "implicit", "length", "handoffs", "entry", "exit", "status", "reason"]);
asTsv("unlisted.tsv", unlisted, ["id", "number", "object", "records", "entry", "exit", "status", "reason"]);
asTsv("passages.tsv", passages, ["id", "number", "kind", "from", "to", "lane", "offsets", "parents",
  "children", "entry", "exit", "status", "reason"]);
asTsv("local-faults.tsv", faults, ["id", "number", "kind", "speed", "frame", "seconds", "at", "invalid", "interiorOnly"]);
renderReport(out, races);
console.log("TOTAL", JSON.stringify(counts));
if (faults.length || reports.some(row => row.status !== "finish-clean") ||
    passages.some(row => !["race", "local"].includes(row.status))) process.exitCode = 1;
