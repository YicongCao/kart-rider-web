import {
  AmbientLight,
  AnimationMixer,
  Box3,
  DirectionalLight,
  DoubleSide,
  Mesh,
  OrthographicCamera,
  Scene,
  SkinnedMesh,
  Texture,
  Vector3,
  WebGLRenderer,
  type AnimationClip,
  type BufferGeometry,
  type Material,
  type Object3D,
} from "three";
import { KartAnimator } from "../game/kart-animator";
import { deriveKartAnimationsUrl } from "../game/kart-catalog";
import type { KartAnimationsData, KartCatalogEntry, KartMeta } from "../types";

type PreviewState = "loading" | "ready" | "partial" | "unavailable";
export interface PreviewRider {
  id: string;
  modelUrl: string | null;
  animationsUrl?: string | null;
}

interface PreviewRiderModel {
  scene: Object3D;
  clips: AnimationClip[];
}

export type PreviewRiderLoader = (id: string) => Promise<PreviewRiderModel>;

const cameraDirection = new Vector3(3.6, 2.25, 4.6).normalize();

function disposeModels(models: Iterable<Object3D>) {
  const geometries = new Set<BufferGeometry>();
  const materials = new Set<Material>();
  const textures = new Set<Texture>();
  for (const model of models) {
    model.removeFromParent();
    model.traverse((node) => {
      if (!(node instanceof Mesh)) return;
      if (node instanceof SkinnedMesh) node.skeleton.dispose();
      geometries.add(node.geometry);
      for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
        materials.add(material);
        for (const value of Object.values(material)) {
          if (value instanceof Texture) textures.add(value);
        }
      }
    });
  }
  for (const geometry of geometries) geometry.dispose();
  for (const material of materials) material.dispose();
  for (const texture of textures) {
    texture.dispose();
    if (typeof ImageBitmap !== "undefined" && texture.source.data instanceof ImageBitmap) {
      texture.source.data.close();
    }
  }
}

async function readPreviewData<T>(url: string): Promise<T | null> {
  const response = await fetch(url);
  if (!response.ok || !response.headers.get("content-type")?.includes("json")) return null;
  return response.json() as Promise<T>;
}

export class EquipmentPreview {
  private readonly camera = new OrthographicCamera();
  private readonly scene = new Scene();
  private readonly resize = new ResizeObserver(() => this.draw());
  private readonly bounds = new Box3();
  private host: HTMLElement | null = null;
  private renderer: WebGLRenderer | null = null;
  private models: Object3D[] = [];
  private generation = 0;
  private key = "";
  private state: PreviewState = "loading";
  private supported = true;

  constructor(private loadRider?: PreviewRiderLoader) {
    const light = new DirectionalLight(0xffffff, 2);
    light.position.set(3, 5, 4);
    this.scene.add(new AmbientLight(0xffffff, 2), light);
  }

  show(host: HTMLElement, kart: KartCatalogEntry, rider: PreviewRider | undefined) {
    if (this.host !== host) {
      this.resize.disconnect();
      this.host = host;
      this.resize.observe(host);
    }
    if (!this.renderer && this.supported) {
      try {
        this.renderer = new WebGLRenderer({ alpha: true, antialias: true });
        this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        this.renderer.domElement.setAttribute("aria-hidden", "true");
      } catch {
        this.supported = false;
      }
    }
    if (!this.renderer || !kart.modelUrl) {
      this.setState("unavailable");
      return;
    }
    if (this.renderer.domElement.parentElement !== host) host.prepend(this.renderer.domElement);
    const key = JSON.stringify([kart.id, kart.modelUrl, rider?.id, rider?.modelUrl, rider?.animationsUrl]);
    if (this.key === key) {
      this.setState(this.state);
      this.draw();
      return;
    }
    this.key = key;
    this.clearModels();
    const request = ++this.generation;
    this.setState("loading");
    this.draw();
    void this.loadModels(kart, rider, request).catch(() => {
      if (request === this.generation) this.setState("unavailable");
    });
  }

  hide() {
    if (!this.host) return;
    this.generation++;
    this.key = "";
    this.resize.disconnect();
    this.renderer?.domElement.remove();
    this.host = null;
    this.clearModels();
  }

  private clearModels() {
    disposeModels(this.models);
    this.models = [];
    this.bounds.makeEmpty();
  }

  private setState(state: PreviewState) {
    this.state = state;
    if (!this.host) return;
    this.host.dataset.previewState = state;
    const status = this.host.querySelector<HTMLElement>("[data-preview-status]");
    if (status) {
      const message = { loading: "正在加载预览", ready: "", partial: "车手预览不可用", unavailable: "装备预览不可用" }[state];
      if (status.textContent !== message) status.textContent = message;
    }
  }

