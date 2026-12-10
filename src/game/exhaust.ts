import {
  AdditiveBlending,
  type AnimationAction,
  AnimationClip,
  AnimationMixer,
  type BufferGeometry,
  Group,
  LoopOnce,
  type Material,
  Mesh,
  MeshBasicMaterial,
  NormalBlending,
  NumberKeyframeTrack,
  type Object3D,
  type Scene,
  Sprite,
  SpriteMaterial,
  SRGBColorSpace,
  type Texture,
  Vector3,
} from "three";
import type { GLTF } from "three/addons/loaders/GLTFLoader.js";
import type { KartCatalogEntry, KartMeta, KartTransformState } from "../types";
import type { VehicleState } from "./vehicle";

export interface BoosterAsset {
  id: string;
  url: string;
  flareUrl: string | null;
  source: string;
}

export interface KartBoosterProfile {
  nitroOnlyTransform: boolean;
  normal: BoosterAsset[];
  nitro: BoosterAsset[];
  wave: BoosterAsset;
  driftWave: BoosterAsset | null;
  fallback: boolean;
  warnings: string[];
}

export const DEFAULT_BOOSTER_ASSET: BoosterAsset = {
  id: "default",
  url: "/assets/effects/default-booster.glb",
  flareUrl: null,
  source: "effect.rho/booster/default/booster.1s",
};

export const DEFAULT_WAVE_ASSET: BoosterAsset = {
  id: "effect",
  url: "/assets/effects/default-wave.glb",
  flareUrl: null,
  source: "effect.rho/boosterWave/effect.1s",
};

const COTTON6_BOOSTER_ASSET: BoosterAsset = {
  id: "cotton6",
  url: "/assets/effects/sr/sr-cotton6-booster.glb",
  flareUrl: "/assets/effects/sr/sr-cotton6-flare.glb",
  source: "effect.rho/booster/cotton6/booster.1s",
};

const GF3044_EFFECT_BASE = "/assets/effects/gf3044";
const GF3044_BOOSTER_STYLES = new Set([
  "8soon", "8main", "8sub", "85main", "85sub",
  "9soon", "9main", "9sub",
  "10soon1", "10main1", "10main", "10sub1",
  "11soon", "11main1", "11main2", "11sub",
  "12soon", "12main1", "12main2",
]);
const GF3044_WAVE_STYLES = new Set(["boost8", "driftBoost9"]);

function assetForBooster(style: string): BoosterAsset | null {
  if (style === "default") return DEFAULT_BOOSTER_ASSET;
  if (style === "cotton6") return COTTON6_BOOSTER_ASSET;
  if (!GF3044_BOOSTER_STYLES.has(style)) return null;
  return {
    id: style,
    url: `${GF3044_EFFECT_BASE}/${style}-booster.glb`,
    flareUrl: null,
    source: `effect.rho/booster/${style}/booster.1s`,
  };
}

function assetForWave(style: string): BoosterAsset | null {
  if (style === "effect" || style === "default") return DEFAULT_WAVE_ASSET;
  if (!GF3044_WAVE_STYLES.has(style)) return null;
  return {
    id: style,
    url: `${GF3044_EFFECT_BASE}/${style}-wave.glb`,
    flareUrl: null,
    source: `effect.rho/boosterWave/${style}.1s`,
  };
}

