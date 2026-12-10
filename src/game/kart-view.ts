import {
  AdditiveBlending,
  type AnimationAction,
  AnimationMixer,
  Box3,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  DoubleSide,
  Group,
  LinearFilter,
  LoadingManager,
  type Material,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  Object3D,
  PlaneGeometry,
  RepeatWrapping,
  Scene,
  Sprite,
  SpriteMaterial,
  SRGBColorSpace,
  type Texture,
  TextureLoader,
  Vector3,
} from "three";
import type { GLTF } from "three/addons/loaders/GLTFLoader.js";
import { LEGACY_DAO_ENTRY } from "./character-catalog";
import { loadCharacterModel, RIDER_CLIPS, type CharacterModel } from "./character-model";
import { KartAnimator } from "./kart-animator";
import { deriveKartAnimationsUrl, isKnownStaticKart, isSelectableKart } from "./kart-catalog";
import {
  KartExhaust,
  type KartBoosterProfile,
  resolveKartBoosterProfile,
} from "./exhaust";
import { localRaceAsset } from "./local-race-assets";
import { disposeObjectTree } from "./model-resources";
import { addModelOutlines, setModelOutlineViewport } from "./model-outline";
import { GHOST_DEFAULT_OPACITY } from "./time-trial-ghost";
import type { VehicleState } from "./vehicle";
import type {
  CharacterCatalogEntry,
  KartAnimationsData,
  KartCatalogEntry,
  KartMeta,
  KartPortSpec,
  RouteSample,
} from "../types";

const BOOSTER_EFFECT_URL = "/assets/effects/default-booster.glb";
const SR_BOOSTER_EFFECT_URL = "/assets/effects/sr/sr-cotton6-booster.glb";
const SR_FLARE_EFFECT_URL = "/assets/effects/sr/sr-cotton6-flare.glb";
const WAVE_EFFECT_URL = "/assets/effects/default-wave.glb";
const SMOKE_TEXTURE_URL = "/assets/effects/exhaust.png";
const MAX_TRAIL_VERTICES = 4200;
const REAR_TIRE_EDGES = [-0.76, -0.48, 0.48, 0.76];
const HEADLAMP_NODE_NAMES = ["lamp0", "lamp1"] as const;
const HEADLAMP_WARM_WHITE = 0xfff3d4;

export interface KartRigDebugInfo {
  kartId: string;
  modelUrl: string;
  metaUrl: string | null;
  animationsUrl: string;
  rootName: string | null;
  riderMountName: string | null;
  handleName: string | null;
  wheelNames: string[];
  ports: string[];
  firePorts: string[];
  lamps: string[];
  hideCharacter: boolean;
  linkCharacterId: string | number | null;
  characterId: string | null;
  characterModelUrl: string | null;
  hasRider: boolean;
  hasHandle: boolean;
  wheelCount: number;
  portCount: number;
  lampCount: number;
  outlineCount: number;
  warnings: string[];
}

export interface GhostAppearance {
  /** Final material opacity; alpha-tested/transparent source materials keep a lower value. */
  opacity?: number;
  /** Optional cool tint used to separate the ghost from the live kart. */
  tint?: number | null;
}

interface HeadlampBinding {
  name: string;
  node: Object3D;
  overlays: Mesh[];
  halo: Sprite;
}

interface WheelBinding {
  mount: Object3D;
  restHeight: number;
  mesh: Mesh;
  meshes: Mesh[];
  isMountMesh: boolean;
  steers: boolean;
  suspensionIndex: number;
}

function makeMaterialShaderFlat(root: Object3D) {
  root.traverse((object) => {
    if (!(object instanceof Mesh)) {
      return;
    }
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    for (const material of materials) {
      if (!(material instanceof MeshBasicMaterial)) {
        continue;
      }
      material.toneMapped = false;
      material.fog = true;
      if (material.map) {
        material.map.colorSpace = SRGBColorSpace;
        material.map.minFilter = LinearFilter;
        material.map.needsUpdate = true;
      }
    }
  });
}

function collectMeshes(node: Object3D | null | undefined): Mesh[] {
  if (!node) return [];
  if (node instanceof Mesh) return [node];
  const meshes: Mesh[] = [];
  node.traverse((child) => {
    if (child instanceof Mesh) meshes.push(child);
  });
  return meshes;
}

function extractPortNames(entries?: Array<KartPortSpec | string> | null): string[] {
  if (!Array.isArray(entries)) return [];
  const names: string[] = [];
  for (const entry of entries) {
    const name = typeof entry === "string" ? entry : entry?.name;
    if (typeof name === "string" && name.trim().length > 0) {
      names.push(name.trim());
    }
  }
  return names;
}

function findNode(root: Object3D, fallbackRoot: Object3D, name: string | null | undefined): Object3D | null {
  if (!name) return null;
  return root.getObjectByName(name) ?? (fallbackRoot !== root ? fallbackRoot.getObjectByName(name) ?? null : null);
}

function riderMountName(meta: KartMeta | null): string | null {
  const rig = meta?.rig;
  return rig && "riderMount" in rig ? rig.riderMount ?? null : "Relement";
}

function computeLocalPositionInAncestor(node: Object3D, ancestor: Object3D): Vector3 {
  ancestor.updateWorldMatrix(true, true);
  const worldPos = node.getWorldPosition(new Vector3());
  const inverseAncestor = ancestor.matrixWorld.clone().invert();
  return worldPos.applyMatrix4(inverseAncestor);
}

async function fetchOptionalJson<T>(url: string, label: string, kartId: string, optional: boolean): Promise<T | null> {
  let response: Response;
  try {
    response = await fetch(url);
  } catch (error) {
    if (optional) return null;
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`车辆 ${kartId} 加载 ${label} 失败 (${url}): ${detail}`);
  }
  const contentType = response.headers.get("content-type") ?? "";
  if (response.status === 404 || (response.ok && contentType.includes("text/html"))) {
    if (optional) return null;
    throw new Error(`车辆 ${kartId} 缺少 ${label} (${url})`);
  }
  if (!response.ok) {
    if (optional) return null;
    throw new Error(`车辆 ${kartId} 读取 ${label} 失败 (${url}, HTTP ${response.status})`);
  }
  try {
    return (await response.json()) as T;
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`车辆 ${kartId} 解析 ${label} 失败 (${url}): ${detail}`);
  }
}

