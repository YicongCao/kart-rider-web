import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  DoubleSide,
  Fog,
  Group,
  LoadingManager,
  type Material,
  Mesh,
  MeshBasicMaterial,
  NormalBlending,
  PerspectiveCamera,
  Points,
  PointsMaterial,
  RepeatWrapping,
  SRGBColorSpace,
  Scene,
  ShaderMaterial,
  Texture,
  TextureLoader,
  WebGLRenderer,
  WebGLRenderTarget,
} from "three";
import { FullScreenQuad } from "three/addons/postprocessing/Pass.js";
import type { GLTF } from "three/addons/loaders/GLTFLoader.js";
import type { RouteData, TrackInfo } from "../types";
import { loadModel } from "./load-model";
import { Route } from "./route";
import { TrackCollision } from "./track-collision";
import type { createKartSimTrack } from "./kartsim-track";
import { localRaceAsset } from "./local-race-assets";
import { modelOutlinesEnabled, setModelOutlineViewport } from "./model-outline";
import { prepareTrackMaterial } from "./track-materials";
import type { DirectionJumpProbe } from "./gf3044-direction-jump";
import { SkidMarks, SKID_MARK_TEXTURE_URL } from "./skid-marks";

const SCENE_PIXEL_BUDGET = 2 * 1920 * 1080;

export function scenePixelRatio(width: number, height: number, deviceRatio: number) {
  const budgetRatio = Math.sqrt(SCENE_PIXEL_BUDGET / Math.max(1, width * height));
  return Math.min(deviceRatio || 1, 2, Math.max(1, budgetRatio));
}

interface WeatherCue {
  color: string;
  blending: typeof NormalBlending | typeof AdditiveBlending;
  size: number;
  opacity: number;
  gravity: number;
  driftX: number;
  driftZ: number;
}

function weatherFor(theme: string): WeatherCue {
  if (theme === "冰山") {
    return {
      color: "#ffffff",
      blending: NormalBlending,
      size: 0.34,
      opacity: 0.68,
      gravity: 2.4,
      driftX: 0.9,
      driftZ: 0.2,
    };
  }
  if (theme === "沙漠") {
    return {
      color: "#f5d29d",
      blending: NormalBlending,
      size: 0.2,
      opacity: 0.42,
      gravity: 0.06,
      driftX: 4.2,
      driftZ: 0.6,
    };
  }
  if (theme === "森林") {
    return {
      color: "#d9ff8f",
      blending: AdditiveBlending,
      size: 0.3,
      opacity: 0.48,
      gravity: 0.55,
      driftX: 0.7,
      driftZ: 0.5,
    };
  }
  return {
    color: "#e8fbff",
    blending: NormalBlending,
    size: 0.16,
    opacity: 0.42,
    gravity: 0.35,
    driftX: 0.25,
    driftZ: 0.2,
  };
}

export class RaceWorld {
  readonly renderer: WebGLRenderer;
  readonly scene = new Scene();
  readonly camera: PerspectiveCamera;
  readonly trackRoot = new Group();
  readonly skyRoot = new Group();
  readonly weatherRoot = new Group();

  route: Route | null = null;
  collision: TrackCollision | null = null;
  kartSimTrack: ReturnType<typeof createKartSimTrack> | null = null;
  readonly groundHeight = (x: number, y: number, z: number) =>
    (this.kartSimTrack ?? this.collision)?.groundHeight(x, y, z) ?? null;
  directionJumpAt: DirectionJumpProbe | null = null;
  track: TrackInfo | null = null;
  skidMarks: SkidMarks | null = null;

