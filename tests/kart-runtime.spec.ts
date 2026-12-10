import { existsSync, readFileSync } from "node:fs";
import { chromium, type Browser, type Page } from "playwright";
import { expect, test } from "playwright/test";
import {
  AdditiveBlending,
  AnimationClip,
  Group,
  Mesh,
  MeshBasicMaterial,
  BoxGeometry,
  Object3D,
  Scene,
  VectorKeyframeTrack,
} from "three";
import { createServer } from "vite";
import { resolveKartBoosterProfile } from "../src/game/exhaust";
import { combineLegacyFirePorts, discoverLegacyFirePorts } from "../src/game/kart-view";
import { KartAnimator } from "../src/game/kart-animator";
import {
  deriveKartAnimationsUrl,
  getSelectableKarts,
  loadKartCatalog,
  parseKartCatalog,
} from "../src/game/kart-catalog";
import type {
  KartAnimationsData,
  KartCatalogEntry,
  KartCatalog,
  KartMeta,
} from "../src/types";

function chromeExecutable() {
  return [
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ].find((path): path is string => !!path && existsSync(path));
}

function buildSyntheticTransformRig() {
  const root = new Group();
  root.name = "zup_root";
  const rekart = new Group();
  rekart.name = "ReKart";
  root.add(rekart);

  const mod1a1 = new Mesh(new BoxGeometry(0.4, 0.4, 0.4), new MeshBasicMaterial());
  mod1a1.name = "mod1a1";
  const mod1b1 = new Mesh(new BoxGeometry(0.4, 0.4, 0.4), new MeshBasicMaterial());
  mod1b1.name = "mod1b1";
  const mod1d1 = new Group();
  mod1d1.name = "mod1d1";
  rekart.add(mod1a1, mod1b1, mod1d1);

  const clips = [
    new AnimationClip("f00", 0, [
      new VectorKeyframeTrack("mod1b1.position", [0], [0, 0, 0]),
    ]),
    new AnimationClip("f01", 0.2, [
      new VectorKeyframeTrack("mod1b1.position", [0, 0.2], [0, 0, 0, 0, 0, 0.6]),
    ]),
    new AnimationClip("f02", 0.1, [
      new VectorKeyframeTrack("mod1b1.position", [0, 0.1], [0, 0, 0.6, 0, 0, 0.65]),
    ]),
    new AnimationClip("f03", 0.2, [
      new VectorKeyframeTrack("mod1b1.position", [0, 0.2], [0, 0, 0.6, 0, 0, 0]),
    ]),
    new AnimationClip("f04", 0.2, [
      new VectorKeyframeTrack("mod1a1.position", [0, 0.2], [0, 0, 0, 0, 0, 1.5]),
    ]),
  ];

  const meta: KartMeta = {
    version: 1,
    id: "cotton19_fixture",
    name: "cotton19_fixture",
    rig: {
      root: "ReKart",
      riderMount: "Relement",
      handle: "handle",
      wheels: ["wheel0", "wheel1", "wheel2", "wheel3"],
      ports: [{ name: "mod1d1", kind: "port" }],
      firePorts: [{ name: "mod1a2", kind: "fire" }],
      hideCharacter: false,
    },
    transform: {
      enabled: true,
      accelFactor: 1.79,
      timeMs: 200,
      states: {
        idle: "f00",
        transformIn: "f01",
        boost: "f02",
        transformOut: "f03",
      },
    },
    animations: ["f00", "f01", "f02", "f03", "f04"],
  };

  const animationsData: KartAnimationsData = {
    version: 1,
    sequences: {
      f00: {
        durationMs: 0,
        visibility: [
          { node: "mod1a1", keys: [{ t: 0, visible: true }] },
          { node: "mod1b1", keys: [{ t: 0, visible: false }] },
        ],
      },
      f01: {
        durationMs: 1000,
        visibility: [
          {
            node: "mod1b1",
            keys: [
              { t: 0, visible: false },
              { t: 0.05, visible: true },
            ],
          },
        ],
      },
      f02: {
        durationMs: 100,
        visibility: [{ node: "mod1b1", keys: [{ t: 0, visible: true }] }],
      },
      f03: {
        durationMs: 200,
        visibility: [
          {
            node: "mod1b1",
            keys: [
              { t: 0, visible: true },
              { t: 0.15, visible: false },
            ],
          },
        ],
      },
      f04: {
        durationMs: 200,
        visibility: [{ node: "mod1a1", keys: [{ t: 0, visible: false }] }],
      },
    },
  };

  return { root, mod1a1, mod1b1, clips, meta, animationsData };
}

/** Build a self-contained glTF 2.0 JSON (data-URI buffer) with optional transform clips & rig parts. */
function createSyntheticKartGltf(options: {
  includeHandle?: boolean;
  includeWheels?: boolean;
  includeRiderMount?: boolean;
  includeTransform?: boolean;
  portNames?: string[];
  nestedRig?: boolean;
}) {
  // Single triangle geometry (3 vertices * 3 floats = 36 bytes)
  // Plus animation timestamps (2 floats = 8 bytes) and translation keyframes (6 floats = 24 bytes)
  const positions = new Float32Array([
    -0.5, -0.5, 0.2,
    0.5, -0.5, 0.2,
    0.0, 0.5, 0.5,
  ]);
  const animTimes = new Float32Array([0, 0.15]);
  const animIn = new Float32Array([0, 0, 0, 0, 0, 0.65]);
  const animBoost = new Float32Array([0, 0, 0.65, 0, 0, 0.72]);
  const animOut = new Float32Array([0, 0, 0.65, 0, 0, 0]);
  const animIdle = new Float32Array([0, 0, 0]);
  const animIdleTime = new Float32Array([0]);

  const chunks = [positions, animTimes, animIn, animBoost, animOut, animIdleTime, animIdle];
  const totalBytes = chunks.reduce((sum, arr) => sum + arr.byteLength, 0);
  const buffer = new Uint8Array(totalBytes);
  const offsets: number[] = [];
  let cursor = 0;
  for (const chunk of chunks) {
    offsets.push(cursor);
    buffer.set(new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength), cursor);
    cursor += chunk.byteLength;
  }
  const base64 = Buffer.from(buffer).toString("base64");

  const nodes: Array<Record<string, unknown>> = [];
  const addNode = (node: Record<string, unknown>) => {
    nodes.push(node);
    return nodes.length - 1;
  };

  const rekartChildren: number[] = [];
  const bodyIdx = addNode({ name: "seat", mesh: 0 });
  rekartChildren.push(bodyIdx);

  let parentForParts: number[] = rekartChildren;
  if (options.nestedRig) {
    const subChildren: number[] = [];
    const subGroupIdx = addNode({ name: "sub_rig", children: subChildren });
    rekartChildren.push(subGroupIdx);
    parentForParts = subChildren;
  }

  if (options.includeRiderMount) {
    parentForParts.push(addNode({ name: "Relement", translation: [0, -0.06, 0.35] }));
  }
  if (options.includeHandle) {
    const meshIdx = addNode({ name: "handle_mesh", mesh: 0 });
    parentForParts.push(addNode({ name: "handle", translation: [0, -0.38, 0.56], children: [meshIdx] }));
  }
  if (options.includeWheels) {
    const wheelCoords: Array<[string, [number, number, number]]> = [
      ["wheel0", [0.46, -0.44, 0.14]],
      ["wheel1", [-0.46, -0.44, 0.14]],
      ["wheel2", [0.43, 0.5, 0.17]],
      ["wheel3", [-0.43, 0.5, 0.17]],
    ];
    for (const [name, translation] of wheelCoords) {
      const meshIdx = addNode({ name: `${name}_mesh`, mesh: 0 });
      parentForParts.push(addNode({ name, translation, children: [meshIdx] }));
    }
  }

  let mod1b1Idx = -1;
  if (options.includeTransform) {
    const mod1a1Idx = addNode({ name: "mod1a1", mesh: 0, translation: [0, 0.4, 0.3] });
    mod1b1Idx = addNode({ name: "mod1b1", mesh: 0, translation: [0, 0, 0] });
    rekartChildren.push(mod1a1Idx, mod1b1Idx);
  }
  for (const portName of options.portNames ?? []) {
    rekartChildren.push(addNode({ name: portName, translation: [0, 0.8, 0.25] }));
  }

  const rekartIdx = addNode({ name: "ReKart", children: rekartChildren });
  const zupIdx = addNode({
    name: "zup_root",
    rotation: [-Math.SQRT1_2, 0, 0, Math.SQRT1_2],
    children: [rekartIdx],
  });

  const animations =
    options.includeTransform && mod1b1Idx >= 0
      ? [
          {
            name: "f00",
            samplers: [{ input: 5, output: 6, interpolation: "LINEAR" }],
            channels: [{ sampler: 0, target: { node: mod1b1Idx, path: "translation" } }],
          },
          {
            name: "f01",
            samplers: [{ input: 1, output: 2, interpolation: "LINEAR" }],
            channels: [{ sampler: 0, target: { node: mod1b1Idx, path: "translation" } }],
          },
          {
            name: "f02",
            samplers: [{ input: 1, output: 3, interpolation: "LINEAR" }],
            channels: [{ sampler: 0, target: { node: mod1b1Idx, path: "translation" } }],
          },
          {
            name: "f03",
            samplers: [{ input: 1, output: 4, interpolation: "LINEAR" }],
            channels: [{ sampler: 0, target: { node: mod1b1Idx, path: "translation" } }],
          },
        ]
      : [];

  return {
    asset: { version: "2.0", generator: "kart-runtime-test" },
    extensionsUsed: ["KHR_materials_unlit"],
    scene: 0,
    scenes: [{ nodes: [zupIdx] }],
    nodes,
    meshes: [
      {
        name: "box_tri",
        primitives: [{ attributes: { POSITION: 0 }, material: 0, mode: 4 }],
      },
    ],
    materials: [
      {
        name: "flat",
        doubleSided: true,
        pbrMetallicRoughness: { baseColorFactor: [0.85, 0.3, 0.25, 1], metallicFactor: 0, roughnessFactor: 1 },
        extensions: { KHR_materials_unlit: {} },
      },
    ],
    animations,
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: "VEC3", min: [-0.5, -0.5, 0.2], max: [0.5, 0.5, 0.5] },
      { bufferView: 1, componentType: 5126, count: 2, type: "SCALAR", min: [0], max: [0.15] },
      { bufferView: 2, componentType: 5126, count: 2, type: "VEC3" },
      { bufferView: 3, componentType: 5126, count: 2, type: "VEC3" },
      { bufferView: 4, componentType: 5126, count: 2, type: "VEC3" },
      { bufferView: 5, componentType: 5126, count: 1, type: "SCALAR", min: [0], max: [0] },
      { bufferView: 6, componentType: 5126, count: 1, type: "VEC3" },
    ],
    bufferViews: chunks.map((chunk, idx) => ({
      buffer: 0,
      byteOffset: offsets[idx],
      byteLength: chunk.byteLength,
    })),
    buffers: [
      {
        uri: `data:application/octet-stream;base64,${base64}`,
        byteLength: totalBytes,
      },
    ],
  };
}