export class KartView {
  readonly root = new Group();
  readonly model = new Group();

  private scene: Scene;
  private rider: Object3D | null = null;
  private mixer: AnimationMixer | null = null;
  private riderActions = new Map<string, AnimationAction>();
  private activeRiderAction: AnimationAction | null = null;
  private kartAnimator: KartAnimator | null = null;
  private handle: Mesh | null = null;
  private handleTargets: Mesh[] = [];
  private wheels: Array<WheelBinding | null> = [];
  private baseMatrices = new Map<Mesh, Matrix4>();
  private wheelSpin = 0;
  private visualSteer = 0;
  private loaded = false;
  private currentKart: KartCatalogEntry | null = null;
  private currentCharacterId: string | null = null;
  private loadedKey: string | null = null;
  private currentMeta: KartMeta | null = null;
  private currentBoosterProfile: KartBoosterProfile | null = null;
  private currentRigInfo: KartRigDebugInfo | null = null;
  private ghostMode = false;
  private ghostOpacity = GHOST_DEFAULT_OPACITY;
  private ghostTint: number | null = null;
  private readonly ghostMaterialClones = new Map<Material, Material>();
  private readonly ghostOriginalMaterials = new Set<Material>();
  private loadGeneration = 0;
  private loadPromise: Promise<void> | null = null;
  private loadingKey: string | null = null;
  private shadow: Mesh | null = null;
  private headlampHaloTexture: CanvasTexture | null = null;
  private headlamps: HeadlampBinding[] = [];
  private headlampsLitValue = false;
  private outlineMeshes: Mesh[] = [];
  private exhaust: KartExhaust | null = null;
  private localTexturesLoaded = false;
  private roll = 0;
  private previousTread = REAR_TIRE_EDGES.map(() => new Vector3());
  private currentTread = REAR_TIRE_EDGES.map(() => new Vector3());
  private trailGeometry = new BufferGeometry();
  private trailMesh: Mesh;
  private trailPositions = new Float32Array(MAX_TRAIL_VERTICES * 3);
  private trailUvs = new Float32Array(MAX_TRAIL_VERTICES * 2);
  private trailDistance = 0;
  private trailVertexCount = 0;
  private trailCursor = 0;
  private trailStarted = false;
  private roadNormal = new Vector3();
  private bodyForward = new Vector3();
  private bodyXAxis = new Vector3();
  private bodyBasis = new Matrix4();

  constructor(scene: Scene) {
    this.scene = scene;
    if (typeof window !== "undefined") {
      setModelOutlineViewport(window.innerWidth, window.innerHeight);
    }
    this.root.add(this.model);
    this.root.rotation.order = "YXZ";
    this.root.visible = false;
    this.shadow = this.createShadow();
    this.scene.add(this.shadow);
    this.trailMesh = this.createTrail();
    this.scene.add(this.trailMesh);
    this.scene.add(this.root);
  }

  get kart(): KartCatalogEntry | null {
    return this.currentKart;
  }

  get meta(): KartMeta | null {
    return this.currentMeta;
  }

  get animator(): KartAnimator | null {
    return this.kartAnimator;
  }

  get rigInfo(): KartRigDebugInfo | null {
    return this.currentRigInfo;
  }

  get headlampsLit(): boolean {
    return this.headlampsLitValue && this.headlamps.length > 0 && this.loaded && this.root.visible;
  }

  get headlampNames(): string[] {
    return this.headlamps.map((lamp) => lamp.name);
  }

  isLoadedFor(kartId: string, characterId?: string): boolean {
    return this.loaded && this.currentKart?.id === kartId &&
      (characterId === undefined || this.currentCharacterId === characterId);
  }

  /**
   * Isolate a replay kart visually. Source materials are cloned per ghost view
   * and never shared with the player's kart. The silhouette/outline pass can
   * extend this mode without changing its own geometry.
   */
  setGhostMode(enabled: boolean, appearance: GhostAppearance = {}) {
    this.ghostMode = enabled;
    const opacity = appearance.opacity;
    this.ghostOpacity = typeof opacity === "number" && Number.isFinite(opacity)
      ? Math.max(0, Math.min(1, opacity))
      : GHOST_DEFAULT_OPACITY;
    this.ghostTint = typeof appearance.tint === "number" && Number.isFinite(appearance.tint)
      ? appearance.tint
      : null;
    if (enabled) {
      if (this.shadow) this.shadow.visible = false;
      this.trailMesh.visible = false;
      this.setHeadlamps(false);
      this.exhaust?.reset();
      this.refreshGhostAppearance();
    } else {
      this.trailMesh.visible = true;
    }
  }

  get ghost(): boolean {
    return this.ghostMode;
  }

  /** Re-apply transparency after a later pass (for example an outline) adds meshes. */
  refreshGhostAppearance() {
    if (!this.ghostMode) return;
    const cloneMaterial = (source: Material): Material => {
      if (source.userData?.ghost === true) return source;
      const existing = this.ghostMaterialClones.get(source);
      if (existing) return existing;
      const clone = source.clone();
      clone.transparent = true;
      clone.opacity = Math.min(clone.opacity ?? 1, this.ghostOpacity);
      clone.depthWrite = false;
      clone.userData = { ...clone.userData, ghost: true, ghostOpacity: clone.opacity };
      if (this.ghostTint !== null) {
        const tinted = clone as Material & { color?: Color };
        if (tinted.color instanceof Color) {
          tinted.color = tinted.color.clone().lerp(new Color(this.ghostTint), 0.3);
        }
      }
      clone.needsUpdate = true;
      this.ghostMaterialClones.set(source, clone);
      this.ghostOriginalMaterials.add(source);
      return clone;
    };

    this.root.traverse((object) => {
      // Include Mesh, SkinnedMesh, LineSegments and future outline renderables;
      // all of them expose a Material and must share the ghost opacity rule.
      const renderable = object as Object3D & { material?: Material | Material[] };
      if (!renderable.material) return;
      if (Array.isArray(renderable.material)) {
        renderable.material = renderable.material.map(cloneMaterial);
      } else {
        renderable.material = cloneMaterial(renderable.material);
      }
    });

    // The source materials belong to this view's own GLTF load; nothing here
    // is shared with the player's KartView. Keep them alive until unload so a
    // later outline pass can still read its original material settings.
  }

