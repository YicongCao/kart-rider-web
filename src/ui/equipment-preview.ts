import {
  AmbientLight,
  AnimationMixer,
  Box3,
  DirectionalLight,
  DoubleSide,
  Mesh,
  OrthographicCamera,
  Scene,
  Vector3,
  Vector2,
  WebGLRenderer,
  type Object3D,
} from "three";
import { RIDER_CLIPS, type CharacterModel } from "../game/character-model";
import { KartAnimator } from "../game/kart-animator";
import { deriveKartAnimationsUrl, isKnownStaticKart } from "../game/kart-catalog";
import { addModelOutlines } from "../game/model-outline";
import { disposeObjectTree } from "../game/model-resources";
import type { KartAnimationsData, KartCatalogEntry, KartMeta } from "../types";

type PreviewState = "loading" | "ready" | "partial" | "unavailable";

const cameraDirection = new Vector3(3.6, 2.25, 4.6).normalize();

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
  private model: Object3D | null = null;
  private generation = 0;
  private key = "";
  private readonly outlineResolution = new Vector2(1, 1);
  private state: PreviewState = "loading";
  private supported = true;

  constructor(private loadRider: (id: string) => Promise<CharacterModel>) {
    const light = new DirectionalLight(0xffffff, 2);
    light.position.set(3, 5, 4);
    this.scene.add(new AmbientLight(0xffffff, 2), light);
  }

  show(host: HTMLElement, kart: KartCatalogEntry, riderId: string) {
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
    const key = JSON.stringify([kart.id, kart.modelUrl, riderId]);
    if (this.key === key) {
      this.setState(this.state);
      this.syncOutlineCount();
      this.draw();
      return;
    }
    this.key = key;
    this.clearModel();
    const request = ++this.generation;
    this.setState("loading");
    this.draw();
    void this.loadModels(kart, riderId, request).catch(() => {
      if (request === this.generation) this.setState("unavailable");
    });
  }

  hide() {
    if (!this.host) return;
    this.generation++;
    this.key = "";
    this.resize.disconnect();
    delete this.host.dataset.outlineCount;
    this.renderer?.domElement.remove();
    this.host = null;
    this.clearModel();
  }

  private clearModel() {
    if (this.model) {
      this.model.removeFromParent();
      disposeObjectTree(this.model);
      this.model = null;
    }
    this.bounds.makeEmpty();
    if (this.host) delete this.host.dataset.outlineCount;
  }

  private syncOutlineCount() {
    if (!this.host) return;
    let count = 0;
    this.model?.traverse((object) => {
      if (object.userData?.outline) count += 1;
    });
    this.host.dataset.outlineCount = String(count);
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

  private async loadModels(kart: KartCatalogEntry, riderId: string, request: number) {
    const { GLTFLoader } = await import("three/addons/loaders/GLTFLoader.js");
    if (request !== this.generation) return;
    const loader = new GLTFLoader();
    const metaTask = kart.metaUrl ? readPreviewData<KartMeta>(kart.metaUrl).catch(() => null) : Promise.resolve(null);
    const visibilityTask = metaTask.then((meta) => {
      if (request !== this.generation || isKnownStaticKart(meta)) return null;
      return readPreviewData<KartAnimationsData>(deriveKartAnimationsUrl(kart.modelUrl!));
    });
    const [model, meta, visibility] = await Promise.allSettled([
      loader.loadAsync(kart.modelUrl!),
      metaTask,
      visibilityTask,
    ]);
    if (model.status === "rejected") throw model.reason;
    const kartScene = model.value.scene;
    if (request !== this.generation) {
      disposeObjectTree(kartScene);
      return;
    }
    const kartMeta = meta.status === "fulfilled" ? meta.value : null;
    const kartVisibility = visibility.status === "fulfilled" ? visibility.value : null;
    // Construction samples the authored idle transforms and visibility at time zero.
    new KartAnimator(kartScene, model.value.animations, kartMeta, kartVisibility);
    addModelOutlines(kartScene, {
      resolution: this.outlineResolution,
      scope: { kind: "kart", id: kart.id },
    });
    const rig = kartMeta?.rig;
    const mountName = rig && "riderMount" in rig ? rig.riderMount : "Relement";
    const mount = mountName ? kartScene.getObjectByName(mountName) : undefined;
    const hideRider = kart.hideChar || rig?.hideCharacter;
    let hasRider = false;
    if (mount && riderId && !hideRider) {
      const riderModel = await Promise.resolve()
        .then(() => this.loadRider(riderId))
        .catch(() => null);
      const pose = riderModel?.clips.find((clip) => clip.name === RIDER_CLIPS.forward);
      if (riderModel && pose && request === this.generation) {
        mount.add(riderModel.scene);
        const mixer = new AnimationMixer(riderModel.scene);
        mixer.clipAction(pose).play();
        mixer.update(0);
        addModelOutlines(riderModel.scene, {
          resolution: this.outlineResolution,
          scope: { kind: "character", id: riderId },
        });
        hasRider = true;
      } else if (riderModel) {
        disposeObjectTree(riderModel.scene);
      }
    }
    if (request !== this.generation) {
      disposeObjectTree(kartScene);
      return;
    }
    kartScene.traverse((node) => {
      if (!(node instanceof Mesh)) return;
      node.frustumCulled = false;
      if (node.userData.role === "model-outline") return;
      for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
        material.side = DoubleSide;
      }
    });
    this.scene.add(kartScene);
    this.model = kartScene;
    this.bounds.setFromObject(kartScene, true);
    if (this.bounds.isEmpty() || !Number.isFinite(this.bounds.getSize(new Vector3()).length())) {
      this.clearModel();
      this.setState("unavailable");
      return;
    }
    this.syncOutlineCount();
    this.setState(riderId && !hideRider && !hasRider ? "partial" : "ready");
    this.draw();
  }

  private draw() {
    if (!this.host || !this.renderer) return;
    const { clientWidth: width, clientHeight: height } = this.host;
    if (!width || !height) return;
    this.outlineResolution.set(width, height);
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