test.describe("Kart catalog & KartAnimator unit tests", () => {
  test("parseKartCatalog filters only exported entries with modelUrl", async () => {
    const raw = {
      version: 1,
      source: "GF3044 DataPack2 + etc_/itemTable.kml",
      stats: { catalog: 5, exported: 2, missingModel: 1, assetsOnly: 1 },
      karts: [
        {
          id: "cotton1",
          name: "cotton1",
          displayName: "棉花糖 C1",
          itemId: 11,
          status: "exported",
          reason: null,
          grade: 1,
          engineGrade: 1,
          kartType: 2,
          subCat: 1,
          orgColorId: 4,
          baseKart: null,
          addonId: null,
          hideChar: false,
          linkCharacterId: null,
          modelUrl: "/assets/karts/cotton1/kart.gltf",
          metaUrl: "/assets/karts/cotton1/kart_meta.json",
        },
        {
          id: "cotton19",
          name: "cotton19",
          displayName: "棉花糖 PRO",
          itemId: 19,
          status: "exported",
          reason: null,
          grade: 5,
          engineGrade: 5,
          kartType: 2,
          subCat: 1,
          orgColorId: 7,
          baseKart: null,
          addonId: null,
          hideChar: false,
          linkCharacterId: null,
          modelUrl: "/assets/karts/cotton19/kart.gltf",
          metaUrl: "/assets/karts/cotton19/kart_meta.json",
        },
        {
          id: "broken_exported",
          name: "broken_exported",
          displayName: "Missing URL",
          status: "exported",
          modelUrl: null,
          metaUrl: null,
        },
        {
          id: "assets_only_1",
          name: "assets_only_1",
          displayName: "Assets Only",
          status: "assets_only",
          modelUrl: "/assets/karts/assets_only_1/kart.gltf",
          metaUrl: "/assets/karts/assets_only_1/kart_meta.json",
        },
        {
          id: "missing_1",
          name: "missing_1",
          displayName: "Missing Model",
          status: "missing_model",
          reason: "model.1s absent",
          modelUrl: null,
          metaUrl: null,
        },
        {
          id: "unsupported_1",
          name: "unsupported_1",
          displayName: "Unsupported",
          status: "unsupported",
          reason: "custom rig",
          modelUrl: null,
          metaUrl: null,
        },
      ],
    };

    const catalog = parseKartCatalog(raw);
    expect(catalog.karts).toHaveLength(6);
    const selectable = getSelectableKarts(catalog);
    expect(selectable.map((k) => k.id)).toEqual(["cotton1", "cotton19"]);
    expect(deriveKartAnimationsUrl("/assets/karts/cotton19/kart.gltf")).toBe(
      "/assets/karts/cotton19/kart_animations.json",
    );

    // 404 falls back to legacy cotton1; 500 throws an explicit error.
    const fallback = await loadKartCatalog(
      "/assets/karts/index.json",
      async () => new Response("Not Found", { status: 404 }),
    );
    expect(getSelectableKarts(fallback).map((k) => k.id)).toEqual(["cotton1"]);

    await expect(
      loadKartCatalog(
        "/assets/karts/index.json",
        async () => new Response("Server Error", { status: 500 }),
      ),
    ).rejects.toThrow(/500/);
  });

  test("KartAnimator applies f00 visibility on load and runs transformIn -> boost -> transformOut -> idle", () => {
    const { root, mod1a1, mod1b1, clips, meta, animationsData } = buildSyntheticTransformRig();
    const animator = new KartAnimator(root, clips, meta, animationsData);

    // Immediately after construction, f00 visibility must be applied so transform parts are hidden.
    expect(animator.state).toBe("idle");
    expect(mod1a1.visible).toBe(true);
    expect(mod1b1.visible).toBe(false);
    expect(mod1b1.position.z).toBeCloseTo(0, 5);
    expect(animator.getDebugState().availableClips).toContain("f04");

    // Idle stays idle while not boosting.
    animator.update(false, 0.1);
    expect(animator.state).toBe("idle");
    expect(mod1b1.visible).toBe(false);

    // Boost begins -> transformIn plays once.
    animator.update(true, 0.02);
    expect(animator.state).toBe("transformIn");
    expect(mod1b1.visible).toBe(false); // 20ms < 50ms visibility switch
    expect(mod1b1.position.z).toBeGreaterThan(0);

    animator.update(true, 0.08); // total 100ms
    expect(animator.state).toBe("transformIn");
    expect(mod1b1.visible).toBe(true);
    expect(mod1b1.position.z).toBeCloseTo(0.3, 2);

    // Finishes transformIn -> enters boost hold (f02).
    animator.update(true, 0.12); // total 220ms >= 200ms
    expect(animator.state).toBe("boost");
    expect(mod1b1.visible).toBe(true);
    expect(mod1b1.position.z).toBeCloseTo(0.6, 2);

    animator.update(true, 0.05);
    expect(animator.state).toBe("boost");
    expect(mod1b1.position.z).toBeGreaterThan(0.61);

    // Boost ends -> plays transformOut (f03).
    animator.update(false, 0.05);
    expect(animator.state).toBe("transformOut");
    expect(mod1b1.visible).toBe(true); // 50ms < 150ms

    animator.update(false, 0.11); // 160ms >= 150ms
    expect(animator.state).toBe("transformOut");
    expect(mod1b1.visible).toBe(false);

    // Finishes transformOut -> returns to idle (f00).
    animator.update(false, 0.08);
    expect(animator.state).toBe("idle");
    expect(mod1b1.visible).toBe(false);
    expect(mod1b1.position.z).toBeCloseTo(0, 4);

    // f04 was never guessed into any primary state (mod1a1 stayed at z=0, visible=true).
    expect(mod1a1.position.z).toBeCloseTo(0, 5);
    expect(mod1a1.visible).toBe(true);

    // Reset mid-boost snaps back to idle pose and visibility.
    animator.update(true, 0.25);
    expect(animator.state).toBe("boost");
    expect(mod1b1.visible).toBe(true);
    animator.reset();
    expect(animator.state).toBe("idle");
    expect(mod1b1.visible).toBe(false);
    expect(mod1b1.position.z).toBeCloseTo(0, 5);

    animator.dispose();
  });

  test("visibility keys at one whole second keep their authored time", () => {
    const { root, mod1b1, meta } = buildSyntheticTransformRig();
    const animator = new KartAnimator(root, [], meta, {
      sequences: { f00: { durationMs: 2000, visibility: [{
        node: "mod1b1", keys: [{ t: 0, visible: false }, { t: 1, visible: true }],
      }] } },
    });
    animator.update(false, 0.5);
    expect(mod1b1.visible).toBe(false);
    animator.update(false, 0.5);
    expect(mod1b1.visible).toBe(true);
    animator.dispose();
  });

  test("missing transition clips use visibility duration, then transform.timeMs", () => {
    const { root, mod1b1, meta } = buildSyntheticTransformRig();
    const animator = new KartAnimator(root, [], meta, {
      sequences: { f01: { durationMs: 350, visibility: [{
        node: "absent", keys: [{ t: 0, visible: false }],
      }] } },
    });
    animator.update(true, 0.3);
    expect(animator.state).toBe("transformIn");
    animator.update(true, 0.06);
    expect(animator.state).toBe("boost");
    animator.update(false, 0.19);
    expect(animator.state).toBe("transformOut");
    animator.update(false, 0.02);
    expect(animator.state).toBe("idle");
    expect(mod1b1.position.z).toBe(0);
    animator.dispose();
  });

  test("KartAnimator keeps previous valid pose when a state clip is absent and keeps non-transform karts idle", () => {
    const { root, mod1b1, clips, meta, animationsData } = buildSyntheticTransformRig();
    // Remove f02 (boost) clip and visibility track.
    const clipsWithoutBoost = clips.filter((c) => c.name !== "f02");
    const animWithoutBoost: KartAnimationsData = {
      version: 1,
      sequences: {
        f00: animationsData.sequences!.f00,
        f01: animationsData.sequences!.f01,
        f03: animationsData.sequences!.f03,
      },
    };
    const animator = new KartAnimator(root, clipsWithoutBoost, meta, animWithoutBoost);
    animator.update(true, 0.25); // completes f01 and enters boost without f02
    expect(animator.state).toBe("boost");
    expect(mod1b1.visible).toBe(true);
    expect(mod1b1.position.z).toBeCloseTo(0.6, 2);
    expect(animator.getDebugState().warnings.length).toBeGreaterThan(0);

    // Continuing boost must still preserve f01's end pose without throwing or rewinding.
    animator.update(true, 0.1);
    expect(animator.state).toBe("boost");
    expect(mod1b1.visible).toBe(true);
    expect(mod1b1.position.z).toBeCloseTo(0.6, 2);
    animator.dispose();

    // Non-transforming kart stays idle even while boosting.
    const staticRig = buildSyntheticTransformRig();
    staticRig.meta.transform = { enabled: false };
    const staticAnimator = new KartAnimator(
      staticRig.root,
      staticRig.clips,
      staticRig.meta,
      staticRig.animationsData,
    );
    staticAnimator.update(true, 0.5);
    expect(staticAnimator.state).toBe("idle");
    expect(staticRig.mod1b1.visible).toBe(false);
    expect(staticRig.mod1b1.position.z).toBeCloseTo(0, 5);
    staticAnimator.dispose();
  });
});