function stringParameter(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function rigPortCount(meta: KartMeta | null, key: "ports" | "firePorts"): number {
  const value = meta?.rig && key in meta.rig ? meta.rig[key] : null;
  return Array.isArray(value) ? value.length : 0;
}

export function classicKartBoosterProfile(
  kart: Pick<KartCatalogEntry, "grade">,
  meta: KartMeta | null,
  warnings: string[] = [],
): KartBoosterProfile {
  const parameters = meta?.parameters ?? {};
  const transformEnabled = meta?.transform?.enabled === true;
  const boosterType = stringParameter(parameters.BoosterType);
  const usesCotton6 = transformEnabled && boosterType === "cotton6";
  const normalCount = Math.max(1, rigPortCount(meta, "ports"));
  const nitroCount = rigPortCount(meta, "firePorts");
  return {
    nitroOnlyTransform: transformEnabled && (usesCotton6 || kart.grade === 6),
    normal: Array.from({ length: normalCount }, () => DEFAULT_BOOSTER_ASSET),
    nitro: Array.from({ length: nitroCount }, () => DEFAULT_BOOSTER_ASSET),
    wave: DEFAULT_WAVE_ASSET,
    driftWave: null,
    fallback: true,
    warnings,
  };
}

export function resolveKartBoosterProfile(
  kart: Pick<KartCatalogEntry, "grade">,
  meta: KartMeta | null,
): KartBoosterProfile {
  const parameters = meta?.parameters ?? {};
  const transformEnabled = meta?.transform?.enabled === true;
  const globalBooster = stringParameter(parameters.BoosterType) ?? "default";
  const normalCount = Math.max(1, rigPortCount(meta, "ports"));
  const nitroCount = rigPortCount(meta, "firePorts");
  const normalIds = Array.from({ length: normalCount }, (_, index) => {
    if (index < 2) {
      return stringParameter(parameters[`BoosterType${index}`]) ?? globalBooster;
    }
    return stringParameter(parameters.BoosterType0) ?? globalBooster;
  });
  const nitroIds = Array.from({ length: nitroCount }, (_, index) =>
    stringParameter(parameters[`BoosterType${index + 2}`]) ?? globalBooster,
  );
  const normalAssets = normalIds.map((id) =>
    id === "cotton6" && !transformEnabled ? DEFAULT_BOOSTER_ASSET : assetForBooster(id),
  );
  const nitroAssets = nitroIds.map(assetForBooster);
  const waveId = stringParameter(parameters.BoosterWaveType);
  const driftWaveId = stringParameter(parameters.driftBoostEffectType);
  const wave = waveId ? assetForWave(waveId) : DEFAULT_WAVE_ASSET;
  const driftWave = driftWaveId ? assetForWave(driftWaveId) : null;
  const missing = [
    ...normalIds.filter((id, index) => !normalAssets[index]).map((id) => `BoosterType:${id}`),
    ...nitroIds.filter((id, index) => !nitroAssets[index]).map((id) => `BoosterTypeN:${id}`),
    ...(waveId && !wave ? [`BoosterWaveType:${waveId}`] : []),
    ...(driftWaveId && !driftWave ? [`driftBoostEffectType:${driftWaveId}`] : []),
  ];

  if (missing.length > 0) {
    const warnings = [
      `Booster effect assets unavailable (${[...new Set(missing)].join(", ")}); using the classic default group.`,
    ];
    return classicKartBoosterProfile(kart, meta, warnings);
  }

  return {
    nitroOnlyTransform: transformEnabled,
    normal: normalAssets as BoosterAsset[],
    nitro: nitroAssets as BoosterAsset[],
    wave: wave ?? DEFAULT_WAVE_ASSET,
    driftWave,
    fallback: false,
    warnings: [],
  };
}

type Atlas = {
  texture: Texture;
  frames: Array<[number, number, number]>;
  period: number;
};

interface ExhaustPuff {
  sprite: Sprite;
  direction: Vector3;
  inherited: Vector3;
  age: number;
}

interface PortEmitter {
  port: Object3D;
  puffs: ExhaustPuff[];
  lastPort: Vector3;
  portPosition: Vector3;
  hasLastPort: boolean;
  nextEmission: number;
  puffIndex: number;
}

interface NitroNozzleRig {
  port: Object3D;
  root: Group;
  booster: BoosterEffect;
  flare: BoosterEffect | null;
  core: Sprite | null;
}

interface KartExhaustOptions {
  visibilityRoot?: Object3D;
  nitroOnlyTransform?: boolean;
  ordinaryBoosters?: GLTF[];
  nitroBoosters?: GLTF[];
  nitroFlares?: Array<GLTF | null>;
  driftWave?: GLTF | null;
}

const SMOKE_ALPHA = 125 / 255;
const SMOKE_LIFETIME = 0.24;
const SMOKE_COLOR = 0xffffff;

function cloneEffectRoot(source: Group): Group {
  const cloned = source.clone(true);
  cloned.traverse((node) => {
    if (node instanceof Mesh) {
      if (Array.isArray(node.material)) {
        node.material = node.material.map((material) => material.clone());
      } else if (node.material) {
        node.material = node.material.clone();
      }
    } else if (node instanceof Sprite && node.material) {
      node.material = node.material.clone();
    }
  });
  return cloned;
}

function collectDisposableResources(
  root: Object3D,
  geometries: Set<BufferGeometry>,
  materials: Set<Material>,
  textures: Set<Texture>,
) {
  root.traverse((node) => {
    if (node instanceof Mesh) {
      if (node.geometry) geometries.add(node.geometry);
      const list = Array.isArray(node.material) ? node.material : [node.material];
      for (const material of list) {
        if (!material) continue;
        materials.add(material);
        const map = (material as MeshBasicMaterial).map;
        if (map) textures.add(map);
      }
    } else if (node instanceof Sprite && node.material) {
      materials.add(node.material);
      if (node.material.map) textures.add(node.material.map);
    }
  });
}

function isPortVisible(port: Object3D, stopAt?: Object3D): boolean {
  let current: Object3D | null = port;
  while (current) {
    if (!current.visible) return false;
    if (current === stopAt) break;
    current = current.parent;
  }
  return true;
}

function convertBillboardMeshesToSprites(root: Group) {
  const meshes: Mesh[] = [];
  root.traverse((node) => {
    if (!(node instanceof Mesh)) return;
    const material = Array.isArray(node.material) ? node.material[0] : node.material;
    const isBillboard =
      node.userData?.billboard === true ||
      node.parent?.userData?.billboard === true ||
      material?.userData?.billboard === true;
    if (isBillboard) meshes.push(node);
  });

  const size = new Vector3();
  const center = new Vector3();

  for (const mesh of meshes) {
    const parent = mesh.parent;
    if (!parent) continue;
    const sourceMaterial = (
      Array.isArray(mesh.material) ? mesh.material[0] : mesh.material
    ) as MeshBasicMaterial | undefined;
    if (!sourceMaterial) continue;

    mesh.geometry.computeBoundingBox();
    const bounds = mesh.geometry.boundingBox!;
    bounds.getSize(size);
    bounds.getCenter(center);

    const spriteMaterial = new SpriteMaterial({
      map: sourceMaterial.map ?? null,
      color: sourceMaterial.color ? sourceMaterial.color.clone() : 0xffffff,
      transparent: true,
      blending: sourceMaterial.userData?.additive ? AdditiveBlending : NormalBlending,
      depthWrite: false,
      depthTest: true,
      toneMapped: false,
    });
    spriteMaterial.userData = { ...sourceMaterial.userData, billboard: true };

    const sprite = new Sprite(spriteMaterial);
    sprite.name = mesh.name || "billboard-flare";
    mesh.updateMatrix();
    sprite.position.copy(center).applyMatrix4(mesh.matrix);
    sprite.scale.set(size.x * mesh.scale.x, size.y * mesh.scale.y, 1);
    sprite.renderOrder = 6;
    sprite.userData = { ...mesh.userData, billboard: true };

    parent.add(sprite);
    parent.remove(mesh);
    mesh.geometry.dispose();
    sourceMaterial.dispose();
  }
}

class BoosterEffect {
  readonly root: Group;
  readonly port: Object3D;
  private readonly mixer: AnimationMixer;
  private readonly action: AnimationAction;
  private readonly atlases: Atlas[] = [];
  private readonly materials = new Set<MeshBasicMaterial | SpriteMaterial>();

  constructor(
    port: Object3D,
    root: Group,
    sourceClip: AnimationClip | undefined,
    renderOrder = 5,
  ) {
    this.port = port;
    this.root = root;
    this.root.visible = false;
    port.add(this.root);

    const clip = sourceClip ? sourceClip.clone() : new AnimationClip("effect", 0, []);
    let clamped = false;

    this.root.traverse((node) => {
      if (!(node instanceof Mesh) && !(node instanceof Sprite)) return;
      node.renderOrder = renderOrder;
      const material = node.material as MeshBasicMaterial | SpriteMaterial | undefined;
      if (!material || this.materials.has(material)) return;
      this.materials.add(material);
      material.transparent = true;
      material.depthWrite = false;
      material.toneMapped = false;
      const { additive, cycleMode, uvScale, uvFrames, uvPeriodMs, opacityFrames } = material.userData;
      if (additive) material.blending = AdditiveBlending;
      if (cycleMode === 2) clamped = true;
      if (uvFrames && material.map) {
        if (uvScale) material.map.repeat.fromArray(uvScale);
        this.atlases.push({ texture: material.map, frames: uvFrames, period: uvPeriodMs });
      }
      if (opacityFrames) {
        const keys: Array<[number, number]> = opacityFrames;
        clip.tracks.push(
          new NumberKeyframeTrack(
            node.uuid + ".material.opacity",
            keys.map(([ms]) => ms / 1000),
            keys.map(([, value]) => value),
          ),
        );
      }
    });

    clip.resetDuration();
    this.mixer = new AnimationMixer(this.root);
    this.action = this.mixer.clipAction(clip);
    if (clamped) {
      this.action.setLoop(LoopOnce, 1);
      this.action.clampWhenFinished = true;
    }
    this.action.play();
  }

  get maxOpacity(): number {
    let peak = 0;
    for (const material of this.materials) peak = Math.max(peak, material.opacity);
    return peak;
  }

  get primaryTexture(): Texture | null {
    for (const material of this.materials) {
      if (material.map) return material.map;
    }
    return null;
  }

  sample(time: number, restart: boolean) {
    if (restart) this.action.reset().play();
    // setTime rewinds the action clock but a previously clamped LoopOnce
    // action can still be paused when this port becomes visible again.
    this.action.paused = false;
    this.mixer.setTime(time);
    for (const atlas of this.atlases) {
      const ms = (time * 1000) % atlas.period;
      let index = 0;
      while (index + 1 < atlas.frames.length && atlas.frames[index + 1][0] <= ms) index++;
      const [, x, y] = atlas.frames[index];
      atlas.texture.offset.set(x, y);
    }
  }

  dispose() {
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.root);
    this.root.removeFromParent();
  }
}