  async load(
    kart: KartCatalogEntry,
    onProgress?: (progress: number) => void,
    character: CharacterCatalogEntry = LEGACY_DAO_ENTRY,
  ): Promise<void> {
    if (!isSelectableKart(kart)) {
      const candidate = kart as Partial<KartCatalogEntry> | null | undefined;
      const id = candidate?.id ?? "unknown";
      const status = candidate?.status ?? "unknown";
      const modelUrl = candidate?.modelUrl ?? "(missing)";
      throw new Error(
        `车辆 ${id} 不可加载（status=${status}, modelUrl=${modelUrl}）`,
      );
    }

    const key = JSON.stringify([
      kart.id, kart.modelUrl, kart.metaUrl, kart.hideChar,
      character.id, character.modelUrl, character.metaUrl, character.animationsUrl,
    ]);
    if (this.loadedKey === key) {
      onProgress?.(1);
      return;
    }
    if (this.loadPromise && this.loadingKey === key) {
      return this.loadPromise;
    }

    // Drop the previous visual before loading its replacement.
    this.unloadKart();
    const generation = this.loadGeneration;
    this.loadingKey = key;

    const task = this.loadInternal(kart, character, key, generation, onProgress);
    this.loadPromise = task;
    try {
      await task;
    } finally {
      if (this.loadPromise === task) {
        this.loadPromise = null;
        this.loadingKey = null;
      }
    }
  }

