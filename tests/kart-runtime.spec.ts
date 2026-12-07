import { existsSync } from "node:fs";
import { chromium, type Browser, type Page } from "playwright";
import { expect, test } from "playwright/test";
import {
  AnimationClip,
  Group,
  Mesh,
  MeshBasicMaterial,
  BoxGeometry,
  Scene,
  VectorKeyframeTrack,
} from "three";
import { createServer } from "vite";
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
        durationMs: 200,
        visibility: [
          {
            node: "mod1b1",
            keys: [
              { t: 0, visible: false },
              { t: 50, visible: true },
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
              { t: 150, visible: false },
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
                    { t: 40, visible: true },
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
                    { t: 100, visible: false },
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
            wheels: ["wheel0", "wheel1", "wheel2", "wheel3"],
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

  test("menu search/batching/persistence, kart switching, transform animation, missing rig, hideChar, load errors & race", async () => {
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

      // 1. Open kart picker: verify exported-only + batched DOM (< 60 nodes, NOT 1320).
      await page.locator('[data-menu-action="karts"]').first().click();
      await expect(page.locator("[data-kart-count]")).toHaveText("1320 / 1320");
      const initialRendered = await page.locator("[data-kart-id]").count();
      expect(initialRendered).toBeGreaterThan(0);
      expect(initialRendered).toBeLessThanOrEqual(60);

      // Clicking load-more appends next batch.
      await page.locator('[data-menu-action="more-karts"]').click();
      expect(await page.locator("[data-kart-id]").count()).toBeGreaterThan(initialRendered);

      // Non-exported kart must not appear even when searched explicitly.
      await page.locator("[data-kart-search]").fill("not_selectable");
      await expect(page.locator("[data-kart-id]")).toHaveCount(0);
      await expect(page.locator("[data-no-matches]")).toBeVisible();

      // Filter by grade + search for cotton19_fixture and select it.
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
      await page.locator('[data-menu-action="room"]').first().click();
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
      expect(hideCharInfo.riderNull).toBe(true);
      expect(hideCharInfo.rigInfo.hideCharacter).toBe(true);
      expect(hideCharInfo.rigInfo.hasRider).toBe(false);
      expect(hideCharInfo.rigInfo.linkCharacterId).toBe("special_char_7");

      // 5. Switch to broken_kart: must show error containing kart id & modelUrl, NOT reuse old model or cotton1.
      await page.evaluate(() => (window as any).kartGame.quit());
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
      expect(afterErrorState.kart).toBeNull();
      expect(afterErrorState.modelChildren).toBe(0);

      // 6. Concurrent load race: slow first load must not overwrite faster second load.
      await page.route("**/assets/karts/slow_race_kart/kart.gltf", async (route) => {
        await new Promise((resolve) => setTimeout(resolve, 250));
        await route.fulfill({
          contentType: "model/gltf+json",
          body: JSON.stringify(
            createSyntheticKartGltf({ includeHandle: false, includeWheels: false, portNames: [] }),
          ),
        });
      });
      const raceResult = await page.evaluate(async () => {
        const { kartView } = (window as any).__kartDebug;
        const slowEntry = {
          id: "slow_race_kart",
          name: "slow_race_kart",
          displayName: "Slow",
          itemId: null,
          status: "exported",
          reason: null,
          grade: 1,
          engineGrade: 1,
          kartType: 1,
          subCat: 1,
          orgColorId: 1,
          baseKart: null,
          addonId: null,
          hideChar: true,
          linkCharacterId: null,
          modelUrl: "/assets/karts/slow_race_kart/kart.gltf",
          metaUrl: null,
        };
        const fastEntry = {
          ...slowEntry,
          id: "cotton1",
          name: "cotton1",
          displayName: "棉花糖 C1",
          hideChar: false,
          modelUrl: "/assets/karts/cotton1/kart.gltf",
          metaUrl: "/assets/karts/cotton1/kart_meta.json",
        };
        const p1 = kartView.load(slowEntry);
        const p2 = kartView.load(fastEntry);
        await Promise.all([p1, p2]);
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