function readRepoJson<T>(relative: string): T {
  return JSON.parse(readFileSync(new URL(relative, import.meta.url), "utf8")) as T;
}

function gltfNodeTree(relative: string): Group {
  const data = readRepoJson<{ nodes: Array<{ name?: string; children?: number[] }> }>(relative);
  const nodes = data.nodes.map((node) => {
    const object = new Object3D();
    object.name = node.name ?? "";
    return object;
  });
  data.nodes.forEach((node, index) => {
    for (const child of node.children ?? []) nodes[index].add(nodes[child]);
  });
  const scene = new Group();
  for (const node of nodes) {
    if (!node.parent) scene.add(node);
  }
  return scene;
}

function glbJson(relative: string): {
  materials?: Array<{ name?: string; extras?: { opacityFrames?: Array<[number, number]> } }>;
} {
  const data = readFileSync(new URL(relative, import.meta.url));
  const jsonLength = data.readUInt32LE(12);
  const jsonType = data.readUInt32LE(16);
  if (jsonType !== 0x4e4f534a) throw new Error(`${relative} does not start with a JSON chunk`);
  return JSON.parse(data.subarray(20, 20 + jsonLength).toString("utf8").trim());
}

function syntheticBoosterMeta(
  parameters: Record<string, unknown>,
  ports = 2,
  firePorts = 2,
): KartMeta {
  return {
    transform: { enabled: true },
    rig: {
      ports: Array.from({ length: ports }, (_, index) => ({ name: `port${index}` })),
      firePorts: Array.from({ length: firePorts }, (_, index) => ({ name: `fire${index}` })),
    },
    parameters,
  };
}

test("legacy fire-port discovery restores panda2's fourth nozzle", () => {
  const scene = gltfNodeTree("../public/assets/karts/panda2/kart.gltf");
  const rekart = scene.getObjectByName("ReKart");
  expect(rekart).toBeTruthy();
  const ports = ["port0", "port1"]
    .map((name) => rekart!.getObjectByName(name))
    .filter((node): node is Object3D => node !== null);
  expect(ports).toHaveLength(2);

  expect(discoverLegacyFirePorts(rekart!).map((node) => node.name)).toEqual(["fire0", "fire2"]);
  expect(combineLegacyFirePorts(rekart!, ports).map((node) => node.name)).toEqual([
    "port0",
    "port1",
    "fire0",
    "fire2",
  ]);

  const synthetic = new Group();
  const mod = new Group();
  mod.name = "mod1a";
  synthetic.add(mod);
  const decorated = new Object3D();
  decorated.name = "fire1";
  mod.add(decorated);
  const first = new Object3D();
  first.name = "fire2";
  synthetic.add(first);
  const duplicate = new Object3D();
  duplicate.name = "fire02";
  synthetic.add(duplicate);
  const tenth = new Object3D();
  tenth.name = "fire10";
  synthetic.add(tenth);

  expect(discoverLegacyFirePorts(synthetic).map((node) => node.name)).toEqual(["fire2", "fire10"]);
});

test("GF3044 effects export texture alpha controllers as opacity frames", () => {
  const wave = glbJson("../public/assets/effects/gf3044/boost8-wave.glb");
  const waveFrames = wave.materials?.flatMap((material) => material.extras?.opacityFrames ?? []) ?? [];
  expect(waveFrames).toEqual(expect.arrayContaining([[133, 1], [233, 0], [266, 1]]));

  const soon = glbJson("../public/assets/effects/gf3044/8soon-booster.glb");
  const soonFrames = soon.materials?.flatMap((material) => material.extras?.opacityFrames ?? []) ?? [];
  expect(soonFrames).toEqual(expect.arrayContaining([[233, 1], [400, 0]]));

  const twelve = glbJson("../public/assets/effects/gf3044/12soon-booster.glb");
  const twelveFrames = twelve.materials?.flatMap((material) => material.extras?.opacityFrames ?? []) ?? [];
  expect(twelveFrames).toEqual(expect.arrayContaining([[100, 1], [733, 0]]));
});

test("the transformed booster type selects the solo assets across kart grades", () => {
  const meta = (enabled: boolean, BoosterType: string, firePorts = 2): KartMeta => ({
    ...syntheticBoosterMeta({ BoosterType }, 2, firePorts),
    transform: { enabled },
  });

  const cotton6 = resolveKartBoosterProfile({ grade: 7 }, syntheticBoosterMeta({
    BoosterType: "cotton6",
    BoosterType0: "default",
    BoosterType1: "default",
  }));
  expect(cotton6.nitroOnlyTransform).toBe(true);
  expect(cotton6.normal.map((asset) => asset.id)).toEqual(["default", "default"]);
  expect(cotton6.nitro.map((asset) => asset.id)).toEqual(["cotton6", "cotton6"]);
  expect(cotton6.wave.id).toBe("effect");
  expect(cotton6.fallback).toBe(false);

  const grade6 = resolveKartBoosterProfile({ grade: 6 }, meta(true, "zero5"));
  expect(grade6.nitroOnlyTransform).toBe(true);
  expect(grade6.fallback).toBe(true);
  expect(grade6.wave.id).toBe("effect");

  const disabled = resolveKartBoosterProfile({ grade: 5 }, {
    ...syntheticBoosterMeta({ BoosterType: "cotton6" }, 2, 0),
    transform: { enabled: false },
  });
  expect(disabled.nitroOnlyTransform).toBe(false);
  expect(disabled.normal.map((asset) => asset.id)).toEqual(["default", "default"]);
  expect(disabled.fallback).toBe(false);

  const noMeta = resolveKartBoosterProfile({ grade: 1 }, null);
  expect(noMeta.nitroOnlyTransform).toBe(false);
  expect(noMeta.normal.map((asset) => asset.id)).toEqual(["default"]);
  expect(noMeta.wave.id).toBe("effect");
});