  private async loadInternal(
    kart: KartCatalogEntry,
    selectedCharacter: CharacterCatalogEntry,
    key: string,
    generation: number,
    onProgress?: (progress: number) => void,
  ) {
    const modelUrl = kart.modelUrl!;
    const metaUrl = kart.metaUrl;
    const animationsUrl = deriveKartAnimationsUrl(modelUrl);

    const { GLTFLoader } = await import("three/addons/loaders/GLTFLoader.js");
    if (generation !== this.loadGeneration) return;

    let settled = false;
    const manager = new LoadingManager();
    manager.onProgress = (_url, loaded, total) => {
      if (!settled && generation === this.loadGeneration) {
        onProgress?.(total > 0 ? loaded / total : 0);
      }
    };
    const loader = new GLTFLoader(manager);
    const textureLoader = new TextureLoader(manager);

    let kartGltf: GLTF | null = null;
    let characterModel: CharacterModel | null = null;
    let boosterGltf: GLTF | null = null;
    let srBoosterGltf: GLTF | null = null;
    let srFlareGltf: GLTF | null = null;
    let waveGltf: GLTF | null = null;
    let smokeTexture: Texture | null = null;

    const cleanupPendingAssets = () => {
      if (kartGltf) disposeObjectTree(kartGltf.scene);
      if (characterModel) disposeObjectTree(characterModel.scene);
      if (boosterGltf) disposeObjectTree(boosterGltf.scene);
      if (srBoosterGltf) disposeObjectTree(srBoosterGltf.scene);
      if (srFlareGltf) disposeObjectTree(srFlareGltf.scene);
      if (waveGltf) disposeObjectTree(waveGltf.scene);
      smokeTexture?.dispose();
    };

    try {
      const metaTask = metaUrl
        ? fetchOptionalJson<KartMeta>(metaUrl, "kart_meta.json", kart.id, false)
        : Promise.resolve(null);
      const visibilityTask = metaTask.then((meta) => {
        if (generation !== this.loadGeneration || isKnownStaticKart(meta)) return null;
        return fetchOptionalJson<KartAnimationsData>(animationsUrl, "kart_animations.json", kart.id, true);
      });
      const characterTask = metaTask.then((meta) => {
        if (generation !== this.loadGeneration || kart.hideChar ||
          meta?.rig?.hideCharacter || !riderMountName(meta)) {
          return null;
        }
        return loadCharacterModel(selectedCharacter, manager);
      });
      const pending = [
        metaTask,
        visibilityTask,
        loader.loadAsync(modelUrl).catch((error: unknown) => {
          const detail = error instanceof Error ? error.message : String(error);
          throw new Error(`车辆 ${kart.id} 模型加载失败 (${modelUrl}): ${detail}`);
        }),
        characterTask,
        loader.loadAsync(BOOSTER_EFFECT_URL),
        loader.loadAsync(WAVE_EFFECT_URL),
        textureLoader.loadAsync(SMOKE_TEXTURE_URL),
      ] as const;
      const [metaResult, visibilityResult, model, character, booster, wave, smoke] =
        await Promise.allSettled(pending);
      kartGltf = model.status === "fulfilled" ? model.value : null;
      characterModel = character.status === "fulfilled" ? character.value : null;
      boosterGltf = booster.status === "fulfilled" ? booster.value : null;
      waveGltf = wave.status === "fulfilled" ? wave.value : null;
      smokeTexture = smoke.status === "fulfilled" ? smoke.value : null;
      for (const result of [metaResult, visibilityResult, model, character, booster, wave, smoke]) {
        if (result.status === "rejected") throw result.reason;
      }
      const meta = metaResult.status === "fulfilled" ? metaResult.value : null;
      const animationsData = visibilityResult.status === "fulfilled" ? visibilityResult.value : null;
      if (!kartGltf || !boosterGltf || !waveGltf || !smokeTexture) {
        throw new Error(`车辆 ${kart.id} 资源不完整`);
      }

      const boosterProfile = resolveKartBoosterProfile(kart, meta);
      if (generation === this.loadGeneration && boosterProfile.nitroStyle === "sr-cotton6") {
        const [srBoosterResult, srFlareResult] = await Promise.allSettled([
          loader.loadAsync(SR_BOOSTER_EFFECT_URL),
          loader.loadAsync(SR_FLARE_EFFECT_URL),
        ]);
        srBoosterGltf = srBoosterResult.status === "fulfilled" ? srBoosterResult.value : null;
        srFlareGltf = srFlareResult.status === "fulfilled" ? srFlareResult.value : null;
        if (srBoosterResult.status === "rejected") throw srBoosterResult.reason;
        if (srFlareResult.status === "rejected") throw srFlareResult.reason;
      }

      if (generation !== this.loadGeneration) {
        cleanupPendingAssets();
        return;
      }

      if (!this.localTexturesLoaded) {
        await Promise.all([
          this.useLocalTexture(generation, "kart-shadow.png", this.shadow?.material as MeshBasicMaterial | undefined),
          this.useLocalTexture(generation, "skidmark.png", this.trailMesh.material as MeshBasicMaterial, true),
        ]);
        if (generation !== this.loadGeneration) {
          cleanupPendingAssets();
          return;
        }
        this.localTexturesLoaded = true;
      }

      const kartScene = this.prepareModel(kartGltf.scene, true);
      const rig = meta?.rig;
      const warnings: string[] = [];

      const rootName = rig && "root" in rig ? (rig.root ?? null) : "ReKart";
      const rekartFound = rootName ? kartScene.getObjectByName(rootName) ?? null : null;
      if (rootName && !rekartFound) {
        warnings.push(`Root node "${rootName}" not found; using glTF scene root.`);
      }
      const rekart = rekartFound ?? kartScene;

      const hideCharacter = Boolean(kart.hideChar || rig?.hideCharacter);
      const mountName = riderMountName(meta);
      const riderMount = findNode(rekart, kartScene, mountName);
      if (!hideCharacter && !riderMount) {
        const warning = `车辆 ${kart.id} 缺少车手挂点 (${mountName ?? "未声明"})`;
        if (characterModel && selectedCharacter.modelUrl !== LEGACY_DAO_ENTRY.modelUrl) {
          throw new Error(warning);
        }
        warnings.push(warning);
      }

      const kartClips = kartGltf.animations;
      this.model.add(kartScene);
      kartGltf = null;

      // Handle lookup (recursive)
      const handleName = rig && "handle" in rig ? (rig.handle ?? null) : "handle";
      const handleNode = findNode(rekart, kartScene, handleName);
      this.handleTargets = collectMeshes(handleNode);
      this.handle = this.handleTargets[0] ?? null;
      if (handleName && !this.handle) {
        warnings.push(`Handle node "${handleName}" missing; steering wheel visual disabled.`);
      }

      // Wheels lookup (recursive)
      const wheelNames =
        rig && "wheels" in rig
          ? Array.isArray(rig.wheels)
            ? rig.wheels.filter((name): name is string => typeof name === "string" && name.length > 0)
            : []
          : ["wheel0", "wheel1", "wheel2", "wheel3"];
      this.wheels = wheelNames.map((name, index) => {
        const mount = findNode(rekart, kartScene, name);
        const meshes = collectMeshes(mount);
        if (!mount || meshes.length === 0) {
          warnings.push(`Wheel node "${name}" missing.`);
          return null;
        }
        const localPos = computeLocalPositionInAncestor(mount, rekart);
        const hasYOffset = Math.abs(localPos.y) > 1e-4;
        const steers = hasYOffset ? localPos.y < 0 : index < 2;
        const wheelMatch = /^wheel([0-3])$/i.exec(name);
        const suspensionIndex = wheelMatch
          ? Number(wheelMatch[1])
          : hasYOffset
            ? localPos.y < 0
              ? localPos.x >= 0
                ? 0
                : 1
              : localPos.x >= 0
                ? 2
                : 3
            : index % 4;
        return {
          mount,
          restHeight: mount.position.z,
          mesh: meshes[0],
          meshes,
          isMountMesh: mount instanceof Mesh,
          steers,
          suspensionIndex,
        };
      });

      const partMeshes = new Set<Mesh>();
      for (const mesh of this.handleTargets) partMeshes.add(mesh);
      for (const wheel of this.wheels) {
        if (!wheel) continue;
        for (const mesh of wheel.meshes) partMeshes.add(mesh);
      }
      for (const mesh of partMeshes) {
        mesh.updateMatrix();
        this.baseMatrices.set(mesh, mesh.matrix.clone());
        mesh.matrixAutoUpdate = false;
      }

      // Exhaust ports: rig.ports (plus legacy cotton1 port0 fallback only)
      const declaredPortNames =
        rig && "ports" in rig
          ? extractPortNames(rig.ports)
          : kart.id === "cotton1"
            ? ["port0"]
            : [];
      const candidatePortNames =
        declaredPortNames.length === 0 && kart.id === "cotton1"
          ? ["port0"]
          : declaredPortNames;
      const firePortNames = extractPortNames(rig?.firePorts);

      const resolvePorts = (names: string[]) => {
        const ports = new Set<Object3D>();
        for (const name of names) {
          const node = findNode(rekart, kartScene, name);
          if (node) ports.add(node);
          else warnings.push(`Exhaust port "${name}" not found.`);
        }
        return [...ports];
      };
      const resolvedPorts = resolvePorts(candidatePortNames);
      const firePorts = resolvePorts(firePortNames);
      if ((kart.grade === 4 || kart.grade === 5) && firePortNames.length === 0 && resolvedPorts.length) {
        const additionalPorts = ["fire0", "fire1"].flatMap(name => {
          const node = findNode(rekart, kartScene, name);
          return node ? [node] : [];
        });
        if (additionalPorts.length) firePorts.push(...new Set([...resolvedPorts, ...additionalPorts]));
      }
      if (resolvedPorts.length || firePorts.length) {
        this.exhaust = new KartExhaust(
          resolvedPorts,
          firePorts,
          rekart,
          boosterGltf,
          waveGltf,
          smokeTexture,
          this.scene,
          {
            visibilityRoot: kartScene,
            nitroOnlyTransform: boosterProfile.nitroOnlyTransform,
            nitroBooster: srBoosterGltf,
            nitroFlare: srFlareGltf,
          },
        );
        boosterGltf = null;
        srBoosterGltf = null;
        srFlareGltf = null;
        waveGltf = null;
        smokeTexture = null;
      } else {
        const warning = `Kart "${kart.id}" has no valid exhaust ports; exhaust effects disabled.`;
        warnings.push(warning);
        console.warn(`[KartView] ${warning}`);
        disposeObjectTree(boosterGltf.scene);
        if (srBoosterGltf) disposeObjectTree(srBoosterGltf.scene);
        if (srFlareGltf) disposeObjectTree(srFlareGltf.scene);
        disposeObjectTree(waveGltf.scene);
        smokeTexture.dispose();
        boosterGltf = null;
        srBoosterGltf = null;
        srFlareGltf = null;
        waveGltf = null;
        smokeTexture = null;
      }

      // Transform animator: applies f00 pose and visibility immediately on load.
      this.kartAnimator = new KartAnimator(
        kartScene,
        kartClips,
        meta,
        animationsData,
      );

      this.headlamps = this.buildHeadlamps(rekart, kartScene);
      this.headlampsLitValue = false;
      this.outlineMeshes.push(
        ...addModelOutlines(kartScene, { scope: { kind: "kart", id: kart.id } }),
      );

      if (characterModel) {
        const rider = characterModel;
        characterModel = null;
        if (riderMount) {
          riderMount.add(rider.scene);
          this.bindRider(rider, selectedCharacter.id);
        } else {
          disposeObjectTree(rider.scene);
        }
      }
      this.currentKart = kart;
      this.currentCharacterId = selectedCharacter.id;
      this.loadedKey = key;
      this.currentMeta = meta;
      this.currentBoosterProfile = boosterProfile;
      this.currentRigInfo = {
        kartId: kart.id,
        modelUrl,
        metaUrl,
        animationsUrl,
        rootName,
        riderMountName: mountName,
        handleName,
        wheelNames,
        ports: resolvedPorts.map(port => port.name),
        firePorts: firePorts.map(port => port.name),
        lamps: this.headlamps.map(lamp => lamp.name),
        hideCharacter,
        linkCharacterId: kart.linkCharacterId ?? null,
        characterId: this.rider ? selectedCharacter.id : null,
        characterModelUrl: this.rider ? selectedCharacter.modelUrl : null,
        hasRider: this.rider !== null,
        hasHandle: this.handle !== null,
        wheelCount: this.wheels.filter(Boolean).length,
        portCount: resolvedPorts.length,
        lampCount: this.headlamps.length,
        outlineCount: this.outlineMeshes.length,
        warnings,
      };
      this.loaded = true;
      if (this.ghostMode) this.refreshGhostAppearance();
      this.root.visible = true;
      settled = true;
      onProgress?.(1);
    } catch (error) {
      settled = true;
      cleanupPendingAssets();
      if (generation === this.loadGeneration) {
        this.unloadKart();
        if (error instanceof Error) {
          const message = error.message.includes(kart.id)
            ? error.message
            : `车辆 ${kart.id} 加载失败 (${modelUrl}): ${error.message}`;
          throw new Error(message);
        }
        throw new Error(`车辆 ${kart.id} 加载失败 (${modelUrl}): ${String(error)}`);
      }
    }
  }

