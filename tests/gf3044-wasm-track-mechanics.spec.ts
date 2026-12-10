/*
 * GF3044 boosterZone / boosterJumpZone / rail checks.
 *
 * Covered:
 *  1. the committed WASM rebuilds, matches the flat ABI and the adapter is
 *     Node-safe;
 *  2. the 18 native-constant cases and the read-only manifest are current;
 *  3. published mechanics.json sidecars hit only their authored source ranges;
 *  4. `gf3044WasmTrackMechanics` off is byte-for-byte identical to the old
 *     vehicle, while on scales movement (not persistent velocity) and keeps
 *     trigger events.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "playwright/test";
import { MeshBasicMaterial, type Mesh } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import {
  STATE_SIZE,
} from "../experiments/gf3044-track-mechanics/layout.mjs";
import {
  GF3044_MECH_EVENT_BOOST_ZONE,
  GF3044_MECH_EVENT_JUMP_ZONE,
  GF3044_MECH_EVENT_RAIL,
  GF3044_MECH_STATUS_BCHARGE_MAPPING_UNVERIFIED,
  setSharedGf3044TrackMechanics,
  type Gf3044TrackMechanicsModule,
} from "../src/game/gf3044-wasm-track-mechanics";
import {
  DEFAULT_TUNING,
  FIXED_STEP_SECONDS,
  KartVehicle,
  type VehicleTuning,
} from "../src/game/vehicle";
import {
  TrackMechanicsSurface,
  type TrackMechanicData,
  type TrackMechanicRange,
} from "../src/game/track-mechanics-surface";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
const mechanicsDir = join(repo, "experiments", "gf3044-track-mechanics");
const adapterPath = join(repo, "src", "game", "gf3044-wasm-track-mechanics.ts");

function build(): void {
  execFileSync("node", [join(repo, "wasm-src", "build-track-mechanics.mjs")], {
    stdio: "inherit",
  });
}

function instantiate(): Gf3044TrackMechanicsModule & {
  stateSize: () => number;
} {
  build();
  const module = new WebAssembly.Module(
    readFileSync(join(mechanicsDir, "gf3044-track-mechanics.wasm")),
  );
  const instance = new WebAssembly.Instance(module);
  return {
    memory: new DataView(
      (instance.exports.memory as WebAssembly.Memory).buffer,
    ),
    run: instance.exports.gf3044TrackMechanicsStep as (ptr: number) => number,
    stateSize: instance.exports.gf3044TrackMechanicsStateSize as () => number,
  };
}

function tuning(overrides: Partial<VehicleTuning> = {}): VehicleTuning {
  return { ...DEFAULT_TUNING, ...overrides };
}

const contactNone = { boost: false, rail: false, jump: false };
const contactRail = { boost: false, rail: true, jump: false };

async function loadMechanics(track: string): Promise<{
  gltf: Awaited<ReturnType<GLTFLoader["parseAsync"]>>;
  data: TrackMechanicData;
  surface: TrackMechanicsSurface;
  centroid: (range: TrackMechanicRange) => { x: number; y: number; z: number };
}> {
  const folder = join(repo, "public", "assets", "tracks", track);
  const data = JSON.parse(
    readFileSync(join(folder, "mechanics.json"), "utf8"),
  ) as TrackMechanicData;
  const scene = readFileSync(join(folder, "track.gltf"), "utf8");
  const binary = readFileSync(join(folder, "track.bin"));
  const loader = new GLTFLoader().register((parser) => ({
    name: "localTrackMechanicsGeometry",
    loadBufferView: async (index) => {
      const view = parser.json.bufferViews[index];
      const start = view.byteOffset ?? 0;
      return Uint8Array.from(
        binary.subarray(start, start + view.byteLength),
      ).buffer;
    },
    loadMaterial: async (index) =>
      new MeshBasicMaterial({ name: parser.json.materials[index].name }),
  })) as GLTFLoader & {
    parseAsync: (json: string, path: string) => ReturnType<GLTFLoader["parseAsync"]>;
  };
  const gltf = await loader.parseAsync(scene, "");
  const surface = new TrackMechanicsSurface(gltf, data);
  const centroid = (range: TrackMechanicRange) => {
    let target: Mesh | null = null;
    gltf.scene.traverse((object) => {
      if (target || !("isMesh" in object) || !(object as Mesh).isMesh) return;
      if (gltf.parser.associations.get(object)?.meshes === range.mesh) {
        target = object as Mesh;
      }
    });
    if (!target) throw new Error(`mesh ${range.mesh} not found`);
    const mesh = target;
    mesh.updateMatrixWorld(true);
    const positions = mesh.geometry.getAttribute("position");
    const indices = mesh.geometry.index;
    const sums = [0, 0, 0];
    const first = range.first;
    for (let offset = 0; offset < 3; offset += 1) {
      const index = indices ? indices.getX(first + offset) : first + offset;
      const x = positions.getX(index);
      const y = positions.getY(index);
      const z = positions.getZ(index);
      const e = mesh.matrixWorld.elements;
      sums[0] += e[0] * x + e[4] * y + e[8] * z + e[12];
      sums[1] += e[1] * x + e[5] * y + e[9] * z + e[13];
      sums[2] += e[2] * x + e[6] * y + e[10] * z + e[14];
    }
    return { x: sums[0] / 3, y: sums[1] / 3, z: sums[2] / 3 };
  };
  return { gltf, data, surface, centroid };
}

test.afterEach(() => {
  setSharedGf3044TrackMechanics(null);
});

test("mechanics WASM builds dependency-free and matches the ABI", () => {
  const source = readFileSync(adapterPath, "utf8");
  expect(source).not.toContain("?url");
  expect(source).not.toContain("fetch(");
  const kernel = instantiate();
  expect(kernel.stateSize()).toBe(STATE_SIZE);
});

test("native constant table and manifest are reproducible", () => {
  execFileSync("node", [join(mechanicsDir, "run.mjs"), "--skip-build"], {
    stdio: "inherit",
  });
  const summary = JSON.parse(readFileSync(
    join(mechanicsDir, "compare-summary.json"),
    "utf8",
  ));
  expect(summary.cases).toBe(18);
  expect(summary.mismatches).toBe(0);
  expect(summary.statusBits).toBe(0x7);
  execFileSync(
    "node",
    [join(mechanicsDir, "write-manifest.mjs"), "--check"],
    { stdio: "inherit" },
  );
});

test("published sidecars hit only reviewed rail and bcharge ranges", async () => {
  const nemo = await loadMechanics("nemo_I03");
  expect(nemo.data.ranges).toHaveLength(2);
  expect(nemo.data.ranges.every((row) => row.kind === "rail")).toBe(true);
  const railPoint = nemo.centroid(nemo.data.ranges[0]);
  const railContact = nemo.surface.query(
    railPoint.x, railPoint.y, railPoint.z, 0,
  );
  expect(railContact.rail).toBe(true);
  expect(railContact.boost).toBe(false);
  expect(railContact.jump).toBe(false);

  const village = await loadMechanics("village_R14");
  expect(village.data.ranges).toHaveLength(3);
  expect(village.data.ranges.every((row) =>
    row.kind === "boost" && row.value === "bcharge")).toBe(true);
  const boostPoint = village.centroid(village.data.ranges[0]);
  const boostContact = village.surface.query(
    boostPoint.x, boostPoint.y, boostPoint.z, 0,
  );
  expect(boostContact.boost).toBe(true);
  expect(boostContact.rail).toBe(false);
  expect(boostContact.jump).toBe(false);

  const jump = JSON.parse(readFileSync(
    join(repo, "tests", "fixtures", "gf3044-jump-village_L03_03.json"),
    "utf8",
  ));
  expect(jump.strokeAttributes).toBeNull();
  expect(jump.strokeAttributeStatus).toBe("not-exported-by-web-chain");
});

test("mechanics switch off is identical; on scales distance and keeps events", () => {
  const kernel = instantiate();
  let calls = 0;
  setSharedGf3044TrackMechanics({
    memory: kernel.memory,
    run: (ptr) => {
      calls++;
      return kernel.run(ptr);
    },
  });

  const make = (
    overrides: Partial<VehicleTuning>,
    withSampler: boolean,
    contact = contactRail,
  ) => new KartVehicle({
    position: { x: 0, y: 0, z: 0 },
    yaw: 0,
    speed: 20,
    tuning: tuning(overrides),
    trackMechanicsAt: withSampler ? () => contact : null,
  });

  calls = 0;
  const baseline = make({}, false);
  const off = make({ gf3044WasmTrackMechanics: false }, true);
  baseline.step(FIXED_STEP_SECONDS, {});
  off.step(FIXED_STEP_SECONDS, {});
  expect(calls).toBe(0);
  expect(JSON.stringify(off.state)).toBe(JSON.stringify(baseline.state));

  calls = 0;
  let railContact: typeof contactNone = contactRail;
  const on = new KartVehicle({
    position: { x: 0, y: 0, z: 0 },
    yaw: 0,
    speed: 20,
    tuning: tuning({ gf3044WasmTrackMechanics: true }),
    trackMechanicsAt: () => railContact,
  });
  on.step(FIXED_STEP_SECONDS, {});
  expect(calls).toBe(1);
  expect(on.state.speed).toBeCloseTo(off.state.speed, 12);
  expect(on.state.z).toBeCloseTo(off.state.z * 2, 10);
  expect(on.state.trackMechanicMultiplier).toBe(2);
  expect(on.state.trackMechanicEvent).toBe(GF3044_MECH_EVENT_RAIL);
  expect(on.state.trackMechanicTriggerCount).toBe(1);

  railContact = contactNone;
  on.step(FIXED_STEP_SECONDS, {});
  expect(on.state.trackMechanicMultiplier).toBe(1);
  expect(on.state.trackMechanicTriggerCount).toBe(1);
});

test("bcharge and jump contacts map into the experimental state machine", () => {
  const kernel = instantiate();
  setSharedGf3044TrackMechanics(kernel);
  const run = (contact: typeof contactNone) => {
    const vehicle = new KartVehicle({
      position: { x: 0, y: 0, z: 0 },
      yaw: 0,
      speed: 10,
      tuning: tuning({ gf3044WasmTrackMechanics: true }),
      trackMechanicsAt: () => contact,
    });
    vehicle.step(FIXED_STEP_SECONDS, {});
    return vehicle.state;
  };

  const boost = run({ boost: true, rail: false, jump: false });
  expect(boost.trackMechanicEvent).toBe(GF3044_MECH_EVENT_BOOST_ZONE);
  expect(boost.trackMechanicMultiplier).toBe(1.5);
  expect(boost.trackMechanicStatus & GF3044_MECH_STATUS_BCHARGE_MAPPING_UNVERIFIED)
    .toBe(GF3044_MECH_STATUS_BCHARGE_MAPPING_UNVERIFIED);

  const jump = run({ boost: false, rail: false, jump: true });
  expect(jump.trackMechanicEvent).toBe(GF3044_MECH_EVENT_JUMP_ZONE);
  expect(jump.trackMechanicMultiplier).toBe(1.5);
  expect(jump.trackMechanicStatus & GF3044_MECH_STATUS_BCHARGE_MAPPING_UNVERIFIED)
    .toBe(0);
});

test("real rail range triggers at 2x from the authored sidecar", async () => {
  const kernel = instantiate();
  setSharedGf3044TrackMechanics(kernel);
  const nemo = await loadMechanics("nemo_I03");
  const point = nemo.centroid(nemo.data.ranges[0]);
  const vehicle = new KartVehicle({
    position: point,
    yaw: 0,
    speed: 20,
    tuning: tuning({ gf3044WasmTrackMechanics: true }),
    trackMechanicsAt: (x, y, z) => nemo.surface.query(x, y, z, 0),
  });
  vehicle.step(FIXED_STEP_SECONDS, {});
  expect(vehicle.state.trackMechanicEvent).toBe(GF3044_MECH_EVENT_RAIL);
  expect(vehicle.state.trackMechanicMultiplier).toBe(2);
});