function createNitroNozzleRigs(
  ports: Object3D[],
  boosters: GLTF[],
  flares: Array<GLTF | null>,
  usedScenes: Set<Group>,
): NitroNozzleRig[] {
  for (const flare of new Set(flares.filter((entry): entry is GLTF => entry !== null))) {
    convertBillboardMeshesToSprites(flare.scene);
  }
  return ports.map((port, index) => {
    const boosterGltf = boosters[index] ?? boosters[0];
    const flareGltf = flares[index] ?? null;
    if (!boosterGltf) throw new Error("Nitro nozzle has no booster asset");
    const root = new Group();
    root.name = flareGltf ? "sr-nitro-jet" : "nitro-jet";
    root.visible = false;
    port.add(root);

    const boosterRoot = takeEffectRoot(boosterGltf.scene, usedScenes);
    const booster = new BoosterEffect(root, boosterRoot, boosterGltf.animations[0], 5);
    booster.root.visible = true;

    let flare: BoosterEffect | null = null;
    let core: Sprite | null = null;
    if (flareGltf) {
      const flareRoot = takeEffectRoot(flareGltf.scene, usedScenes);
      flare = new BoosterEffect(root, flareRoot, flareGltf.animations[0], 6);
      flare.root.visible = true;

      const flareTexture = flare.primaryTexture;
      if (flareTexture) {
        const coreMaterial = new SpriteMaterial({
          map: flareTexture,
          color: 0xfff6dc,
          transparent: true,
          opacity: 0,
          blending: AdditiveBlending,
          depthWrite: false,
          depthTest: true,
          toneMapped: false,
        });
        coreMaterial.userData = { additive: true, billboard: true, role: "nozzle-core" };
        core = new Sprite(coreMaterial);
        core.name = "sr-nozzle-core";
        // Retain a white-hot centre at the flare's original 0.15 m diameter
        // while the authored outer halo expands to 5.587 times that size.
        core.scale.set(0.15, 0.15, 1);
        core.renderOrder = 7;
        core.userData = { billboard: true, role: "nozzle-core" };
        root.add(core);
      }
    }

    return { port, root, booster, flare, core };
  });
}