  update(
    state: VehicleState,
    dt: number,
    sample: RouteSample,
    steer = 0,
    groundHeight?: (x: number, y: number, z: number) => number | null,
    snap = false,
    throttle?: boolean,
  ) {
    if (!this.loaded) {
      return;
    }
    const suspension = state.suspension;
    this.root.position.set(state.x, state.y + 0.015 + (suspension?.heave ?? 0), state.z);
    if (suspension) this.roadNormal.set(0, 1, 0);
    else this.roadNormal.fromArray(sample.up).normalize();
    this.bodyXAxis.set(Math.cos(state.yaw), 0, -Math.sin(state.yaw));
    this.bodyForward.crossVectors(this.bodyXAxis, this.roadNormal).normalize();
    this.bodyXAxis.crossVectors(this.roadNormal, this.bodyForward).normalize();
    this.bodyBasis.makeBasis(this.bodyXAxis, this.roadNormal, this.bodyForward);
    this.root.quaternion.setFromRotationMatrix(this.bodyBasis);

    const targetRoll =
      suspension?.grounded === false
        ? 0
        : Math.max(-0.11, Math.min(0.11, -state.lateralSpeed * 0.009));
    this.roll = snap ? targetRoll : this.roll + (targetRoll - this.roll) * (1 - Math.exp(-8 * dt));
    this.model.rotation.x = -(suspension?.pitch ?? 0);
    this.model.rotation.z = this.roll + (suspension?.roll ?? 0);
    if (this.shadow && !this.ghostMode) {
      const surfaceHeight = suspension ? suspension.surfaceHeight : state.y;
      this.shadow.visible = this.root.visible && surfaceHeight !== null;
      if (surfaceHeight !== null) {
        this.shadow.position.set(state.x, surfaceHeight + 0.022, state.z);
        this.shadow.rotation.z = state.yaw;
        const altitude = Math.max(0, state.y - surfaceHeight);
        this.shadow.scale.setScalar(1 + altitude * 0.16);
        (this.shadow.material as MeshBasicMaterial).opacity = 0.9 / (1 + altitude * 0.8);
      }
    }

    this.updateRider(state, steer, dt, snap);
    const rollSpeed = Math.max(Math.abs(state.speed), state.drifting ? state.planarSpeed : 0);
    this.wheelSpin = (this.wheelSpin + rollSpeed * dt * 3.2) % (Math.PI * 2);
    this.updateSteeringParts(state, steer, dt, snap);
    this.updateTransform(state, dt, snap);
    if (throttle !== undefined && !this.ghostMode) {
      this.setHeadlamps(throttle);
    }

    if (!this.ghostMode) {
      this.updateExhaust(state, dt);
      this.updateTrail(state, groundHeight);
    }
  }

