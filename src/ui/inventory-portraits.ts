import "./inventory-portraits.css";
import {
  AmbientLight,
  AnimationMixer,
  Box3,
  DirectionalLight,
  DoubleSide,
  LoadingManager,
  Mesh,
  OrthographicCamera,
  PropertyBinding,
  Scene,
  Vector3,
  WebGLRenderer,
  type AnimationClip,
  type Object3D,
} from "three";
import { KartAnimator } from "../game/kart-animator";
import { deriveKartAnimationsUrl } from "../game/kart-catalog";
import { loadModel } from "../game/load-model";
import { disposeObjectTree } from "../game/model-resources";
import type { KartAnimationsData, KartMeta } from "../types";

type ModelEntry = { id: string; modelUrl: string | null; metaUrl?: string | null; hasAnimationFile?: boolean };
type Slot = { entry: ModelEntry; host: HTMLElement; isRider: boolean };
type Portrait = {
  model: Object3D;
  camera: OrthographicCamera;
  output: CanvasRenderingContext2D;
};
type RiderPortrait = Portrait & {
  mixer: AnimationMixer;
  standing: AnimationClip;
  selected: AnimationClip;
};
type PoseIndex = { riders: Record<string, { file: string; selectedClip: string }> };

const width = 272;
const height = 200;
const poseRoot = "/assets/characters/inventory/";
const kartAngle = new Vector3(2.8, 3.2, 5).normalize();
const riderAngle = new Vector3(0.22, 0.20, 1).normalize();

let poseIndex: Promise<PoseIndex | null> | undefined;

async function readJson<T>(url: string): Promise<T | null> {
  const response = await fetch(url);
  if (!response.ok || !response.headers.get("content-type")?.includes("json")) return null;
  return response.json() as Promise<T>;
}

function readPoseIndex() {
  return poseIndex ??= readJson<PoseIndex>(`${poseRoot}index.json`).then((index) => {
    if (!index) poseIndex = undefined;
    return index;
  }, () => {
    poseIndex = undefined;
    return null;
  });
}

function isBoundClip(model: Object3D, clip: AnimationClip | undefined): clip is AnimationClip {
  return Boolean(clip?.tracks.length && clip.validate() && clip.tracks.every((track) =>
    PropertyBinding.findNode(model, PropertyBinding.parseTrackName(track.name).nodeName)));
}

function fitCamera(model: Object3D, rider: boolean) {
  const direction = rider ? riderAngle : kartAngle;
  const camera = new OrthographicCamera();
  camera.position.copy(direction);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  model.updateMatrixWorld(true);
  const bounds = new Box3();
  const point = new Vector3();
  model.traverseVisible((node) => {
    if (!(node instanceof Mesh)) return;
    node.frustumCulled = false;
    for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
      material.side = DoubleSide;
    }
    const count = node.geometry.getAttribute("position")?.count ?? 0;
    for (let vertex = 0; vertex < count; vertex++) {
      node.getVertexPosition(vertex, point).applyMatrix4(node.matrixWorld).applyMatrix4(camera.matrixWorldInverse);
      bounds.expandByPoint(point);
    }
  });
  const size = bounds.getSize(new Vector3());
  if (bounds.isEmpty() || !Number.isFinite(size.length()) || size.lengthSq() === 0) {
    throw new Error("Empty portrait model");
  }
  const center = bounds.getCenter(new Vector3()).applyMatrix4(camera.matrixWorld);
  const aspect = width / height;
  const halfHeight = Math.max(size.x / aspect / (rider ? 0.44 : 0.62), size.y / 0.72) / 2;
  const distance = size.length() * 2;
  camera.position.copy(center).addScaledVector(direction, distance);
  camera.lookAt(center);
  camera.left = -halfHeight * aspect;
  camera.right = -camera.left;
  camera.bottom = -halfHeight;
  camera.top = halfHeight;
  camera.near = distance / 10;
  camera.far = distance * 3;
  camera.updateProjectionMatrix();
  return camera;
}

export class InventoryPortraits {
  private readonly scene = new Scene();
  private readonly riders = new Map<string, RiderPortrait>();
  private renderer: WebGLRenderer | null = null;
  private pending: Slot[] = [];
  private generation = 0;
  private inFlight = 0;
  private delay = 0;
  private frame = 0;
  private selectedRiderId = "";

  constructor() {
    const key = new DirectionalLight(0xffffff, 2);
    key.position.set(3, 5, 4);
    this.scene.add(new AmbientLight(0xffffff, 2), key);
  }

  showPage(results: HTMLElement, entries: readonly ModelEntry[]) {
    this.clearPage();
    const byId = new Map(entries.map((entry) => [entry.id, entry]));
    const slots: Slot[] = [];
    for (const button of results.querySelectorAll<HTMLButtonElement>("button[data-kart-id], button[data-character-id]")) {
      const entry = byId.get(button.dataset.kartId ?? button.dataset.characterId ?? "");
      const host = button.querySelector<HTMLElement>(':scope > .inventory-card-portrait[aria-hidden="true"]');
      if (entry?.modelUrl && host) slots.push({ entry, host, isRider: button.hasAttribute("data-character-id") });
    }
    if (!slots.length) return;
    // Let intermediate search strings and rapid page changes settle before requesting dependencies.
    this.delay = window.setTimeout(() => {
      this.delay = 0;
      this.pending = slots;
      this.loadNext();
    }, 100);
  }