  private currentTrackScene: Group | null = null;
  private currentSkyScene: Group | null = null;
  private weather: Points | null = null;
  private weatherPositions: Float32Array | null = null;
  private weatherVelocity: Float32Array | null = null;
  private weatherCue: WeatherCue | null = null;
  private particleTexture: Texture | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private disposed = false;
  private sampleFrames = 0;
  private slowFrames = 0;
  private boostFrame = new WebGLRenderTarget(1, 1, { colorSpace: SRGBColorSpace });
  private boostBlur = new ShaderMaterial({
    uniforms: {
      frame: { value: this.boostFrame.texture },
      mask: { value: null as Texture | null },
      strength: { value: 0 },
    },
    depthTest: false,
    depthWrite: false,
    vertexShader: `
      varying vec2 screenUv;
      void main() {
        screenUv = uv;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }`,
    fragmentShader: `
      uniform sampler2D frame;
      uniform sampler2D mask;
      uniform float strength;
      varying vec2 screenUv;
      void main() {
        vec2 spread = (screenUv - vec2(0.5, 0.54)) * texture2D(mask, screenUv).a * strength;
        vec3 color = vec3(0.0);
        for (int i = 0; i < 8; i++) {
          color += texture2D(frame, screenUv - spread * float(i) / 7.0).rgb;
        }
        gl_FragColor = vec4(color / 8.0, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  private boostScreen = new FullScreenQuad(this.boostBlur);

  constructor(canvas: HTMLCanvasElement, private readonly useDirectionJump: boolean, stencil = modelOutlinesEnabled()) {
    this.boostFrame.stencilBuffer = stencil;
    this.renderer = new WebGLRenderer({
      canvas,
      stencil,
      antialias: true,
      alpha: false,
      powerPreference: "high-performance",
    });
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.setClearColor("#0b1e2b", 1);

    this.camera = new PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.08, 12000);
    this.camera.position.set(0, 3, -8);

    this.scene.add(this.trackRoot);
    this.scene.add(this.weatherRoot);
    this.scene.add(this.skyRoot);
    this.skyRoot.renderOrder = -1000;
    this.skyRoot.frustumCulled = false;

    this.resize();
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(document.body);
  }

  async load(
    track: TrackInfo,
    onProgress: (progress: number, hint: string) => void,
  ): Promise<void> {
    this.unloadTrack();
    this.track = track;
    this.scene.background = new Color(track.skyColor);
    this.scene.fog = new Fog(track.fogColor, 280, track.id === "ice" ? 1600 : 2100);

    let reported = 0;
    const { GLTFLoader } = await import("three/addons/loaders/GLTFLoader.js");
    const manager = new LoadingManager();
    this.boostBlur.uniforms.mask.value ??= new TextureLoader(manager).load("/assets/effects/boost-blur-mask.png");
    manager.onProgress = (url, loaded, total) => {
      const raw = total > 0 ? loaded / total : 0;
      reported = Math.max(reported, raw * 0.88);
      onProgress(
        reported,
        /\.(png|dds|tga)$/i.test(url) ? "加载贴图" : "构建赛道",
      );
    };

    const loader = new GLTFLoader(manager);
    const [trackGltf, skyGltf, routeResponse] = await Promise.all([
      loadModel(loader, `/assets/${track.scene}`),
      loadModel(loader, `/assets/${track.sky}`),
      fetch(`/assets/${track.route}`),
    ]);

    if (!routeResponse.ok) {
      throw new Error("赛道数据读取失败");
    }
    const routeData = (await routeResponse.json()) as RouteData;
    this.route = new Route(routeData, track.start);
    this.collision = new TrackCollision(trackGltf, track.id);
    if (this.useDirectionJump) {
      const { directionJumpProbe } = await import("./gf3044-direction-jump-surfaces");
      this.directionJumpAt = directionJumpProbe(trackGltf, track.id);
    }

    reported = Math.max(reported, 0.94);
    onProgress(reported, "准备起跑");

    await this.prepareTrack(trackGltf, track.id);
    this.prepareSky(skyGltf);
    await this.buildWeather(track);
    await this.prepareSkidMarks();
    onProgress(1, "准备起跑");

  }

  update(delta: number, racing = false) {
    if (racing && delta > 0) {
      this.sampleFrames++;
      if (delta > 0.022) this.slowFrames++;
      if (this.sampleFrames === 90) {
        const ratio = this.renderer.getPixelRatio();
        if (this.slowFrames >= 30 && ratio > 1) this.sizeScene(Math.max(1, ratio * 0.85));
        this.sampleFrames = this.slowFrames = 0;
      }
    }
    this.skyRoot.position.copy(this.camera.position);
    this.weatherRoot.position.copy(this.camera.position);
    this.updateWeather(delta);
  }

  render(boostBlur = 0) {
    if (boostBlur <= 0) {
      this.renderer.render(this.scene, this.camera);
      return;
    }
    this.renderer.setRenderTarget(this.boostFrame);
    this.renderer.render(this.scene, this.camera);
    this.renderer.setRenderTarget(null);
    this.boostBlur.uniforms.strength.value = boostBlur;
    this.boostScreen.render(this.renderer);
  }

  resize() {
    const width = window.innerWidth;
    const height = window.innerHeight;
    setModelOutlineViewport(width, height);
    this.sampleFrames = this.slowFrames = 0;
    this.sizeScene(scenePixelRatio(width, height, window.devicePixelRatio));
    this.camera.aspect = width / Math.max(1, height);
    this.camera.updateProjectionMatrix();
  }

  private sizeScene(ratio: number) {
    const width = window.innerWidth;
    const height = window.innerHeight;
    const canvas = this.renderer.domElement;
    if (canvas.width !== Math.floor(width * ratio) || canvas.height !== Math.floor(height * ratio)
      || this.renderer.getPixelRatio() !== ratio) {
      this.renderer.setDrawingBufferSize(width, height, ratio);
    }
    const blurRatio = Math.min(ratio, Math.sqrt(1920 * 1080 / Math.max(1, width * height)));
    this.boostFrame.setSize(Math.max(1, Math.floor(width * blurRatio)), Math.max(1, Math.floor(height * blurRatio)));
  }

  dispose() {
    this.disposed = true;
    this.resizeObserver?.disconnect();
    this.unloadTrack();
    this.particleTexture?.dispose();
    this.boostFrame.dispose();
    this.boostBlur.uniforms.mask.value?.dispose();
    this.boostBlur.dispose();
    this.boostScreen.dispose();
    this.renderer.dispose();
  }

  private async prepareTrack(gltf: GLTF, trackId: string) {
    this.currentTrackScene = gltf.scene;
    const anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    const trackMaterials = new Set<Material>();

    gltf.scene.traverse((object) => {
      if (!(object instanceof Mesh)) {
        return;
      }
      object.castShadow = false;
      object.receiveShadow = false;
      const materials = Array.isArray(object.material) ? object.material : [object.material];
      for (const material of materials) trackMaterials.add(material);
    });

    const loader = new TextureLoader();
    await Promise.all([...trackMaterials].map((material) => prepareTrackMaterial(material, anisotropy, async (name) => {
      const path = await localRaceAsset(`tracks/${trackId}/ads/${name}.png`);
      return path ? loader.loadAsync(path).catch(() => null) : null;
    })));
    gltf.scene.updateMatrixWorld(true);
    gltf.scene.traverse(object => {
      object.matrixAutoUpdate = false;
      object.matrixWorldAutoUpdate = false;
    });
    this.trackRoot.add(gltf.scene);
  }

  private prepareSky(gltf: GLTF) {
    this.currentSkyScene = gltf.scene;
    const anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    gltf.scene.traverse((object) => {
      if (!(object instanceof Mesh)) {
        return;
      }
      object.frustumCulled = false;
      object.renderOrder = -1000;
      const materials = Array.isArray(object.material) ? object.material : [object.material];
      for (const material of materials) {
        if (!(material instanceof MeshBasicMaterial)) {
          continue;
        }
        material.depthTest = false;
        material.depthWrite = false;
        material.fog = false;
        material.toneMapped = false;
        material.side = DoubleSide;
        if (material.map) {
          material.map.colorSpace = SRGBColorSpace;
          material.map.anisotropy = anisotropy;
          material.map.needsUpdate = true;
        }
      }
    });
    this.skyRoot.add(gltf.scene);
  }

  private async prepareSkidMarks() {
    let texture: Texture | null = null;
    try {
      texture = await new TextureLoader().loadAsync(SKID_MARK_TEXTURE_URL);
      texture.colorSpace = SRGBColorSpace;
      texture.wrapS = RepeatWrapping;
      texture.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
      texture.needsUpdate = true;
    } catch {
      // Skid marks fall back to flat quads when the texture is unavailable.
      texture = null;
    }
    this.skidMarks = new SkidMarks(
      this.trackRoot,
      this.groundHeight,
      texture,
    );
  }

  private async buildWeather(track: TrackInfo) {
    this.clearWeather();
    const cue = weatherFor(track.theme);
    const path = await localRaceAsset(`tracks/${track.id}/particle.png`);
    const texture = path ? await new TextureLoader().loadAsync(path).catch(() => null) : null;
    this.weatherCue = cue;
    const count = 320;
    const positions = new Float32Array(count * 3);
    const velocities = new Float32Array(count * 3);
    for (let index = 0; index < count; index += 1) {
      positions[index * 3] = (Math.random() - 0.5) * 80;
      positions[index * 3 + 1] = (Math.random() - 0.5) * 28;
      positions[index * 3 + 2] = (Math.random() - 0.5) * 80;
      velocities[index * 3] = cue.driftX * (0.4 + Math.random());
      velocities[index * 3 + 1] = -cue.gravity * (0.5 + Math.random());
      velocities[index * 3 + 2] = cue.driftZ * (0.4 + Math.random());
    }

    this.weatherPositions = positions;
    this.weatherVelocity = velocities;
    if (!texture) this.particleTexture ??= this.createParticleTexture();

    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new BufferAttribute(positions, 3));
    const material = new PointsMaterial({
      color: texture ? "#ffffff" : cue.color,
      size: cue.size,
      sizeAttenuation: true,
      map: texture ?? this.particleTexture,
      transparent: true,
      opacity: cue.opacity,
      depthWrite: false,
      blending: cue.blending,
      alphaTest: 0.01,
    });
    this.weather = new Points(geometry, material);
    this.weather.frustumCulled = false;
    this.weatherRoot.add(this.weather);
  }

  private updateWeather(delta: number) {
    if (
      !this.weather ||
      !this.weatherPositions ||
      !this.weatherVelocity ||
      !this.weatherCue
    ) {
      return;
    }
    const positions = this.weatherPositions;
    const velocities = this.weatherVelocity;
    const count = positions.length / 3;
    const cue = this.weatherCue;
    for (let index = 0; index < count; index += 1) {
      const offset = index * 3;
      positions[offset] += velocities[offset] * delta;
      positions[offset + 1] += velocities[offset + 1] * delta;
      positions[offset + 2] += velocities[offset + 2] * delta;
      if (positions[offset] > 40) positions[offset] -= 80;
      if (positions[offset] < -40) positions[offset] += 80;
      if (positions[offset + 1] < -14) positions[offset + 1] += 28;
      if (positions[offset + 1] > 14) positions[offset + 1] -= 28;
      if (positions[offset + 2] > 40) positions[offset + 2] -= 80;
      if (positions[offset + 2] < -40) positions[offset + 2] += 80;
      if (cue.gravity < 0.1) {
        velocities[offset + 1] =
          Math.sin((positions[offset] + positions[offset + 2]) * 0.12) * 0.08;
      }
    }
    const attribute = this.weather.geometry.getAttribute("position");
    attribute.needsUpdate = true;
  }

  private createParticleTexture() {
    const canvas = document.createElement("canvas");
    canvas.width = 64;
    canvas.height = 64;
    const context = canvas.getContext("2d");
    if (context) {
      const gradient = context.createRadialGradient(32, 32, 1, 32, 32, 31);
      gradient.addColorStop(0, "rgba(255,255,255,1)");
      gradient.addColorStop(0.4, "rgba(255,255,255,.75)");
      gradient.addColorStop(1, "rgba(255,255,255,0)");
      context.fillStyle = gradient;
      context.fillRect(0, 0, 64, 64);
    }
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    return texture;
  }

  private clearWeather() {
    if (this.weather) {
      this.weatherRoot.remove(this.weather);
      this.weather.geometry.dispose();
      const material = this.weather.material as PointsMaterial;
      if (material.map !== this.particleTexture) material.map?.dispose();
      material.dispose();
      this.weather = null;
    }
    this.weatherPositions = null;
    this.weatherVelocity = null;
    this.weatherCue = null;
  }

  private unloadTrack() {
    if (this.currentTrackScene) {
      this.trackRoot.remove(this.currentTrackScene);
      this.disposeObject(this.currentTrackScene);
      this.currentTrackScene = null;
    }
    if (this.currentSkyScene) {
      this.skyRoot.remove(this.currentSkyScene);
      this.disposeObject(this.currentSkyScene);
      this.currentSkyScene = null;
    }
    this.clearWeather();
    if (this.skidMarks) {
      this.trackRoot.remove(this.skidMarks.mesh);
      this.skidMarks.dispose();
      this.skidMarks = null;
    }
    this.route = null;
    this.kartSimTrack = null;
    this.collision = null;
    this.directionJumpAt = null;
  }

  private disposeObject(root: Group) {
    root.traverse((object) => {
      if (!(object instanceof Mesh)) {
        return;
      }
      object.geometry.dispose();
      const materials = Array.isArray(object.material) ? object.material : [object.material];
      for (const material of materials) {
        if (material instanceof MeshBasicMaterial && material.map) {
          material.map.dispose();
        }
        material.dispose();
      }
    });
  }
}