  /** Allow pre-start or post-finish parked steering pose, handle, front wheels, and headlamps without moving the kart root. */
  updateGrid(state: VehicleState, dt: number, steer = 0, throttle = false) {
    if (!this.loaded) {
      return;
    }
    this.roll += (0 - this.roll) * (1 - Math.exp(-8 * dt));
    this.model.rotation.z = this.roll + (state.suspension?.roll ?? 0);
    const atNeutralPose =
      steer === 0 &&
      this.activeRiderAction?.getClip().name === RIDER_CLIPS.forward &&
      this.activeRiderAction.weight >= 0.999;
    if (!atNeutralPose) {
      this.updateRider(state, steer, dt, false);
    }
    this.updateSteeringParts(state, steer, dt, false);
    this.updateTransform(state, dt, false);
    if (!this.ghostMode) {
      this.setHeadlamps(throttle);
      this.updateExhaust(state, dt);
    }
  }

  setHeadlamps(lit: boolean) {
    this.headlampsLitValue = Boolean(lit);
    const visible = this.headlampsLitValue && this.loaded && this.root.visible;
    for (const lamp of this.headlamps) {
      for (const overlay of lamp.overlays) {
        overlay.visible = visible;
      }
      lamp.halo.visible = visible;
    }
  }

  private updateSteeringParts(state: VehicleState, steer: number, dt: number, snap: boolean) {
    this.visualSteer = snap
      ? steer
      : this.visualSteer + (steer - this.visualSteer) * (1 - Math.exp(-20 * dt));
    const steerRotation = new Matrix4().makeRotationZ(-this.visualSteer * 0.62);
    const spinRotation = new Matrix4().makeRotationX(this.wheelSpin);
    for (const mesh of this.handleTargets) {
      this.applyPartRotation(mesh, steerRotation);
    }
    const suspension = state.suspension;
    for (const wheel of this.wheels) {
      if (!wheel) continue;
      const rotation = wheel.steers ? steerRotation.clone().multiply(spinRotation) : spinRotation;
      const travel = suspension?.travel[wheel.suspensionIndex] ?? 0;
      if (wheel.isMountMesh) {
        const base = this.baseMatrices.get(wheel.mesh);
        if (base) {
          wheel.mesh.matrix.copy(base).multiply(rotation);
          wheel.mesh.matrix.elements[14] = base.elements[14] + travel;
          wheel.mesh.matrixWorldNeedsUpdate = true;
        }
      } else {
        wheel.mount.position.z = wheel.restHeight + travel;
        for (const mesh of wheel.meshes) {
          this.applyPartRotation(mesh, rotation);
        }
      }
    }
  }

  private updateTransform(state: VehicleState, dt: number, snap: boolean) {
    if (!this.kartAnimator) return;
    const nitroOnly = this.currentBoosterProfile?.nitroOnlyTransform;
    const transform = nitroOnly ? state.boostKind === "nitro" : state.boosting;
    // A mini can start before the previous nitro finishes retracting. Its
    // ordinary ports belong to f00 from the very first lit frame.
    const ordinaryBoost = state.boostKind === "drift" || state.boostKind === "start";
    const restoreIdle = nitroOnly && ordinaryBoost && this.kartAnimator.state !== "idle";
    this.kartAnimator.update(transform, dt, snap || restoreIdle);
  }

  updateExhaust(state: VehicleState, dt: number) {
    if (this.root.visible) {
      this.exhaust?.update(state, dt, this.kartAnimator?.state ?? "idle");
    }
  }

  resetTrail() {
    this.exhaust?.reset();
    this.kartAnimator?.reset();
    this.setHeadlamps(false);
    this.trailStarted = false;
    this.trailVertexCount = 0;
    this.trailCursor = 0;
    this.trailDistance = 0;
    this.trailGeometry.setDrawRange(0, 0);
  }

  setVisible(visible: boolean) {
    this.root.visible = visible && this.loaded;
    if (!visible && this.shadow) this.shadow.visible = false;
    if (!visible) {
      this.exhaust?.reset();
      this.setHeadlamps(false);
    } else if (!this.ghostMode) {
      this.setHeadlamps(this.headlampsLitValue);
    }
  }

  private bindRider(character: CharacterModel, characterId: string) {
    const { scene, clips } = character;
    this.prepareModel(scene, false);
    this.outlineMeshes.push(
      ...addModelOutlines(scene, { scope: { kind: "character", id: characterId } }),
    );
    this.rider = scene;
    this.mixer = new AnimationMixer(scene);
    for (const clip of clips) {
      const action = this.mixer.clipAction(clip);
      action.weight = clip.name === RIDER_CLIPS.forward ? 1 : 0;
      this.riderActions.set(clip.name, action);
    }
  }

  private updateRider(state: VehicleState, steer: number, dt: number, snap = false) {
    if (!this.mixer || !this.rider) return;
    let clip: string = RIDER_CLIPS.forward;
    const reversing =
      !state.drifting &&
      state.speed < -0.5 &&
      Math.abs(state.speed) > Math.abs(state.lateralSpeed);
    if (reversing) {
      const keepLeft =
        steer === 0 && this.activeRiderAction?.getClip().name === RIDER_CLIPS.lookBackLeft;
      clip = steer < 0 || keepLeft ? RIDER_CLIPS.lookBackLeft : RIDER_CLIPS.lookBackRight;
    } else if (!state.drifting && steer !== 0) {
      clip = steer < 0 ? RIDER_CLIPS.steerLeft : RIDER_CLIPS.steerRight;
    }
    const next = this.riderActions.get(clip) ?? this.riderActions.get(RIDER_CLIPS.forward);
    if (!next) return;

    if (next !== this.activeRiderAction || snap) {
      next.reset().play();
      this.activeRiderAction = next;
    }
    // Blend from the current weights so rapid steering changes can interrupt a pose smoothly.
    const blend = snap ? 1 : 1 - Math.exp(-18 * dt);
    for (const action of this.riderActions.values()) {
      const target = action === next ? 1 : 0;
      if (action.weight === target) continue;
      action.weight += (target - action.weight) * blend;
      if (target === 0 && action.weight < 0.001) {
        action.weight = 0;
        action.stop();
      }
    }
    this.mixer.update(dt);
  }

