#!/usr/bin/env node
/*
 * Write the read-only track-mechanics evidence manifest from the checked-in
 * source fixtures. This does not synthesize a stroke or road range: a missing
 * attribute is serialized as null plus an explicit status.
 *
 * Usage: node experiments/gf3044-track-mechanics/write-manifest.mjs [--check]
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "..", "..");
const fixture = (name) => JSON.parse(readFileSync(
  join(repo, "tests", "fixtures", name), "utf8"));

const railsVillage = fixture("gf3044-rail-village_I15.json");
const railsNemo = fixture("gf3044-rail-nemo_I03.json");
const boostVillage = fixture("gf3044-boost-village_R14.json");
const jumpVillage = fixture("gf3044-jump-village_L03_03.json");

const sourceRange = (row) => ({
  mesh: row.mesh,
  firstIndex: row.firstIndex,
  indexCount: row.indexCount,
  source: row.path.join("/"),
  attributes: row.attributes,
});

const manifest = {
  schema: 1,
  generatedBy: "experiments/gf3044-track-mechanics/write-manifest.mjs",
  evidence: "static source ranges + complete track.1s parses",
  runtimeDataStatus: {
    routeJson:
      "route.json carries only points/length/halfWidth; no surface, objectType, stroke or rail attributes",
    publicAssets:
      "not published by this manifest; it is a read-only export/evidence record",
  },
  tracks: {
    village_I15: {
      sourceSha256: railsVillage.sourceSha256,
      rail: {
        sourceRanges: railsVillage.railRanges.map(sourceRange),
        values: railsVillage.railRanges.map((row) =>
          row.attributes.find((attr) => attr.name === "rail")?.value ?? null),
      },
      boost: null,
      jump: null,
    },
    village_R14: {
      sourceSha256: boostVillage.sourceSha256,
      rail: null,
      boost: {
        sourceRanges: boostVillage.ranges.map(sourceRange),
        values: boostVillage.ranges.map((row) =>
          row.attributes.find((attr) => attr.name === "surface")?.value ?? null),
      },
      jump: null,
    },
    nemo_I03: {
      sourceSha256: railsNemo.sourceSha256,
      rail: {
        sourceRanges: railsNemo.railRanges.map(sourceRange),
        roads: railsNemo.railRoads.map((road) => ({
          name: road.name,
          surface: road.surface,
          cyclic: road.cyclic,
          positions: road.positions,
          gates: road.gates,
          frames: road.frames,
        })),
        values: railsNemo.railRanges.map((row) =>
          row.attributes.find((attr) => attr.name === "rail")?.value ?? null),
      },
      boost: null,
      jump: null,
    },
    village_L03_03: {
      archive: jumpVillage.archive,
      archiveSha256: jumpVillage.archiveSha256,
      track1sSha256: jumpVillage.track1sSha256,
      trackId1sSha256: jumpVillage.trackId1sSha256,
      rail: null,
      boost: null,
      jump: {
        strokeAttributes: jumpVillage.strokeAttributes,
        status: jumpVillage.strokeAttributeStatus,
        sourceScan: jumpVillage.sourceScan,
      },
    },
  },
  unresolved: [
    {
      field: "village_L03_03 stroke J",
      status: "not-present-in-archived-track.1s",
      required:
        "course-stage stroke resource or P3-A live trace containing the jump trigger state/timer/velocity",
    },
    {
      field: "bcharge to native stroke B",
      status: "attribute-name evidence only",
      required:
        "native 0x537680/0x51FA20 trace on the same boost zone before applying the B state transition",
    },
    {
      field: "player kart J/B/D/rail state machine",
      status: "GoBasicAiKart 0x952040 verified; GoPlayKart equivalent unverified",
      required: "P3-A player-kart trace for the same trigger",
    },
    {
      field: "rail minVelocity/maxVelocity/accelFactor/resistFactor/gravityFactor",
      status: "names present; per-field consumers unresolved",
      required: "trace or dynamic proof of each field",
    },
  ],
};

const target = join(repo, "docs", "track-export", "mechanics-manifest.json");
const text = `${JSON.stringify(manifest, null, 2)}\n`;
if (process.argv.includes("--check")) {
  if (readFileSync(target, "utf8") !== text) {
    throw new Error("mechanics-manifest.json is stale");
  }
  console.log("mechanics manifest is current");
} else {
  writeFileSync(target, text);
  console.log(`wrote ${target}`);
}