test("GF3044 booster profiles route BoosterType, BoosterTypeN, and wave assets", () => {
  const catalog = readRepoJson<KartCatalog>("../public/assets/karts/index.json");
  const grades = new Map(catalog.karts.map((kart) => [kart.id, kart.grade]));
  const cases = [
    {
      id: "panda9",
      normal: ["8soon", "8soon"],
      nitro: ["85main", "85main"],
      wave: "boost8",
      drift: null,
    },
    {
      id: "pandaXUN",
      normal: ["12soon", "12soon"],
      nitro: ["12main1", "12main2", "12main2"],
      wave: "boost8",
      drift: "driftBoost9",
    },
    {
      id: "bike50",
      normal: ["9soon", "9soon"],
      nitro: ["9main", "9main", "9sub", "9sub", "9sub", "9sub"],
      wave: "boost8",
      drift: "driftBoost9",
    },
    {
      id: "bike57",
      normal: ["10soon1", "10soon1"],
      nitro: ["10main1", "10main1", "10sub1", "10sub1", "10main", "10main"],
      wave: "boost8",
      drift: "driftBoost9",
    },
    {
      id: "whiteCowX",
      normal: ["10soon1", "10soon1"],
      nitro: ["10main1", "10main1", "10main", "10main", "10main", "10main"],
      wave: "boost8",
      drift: "driftBoost9",
    },
    {
      id: "longlifeV1",
      normal: ["11soon", "11soon"],
      nitro: ["11main1", "11main1", "11main2", "11sub", "11sub"],
      wave: "boost8",
      drift: "driftBoost9",
    },
  ];

  for (const expected of cases) {
    const meta = readRepoJson<KartMeta>(`../public/assets/karts/${expected.id}/kart_meta.json`);
    const profile = resolveKartBoosterProfile({ grade: grades.get(expected.id)! }, meta);
    expect(profile.fallback, expected.id).toBe(false);
    expect(profile.nitroOnlyTransform, expected.id).toBe(true);
    expect(profile.normal.map((asset) => asset.id), expected.id).toEqual(expected.normal);
    expect(profile.nitro.map((asset) => asset.id), expected.id).toEqual(expected.nitro);
    expect(profile.nitro, expected.id).toHaveLength(meta.rig?.firePorts?.length ?? 0);
    expect(profile.wave.id, expected.id).toBe(expected.wave);
    expect(profile.driftWave?.id ?? null, expected.id).toBe(expected.drift);
  }

  const cotton6 = readRepoJson<KartMeta>("../public/assets/karts/cotton6/kart_meta.json");
  const srProfile = resolveKartBoosterProfile({ grade: grades.get("cotton6")! }, cotton6);
  expect(srProfile.normal.map((asset) => asset.id)).toEqual(["default", "default"]);
  expect(srProfile.nitro.map((asset) => asset.id)).toEqual(Array(5).fill("cotton6"));
  expect(srProfile.wave.id).toBe("effect");
  expect(srProfile.driftWave).toBeNull();

  for (const id of ["cotton1", "megabox1"]) {
    const meta = readRepoJson<KartMeta>(`../public/assets/karts/${id}/kart_meta.json`);
    const profile = resolveKartBoosterProfile({ grade: grades.get(id)! }, meta);
    expect(profile.fallback, id).toBe(false);
    expect(profile.normal.every((asset) => asset.id === "default"), id).toBe(true);
    expect(profile.wave.id, id).toBe("effect");
  }
});

test("missing GF3044 assets fall back as one complete booster group", () => {
  const missingNitro = resolveKartBoosterProfile({ grade: 13 }, syntheticBoosterMeta({
    BoosterType: "12soon",
    BoosterType0: "12soon",
    BoosterType1: "12soon",
    BoosterType2: "12sub",
    BoosterWaveType: "boost8",
    driftBoostEffectType: "driftBoost9",
  }));
  expect(missingNitro.fallback).toBe(true);
  expect(missingNitro.nitroOnlyTransform).toBe(false);
  expect(missingNitro.normal.every((asset) => asset.id === "default")).toBe(true);
  expect(missingNitro.nitro.every((asset) => asset.id === "default")).toBe(true);
  expect(missingNitro.wave.id).toBe("effect");
  expect(missingNitro.driftWave).toBeNull();
  expect(missingNitro.warnings.join(" ")).toContain("BoosterTypeN:12sub");

  const missingWave = resolveKartBoosterProfile({ grade: 11 }, syntheticBoosterMeta({
    BoosterType: "8soon",
    BoosterType0: "8soon",
    BoosterType1: "8soon",
    BoosterType2: "8main",
    BoosterWaveType: "effect_zero",
  }));
  expect(missingWave.fallback).toBe(true);
  expect(missingWave.normal.every((asset) => asset.id === "default")).toBe(true);
  expect(missingWave.wave.id).toBe("effect");
  expect(missingWave.warnings.join(" ")).toContain("BoosterWaveType:effect_zero");
});