  unloadKart() {
    this.loadGeneration += 1;
    this.loadPromise = null;
    this.loadingKey = null;
    this.loadedKey = null;
    this.kartAnimator?.dispose();
    this.kartAnimator = null;
    if (this.mixer) {
      this.mixer.stopAllAction();
      if (this.rider) {
        this.mixer.uncacheRoot(this.rider);
      }
    }
    this.mixer = null;
    this.rider = null;
    this.riderActions.clear();
    this.activeRiderAction = null;

    this.exhaust?.dispose();
    this.exhaust = null;
    this.clearHeadlamps();

    this.handle = null;
    this.handleTargets = [];
    this.wheels = [];
    this.baseMatrices.clear();
    this.outlineMeshes = [];

    for (const child of [...this.model.children]) {
      this.model.remove(child);
      disposeObjectTree(child);
    }
    for (const material of this.ghostOriginalMaterials) material.dispose();
    this.ghostOriginalMaterials.clear();
    this.ghostMaterialClones.clear();

    this.loaded = false;
    this.currentKart = null;
    this.currentCharacterId = null;
    this.currentMeta = null;
    this.currentBoosterProfile = null;
    this.currentRigInfo = null;
    this.root.visible = false;
    if (this.shadow) this.shadow.visible = false;
    this.trailStarted = false;
    this.trailVertexCount = 0;
    this.trailCursor = 0;
    this.trailDistance = 0;
    this.trailGeometry.setDrawRange(0, 0);
  }

  dispose() {
    this.unloadKart();
    this.scene.remove(this.root);
    this.scene.remove(this.trailMesh);
    if (this.shadow) {
      this.scene.remove(this.shadow);
      this.shadow.geometry.dispose();
      const material = this.shadow.material as MeshBasicMaterial;
      material.map?.dispose();
      material.dispose();
    }
    this.headlampHaloTexture?.dispose();
    this.headlampHaloTexture = null;
    this.trailGeometry.dispose();
    const trailMaterial = this.trailMesh.material as MeshBasicMaterial;
    trailMaterial.map?.dispose();
    trailMaterial.dispose();
  }

  private buildHeadlamps(rekart: Object3D, kartScene: Object3D): HeadlampBinding[] {
    const bindings: HeadlampBinding[] = [];
    const bounds = new Box3();
    const meshBounds = new Box3();
    const center = new Vector3();
    const size = new Vector3();

    for (const name of HEADLAMP_NODE_NAMES) {
      const node = findNode(rekart, kartScene, name);
      const meshes = collectMeshes(node);
      if (!node || meshes.length === 0) continue;

      const overlays: Mesh[] = [];
      bounds.makeEmpty();
      for (const mesh of meshes) {
        mesh.geometry.computeBoundingBox();
        if (mesh.geometry.boundingBox) {
          meshBounds.copy(mesh.geometry.boundingBox);
          if (mesh !== node) {
            mesh.updateMatrix();
            meshBounds.applyMatrix4(mesh.matrix);
          }
          bounds.union(meshBounds);
        }
        const overlayMaterial = new MeshBasicMaterial({
          color: HEADLAMP_WARM_WHITE,
          transparent: true,
          opacity: 0.85,
          blending: AdditiveBlending,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -2,
          polygonOffsetUnits: -2,
          toneMapped: false,
          side: DoubleSide,
        });
        overlayMaterial.userData = { role: "headlamp-lens-glow", lamp: name, additive: true };
        const overlay = new Mesh(mesh.geometry, overlayMaterial);
        overlay.name = `${name}-glow-lens`;
        overlay.position.copy(mesh.position);
        overlay.quaternion.copy(mesh.quaternion);
        overlay.scale.copy(mesh.scale);
        overlay.renderOrder = 4;
        overlay.frustumCulled = false;
        overlay.visible = false;
        (mesh.parent ?? node).add(overlay);
        overlays.push(overlay);
      }

      if (bounds.isEmpty()) {
        center.set(0, 0, 0);
        size.set(0.2, 0.08, 0.12);
      } else {
        bounds.getCenter(center);
        bounds.getSize(size);
      }
      const maxExtent = Math.max(size.x, size.y, size.z);
      const haloSize = Math.max(0.34, Math.min(0.72, maxExtent * 2.4));
      const haloMaterial = new SpriteMaterial({
        map: this.getHeadlampHaloTexture(),
        color: HEADLAMP_WARM_WHITE,
        transparent: true,
        opacity: 0.88,
        blending: AdditiveBlending,
        depthWrite: false,
        depthTest: true,
        toneMapped: false,
      });
      haloMaterial.userData = { role: "headlamp-halo", lamp: name, additive: true };
      const halo = new Sprite(haloMaterial);
      halo.name = `${name}-glow-halo`;
      // Kart models face -Y in ReKart local space, so offset slightly forward of the lens.
      halo.position.set(center.x, center.y - 0.04, center.z);
      halo.scale.set(haloSize, haloSize, 1);
      halo.renderOrder = 5;
      halo.frustumCulled = false;
      halo.visible = false;
      node.add(halo);

      bindings.push({ name, node, overlays, halo });
    }
    return bindings;
  }

  private clearHeadlamps() {
    this.headlampsLitValue = false;
    for (const lamp of this.headlamps) {
      for (const overlay of lamp.overlays) {
        overlay.removeFromParent();
        (overlay.material as MeshBasicMaterial).dispose();
      }
      lamp.halo.removeFromParent();
      lamp.halo.material.dispose();
    }
    this.headlamps = [];
  }

  private getHeadlampHaloTexture(): CanvasTexture {
    if (this.headlampHaloTexture) return this.headlampHaloTexture;
    const canvas = document.createElement("canvas");
    canvas.width = 128;
    canvas.height = 128;
    const context = canvas.getContext("2d");
    if (context) {
      const gradient = context.createRadialGradient(64, 64, 2, 64, 64, 62);
      gradient.addColorStop(0, "rgba(255, 253, 242, 0.98)");
      gradient.addColorStop(0.28, "rgba(255, 244, 214, 0.72)");
      gradient.addColorStop(0.62, "rgba(255, 232, 180, 0.24)");
      gradient.addColorStop(1, "rgba(255, 220, 150, 0)");
      context.fillStyle = gradient;
      context.fillRect(0, 0, 128, 128);
    }
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    this.headlampHaloTexture = texture;
    return texture;
  }