function takeEffectRoot(source: Group, usedScenes: Set<Group>): Group {
  if (!usedScenes.has(source)) {
    usedScenes.add(source);
    return source;
  }
  return cloneEffectRoot(source);
}

export class KartExhaust {
  private readonly emitters: PortEmitter[] = [];
  private readonly flames: BoosterEffect[] = [];
  private readonly lightJets: NitroNozzleRig[];
  private readonly wave: BoosterEffect | null;
  private readonly driftWave: BoosterEffect | null;
  private ignition = -1;
  private nitroStart: number | null = null;

  constructor(
    ports: Object3D[],
    firePorts: Object3D[],
    body: Object3D,
    booster: GLTF,
    wave: GLTF,
    private readonly smoke: Texture,
    scene: Scene,
    private readonly options: KartExhaustOptions = {},
  ) {
    const nitroOnly = Boolean(options.nitroOnlyTransform);

    const boostPorts = firePorts.length ? firePorts : ports;
    const flamePorts = nitroOnly ? ports : boostPorts;
    const usedScenes = new Set<Group>();

    if (nitroOnly && firePorts.length) {
      const nitroBoosters = firePorts.map((_, index) =>
        options.nitroBoosters?.[index] ?? options.nitroBoosters?.[0] ?? booster,
      );
      const nitroFlares = firePorts.map((_, index) => options.nitroFlares?.[index] ?? null);
      this.lightJets = createNitroNozzleRigs(firePorts, nitroBoosters, nitroFlares, usedScenes);
    } else {
      this.lightJets = [];
    }

    if (flamePorts.length === 0 && this.lightJets.length === 0) {
      this.wave = null;
      this.driftWave = null;
      return;
    }

    this.wave = new BoosterEffect(body, takeEffectRoot(wave.scene, usedScenes), wave.animations[0], 5);
    this.driftWave = options.driftWave
      ? new BoosterEffect(body, takeEffectRoot(options.driftWave.scene, usedScenes), options.driftWave.animations[0], 5)
      : null;
    smoke.colorSpace = SRGBColorSpace;
    const puffsPerPort = ports.length <= 2 ? 10 : Math.max(4, Math.floor(24 / ports.length));

    flamePorts.forEach((port, index) => {
      const source = options.ordinaryBoosters?.[index] ?? options.ordinaryBoosters?.[0] ?? booster;
      const effectRoot = takeEffectRoot(source.scene, usedScenes);
      this.flames.push(new BoosterEffect(port, effectRoot, source.animations[0], 5));
    });
    for (const port of ports) {
      const puffs: ExhaustPuff[] = [];
      for (let i = 0; i < puffsPerPort; i += 1) {
        const sprite = new Sprite(
          new SpriteMaterial({
            map: smoke,
            color: SMOKE_COLOR,
            transparent: true,
            depthWrite: false,
            toneMapped: false,
          }),
        );
        sprite.visible = false;
        sprite.renderOrder = 4;
        scene.add(sprite);
        puffs.push({
          sprite,
          age: 0,
          direction: new Vector3(),
          inherited: new Vector3(),
        });
      }
      this.emitters.push({
        port,
        puffs,
        lastPort: new Vector3(),
        portPosition: new Vector3(),
        hasLastPort: false,
        nextEmission: 0,
        puffIndex: 0,
      });
    }
  }