test.describe("Browser runtime: dynamic KartView, transform animation, menu picker, and 4-track regression", () => {
  const PORT = 5210;

  async function installSyntheticCatalogRoutes(page: Page) {
    const transformGltf = createSyntheticKartGltf({
      includeHandle: true,
      includeWheels: true,
      includeRiderMount: true,
      includeTransform: true,
      portNames: ["mod1d1", "mod1d2"],
      nestedRig: true,
    });
    const minimalRigGltf = createSyntheticKartGltf({
      includeHandle: false,
      includeWheels: false,
      includeRiderMount: false,
      includeTransform: false,
      portNames: [],
    });
    const hideCharGltf = createSyntheticKartGltf({
      includeHandle: true,
      includeWheels: true,
      includeRiderMount: true,
      includeTransform: false,
      portNames: ["port_a"],
    });

    const oddWheel = hideCharGltf.nodes.find(node => node.name === "wheel0")!;
    oddWheel.name = "front_roller";

    const specialKarts: KartCatalogEntry[] = [
      {
        id: "cotton1",
        name: "cotton1",
        displayName: "棉花糖 C1",
        itemId: 11,
        status: "exported",
        reason: null,
        grade: 1,
        engineGrade: 1,
        kartType: 2,
        subCat: 1,
        orgColorId: 4,
        baseKart: null,
        addonId: null,
        hideChar: false,
        linkCharacterId: null,
        modelUrl: "/assets/karts/cotton1/kart.gltf",
        metaUrl: "/assets/karts/cotton1/kart_meta.json",
      },
      {
        id: "cotton19_fixture",
        name: "cotton19_fixture",
        displayName: "棉花糖 PRO (测试变形)",
        itemId: 1900,
        status: "exported",
        reason: null,
        grade: 5,
        engineGrade: 5,
        kartType: 2,
        subCat: 1,
        orgColorId: 7,
        baseKart: null,
        addonId: null,
        hideChar: false,
        linkCharacterId: null,
        modelUrl: "/assets/karts/cotton19_fixture/kart.gltf",
        metaUrl: "/assets/karts/cotton19_fixture/kart_meta.json",
      },
      {
        id: "minimal_rig",
        name: "minimal_rig",
        displayName: "极简骨架车",
        itemId: 2001,
        status: "exported",
        reason: null,
        grade: 3,
        engineGrade: 2,
        kartType: 1,
        subCat: 1,
        orgColorId: 2,
        baseKart: null,
        addonId: null,
        hideChar: false,
        linkCharacterId: null,
        modelUrl: "/assets/karts/minimal_rig/kart.gltf",
        metaUrl: "/assets/karts/minimal_rig/kart_meta.json",
      },
      {
        id: "hide_char_kart",
        name: "hide_char_kart",
        displayName: "隐藏车手专车",
        itemId: 2002,
        status: "exported",
        reason: null,
        grade: 6,
        engineGrade: 6,
        kartType: 3,
        subCat: 1,
        orgColorId: 9,
        baseKart: null,
        addonId: null,
        hideChar: true,
        linkCharacterId: "special_char_7",
        modelUrl: "/assets/karts/hide_char_kart/kart.gltf",
        metaUrl: "/assets/karts/hide_char_kart/kart_meta.json",
      },
      {
        id: "broken_kart",
        name: "broken_kart",
        displayName: "损坏模型车",
        itemId: 2003,
        status: "exported",
        reason: null,
        grade: 2,
        engineGrade: 2,
        kartType: 2,
        subCat: 1,
        orgColorId: 3,
        baseKart: null,
        addonId: null,
        hideChar: false,
        linkCharacterId: null,
        modelUrl: "/assets/karts/broken_kart/kart.gltf",
        metaUrl: "/assets/karts/broken_kart/kart_meta.json",
      },
    ];

    const bulkExported: KartCatalogEntry[] = [];
    for (let i = 0; i < 1315; i += 1) {
      bulkExported.push({
        id: `bulk_kart_${i}`,
        name: `bulk_kart_${i}`,
        displayName: `测试车 ${i}`,
        itemId: 5000 + i,
        status: "exported",
        reason: null,
        grade: (i % 7) + 1,
        engineGrade: (i % 5) + 1,
        kartType: (i % 3) + 1,
        subCat: 1,
        orgColorId: i % 12,
        baseKart: null,
        addonId: null,
        hideChar: false,
        linkCharacterId: null,
        modelUrl: "/assets/karts/minimal_rig/kart.gltf",
        metaUrl: "/assets/karts/minimal_rig/kart_meta.json",
      });
    }

    const nonExported: KartCatalogEntry[] = [
      {
        id: "not_selectable_assets_only",
        name: "not_selectable_assets_only",
        displayName: "仅资产车辆",
        itemId: null,
        status: "assets_only",
        reason: "no catalog row",
        grade: 1,
        engineGrade: 1,
        kartType: 2,
        subCat: 1,
        orgColorId: 1,
        baseKart: null,
        addonId: null,
        hideChar: false,
        linkCharacterId: null,
        modelUrl: "/assets/karts/minimal_rig/kart.gltf",
        metaUrl: "/assets/karts/minimal_rig/kart_meta.json",
      },
      {
        id: "not_selectable_missing",
        name: "not_selectable_missing",
        displayName: "缺模型车辆",
        itemId: 9001,
        status: "missing_model",
        reason: "missing model.1s",
        grade: 1,
        engineGrade: 1,
        kartType: 2,
        subCat: 1,
        orgColorId: 1,
        baseKart: null,
        addonId: null,
        hideChar: false,
        linkCharacterId: null,
        modelUrl: null,
        metaUrl: null,
      },
    ];

    const catalogPayload = {
      version: 1,
      source: "synthetic-test-catalog",
      stats: {
        catalog: specialKarts.length + bulkExported.length + nonExported.length,
        exported: specialKarts.length + bulkExported.length,
        missingModel: 1,
        assetsOnly: 1,
      },
      karts: [...specialKarts, ...bulkExported, ...nonExported],
    };

    await page.route("**/assets/karts/index.json", (route) =>
      route.fulfill({ contentType: "application/json", body: JSON.stringify(catalogPayload) }),
    );
    await page.route("**/assets/karts/cotton19_fixture/kart.gltf", (route) =>
      route.fulfill({ contentType: "model/gltf+json", body: JSON.stringify(transformGltf) }),
    );
    await page.route("**/assets/karts/cotton19_fixture/kart_meta.json", (route) =>
      route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({
          version: 1,
          id: "cotton19_fixture",
          name: "cotton19_fixture",
          rig: {
            root: "ReKart",
            riderMount: "Relement",
            handle: "handle",
            wheels: ["wheel0", "wheel1", "wheel2", "wheel3"],
            ports: [
              { name: "mod1d1", kind: "port" },
              { name: "mod1d2", kind: "port" },
            ],
            firePorts: [{ name: "mod1a2", kind: "fire" }],
            hideCharacter: false,
          },
          transform: {
            enabled: true,
            accelFactor: 1.79,
            timeMs: 150,
            states: {
              idle: "f00",
              transformIn: "f01",
              boost: "f02",
              transformOut: "f03",
            },
          },
          animations: ["f00", "f01", "f02", "f03"],
        }),
      }),
    );
    await page.route("**/assets/karts/cotton19_fixture/kart_animations.json", (route) =>
      route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({
          version: 1,
          sequences: {
            f00: {
              durationMs: 0,
              visibility: [{ node: "mod1b1", keys: [{ t: 0, visible: false }] }],
            },
            f01: {
              durationMs: 150,
              visibility: [
                {
                  node: "mod1b1",
                  keys: [
                    { t: 0, visible: false },
                    { t: 0.04, visible: true },
                  ],
                },
              ],
            },
            f02: {
              durationMs: 150,
              visibility: [{ node: "mod1b1", keys: [{ t: 0, visible: true }] }],
            },
            f03: {
              durationMs: 150,
              visibility: [
                {
                  node: "mod1b1",
                  keys: [
                    { t: 0, visible: true },
                    { t: 0.1, visible: false },
                  ],
                },
              ],
            },
          },
        }),
      }),
    );

    await page.route("**/assets/karts/minimal_rig/kart.gltf", (route) =>
      route.fulfill({ contentType: "model/gltf+json", body: JSON.stringify(minimalRigGltf) }),
    );
    await page.route("**/assets/karts/minimal_rig/kart_meta.json", (route) =>
      route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({
          version: 1,
          id: "minimal_rig",
          name: "minimal_rig",
          rig: {
            root: "ReKart",
            riderMount: null,
            handle: null,
            wheels: [],
            ports: [],
            firePorts: [],
            hideCharacter: false,
          },
          transform: { enabled: false },
          animations: [],
        }),
      }),
    );
    await page.route("**/assets/karts/minimal_rig/kart_animations.json", (route) =>
      route.fulfill({ status: 404, body: "Not found" }),
    );

    await page.route("**/assets/karts/hide_char_kart/kart.gltf", (route) =>
      route.fulfill({ contentType: "model/gltf+json", body: JSON.stringify(hideCharGltf) }),
    );
    await page.route("**/assets/karts/hide_char_kart/kart_meta.json", (route) =>
      route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({
          version: 1,
          id: "hide_char_kart",
          name: "hide_char_kart",
          rig: {
            root: "ReKart",
            riderMount: "Relement",
            handle: "handle",
            wheels: ["front_roller", "wheel1", "wheel2", "wheel3"],
            ports: [{ name: "port_a", kind: "port" }],
            hideCharacter: true,
          },
          transform: { enabled: false },
        }),
      }),
    );
    await page.route("**/assets/karts/hide_char_kart/kart_animations.json", (route) =>
      route.fulfill({ status: 404, body: "Not found" }),
    );

    await page.route("**/assets/karts/broken_kart/kart_meta.json", (route) =>
      route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({ version: 1, id: "broken_kart", rig: {} }),
      }),
    );
    await page.route("**/assets/karts/broken_kart/kart.gltf", (route) =>
      route.fulfill({ status: 404, body: "Missing gltf" }),
    );
    await page.route("**/assets/karts/broken_kart/kart_animations.json", (route) =>
      route.fulfill({ status: 404, body: "Not found" }),
    );
  }

  test("menu search/paging/persistence, kart switching, transform animation, missing rig, hideChar, load errors & race", async () => {
    test.setTimeout(180_000);
    const vite = await createServer({
      logLevel: "silent",
      server: { host: "127.0.0.1", port: PORT, strictPort: true, hmr: false },
    });
    let browser: Browser | undefined;
    const pageErrors: string[] = [];
    const warnings: string[] = [];

    try {
      await vite.listen();
      browser = await chromium.launch({
        executablePath: chromeExecutable(),
        args: ["--ignore-gpu-blocklist"],
      });
      const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
      page.setDefaultTimeout(20_000);
      page.on("pageerror", (error) => pageErrors.push(error.message));
      page.on("console", (msg) => {
        if (msg.type() === "warning") warnings.push(msg.text());
      });

      await installSyntheticCatalogRoutes(page);
      await page.goto(vite.resolvedUrls!.local[0]);
      await page.waitForFunction(() => Boolean((window as any).kartGame));

      // 1. Open kart picker: verify exported-only and bounded pages.
      await page.locator('[data-menu-action="karts"]').first().click();
      await expect(page.locator("[data-kart-count]")).toHaveText("1320 / 1320");
      const items = page.locator("[data-kart-id]");
      const firstKart = await items.first().getAttribute("data-kart-id");
      const pageSize = await items.count();
      expect(pageSize).toBeGreaterThan(0);
      expect(pageSize).toBeLessThanOrEqual(60);

      // Next page replaces the window of rows without growing the DOM.
      await page.locator('[data-menu-action="more-karts"]').click();
      await expect(items).toHaveCount(pageSize);
      await expect(items.first()).not.toHaveAttribute("data-kart-id", firstKart!);

      // Non-exported kart must not appear even when searched explicitly.
      await page.locator("[data-kart-search]").fill("not_selectable");
      await expect(page.locator("[data-kart-id]")).toHaveCount(0);
      await expect(page.locator("[data-no-matches]")).toBeVisible();

      for (const query of ["棉花糖 PRO", "分级5", "类型2"]) {
        await page.locator("[data-kart-search]").fill(query);
        await expect(page.locator('[data-kart-id="cotton19_fixture"]')).toBeVisible();
      }
      // Search by id and select the result.
      await page.locator("[data-kart-search]").fill("cotton19_fixture");
      await expect(page.locator('[data-kart-id="cotton19_fixture"]')).toBeVisible();
      await page.locator('[data-kart-id="cotton19_fixture"]').click();
      await page.locator('[data-menu-action="apply"]').click();
      await expect(page.locator("[data-current-kart-name]").first()).toContainText("棉花糖 PRO");

      // Persistence across reload.
      await page.reload();
      await page.waitForFunction(() => Boolean((window as any).kartGame));
      await expect(page.locator("[data-current-kart-name]").first()).toContainText("棉花糖 PRO");

      // 2. Enter race via normal room UI with transforming kart cotton19_fixture.
      await expect(page.locator("[data-current-kart-name]").first()).toContainText("棉花糖 PRO");
      await page.locator('[data-menu-action="start"]').click();
      await page.waitForFunction(() => (window as any).kartGame.snapshot().phase === "countdown");

      const transformCheck = await page.evaluate(() => {
        const { game, kartView } = (window as any).__kartDebug;
        const snap = (window as any).kartGame.snapshot();
        const mod1b1 = kartView.model.getObjectByName("mod1b1");
        const initialVisible = mod1b1?.visible;
        const initialZ = mod1b1?.position.z;
        const rigInfo = kartView.rigInfo;

        // Drive animator directly across boost start -> hold -> end -> idle.
        kartView.animator.update(true, 0.06);
        const midInState = kartView.animator.state;
        const midInVisible = mod1b1?.visible;
        const midInZ = mod1b1?.position.z;

        kartView.animator.update(true, 0.15);
        const boostState = kartView.animator.state;
        const boostVisible = mod1b1?.visible;
        const boostZ = mod1b1?.position.z;

        kartView.animator.update(false, 0.04);
        const midOutState = kartView.animator.state;
        const midOutVisible = mod1b1?.visible;

        kartView.animator.update(false, 0.16);
        const finalIdleState = kartView.animator.state;
        const finalIdleVisible = mod1b1?.visible;
        const finalIdleZ = mod1b1?.position.z;

        return {
          snap,
          rigInfo,
          initialVisible,
          initialZ,
          midInState,
          midInVisible,
          midInZ,
          boostState,
          boostVisible,
          boostZ,
          midOutState,
          midOutVisible,
          finalIdleState,
          finalIdleVisible,
          finalIdleZ,
          sameModelChildren: kartView.model.children.length,
        };
      });

      expect(transformCheck.snap.kart).toBe("cotton19_fixture");
      expect(transformCheck.snap.kartModelUrl).toBe("/assets/karts/cotton19_fixture/kart.gltf");
      expect(transformCheck.rigInfo.hasHandle).toBe(true);
      expect(transformCheck.rigInfo.wheelCount).toBe(4);
      expect(transformCheck.rigInfo.portCount).toBe(2);
      expect(transformCheck.rigInfo.hasRider).toBe(true);
      expect(transformCheck.sameModelChildren).toBe(1);
      // Initial f00 visibility hidden before boost!
      expect(transformCheck.initialVisible).toBe(false);
      expect(transformCheck.initialZ).toBeCloseTo(0, 4);
      // transformIn -> boost -> transformOut -> idle
      expect(transformCheck.midInState).toBe("transformIn");
      expect(transformCheck.midInVisible).toBe(true);
      expect(transformCheck.midInZ).toBeGreaterThan(0.1);
      expect(transformCheck.boostState).toBe("boost");
      expect(transformCheck.boostVisible).toBe(true);
      expect(transformCheck.boostZ).toBeGreaterThan(0.5);
      expect(transformCheck.midOutState).toBe("transformOut");
      expect(transformCheck.midOutVisible).toBe(true);
      expect(transformCheck.finalIdleState).toBe("idle");
      expect(transformCheck.finalIdleVisible).toBe(false);
      expect(transformCheck.finalIdleZ).toBeCloseTo(0, 4);

      // 3. Switch to minimal_rig (no handle, no wheels, no riderMount, no ports) via menu.
      await page.evaluate(() => (window as any).kartGame.quit());
      await page.locator('[data-menu-action="karts"]').first().click();
      await page.locator("[data-kart-search]").fill("minimal_rig");
      await page.locator('[data-kart-id="minimal_rig"]').click();
      await page.locator('[data-menu-action="apply"]').click();
      await page.locator('[data-menu-action="start"]').click();
      await page.waitForFunction(() => (window as any).kartGame.snapshot().phase === "countdown");

      const minimalInfo = await page.evaluate(() => {
        const { kartView } = (window as any).__kartDebug;
        return {
          snap: (window as any).kartGame.snapshot(),
          rigInfo: kartView.rigInfo,
          modelChildren: kartView.model.children.length,
        };
      });
      expect(minimalInfo.snap.kart).toBe("minimal_rig");
      expect(minimalInfo.rigInfo.hasHandle).toBe(false);
      expect(minimalInfo.rigInfo.wheelCount).toBe(0);
      expect(minimalInfo.rigInfo.portCount).toBe(0);
      expect(minimalInfo.rigInfo.hasRider).toBe(false);
      expect(minimalInfo.modelChildren).toBe(1);
      expect(warnings.some((w) => w.includes("minimal_rig"))).toBe(true);

      // 4. Switch to hide_char_kart: Dao must not mount, linkCharacterId recorded.
      await page.evaluate(() => (window as any).kartGame.quit());
      await page.locator('[data-menu-action="karts"]').first().click();
      await page.locator("[data-kart-search]").fill("hide_char_kart");
      await page.locator('[data-kart-id="hide_char_kart"]').click();
      await page.locator('[data-menu-action="apply"]').click();
      await page.locator('[data-menu-action="start"]').click();
      await page.waitForFunction(() => (window as any).kartGame.snapshot().phase === "countdown");

      const hideCharInfo = await page.evaluate(() => {
        const { kartView } = (window as any).__kartDebug;
        return {
          rigInfo: kartView.rigInfo,
          riderNull: kartView.rider === null,
        };
      });
      expect(hideCharInfo.rigInfo.wheelNames).toContain("front_roller");
      expect(hideCharInfo.rigInfo.wheelCount).toBe(4);
      expect(hideCharInfo.riderNull).toBe(true);
      expect(hideCharInfo.rigInfo.hideCharacter).toBe(true);
      expect(hideCharInfo.rigInfo.hasRider).toBe(false);
      expect(hideCharInfo.rigInfo.linkCharacterId).toBe("special_char_7");

      // Observe the outgoing model and its smoke while loading a broken replacement.
      await page.evaluate(() => {
        const { kartView } = (window as any).__kartDebug;
        const mesh = kartView.handle;
        const puff = kartView.exhaust.emitters[0].puffs[0].sprite;
        const released = { geometry: false, material: false, smoke: false };
        mesh.geometry.addEventListener("dispose", () => { released.geometry = true; });
        mesh.material.addEventListener("dispose", () => { released.material = true; });
        puff.material.map.addEventListener("dispose", () => { released.smoke = true; });
        (window as any).outgoingKart = { released, puff };
        (window as any).kartGame.quit();
      });
      await page.locator('[data-menu-action="karts"]').first().click();
      await page.locator("[data-kart-search]").fill("broken_kart");
      await page.locator('[data-kart-id="broken_kart"]').click();
      await page.locator('[data-menu-action="apply"]').click();
      await page.locator('[data-menu-action="start"]').click();

      const errorHint = page.locator("[data-loading-hint].is-error");
      await expect(errorHint).toBeVisible();
      const loadErrorText = await errorHint.textContent();
      expect(loadErrorText).toContain("broken_kart");
      expect(loadErrorText).toContain("/assets/karts/broken_kart/kart.gltf");
      const afterErrorState = await page.evaluate(() => ({
        kart: (window as any).__kartDebug.kartView.kart,
        modelChildren: (window as any).__kartDebug.kartView.model.children.length,
      }));
      expect(await page.evaluate(() => {
        const { released, puff } = (window as any).outgoingKart;
        return { ...released, detached: puff.parent === null };
      })).toEqual({ geometry: true, material: true, smoke: true, detached: true });
      expect(afterErrorState.kart).toBeNull();
      expect(afterErrorState.modelChildren).toBe(0);

      // 6. Concurrent load race: slow first load must not overwrite faster second load.
      let releaseModel!: () => void;
      const gate = new Promise<void>(resolve => { releaseModel = resolve; });
      const slowPath = "/assets/karts/slow_race_kart/kart.gltf";
      await page.route(`**${slowPath}`, async route => {
        await gate;
        await route.fulfill({
          contentType: "model/gltf+json",
          body: JSON.stringify(createSyntheticKartGltf({})),
        });
      });
      const requested = page.waitForRequest(req => new URL(req.url()).pathname === slowPath);
      await page.evaluate(path => {
        const { kartView, game } = (window as any).__kartDebug;
        const original = game.karts.find((kart: KartCatalogEntry) => kart.id === "cotton1");
        (window as any).loadingSlowKart = kartView.load({
          ...original, id: "slow_race_kart", modelUrl: path, metaUrl: null, hideChar: true,
        });
      }, slowPath);
      try {
        await requested;
        await page.evaluate(async () => {
          const { kartView, game } = (window as any).__kartDebug;
          await kartView.load(game.karts.find((kart: KartCatalogEntry) => kart.id === "cotton1"));
        });
      } finally {
        releaseModel();
      }
      const raceResult = await page.evaluate(async () => {
        await (window as any).loadingSlowKart;
        const { kartView } = (window as any).__kartDebug;
        return {
          loadedId: kartView.kart?.id ?? null,
          modelChildren: kartView.model.children.length,
          hasRider: kartView.rigInfo?.hasRider ?? false,
          portCount: kartView.rigInfo?.portCount ?? 0,
        };
      });
      expect(raceResult.loadedId).toBe("cotton1");
      expect(raceResult.modelChildren).toBe(1);
      expect(raceResult.hasRider).toBe(true);
      expect(raceResult.portCount).toBe(1);

      expect(pageErrors).toEqual([]);
      await page.close();
    } finally {
      await browser?.close();
      await vite.close();
    }
  });

  test("exported karts load through the room and drive their authored rigs and effects", async ({}, testInfo) => {
    test.setTimeout(300_000);
    const vite = await createServer({ logLevel: "silent", server: { host: "127.0.0.1", port: PORT + 2, strictPort: true, hmr: false } });
    let browser: Browser | undefined;
    try {
      await vite.listen();
      browser = await chromium.launch({ executablePath: chromeExecutable(), args: ["--ignore-gpu-blocklist"] });
      const page = await browser.newPage();
      const errors: string[] = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.goto(vite.resolvedUrls!.local[0]);
      for (const id of ["cotton1", "cotton4", "cotton5", "cotton6", "cotton19", "megabox1", "bike1", "GstormXUN", "panda2"]) {
        await page.locator('[data-menu-action="karts"]').first().click();
        await page.locator('[data-kart-search]').fill(id);
        await page.locator(`[data-kart-id="${id}"]`).click();
        await page.locator('[data-menu-action="apply"]').click();
        const path = `/assets/karts/${id}/kart.gltf`;
        const response = page.waitForResponse(res => new URL(res.url()).pathname === path);
        await page.locator('[data-menu-action="start"]').click();
        expect((await response).ok()).toBe(true);
        await page.waitForFunction(() => (window as any).kartGame.snapshot().phase === "countdown");
        const result = await page.evaluate((id) => {
          const { kartView, game } = (window as any).__kartDebug;
          const { vehicle } = game;
          const { exhaust, animator } = kartView;
          const step = 0.002;
          const drive = (input: Record<string, number | boolean>) => {
            vehicle.step(step, input);
            const state = vehicle.state;
            game.updateRace(state, step);
            return state;
          };
          game.updateGrid(10);
          const grid = vehicle.state;
          vehicle.resetPose(grid.x, grid.y, grid.z, grid.yaw, 28);
          for (let i = 0; i < 100; i++) drive({});
          const names = ["mod1b1", "mod1b2", "mod1b3", "mod1b4", "mod1c1", "mod3", "mod3a", "mod3b"];
          function pose() {
            return names.map(name => {
              const node = kartView.model.getObjectByName(name);
              return { name, p: node.position.toArray(), q: node.quaternion.toArray(), s: node.scale.toArray(), visible: node.visible };
            });
          }
          const flames = exhaust.flames.map((flame: any) => flame.root.parent.name);
          const jets = exhaust.lightJets.map((jet: any) => jet.port.name);
          const ports = exhaust.emitters.map((emitter: any) => emitter.port.name);
          const smokeSprites = exhaust.emitters.flatMap((emitter: any) => emitter.puffs.map((puff: any) => puff.sprite));
          const smokeColor = smokeSprites[0]?.material.color.getHex();
          const sceneSprites = kartView.scene.children.filter((child: any) => child.isSprite);
          exhaust.reset();
          kartView.updateExhaust(vehicle.state, step);
          const smokePerPort = exhaust.emitters.map((emitter: any) =>
            emitter.puffs.filter((puff: any) => puff.sprite.visible).length);

          // Use the same fixed-step vehicle inputs and race presenter as the frame loop.
          // Record just the state boundaries and plateau, including the short drift pulse.
          const images: Record<string, string> = {};
          function recordBoost(kind: string) {
            const samples: Array<{state: string, frame: number, clip: string, nodes: ReturnType<typeof pose>, fireVisible: boolean, smokePortVisible: boolean}> = [];
            let fired = false;
            let previous = "";
            for (let frame = 1; frame < 2500; frame++) {
              const state = drive({ throttle: 1, boost: kind === "nitro" && frame === 1 });
              if (frame === 1) fired = state.boosting && state.boostKind === kind;
              if (animator.state !== previous || frame === 400) {
                if (kind === "nitro" && animator.state !== previous) {
                  game.world.render();
                  images[animator.state] = game.world.renderer.domElement.toDataURL("image/jpeg", 0.85).split(",")[1];
                }
                samples.push({ state: animator.state, frame, clip: animator.getDebugState().activeClip, nodes: pose(),
                  fireVisible: kartView.model.getObjectByName("mod1a1").visible,
                  smokePortVisible: kartView.model.getObjectByName("mod1d1").visible });
              }
              previous = animator.state;
              if (animator.state === "idle") break;
            }
            return { fired, samples };
          }
          const initial = id === "cotton19" ? pose() : [];
          for (let i = 0; i < 200; i++) drive({ throttle: 1, steer: 1, drift: true });
          for (let i = 0; i < 1000 && vehicle.state.drifting; i++) drive({ throttle: 1, steer: -1 });
          drive({});
          const trailVertices = kartView.trailGeometry.drawRange.count;
          let drift, nitro;
          if (id === "cotton19") {
            drift = recordBoost("drift");
            vehicle.resetPose(grid.x, grid.y, grid.z, grid.yaw, 12);
            drive({});
            vehicle.n2oChargesValue = 1;
            nitro = recordBoost("nitro");
          }
          const readExhaust = () => ({
            transform: animator.state,
            boost: vehicle.state.boostKind,
            flames: exhaust.flames.filter((flame: any) => flame.root.visible).map((flame: any) => flame.root.parent.name),
            jets: exhaust.lightJets.filter((jet: any) => jet.root.visible).map((jet: any) => jet.port.name),
          });
          const capture = (name: string) => {
            game.world.render();
            images[name] = game.world.renderer.domElement.toDataURL("image/jpeg", 0.85).split(",")[1];
          };
          let srMini, srNitro, srEnd, fourPort;
          if (id === "cotton6" || id === "bike1") {
            drive({ throttle: 1 });
            for (let frame = 0; frame < 90; frame++) drive({ throttle: 1 });
            srMini = readExhaust();
            if (id === "cotton6") capture("sr-mini");
            vehicle.resetPose(grid.x, grid.y, grid.z, grid.yaw, 12);
            drive({});
            vehicle.n2oChargesValue = 1;
            drive({ throttle: 1, boost: true });
            for (let frame = 0; frame < 1300 && animator.state !== "boost"; frame++) drive({ throttle: 1 });
            srNitro = readExhaust();
            if (id === "cotton6") capture("sr-nitro");
            for (let frame = 0; frame < 3200 && animator.state !== "idle"; frame++) drive({});
            srEnd = readExhaust();
          } else if (id === "cotton4" || id === "cotton5" || id === "panda2") {
            vehicle.resetPose(grid.x, grid.y, grid.z, grid.yaw, 12);
            drive({});
            vehicle.n2oChargesValue = 1;
            drive({ throttle: 1, boost: true });
            for (let frame = 0; frame < 100; frame++) drive({ throttle: 1 });
            fourPort = readExhaust();
            if (id === "cotton4" || id === "panda2") capture("four-port");
          }
          return { images, rig: kartView.rigInfo, initial, drift, nitro, ports, flames, jets, smokePerPort, trailVertices,
            srMini, srNitro, srEnd, fourPort,
            smokeColor,
            uniqueSmokePool: new Set(smokeSprites).size === sceneSprites.length && sceneSprites.every((s: any) => smokeSprites.includes(s)),
            waveInstances: [exhaust.wave, exhaust.driftWave].filter(Boolean).map((effect: any) =>
              effect.root.parent.children.filter((node: any) => node === effect.root).length),
            shadowVisible: kartView.shadow.visible };
        }, id);
        const { images, ...trace } = result;
        for (const [name, image] of Object.entries(images)) {
          await testInfo.attach(`${id}-${name}`, { body: Buffer.from(image, "base64"), contentType: "image/jpeg" });
        }
        await testInfo.attach(`${id}-race`, { body: JSON.stringify(trace), contentType: "application/json" });
        expect(result.rig.kartId).toBe(id);
        expect(result.rig.modelUrl).toBe(path);
        expect(result.rig.hasRider).toBe(true);
        expect(result.rig.hasHandle).toBe(true);
        expect(result.rig.wheelCount).toBe(4);
        expect(result.ports).toEqual(result.rig.ports);
        expect(result.ports.length).toBe(id === "cotton1" ? 1 : 2);
        const sr = id === "cotton6" || id === "bike1";
        if (id === "panda2") {
          expect(result.rig.firePorts).toEqual(["port0", "port1", "fire0", "fire2"]);
        }
        const nitroOnly = result.rig.booster?.nitroOnlyTransform ?? false;
        expect(result.flames).toEqual(
          !sr && !nitroOnly && result.rig.firePorts.length ? result.rig.firePorts : result.ports,
        );
        if (result.rig.firePorts.length && (sr || nitroOnly)) {
          expect(result.jets).toEqual(result.rig.firePorts);
        }
        if (sr) {
          expect(result.srMini).toEqual({ transform: "idle", boost: "drift", flames: result.ports, jets: [] });
          expect(result.srNitro).toEqual({ transform: "boost", boost: "nitro", flames: [], jets: result.rig.firePorts });
          expect(result.srEnd).toEqual({ transform: "idle", boost: "none", flames: [], jets: [] });
        }
        if (id === "cotton4" || id === "cotton5") {
          expect(result.fourPort).toEqual({ transform: "idle", boost: "nitro",
            flames: ["port0", "port1", "fire0", "fire1"], jets: [] });
        }
        if (id === "panda2") {
          expect(result.fourPort).toEqual({ transform: "idle", boost: "nitro",
            flames: ["port0", "port1", "fire0", "fire2"], jets: [] });
        }
        expect(result.waveInstances.every((count: number) => count === 1)).toBe(true);
        expect(result.waveInstances).toHaveLength(result.rig.booster?.driftWave ? 2 : 1);
        expect(result.uniqueSmokePool).toBe(true);
        expect(result.smokePerPort).toEqual(result.ports.map(() => 1));
        expect(result.smokeColor).toBe(0xffffff);
        expect(result.shadowVisible).toBe(true);
        expect(result.trailVertices).toBeGreaterThan(0);
        if (id === "cotton19") {
          expect(result.nitro).toBeDefined();
          expect(result.drift).toBeDefined();
        }
        if (result.drift) {
          expect(result.drift.fired).toBe(true);
          expect(result.drift.samples.map(s => s.state)).toEqual(["idle"]);
          expect(result.drift.samples[0].fireVisible).toBe(false);
          expect(result.drift.samples[0].smokePortVisible).toBe(true);
        }
        for (const run of [result.nitro]) {
          if (!run) continue;
          expect(run.fired).toBe(true);
          const states = run.samples.filter((sample, index, all) => !index || sample.state !== all[index - 1].state);
          expect(states.map(s => s.state)).toEqual(["transformIn", "boost", "transformOut", "idle"]);
          const [, boost, out, idle] = states;
          expect(boost.frame * 0.002).toBeCloseTo(0.566, 2);
          expect((idle.frame - out.frame + 1) * 0.002).toBeCloseTo(1, 2);
          expect(boost.fireVisible).toBe(true);
          expect(boost.smokePortVisible).toBe(false);
          expect(idle.fireVisible).toBe(false);
          expect(idle.smokePortVisible).toBe(true);
          for (const [index, node] of boost.nodes.entries()) {
            const original = result.initial[index];
            expect(node).not.toEqual(original);
            expect(node.visible).toBe(original.visible);
            const hold = run.samples.find(s => s.frame === 400 && s.state === "boost");
            if (hold && boost.clip === "f01") expect(hold.nodes[index]).toEqual(node);
            // First f03 frame starts at the extended pose. The last frame is close
            // to rest (the source leaves ~3% residual scale on mod1b1/mod1b2).
            for (const prop of ["p", "q", "s"] as const) {
              node[prop].forEach((value: number, axis: number) => {
                expect(Math.abs(out.nodes[index][prop][axis] - value)).toBeLessThan(0.08);
                expect(Math.abs(idle.nodes[index][prop][axis] - original[prop][axis])).toBeLessThan(0.04);
              });
            }
          }
        }
        await page.evaluate(() => (window as any).kartGame.quit());
      }
      expect(errors).toEqual([]);
    } finally {
      await browser?.close();
      await vite.close();
    }
  });

  test("Cotton SR samples the solo controllers at each visible nozzle and clears interrupted effects", async ({}, testInfo) => {
    const vite = await createServer({ logLevel: "silent", server: { host: "127.0.0.1", port: PORT + 3, strictPort: true } });
    let browser: Browser | undefined;
    try {
      await vite.listen();
      browser = await chromium.launch({ executablePath: chromeExecutable(), args: ["--ignore-gpu-blocklist"] });
      const page = await browser.newPage({ viewport: { width: 960, height: 720 } });
      await page.goto(vite.resolvedUrls!.local[0]);
      await page.waitForFunction(() => (window as any).kartGame?.karts().includes("cotton6"));
      const trace = await page.evaluate(async () => {
        await (window as any).kartGame.startTrack("village", "cotton6");
        const { game, world, kartView } = (window as any).__kartDebug;
        cancelAnimationFrame(game.animationFrame);
        game.updateGrid(10);
        const initial = game.vehicle.state;
        const road = world.route.query(initial.x, initial.z);
        let count = 0;
        let previous = "none";
        function present(kind: string, ms: number, deltaMs: number) {
          if (kind !== previous && kind !== "none") count++;
          previous = kind;
          const state = { ...initial, boostKind: kind, boostElapsed: ms / 1000, boosting: kind !== "none", boostCount: count };
          kartView.update(state, deltaMs / 1000, road);
          return state;
        }
        function read() {
          const ex = kartView.exhaust;
          return {
            sequence: kartView.animator.activeSequence, wave: ex.wave.root.visible,
            flames: ex.flames.filter((f: any) => f.root.visible).map((f: any) => f.port.name),
            jets: ex.lightJets.map((j: any) => {
              const cone = j.booster.root.getObjectByProperty("isMesh", true);
              const flare = j.flare.root.getObjectByProperty("isSprite", true);
              return { port: j.port.name, portVisible: j.port.visible, lit: j.root.visible,
                cone: cone.material.opacity, halo: flare.material.opacity, core: j.core.material.opacity,
                scale: flare.parent.scale.x, uv: cone.material.map.offset.toArray() };
            }),
          };
        }
        const rigs = kartView.exhaust.lightJets;
        const sources = rigs.map((j: any) => {
          const { material: cone } = j.booster.root.getObjectByProperty("isMesh", true);
          const { material: flare } = j.flare.root.getObjectByProperty("isSprite", true);
          return [cone.userData.source, flare.userData.source, cone.blending, flare.blending,
            j.core.isSprite && j.core.material.map === flare.map];
        });
        const samples: Record<number, ReturnType<typeof read>> = {};
        let last = 0;
        for (const ms of [32, 34, 565, 567, 633, 650, 667, 700, 833, 1000, 1300, 1600, 4966, 4983, 5000]) {
          present("nitro", ms, ms - last);
          samples[ms] = read();
          last = ms;
        }
        present("none", 0, 2);
        const closing = read();
        present("drift", 2, 2);
        const miniDuringRetraction = read();
        const lit = present("nitro", 650, 650);
        rigs[1].port.visible = false;
        kartView.updateExhaust(lit, 0);
        const masked = read();
        present("none", 0, 2);
        const cutDuringOpening = read();
        kartView.resetTrail();
        present("nitro", 840, 840);
        world.render();
        await kartView.load(game.karts.find((k: KartCatalogEntry) => k.id === "cotton1"));
        present("nitro", 850, 10);
        const switched = { ...read(), detached: rigs.every((j: any) => !j.root.parent) };
        return { sources, samples, closing, miniDuringRetraction, masked, cutDuringOpening, switched };
      });
      await testInfo.attach("nozzle-controllers", { body: JSON.stringify(trace), contentType: "application/json" });
      const ports = ["mod1a1", "mod1a2", "mod1a3", "mod2a", "mod2b"];
      expect(trace.sources).toEqual(ports.map(() => ["effect.rho/booster/cotton6/booster.1s",
        "effect.rho/boosterFlare/cotton6/booster.1s", AdditiveBlending, AdditiveBlending, true]));
      for (const [stamp, sample] of Object.entries(trace.samples)) {
        const ms = Number(stamp);
        expect(sample.sequence).toBe(ms < 666 ? "f01" : "f02");
        expect(sample.wave).toBe(true);
        expect(sample.flames).toEqual([]);
        expect(sample.jets.map((j: any) => j.port)).toEqual(ports);
        for (const jet of sample.jets) {
          expect(jet.portVisible).toBe(ms >= 566);
          expect(jet.lit).toBe(ms > 633 && ms < 5000);
          if (ms < 566) continue;
          const fade = Math.min(1, (5000 - ms) / 34);
          const alpha = (riseMs: number) => Math.min(fade, Math.max(0, (ms - 633) / riseMs));
          expect(jet.cone).toBeCloseTo(alpha(33), 4);
          expect(jet.core).toBeCloseTo(alpha(33), 4);
          expect(jet.halo).toBeCloseTo(alpha(200), 4);
        }
      }
      for (const jet of trace.samples[1300].jets) expect(jet.scale).toBeCloseTo(3.2935, 3);
      for (const jet of trace.samples[1600].jets) expect(jet.scale).toBeCloseTo(5.587, 3);
      for (const jet of trace.samples[700].jets) expect(jet.uv).toEqual([0, 0.5]);
      expect(trace.closing.sequence).toBe("f03");
      for (const sample of [trace.closing, trace.cutDuringOpening, trace.miniDuringRetraction]) {
        expect(sample.wave).toBe(false);
        expect(sample.jets.every((j: any) => !j.lit && !j.core)).toBe(true);
      }
      expect(trace.miniDuringRetraction.sequence).toBe("f00");
      expect(trace.miniDuringRetraction.flames).toEqual(["mod1c", "mod1d"]);
      expect(trace.masked.jets.filter((j: any) => j.lit).map((j: any) => j.port)).toEqual(ports.filter(p => p !== "mod1a2"));
      expect(trace.switched).toMatchObject({ detached: true, flames: ["port0"], jets: [], wave: true });
    } finally {
      await browser?.close();
      await vite.close();
    }
  });

  test("classic 4 tracks (village, forest, desert, ice) start and accelerate without regression", async () => {
    test.setTimeout(180_000);
    const vite = await createServer({
      logLevel: "silent",
      server: { host: "127.0.0.1", port: PORT + 1, strictPort: true, hmr: false },
    });
    let browser: Browser | undefined;
    const pageErrors: string[] = [];

    try {
      await vite.listen();
      browser = await chromium.launch({
        executablePath: chromeExecutable(),
        args: ["--ignore-gpu-blocklist"],
      });
      const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
      page.setDefaultTimeout(30_000);
      page.on("pageerror", (error) => pageErrors.push(error.message));

      await page.goto(vite.resolvedUrls!.local[0]);
      await page.waitForFunction(() => Boolean((window as any).kartGame));

      for (const trackId of ["village", "forest", "desert", "ice"] as const) {
        await page.evaluate((id) => (window as any).kartGame.startTrack(id), trackId);
        await page.waitForFunction(() => (window as any).kartGame.snapshot().phase === "countdown");
        // Fast-forward countdown intro in game loop to reach racing promptly.
        await page.evaluate(() => {
          (window as any).__kartDebug.game.gridElapsed = 6.5;
        });
        await page.waitForFunction(() => (window as any).kartGame.snapshot().phase === "racing");
        await page.keyboard.down("ArrowUp");
        await page.waitForFunction(() => (window as any).kartGame.snapshot().speedKmh > 15);
        await page.keyboard.up("ArrowUp");
        const snap = await page.evaluate(() => (window as any).kartGame.snapshot());
        expect(snap.track).toBe(trackId);
        expect(snap.kart).toBe("cotton1");
        expect(snap.speedKmh).toBeGreaterThan(15);
        await page.evaluate(() => (window as any).kartGame.quit());
      }

      expect(pageErrors).toEqual([]);
      await page.close();
    } finally {
      await browser?.close();
      await vite.close();
    }
  });
});