  private async loadModels(kart: KartCatalogEntry, rider: PreviewRider | undefined, request: number) {
    const { GLTFLoader } = await import("three/addons/loaders/GLTFLoader.js");
    if (request !== this.generation) return;
    const loader = new GLTFLoader();
    const [model, meta, visibility] = await Promise.allSettled([
      loader.loadAsync(kart.modelUrl!),
      kart.metaUrl ? readPreviewData<KartMeta>(kart.metaUrl) : null,
      readPreviewData<KartAnimationsData>(deriveKartAnimationsUrl(kart.modelUrl!)),
    ]);
    if (model.status === "rejected") throw model.reason;
    const kartScene = model.value.scene;
    if (request !== this.generation) {
      disposeModels([kartScene]);
      return;
    }
    const models = [kartScene] as Object3D[];
    const kartMeta = meta.status === "fulfilled" ? meta.value : null;
    const kartVisibility = visibility.status === "fulfilled" ? visibility.value : null;
    // Construction samples the authored idle transforms and visibility at time zero.
    new KartAnimator(kartScene, model.value.animations, kartMeta, kartVisibility);
    const rig = kartMeta?.rig;
    const mountName = rig && "riderMount" in rig ? rig.riderMount : "Relement";
    const mount = mountName ? kartScene.getObjectByName(mountName) : undefined;
    const hideRider = kart.hideChar || rig?.hideCharacter;
    let hasRider = false;
    if (request === this.generation && mount && rider && !hideRider) {
      const riderModel = await Promise.resolve()
        .then(() => this.loadRider ? this.loadRider(rider.id) : this.loadCatalogRider(rider, loader))
        .catch(() => null);
      const pose = riderModel?.clips.find((clip) => clip.name === "f40" && clip.tracks.length > 0);
      if (riderModel && pose && request === this.generation) {
        mount.add(riderModel.scene);
        const mixer = new AnimationMixer(riderModel.scene);
        mixer.clipAction(pose).play();
        mixer.update(0);
        hasRider = true;
      } else if (riderModel) {
        disposeModels([riderModel.scene]);
      }
    }
    if (request !== this.generation) {
      disposeModels(models);
      return;
    }
    kartScene.traverse((node) => {
      if (!(node instanceof Mesh)) return;
      node.frustumCulled = false;
      for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
        material.side = DoubleSide;
      }
    });
    this.scene.add(kartScene);
    this.models = models;
    this.bounds.setFromObject(kartScene, true);
    if (this.bounds.isEmpty() || !Number.isFinite(this.bounds.getSize(new Vector3()).length())) {
      this.clearModels();
      this.setState("unavailable");
      return;
    }
    this.setState(rider && !hideRider && !hasRider ? "partial" : "ready");
    this.draw();
  }

  private async loadCatalogRider(
    rider: PreviewRider, loader: import("three/addons/loaders/GLTFLoader.js").GLTFLoader,
  ): Promise<PreviewRiderModel | null> {
    if (!rider.modelUrl) return null;
    const [model, bundle] = await Promise.allSettled([
      loader.loadAsync(rider.modelUrl),
      rider.animationsUrl && rider.animationsUrl !== rider.modelUrl ? loader.loadAsync(rider.animationsUrl) : null,
    ]);
    const shared = bundle.status === "fulfilled" ? bundle.value : null;
    if (shared?.scene) disposeModels([shared.scene]);
    if (model.status === "rejected") throw model.reason;
    const { scene } = model.value;
    const parent = scene.getObjectByName("char_root")?.parent;
    scene.updateMatrixWorld(true);
    const determinant = parent?.matrixWorld.determinant();
    if (!parent || !determinant || !Number.isFinite(determinant)) {
      disposeModels([scene]);
      return null;
    }
    // Match the seat's authored parent space while keeping all skin meshes and joints.
    scene.matrix.premultiply(parent.matrixWorld.clone().invert());
    scene.matrixAutoUpdate = false;
    scene.matrixWorldNeedsUpdate = true;
    return { scene, clips: [...model.value.animations, ...(shared?.animations ?? [])] };
  }

  private draw() {
    if (!this.host || !this.renderer) return;
    const { clientWidth: width, clientHeight: height } = this.host;
    if (!width || !height) return;
    this.renderer.setSize(width, height, false);
    if (this.bounds.isEmpty()) {
      this.renderer.clear();
      return;
    }
    const center = this.bounds.getCenter(new Vector3());
    const extent = Math.max(0.5, this.bounds.getSize(new Vector3()).length());
    const aspect = width / height;
    const radius = extent * 0.54;
    this.camera.left = -radius * Math.max(1, aspect);
    this.camera.right = -this.camera.left;
    this.camera.top = radius * Math.max(1, 1 / aspect);
    this.camera.bottom = -this.camera.top;
    this.camera.near = 0.01;
    this.camera.far = extent * 6;
    this.camera.position.copy(center).addScaledVector(cameraDirection, extent * 2.5);
    this.camera.lookAt(center);
    this.camera.updateProjectionMatrix();
    this.renderer.render(this.scene, this.camera);
  }
}