  get portCount(): number {
    return this.emitters.length;
  }

  update(state: VehicleState, dt: number, transform: KartTransformState | boolean = "idle") {
    const transformState: KartTransformState =
      typeof transform === "string" ? transform : transform ? "boost" : "idle";
    const lit = state.boostKind !== "none";
    const nitroOnly = Boolean(this.options.nitroOnlyTransform);
    const nitroActive = state.boostKind === "nitro";
    const restart = lit && state.boostCount !== this.ignition;
    if (restart) {
      this.ignition = state.boostCount;
      this.nitroStart = null;
      this.resetSmoke();
    }

    const useNitroRigs = nitroOnly && nitroActive && this.lightJets.length > 0;
    const flamesAllowed = lit && !useNitroRigs;
    for (const flame of this.flames) {
      const visible =
        flamesAllowed && isPortVisible(flame.port, this.options.visibilityRoot);
      flame.root.visible = visible;
      if (visible) flame.sample(state.boostElapsed, restart);
    }

    const allowNitroTransformPorts =
      useNitroRigs && (transformState === "transformIn" || transformState === "boost");
    if (allowNitroTransformPorts) {
      // A chained activation may arrive during retraction. Start the source
      // controllers with the next opening, even if the car already has boost.
      this.nitroStart ??= transformState === "transformIn" ? Math.max(0, state.boostElapsed - dt) : 0;
    } else {
      this.nitroStart = null;
    }
    const nitroEffectTime = Math.max(0, state.boostElapsed - (this.nitroStart ?? 0));
    for (const jet of this.lightJets) {
      const portVisible =
        allowNitroTransformPorts && isPortVisible(jet.port, this.options.visibilityRoot);
      if (!portVisible) {
        jet.root.visible = false;
        if (jet.core) jet.core.material.opacity = 0;
        continue;
      }
      jet.booster.sample(nitroEffectTime, restart);
      jet.flare?.sample(nitroEffectTime, restart);
      const boosterAlpha = jet.booster.maxOpacity;
      const flareAlpha = jet.flare?.maxOpacity ?? 0;
      const litAlpha = Math.max(boosterAlpha, flareAlpha);
      jet.root.visible = litAlpha > 0;
      if (jet.core) {
        jet.core.material.opacity = boosterAlpha;
      }
    }

    const useDriftWave =
      nitroOnly && state.boostKind === "drift" && this.driftWave !== null;
    const activeWave = useDriftWave ? this.driftWave : this.wave;
    const inactiveWave = useDriftWave ? this.wave : this.driftWave;
    if (inactiveWave) inactiveWave.root.visible = false;
    const waveLit = useDriftWave
      ? true
      : nitroOnly
        ? state.boostKind === "start" || (nitroActive && (allowNitroTransformPorts || !this.lightJets.length))
        : lit;
    if (activeWave) {
      activeWave.root.visible = waveLit;
      if (waveLit) activeWave.sample(state.boostElapsed, restart);
    }

    if (lit) {
      return;
    }

    const kmh = Math.hypot(state.speed, state.lateralSpeed) * 3.6;
    const interval = Math.max(0.01, 0.12 - kmh * 0.0003);
    const cos = Math.cos(state.yaw);
    const sin = Math.sin(state.yaw);

    for (const emitter of this.emitters) {
      for (const puff of emitter.puffs) {
        if (puff.sprite.visible) this.advancePuff(puff, dt);
      }
      if (!isPortVisible(emitter.port, this.options.visibilityRoot)) {
        emitter.hasLastPort = false;
        continue;
      }

      emitter.port.updateWorldMatrix(true, false);
      emitter.portPosition.setFromMatrixPosition(emitter.port.matrixWorld);
      if (!emitter.hasLastPort) emitter.lastPort.copy(emitter.portPosition);

      // Space emissions over the travelled segment when rendering below the emission rate.
      emitter.nextEmission -= dt;
      while (emitter.nextEmission <= 0) {
        const age = -emitter.nextEmission;
        emitter.nextEmission += interval;
        if (age >= SMOKE_LIFETIME) continue;
        const puff = emitter.puffs[emitter.puffIndex];
        emitter.puffIndex = (emitter.puffIndex + 1) % emitter.puffs.length;
        puff.age = 0;
        puff.sprite.visible = true;
        puff.direction
          .set(Math.random() * 0.2 - 0.1, -1, Math.random() * 0.2 - 0.1)
          .transformDirection(emitter.port.matrixWorld);
        puff.sprite.position
          .copy(emitter.portPosition)
          .lerp(emitter.lastPort, dt > 0 ? age / dt : 0)
          .addScaledVector(puff.direction, Math.random() * 0.1);
        puff.inherited.set(
          sin * state.speed + cos * state.lateralSpeed,
          0,
          cos * state.speed - sin * state.lateralSpeed,
        );
        this.advancePuff(puff, age);
      }
      emitter.lastPort.copy(emitter.portPosition);
      emitter.hasLastPort = true;
    }
  }