  private prepareModel(root: Object3D, isKart: boolean) {
    makeMaterialShaderFlat(root);
    if (isKart) {
      root.traverse((object) => {
        if (!(object instanceof Mesh)) return;
        object.frustumCulled = false;
        const materials = Array.isArray(object.material) ? object.material : [object.material];
        for (const material of materials) {
          material.side = 2;
        }
      });
    } else {
      root.traverse((object) => {
        if (object instanceof Mesh) object.frustumCulled = false;
      });
    }
    return root;
  }

  private applyPartRotation(mesh: Mesh, rotation: Matrix4) {
    const base = this.baseMatrices.get(mesh);
    if (!base) return;
    mesh.matrix.copy(rotation).multiply(base);
    mesh.matrixWorldNeedsUpdate = true;
  }

  private createShadow() {
    const canvas = document.createElement("canvas");
    canvas.width = 128;
    canvas.height = 128;
    const context = canvas.getContext("2d");
    if (context) {
      const gradient = context.createRadialGradient(64, 64, 3, 64, 64, 62);
      gradient.addColorStop(0, "rgba(0,0,0,.44)");
      gradient.addColorStop(0.55, "rgba(0,0,0,.22)");
      gradient.addColorStop(1, "rgba(0,0,0,0)");
      context.fillStyle = gradient;
      context.fillRect(0, 0, 128, 128);
    }
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    const mesh = new Mesh(
      new PlaneGeometry(2.3, 3),
      new MeshBasicMaterial({
        map: texture,
        transparent: true,
        depthWrite: false,
        opacity: 0.9,
        toneMapped: false,
      }),
    );
    mesh.rotation.x = -Math.PI / 2;
    mesh.visible = false;
    mesh.renderOrder = 2;
    return mesh;
  }

  private createTrail() {
    this.trailGeometry.setAttribute("position", new BufferAttribute(this.trailPositions, 3));
    this.trailGeometry.setAttribute("uv", new BufferAttribute(this.trailUvs, 2));
    this.trailGeometry.setDrawRange(0, 0);
    const material = new MeshBasicMaterial({
      color: "#15191b",
      transparent: true,
      opacity: 0.38,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      toneMapped: false,
    });
    const mesh = new Mesh(this.trailGeometry, material);
    mesh.frustumCulled = false;
    mesh.renderOrder = 3;
    return mesh;
  }

  private async useLocalTexture(generation: number, file: string, material?: MeshBasicMaterial, repeat = false) {
    const path = await localRaceAsset(file);
    if (!path || !material) return;
    const texture = await new TextureLoader().loadAsync(path).catch(() => null);
    if (!texture) return;
    if (generation !== this.loadGeneration) {
      texture.dispose();
      return;
    }
    texture.colorSpace = SRGBColorSpace;
    if (repeat) texture.wrapT = RepeatWrapping;
    material.map?.dispose();
    material.map = texture;
    material.color.set("#ffffff");
    material.needsUpdate = true;
  }

  private updateTrail(
    state: VehicleState,
    groundHeight?: (x: number, y: number, z: number) => number | null,
  ) {
    if (!state.drifting || state.suspension?.grounded === false || state.planarSpeed < 4) {
      this.trailStarted = false;
      return;
    }

    for (const [index, edge] of REAR_TIRE_EDGES.entries()) {
      const tread = this.currentTread[index]
        .set(edge, 0, -0.5)
        .applyQuaternion(this.root.quaternion)
        .add(this.root.position);
      if (groundHeight) {
        const height = groundHeight(tread.x, state.y, tread.z);
        if (height === null) {
          this.trailStarted = false;
          return;
        }
        tread.y = height + 0.025;
      } else {
        tread.y += 0.03;
      }
    }
    if (this.trailStarted) {
      const distance = this.previousTread[0].distanceTo(this.currentTread[0]);
      if (distance < 0.12) return;
      const start = this.trailDistance % 1;
      const end = start + distance;
      for (const edge of [0, 2]) {
        const previousInner = this.previousTread[edge];
        const previousOuter = this.previousTread[edge + 1];
        const inner = this.currentTread[edge];
        const outer = this.currentTread[edge + 1];
        const trianglePair = [
          { vertex: previousInner, u: 0, v: start },
          { vertex: inner, u: 0, v: end },
          { vertex: previousOuter, u: 1, v: start },
          { vertex: previousOuter, u: 1, v: start },
          { vertex: inner, u: 0, v: end },
          { vertex: outer, u: 1, v: end },
        ];
        for (const { vertex, u, v } of trianglePair) {
          vertex.toArray(this.trailPositions, this.trailCursor * 3);
          this.trailUvs[this.trailCursor * 2] = u;
          this.trailUvs[this.trailCursor * 2 + 1] = v;
          this.trailCursor = (this.trailCursor + 1) % MAX_TRAIL_VERTICES;
        }
      }
      this.trailDistance = end;
      this.trailVertexCount = Math.min(MAX_TRAIL_VERTICES, this.trailVertexCount + 12);
      this.trailGeometry.getAttribute("position").needsUpdate = true;
      this.trailGeometry.getAttribute("uv").needsUpdate = true;
      this.trailGeometry.setDrawRange(0, this.trailVertexCount);
    }
    [this.previousTread, this.currentTread] = [this.currentTread, this.previousTread];
    this.trailStarted = true;
  }

  /**
   * World-space rear tread contact positions, one per REAR_TIRE_EDGES offset,
   * for ground decals such as persistent skid marks. Returns false when the
   * ground under any tread is unavailable.
   */
  rearTreadWorldPositions(
    out: Vector3[],
    state: VehicleState,
    groundHeight?: (x: number, y: number, z: number) => number | null,
  ): boolean {
    if (!this.loaded || out.length < REAR_TIRE_EDGES.length) {
      return false;
    }
    for (const [index, edge] of REAR_TIRE_EDGES.entries()) {
      const tread = out[index]
        .set(edge, 0, -0.5)
        .applyQuaternion(this.root.quaternion)
        .add(this.root.position);
      if (groundHeight) {
        const height = groundHeight(tread.x, state.y, tread.z);
        if (height === null) {
          return false;
        }
        tread.y = height + 0.03;
      } else {
        tread.y += 0.03;
      }
    }
    return true;
  }
}