  selectRider(id: string) {
    if (this.selectedRiderId === id) return;
    const previous = this.riders.get(this.selectedRiderId);
    cancelAnimationFrame(this.frame);
    if (previous) {
      this.pose(previous, previous.standing);
      this.draw(previous);
    }
    this.selectedRiderId = id;
    const current = this.riders.get(id);
    if (current) this.animate(current);
  }

  hide() {
    this.clearPage();
    this.renderer?.dispose();
    this.renderer?.forceContextLoss();
    this.renderer = null;
  }

  private clearPage() {
    this.generation++;
    clearTimeout(this.delay);
    cancelAnimationFrame(this.frame);
    this.pending = [];
    for (const portrait of this.riders.values()) {
      portrait.mixer.stopAllAction().uncacheRoot(portrait.model);
      disposeObjectTree(portrait.model);
    }
    this.riders.clear();
    this.selectedRiderId = "";
  }

  private loadNext() {
    if (!this.pending.length || this.inFlight >= 2) return;
    if (!this.renderer) {
      try {
        this.renderer = new WebGLRenderer({ alpha: true, antialias: true });
        this.renderer.setSize(width, height, false);
      } catch {
        for (const { host } of this.pending) host.dataset.portraitState = "unavailable";
        this.pending = [];
        return;
      }
    }
    const generation = this.generation;
    while (this.pending.length && this.inFlight < 2) {
      const slot = this.pending.shift()!;
      this.inFlight++;
      void this.load(slot, generation).catch(() => {
        if (generation === this.generation) slot.host.dataset.portraitState = "unavailable";
      }).finally(() => {
        this.inFlight--;
        this.loadNext();
      });
    }
  }

  private async load({ entry, host, isRider }: Slot, generation: number) {
    const { GLTFLoader } = await import("three/addons/loaders/GLTFLoader.js");
    if (generation !== this.generation || !host.isConnected) return;
    const manager = new LoadingManager();
    let failedTexture = false;
    manager.onError = () => { failedTexture = true; };
    const loader = new GLTFLoader(manager);
    const modelUrl = entry.modelUrl!;
    const [gltf, metadata, visibility, poses] = await Promise.allSettled([
      loadModel(loader, modelUrl),
      !isRider && entry.metaUrl ? readJson<KartMeta>(entry.metaUrl) : null,
      !isRider && entry.hasAnimationFile !== false ? readJson<KartAnimationsData>(deriveKartAnimationsUrl(modelUrl)) : null,
      isRider ? readPoseIndex().then(async (index) => {
        const bundle = index?.riders?.[entry.id];
        if (!bundle || generation !== this.generation) return null;
        const { animations } = await loader.loadAsync(poseRoot + bundle.file);
        return { animations, selectedClip: bundle.selectedClip };
      }) : null,
    ] as const);
    if (gltf.status === "rejected") throw gltf.reason;
    const model = gltf.value.scene;
    let retained = false;
    try {
      if (generation !== this.generation || !host.isConnected) return;
      if (failedTexture || poses.status === "rejected") throw new Error("Portrait resource failed");
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const output = canvas.getContext("2d");
      if (!output) throw new Error("Canvas unavailable");
      if (isRider) {
        const clips = poses.value?.animations ?? gltf.value.animations;
        const standing = clips.find((clip) => clip.name === "f00");
        const selected = clips.find((clip) => clip.name === poses.value?.selectedClip) ?? standing;
        if (!isBoundClip(model, standing) || !isBoundClip(model, selected)) {
          throw new Error("Portrait pose does not match the model");
        }
        const mixer = new AnimationMixer(model);
        mixer.clipAction(standing).play();
        mixer.update(0);
        const portrait = { model, camera: fitCamera(model, true), output, mixer, standing, selected };
        this.draw(portrait);
        this.riders.set(entry.id, portrait);
        retained = true;
        if (entry.id === this.selectedRiderId) this.animate(portrait);
      } else {
        new KartAnimator(model, gltf.value.animations,
          metadata.status === "fulfilled" ? metadata.value : null,
          visibility.status === "fulfilled" ? visibility.value : null);
        this.draw({ model, camera: fitCamera(model, false), output });
      }
      host.replaceChildren(canvas);
      host.dataset.portraitState = "ready";
    } finally {
      if (!retained) disposeObjectTree(model);
    }
  }

  private pose(portrait: RiderPortrait, clip: AnimationClip) {
    portrait.mixer.stopAllAction();
    portrait.mixer.clipAction(clip).play();
    portrait.mixer.update(0);
  }

  private animate(portrait: RiderPortrait) {
    if (!portrait.selected.duration || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    this.pose(portrait, portrait.selected);
    let last = performance.now();
    const tick = (now: number) => {
      if (this.renderer?.getContext().isContextLost()) return;
      const elapsed = now - last;
      if (elapsed >= 1000 / 15) {
        last = now;
        portrait.mixer.update(Math.min(elapsed, 100) / 1000);
        this.draw(portrait);
      }
      this.frame = requestAnimationFrame(tick);
    };
    this.frame = requestAnimationFrame(tick);
  }

  private draw({ model, camera, output }: Portrait) {
    const renderer = this.renderer!;
    this.scene.add(model);
    try {
      renderer.render(this.scene, camera);
      output.clearRect(0, 0, width, height);
      output.drawImage(renderer.domElement, 0, 0);
    } finally {
      this.scene.remove(model);
    }
  }
}