  private advancePuff(puff: ExhaustPuff, dt: number) {
    puff.age += dt;
    puff.sprite.visible = puff.age < SMOKE_LIFETIME;
    if (!puff.sprite.visible) return;
    puff.sprite.position
      .addScaledVector(puff.direction, (5 - puff.age * 0.01) * dt)
      .addScaledVector(puff.inherited, dt);
    puff.inherited.multiplyScalar(Math.pow(0.9, dt));
    puff.sprite.scale.setScalar(0.22 + 0.65 * puff.age);
    puff.sprite.material.opacity = SMOKE_ALPHA * (1 - puff.age / SMOKE_LIFETIME);
  }

  reset() {
    for (const flame of this.flames) {
      flame.root.visible = false;
    }
    for (const jet of this.lightJets) {
      jet.root.visible = false;
      if (jet.core) jet.core.material.opacity = 0;
    }
    if (this.wave) {
      this.wave.root.visible = false;
    }
    if (this.driftWave) {
      this.driftWave.root.visible = false;
    }
    this.ignition = -1;
    this.nitroStart = null;
    this.resetSmoke();
  }

  private resetSmoke() {
    for (const emitter of this.emitters) {
      emitter.hasLastPort = false;
      emitter.nextEmission = 0;
      for (const puff of emitter.puffs) puff.sprite.visible = false;
    }
  }

  dispose() {
    const geometries = new Set<BufferGeometry>();
    const materials = new Set<Material>();
    const textures = new Set<Texture>();

    for (const flame of this.flames) {
      collectDisposableResources(flame.root, geometries, materials, textures);
      flame.dispose();
    }
    for (const jet of this.lightJets) {
      collectDisposableResources(jet.root, geometries, materials, textures);
      jet.booster.dispose();
      jet.flare?.dispose();
      jet.core?.removeFromParent();
      jet.root.removeFromParent();
    }
    for (const emitter of this.emitters) {
      for (const { sprite } of emitter.puffs) {
        sprite.removeFromParent();
        sprite.material.dispose();
      }
    }
    if (this.wave) {
      collectDisposableResources(this.wave.root, geometries, materials, textures);
      this.wave.dispose();
    }
    if (this.driftWave) {
      collectDisposableResources(this.driftWave.root, geometries, materials, textures);
      this.driftWave.dispose();
    }
    for (const geometry of geometries) geometry.dispose();
    for (const texture of textures) texture.dispose();
    for (const material of materials) material.dispose();
    this.smoke.dispose();
  }
}
