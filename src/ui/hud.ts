import { mountKartInstrument, type KartInstrument } from "./kart-instrument";
import "./race-hud.css";
import "./practice-transitions.css";
import type { SpeedChannelId } from "../game/kart-tuning";
import type { TrackInfo } from "../types";
import { localRaceAsset } from "../game/local-race-assets";
import { RETRO_DIAL, speedometerAngle } from "./retro-speedometer";
import {
  CHARACTER_CATALOG_URL,
  isSelectableCharacter,
  parseCharacterCatalog,
} from "../game/character-catalog";
import { loadCharacterModel, RIDER_CLIPS } from "../game/character-model";
import { disposeObjectTree } from "../game/model-resources";
import { HUD_EARLY_REF_ASSETS, HUD_LATE_ASSETS, isHudEra, type HudEra } from "./hud-era";
import {
  AmbientLight,
  AnimationMixer,
  Box3,
  DirectionalLight,
  OrthographicCamera,
  Scene,
  Vector3,
  WebGLRenderer,
  type AnimationClip,
  type AnimationAction,
  type Group,
} from "three";

export const GRID_SIGNALS = ["开始", "1", "2", "3"] as const;

const COUNTDOWN_ART = {
  early: {
    base: "/assets/ui/countdown",
    width: 169,
    height: 77,
    startWidth: 260,
    startHeight: 77,
  },
  late: { base: "/assets/ui/gf3044/hud-late/countdown", width: 250, height: 98 },
} as const;

const RACE_CALLOUTS = {
  "last-lap": {
    text: "最后一圈",
    duration: 1000,
    lateDuration: 700,
    exitLeadMs: 260,
    lateExitLeadMs: 300,
    src: "/assets/ui/race/callouts/slices/finallap.png",
    width: 1284,
    height: 179,
    lateSrc: "/assets/ui/gf3044/hud-late/callouts/finallap.png",
    lateWidth: 363,
    lateHeight: 95,
  },
  finish: {
    text: "完成",
    duration: null,
    exitLeadMs: 0,
    src: "/assets/ui/race/callouts/slices/finish.png",
    width: 825,
    height: 185,
    lateSrc: "/assets/ui/gf3044/hud-late/callouts/finish.png",
    lateWidth: 210,
    lateHeight: 110,
  },
} as const;

const NEW_RECORD_ART = {
  src: "/assets/ui/race/callouts/slices/newrecord.png",
  width: 192,
  height: 70,
  lateSrc: "/assets/ui/gf3044/hud-late/callouts/newrecord.png",
  lateWidth: 297,
  lateHeight: 109,
} as const;
const PRACTICE_ART = "/assets/ui/gf3044/race-dialogs";

const SPEED_SEGMENTS = 19;
// Native captures put the eighth light at about 147 km/h and the tenth at 184.
const SPEED_SCALE_KMH = 350;
const MAX_NITRO_SLOTS = 4;
const MAP_ANCHORS = [
  { position: "outer-right", label: "小地图位于外侧右方" },
  { position: "inner-right", label: "小地图位于内侧右方" },
  { position: "inner-left", label: "小地图位于内侧左方" },
] as const;

type RaceCallout = keyof typeof RACE_CALLOUTS;
type Instrument = "classic" | "v1" | "retro" | "skin";

export interface RaceHudSession {
  kartId: string | null;
  characterId: string | null;
  nitroCapacity: number;
  targetLaps: number;
  tachometerName: unknown;
  speedChannel: SpeedChannelId;
  hudEra: HudEra;
}

export interface HudActions {
  onPause: () => void;
  onResume: () => void;
  onRestart: () => void;
  onQuit: () => void;
  onRetry: () => void;
  onCancelLoad: () => void;
  onToggleMute: () => boolean;
  onFullscreen: () => void;
}

export interface RaceResult {
  totalTime: number;
  bestTime: number;
  isRecord: boolean;
  collisionCount: number;
  nitroCount: number;
}

const pauseIcon = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 5h4v14H6zM14 5h4v14h-4z"/></svg>`;
const speakerIcon = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9H4Z"/><path d="M16 8.5a5 5 0 0 1 0 7M18.8 6a8.5 8.5 0 0 1 0 12"/></svg>`;
const mutedIcon = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9H4Z"/><path d="m16 9 5 5m0-5-5 5"/></svg>`;
const fullscreenIcon = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3H3v5M16 3h5v5M8 21H3v-5M16 21h5v-5"/></svg>`;

function raceClock(milliseconds: number) {
  const hundredths = Math.max(0, Math.floor(milliseconds / 10));
  return [Math.floor(hundredths / 6000), Math.floor(hundredths / 100) % 60, hundredths % 100]
    .map((part) => String(part).padStart(2, "0")).join(":");
}

function pauseArt(name: string, width: number, height: number) {
  return [1, 2, 3, 4].map((state) =>
    `<img src="${PRACTICE_ART}/${name}-${state}.png" data-state="${state}" width="${width}" height="${height}" alt="">`,
  ).join("");
}

function practiceGlyphs(text: string) {
  const timePositions = [0, 11, 19, 27, 38, 45, 53, 64];
  const extraMinutes = Math.max(0, text.length - timePositions.length);
  return Array.from(text, (digit, index) => {
    const glyph = digit === ":" ? 10 : Number(digit);
    const position = index < extraMinutes ? index * 11 : (timePositions[index - extraMinutes] ?? 0) + extraMinutes * 11;
    return `<i style="--glyph-x:${glyph * -15}px;--digit-x:${position}px"></i>`;
  }).join("");
}

// Front direction of the rider's face in character model space. The camera
// sits along this ray to reproduce the reference HUD's frontal portrait.
const PORTRAIT_DIRECTION = new Vector3(0.12, 0.06, -1).normalize();

// Renders the equipped rider's head with the original model and driving clips
// (f40 forward, f41/f42 steer) into the HUD portrait circle. Falls back to the
// original 64x64 gameFinalIndi face when the model cannot be loaded.
class RiderPortrait {
  private readonly scene = new Scene();
  private readonly camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 8);
  private host: HTMLElement | null = null;
  private renderer: WebGLRenderer | null = null;
  private model: Group | null = null;
  private mixer: AnimationMixer | null = null;
  private actions: AnimationAction[] = [];
  private generation = 0;
  private rafId = 0;
  private lastMs = 0;
  private targetSteer = 0;
  private steer = 0;

  constructor() {
    const light = new DirectionalLight(0xffffff, 2.4);
    light.position.set(2, 3, 2);
    this.scene.add(new AmbientLight(0xffffff, 2.2), light);
  }

  show(host: HTMLElement, characterId: string | null) {
    if (!host) return;
    if (this.host !== host) {
      this.clearHost();
      this.host = host;
    }
    this.generation += 1;
    this.stopFrame();
    this.dropModel();
    host.dataset.portrait = "loading";
    void this.load(characterId, this.generation);
  }

  setSteer(value: number) {
    this.targetSteer = Number.isFinite(value) ? Math.max(-1, Math.min(1, value)) : 0;
  }

  dispose() {
    this.generation += 1;
    this.stopFrame();
    this.dropModel();
    this.renderer?.dispose();
    this.renderer = null;
    this.clearHost();
    this.host = null;
  }

  private async load(characterId: string | null, generation: number) {
    const host = this.host;
    if (!host) return;
    let entry = null;
    if (characterId) {
      try {
        const response = await fetch(CHARACTER_CATALOG_URL);
        if (response.ok) {
          const catalog = parseCharacterCatalog(await response.json());
          entry = catalog.characters.find((candidate) => candidate.id === characterId) ?? null;
        }
      } catch {
        entry = null;
      }
    }
    if (generation !== this.generation || !host.isConnected) return;
    if (!entry || !isSelectableCharacter(entry) || !entry.modelUrl) {
      this.showFallbackFace(host, characterId);
      return;
    }
    try {
      const { scene, clips } = await loadCharacterModel(entry);
      if (generation !== this.generation || !host.isConnected) {
        disposeObjectTree(scene);
        return;
      }
      this.frameModel(scene, clips);
      this.attachRenderer(host);
      host.dataset.portrait = "3d";
      this.lastMs = performance.now();
      this.rafId = requestAnimationFrame(this.frame);
    } catch {
      if (generation !== this.generation) return;
      this.showFallbackFace(host, characterId);
    }
  }

  private frameModel(scene: Group, clips: AnimationClip[]) {
    const bounds = new Box3().setFromObject(scene, true);
    const size = bounds.getSize(new Vector3());
    if (!bounds.isEmpty() && size.y > 0) scene.scale.multiplyScalar(1 / size.y);
    scene.updateMatrixWorld(true);
    bounds.setFromObject(scene, true);
    const span = bounds.max.y - bounds.min.y;
    const faceLevel = bounds.max.y - span * 0.44;
    const headCenter = new Vector3(
      (bounds.min.x + bounds.max.x) / 2,
      faceLevel,
      (bounds.min.z + bounds.max.z) / 2,
    );
    const extent = Math.max(0.1, span * 0.5);
    this.camera.left = -extent / 2;
    this.camera.right = extent / 2;
    this.camera.top = extent / 2;
    this.camera.bottom = -extent / 2;
    this.camera.position.copy(headCenter).addScaledVector(PORTRAIT_DIRECTION, extent * 1.5);
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(headCenter);
    this.camera.updateProjectionMatrix();

    this.scene.add(scene);
    this.model = scene;
    this.mixer = new AnimationMixer(scene);
    this.actions = [RIDER_CLIPS.forward, RIDER_CLIPS.steerLeft, RIDER_CLIPS.steerRight]
      .map((name) => clips.find((clip) => clip.name === name))
      .filter((clip): clip is NonNullable<typeof clip> => Boolean(clip))
      .map((clip) => {
        const action = this.mixer!.clipAction(clip);
        action.play();
        return action;
      });
  }

  private attachRenderer(host: HTMLElement) {
    if (!this.renderer) {
      try {
        this.renderer = new WebGLRenderer({ alpha: true, antialias: true });
        this.renderer.setClearColor(0x000000, 0);
        this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        this.renderer.domElement.setAttribute("aria-hidden", "true");
      } catch {
        this.renderer = null;
      }
    }
    if (this.renderer && this.renderer.domElement.parentElement !== host) {
      host.prepend(this.renderer.domElement);
    }
    this.resize();
  }

  private resize() {
    if (!this.renderer || !this.host) return;
    const width = Math.max(1, this.host.clientWidth);
    const height = Math.max(1, this.host.clientHeight);
    this.renderer.setSize(width, height, false);
  }

  private frame = (now: number) => {
    if (!this.host?.isConnected || !this.renderer) return;
    const delta = Math.min(0.05, Math.max(0, (now - this.lastMs) / 1000));
    this.lastMs = now;
    this.steer += (this.targetSteer - this.steer) * (1 - Math.exp(-14 * delta));
    if (this.mixer) {
      const magnitude = Math.min(1, Math.abs(this.steer));
      const [forward, left, right] = this.actions;
      if (forward) forward.weight = 1 - magnitude;
      if (left) left.weight = this.steer < 0 ? magnitude : 0;
      if (right) right.weight = this.steer > 0 ? magnitude : 0;
      this.mixer.update(delta);
    }
    this.renderer.render(this.scene, this.camera);
    this.rafId = requestAnimationFrame(this.frame);
  };

  private stopFrame() {
    cancelAnimationFrame(this.rafId);
    this.rafId = 0;
  }

  private dropModel() {
    if (this.model) {
      this.model.removeFromParent();
      disposeObjectTree(this.model);
      this.model = null;
    }
    this.mixer?.stopAllAction();
    this.mixer = null;
    this.actions = [];
  }

  private clearHost() {
    this.renderer?.domElement.remove();
    for (const child of [...(this.host?.children ?? [])]) child.remove();
    if (this.host) delete this.host.dataset.portrait;
  }

  private showFallbackFace(host: HTMLElement, characterId: string | null) {
    this.attachRenderer(host);
    this.renderer?.domElement.remove();
    host.dataset.portrait = "2d";
    if (characterId) {
      const image = document.createElement("img");
      image.alt = "";
      image.addEventListener("error", () => image.remove(), { once: true });
      image.src = `/assets/ui/gf3044/hud-early/faces/${characterId}.png`;
      host.append(image);
    }
  }
}

// Keep a real text node per character. Only cells whose glyph changes repaint.
function setGlyphRun(element: HTMLElement | null, text: string, alphabet = "0123456789:", columns = 0) {
  const layout = String(columns);
  if (!element || (element.dataset.value === text && element.dataset.alphabet === alphabet &&
      element.dataset.layout === layout)) return;
  element.dataset.value = text;
  element.dataset.alphabet = alphabet;
  element.dataset.layout = layout;
  if (element.childElementCount !== text.length) {
    element.replaceChildren(...Array.from(text, () => document.createElement("i")));
  }
  for (let i = 0; i < text.length; i++) {
    const cell = element.children[i] as HTMLElement;
    const index = String(alphabet.indexOf(text[i]));
    if (cell.dataset.index === index && cell.textContent === text[i]) continue;
    cell.textContent = text[i];
    cell.dataset.index = index;
    cell.style.setProperty("--glyph", index);
    if (columns > 0) {
      const glyph = Number(index);
      cell.style.setProperty("--glyph-col", String(glyph % columns));
      cell.style.setProperty("--glyph-row", String(Math.floor(glyph / columns)));
    } else {
      cell.style.removeProperty("--glyph-col");
      cell.style.removeProperty("--glyph-row");
    }
  }
}

export class Hud {
  private root: HTMLElement;
  private actions: HudActions;
  /** aw_02 ordinal glyph offsets (x) for places 1..8 in rank_ordinals.png. */
  private static readonly RANK_OFFSETS = [2, 68, 130, 190, 255, 316, 378, 443];
  private noticeTimer = 0;
  private calloutTimer = 0;
  private calloutExitTimer = 0;
  private nitroAnimations: Animation[] = [];
  private impactTimer = 0;
  private track: TrackInfo | null = null;
  private mapAnchor = 0;
  private mapPosition = { x: 128, y: 128, heading: 0 };
  private instrument: Instrument = "classic";
  private skinName = "";
  private skin: KartInstrument | null = null;
  private targetLaps = 2;
  private nitroCapacity = 2;
  private lastSpeed = -1;
  private hudEra: HudEra = "early";
  private eraReady: HudEra | null = null;
  private eraFailed = false;
  private earlyRefReady = false;
  private earlyRefFailed = false;
  private standingPosition = 0;
  private standingTotal = 0;
  private readonly riderPortrait = new RiderPortrait();

  constructor(root: HTMLElement, actions: HudActions) {
    this.root = root;
    this.actions = actions;
  }

  mount() {
    this.mountMarkup();
    void localRaceAsset("minimap-arrow.png").then(url => {
      const image = this.query<SVGImageElement>("[data-map-arrow-art]");
      if (!image || !url) return;
      image.addEventListener("error", () => {
        image.setAttribute("href", "/assets/ui/gf3044/hud/minimap_arrow_self.png");
        image.parentElement?.classList.remove("custom-arrow");
      }, { once: true });
      image.parentElement?.classList.add("custom-arrow");
      image.setAttribute("href", url);
    });
  }

  get touchRoot() {
    return this.root.querySelector<HTMLElement>(".touch-controls");
  }

  /** Load every era texture as one group; a failed group falls back intact. */
  async prepareEra(era: HudEra) {
    if (this.eraReady === era) return true;
    if (era === "early") {
      if (this.earlyRefFailed || this.earlyRefReady) return true;
      try {
        await Promise.all(HUD_EARLY_REF_ASSETS.map((asset) => new Promise<void>((resolve, reject) => {
          const image = new Image();
          image.onload = () => resolve();
          image.onerror = () => reject(new Error(`早期 HUD 资源加载失败: ${asset}`));
          image.src = `/assets/ui/gf3044/hud-early/${asset}`;
        })));
        this.earlyRefReady = true;
      } catch {
        this.earlyRefFailed = true;
      }
      this.eraReady = "early";
      return true;
    }
    if (this.eraFailed) return false;
    try {
      await Promise.all(HUD_LATE_ASSETS.map((asset) => new Promise<void>((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve();
        image.onerror = () => reject(new Error(`后期 HUD 资源加载失败: ${asset}`));
        image.src = `/assets/ui/gf3044/hud-late/${asset}`;
      })));
      this.eraReady = "late";
      return true;
    } catch {
      this.eraFailed = true;
      return false;
    }
  }

  private mountMarkup() {
    this.root.innerHTML = `
      <section class="hud race-hud is-hidden" aria-label="比赛信息" data-instrument="classic">
        <div class="race-slots" role="group" aria-label="氮气槽">
          ${Array.from({ length: MAX_NITRO_SLOTS }, (_, index) => {
            const slot = MAX_NITRO_SLOTS - index - 1;
            return `<span class="race-slot ${slot === 0 ? "race-slot-current" : ""}" data-item-slot="${slot}" role="img" aria-label="空道具栏"><span aria-hidden="true">N₂O</span></span>`;
          }).join("")}
          <span class="race-nitro-ready" data-nitro-ready role="status" hidden>氮气就绪</span>
        </div>

        <div class="race-item-tip" data-item-tip hidden><span>漂移集气 · Ctrl 加速</span><small>漂移集气 · 点按氮气</small></div>
        <div class="race-standing" role="group" aria-label="当前排名">
          <div class="race-place" role="img" aria-label="第 1 名，共 1 位车手"><i></i></div>
          <div class="race-driver"><i aria-hidden="true"></i><span>车手</span></div>
          <div class="race-portrait" data-rider-portrait aria-hidden="true"></div>
        </div>

        <div class="race-score">
          <div class="race-lap">
            <span class="sr-only">圈数</span>
            <span class="race-lap-value"><b data-lap></b><small><span class="sr-only">/</span><span data-total-laps></span></small></span>
          </div>
          <div class="race-clock"><span>比赛时间</span><strong data-race-time></strong></div>
          <div class="race-clock"><span>最佳单圈</span><strong data-best-lap></strong></div>
        </div>

        <div class="race-map" data-race-map data-map-anchor="outer-right">
          <div class="race-map-window">
            <button type="button" class="race-map-switch" data-hud-action="map" aria-label="移动小地图" aria-keyshortcuts="M" title="移动小地图（M）" disabled>
              <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 6h14m-4-4 4 4-4 4m4 4H3m4-4-4 4 4 4"/></svg>
            </button>
            <div class="race-map-road">
              <svg data-minimap viewBox="0 0 256 256" preserveAspectRatio="none" role="img" aria-label="">
                <defs>
                  <mask id="race-minimap-mask" maskUnits="userSpaceOnUse" x="0" y="0" width="256" height="256">
                    <image data-minimap-image width="256" height="256" />
                  </mask>
                </defs>
                <g data-minimap-road><rect width="256" height="256" mask="url(#race-minimap-mask)" /></g>
              </svg>
            </div>
            <svg class="race-map-arrow" data-minimap-marker viewBox="0 0 64 64" aria-hidden="true">
              <defs><filter id="race-marker-color" color-interpolation-filters="sRGB">
                <feColorMatrix type="matrix" values="1 0 0 0 0  0 .16 0 0 0  0 0 .035 0 0  0 0 0 1 0"/>
              </filter></defs>
              <image data-map-arrow-art href="/assets/ui/gf3044/hud/minimap_arrow_self.png" width="64" height="64" />
            </svg>
          </div>
          <dl class="race-map-stats" data-race-stats>
            <dt>撞击</dt><dd data-hit-count>0 次</dd>
            <dt>加速</dt><dd data-boost-count>0 次</dd>
          </dl>
          <span class="sr-only" data-map-position role="status"></span>
        </div>

        <div class="grid-preview is-hidden" data-grid-preview>
          <div class="grid-card">
            <strong data-grid-name></strong>
            <img data-grid-card alt="" />
            <div class="grid-difficulty"><b>难度</b><span data-grid-difficulty></span></div>
          </div>
        </div>

        <div class="race-center">
          <div class="wrong-way is-hidden" data-wrong-way>逆行</div>
          <div class="race-callout" data-race-callout hidden role="status" aria-live="polite" aria-atomic="true">
            <span class="sr-only" data-race-callout-label></span>
          </div>
          <div class="race-notice" data-race-notice></div>
        </div>

        <div class="race-instruments">
          <div class="race-nitro" data-nitro-shell role="meter" aria-label="漂移集气" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">
            <span aria-hidden="true">N₂O</span>
            <div class="race-charge-rail" aria-hidden="true">
              <div class="race-nitro-fill" data-nitro-fill></div>
              <div class="race-nitro-marker" data-nitro-marker></div>
              <div class="race-nitro-flash" data-nitro-flash></div>
            </div>
            <span class="race-nitro-plate" aria-hidden="true"><i></i></span>
          </div>
          <div class="race-slip" data-drift-status aria-hidden="true"><i data-slip-fill></i></div>
        </div>

        <div class="race-tacho" data-tacho role="group" aria-label="时速">
          ${RETRO_DIAL}
          <div class="race-tacho-plate" aria-hidden="true"></div>
          <div class="race-tacho-needle" data-era-needle aria-hidden="true"></div>
          <div class="race-tacho-detail" aria-hidden="true"></div>
          <div class="race-v1-exceed" aria-hidden="true"></div>
          <div class="race-speed-scale" data-speed-scale aria-hidden="true">
            ${"<i></i>".repeat(SPEED_SEGMENTS)}
          </div>
          <div class="race-speed">
            <strong data-speed>0</strong><span class="sr-only">km/h</span>
          </div>
          <div class="race-odometer" data-odometer aria-hidden="true"><span data-odometer-value>000000</span></div>
        </div>

        <div class="race-kart-skin" data-skin-host></div>

        <div class="race-utility">
          <div class="race-actions">
            <button type="button" data-hud-action="pause" aria-label="暂停" title="暂停（Esc）">${pauseIcon}</button>
            <button type="button" data-hud-action="mute" aria-label="静音" aria-keyshortcuts="Alt+M" title="声音（Alt+M）">${speakerIcon}</button>
            <button type="button" data-hud-action="fullscreen" aria-label="全屏" title="全屏">${fullscreenIcon}</button>
          </div>
        </div>

        <div class="touch-controls" data-touch-controls>
          <div class="touch-steer">
            <button type="button" data-control="left" aria-label="向左">‹</button>
            <button type="button" data-control="right" aria-label="向右">›</button>
          </div>
          <div class="touch-pedals">
            <button type="button" class="touch-mini" data-control="drift">漂移</button>
            <button type="button" class="touch-mini" data-control="boost">氮气</button>
            <button type="button" class="touch-mini" data-control="brake">刹车</button>
            <button type="button" class="touch-throttle" data-control="throttle">加速</button>
          </div>
        </div>

        <div class="practice-finish" data-finish-stage hidden>
          <div class="practice-finish-result" data-finish-times hidden tabindex="-1" role="region" aria-label="比赛结果"
            aria-describedby="practice-finish-status">
            <span class="sr-only" id="practice-finish-status" data-finish-times-status role="status" aria-atomic="true"></span>
            <div class="practice-finish-record" data-finish-newrecord hidden aria-hidden="true">
              <img src="${NEW_RECORD_ART.src}" width="${NEW_RECORD_ART.width}" height="${NEW_RECORD_ART.height}" alt="">
            </div>
            <dl class="practice-result-sheet" data-finish-time-rows aria-hidden="true">
              <div class="practice-result-row">
                <dt><img src="${PRACTICE_ART}/time-total.png" width="80" height="22" alt="比赛时间"></dt>
                <dd class="practice-result-time" data-finish-total></dd>
              </div>
              <div class="practice-result-row">
                <dt><img src="${PRACTICE_ART}/time-best.png" width="80" height="22" alt="最佳单圈"></dt>
                <dd class="practice-result-time" data-finish-best></dd>
              </div>
            </dl>
            <dl class="practice-result-sheet practice-result-counts" aria-hidden="true">
              <div class="practice-result-row">
                <dt><img src="${PRACTICE_ART}/count-crash.png" width="80" height="22" alt="撞击"></dt>
                <dd class="practice-result-count" data-finish-crash></dd>
              </div>
              <div class="practice-result-row">
                <dt><img src="${PRACTICE_ART}/count-boost.png" width="80" height="22" alt="加速"></dt>
                <dd class="practice-result-count" data-finish-boost></dd>
              </div>
            </dl>
          </div>
        </div>
      </section>

      <div class="countdown-layer is-hidden" data-countdown-layer role="status" aria-live="assertive" aria-atomic="true">
        <span class="sr-only" data-countdown></span>
        ${GRID_SIGNALS.map(signal => `<img hidden alt="" width="169" height="77" data-signal="${signal}" src="/assets/ui/countdown/${signal === "开始" ? "start" : signal}.png">`).join("")}
      </div>

      <div class="practice-launch" data-loading hidden>
        <div class="practice-launch-progress" data-loading-panel role="region" aria-label="准备比赛" tabindex="-1" hidden>
          <progress data-loading-progress aria-label="赛道和车辆加载进度" max="100" value="0"></progress>
          <span role="status" class="sr-only" data-loading-status></span>
          <button type="button" data-modal-action="cancel-load">取消</button>
        </div>
        <div class="practice-launch-error" data-loading-error hidden>
          <span role="alert" class="is-error" data-loading-hint></span>
          <button type="button" data-modal-action="retry">重试</button>
        </div>
      </div>

      <dialog class="practice-pause" data-pause-overlay aria-labelledby="practice-pause-title">
        <h2 id="practice-pause-title">菜单</h2>
        <button type="button" class="practice-pause-button practice-pause-close" data-modal-action="resume"
          aria-label="继续比赛" autofocus>${pauseArt("close", 20, 20)}</button>
        <button type="button" class="practice-pause-button practice-pause-restart"
          data-modal-action="restart">${pauseArt("restart", 64, 50)}<span>重新开始</span></button>
        <button type="button" class="practice-pause-button practice-pause-quit"
          data-modal-action="quit" aria-label="菜单，返回练习房">${pauseArt("menu", 64, 50)}<span>菜单</span></button>
      </dialog>
    `;

    this.root.addEventListener("click", this.onClick);
    this.query("[data-pause-overlay]")?.addEventListener("cancel", (event) => {
      event.preventDefault();
      this.actions.onResume();
    });
    this.hideAll();
  }

  show(track: TrackInfo, session: RaceHudSession) {
    const retro = session.speedChannel === "kr-retro-l3";
    const name = !retro && typeof session.tachometerName === "string" ? session.tachometerName.toLowerCase() : "";
    if (name !== this.skinName) {
      this.skin?.dispose();
      const host = this.query("[data-skin-host]");
      this.skin = name && host ? mountKartInstrument(host, name) : null;
      this.skinName = name;
    }
    if (retro) this.instrument = "retro";
    else if (this.skin) this.instrument = "skin";
    else this.instrument = name === "v1_exceed" ? "v1" : "classic";
    this.setNitroCapacity(session.nitroCapacity);
    const requestedEra: HudEra = isHudEra(session.hudEra) ? session.hudEra : "early";
    const late = requestedEra === "late" && this.eraReady === "late";
    const earlyRef = requestedEra === "early" && this.earlyRefReady;
    this.hudEra = late ? "late" : "early";

    this.track = track;
    this.clearFinishStage();
    const hud = this.query(".hud");
    if (hud) hud.dataset.instrument = this.instrument;
    if (hud) {
      if (late) {
        hud.dataset.hudEra = "late";
        delete hud.dataset.textureState;
      } else if (earlyRef) {
        hud.dataset.hudEra = "early-ref";
        delete hud.dataset.textureState;
      } else {
        delete hud.dataset.hudEra;
        if (requestedEra === "late") hud.dataset.textureState = "missing";
        else delete hud.dataset.textureState;
      }
    }
    this.refreshEraArt();
    hud?.classList.remove("is-hidden");
    this.root.classList.add("hud-active");
    const map = this.query<SVGSVGElement>("[data-minimap]");
    map?.setAttribute("aria-label", `${track.name} 地图`);
    this.query<SVGImageElement>("[data-minimap-image]")?.setAttribute("href", `/assets/${track.minimap}`);
    this.setMapAnchor(0);
    this.setMapEnabled(false);
    const gridCard = this.query<HTMLImageElement>("[data-grid-card]");
    if (gridCard) gridCard.src = `/assets/${track.card}`;
    this.setText("[data-grid-name]", track.name);
    const difficulty = this.query("[data-grid-difficulty]");
    if (difficulty) {
      difficulty.setAttribute("aria-label", `难度 ${track.difficulty} 级`);
      difficulty.innerHTML = Array.from({ length: 6 }, (_, index) =>
        `<i class="${index < track.difficulty ? "filled" : ""}"></i>`,
      ).join("");
    }
    this.setGridPreview(true);
    this.setStandings(1, 1);
    this.setLap(earlyRef ? 0 : 1, session.targetLaps);
    this.setTime(0, false);
    this.setBestLap(null);
    this.setRaceCounts(0, 0);
    this.lastSpeed = -1;
    this.setSpeed(0);
    this.clearImpact();
    this.clearRaceFeedback();
    this.setGauge(0, 0);
    setGlyphRun(this.query("[data-odometer-value]"), "000000");
    this.setDrift(false, 0);
    this.setBoost(false);
    this.setWrongWay(false);
    this.hidePause();
    const portraitHost = this.query("[data-rider-portrait]");
    if (earlyRef && portraitHost) this.riderPortrait.show(portraitHost, session.characterId);
  }

  hide() {
    this.skin?.dispose();
    this.skin = null;
    this.skinName = "";
    this.riderPortrait.dispose();
    this.query(".hud")?.classList.add("is-hidden");
    this.root.classList.remove("hud-active");
    this.hideAll();
  }

  setLap(lap: number, total = this.targetLaps) {
    if (Number.isInteger(total) && total > 0) this.targetLaps = total;
    const activeLap = Number.isFinite(lap) ? Math.trunc(lap) : 1;
    const minimum = this.earlyRefReady ? 0 : 1;
    setGlyphRun(this.query("[data-lap]"), String(Math.max(minimum, Math.min(this.targetLaps, activeLap))),
      "0123456789", this.hudEra === "late" ? 8 : 0);
    setGlyphRun(this.query("[data-total-laps]"), String(this.targetLaps));
  }

  /**
   * Shared ranking integration point used by both the early HUD appearance
   * pass and the ghost race. Appearance code must read these values instead of
   * hardcoding the reference frame's "1".
   */
  setStandings(position: number, total: number) {
    const count = Math.max(1, Math.min(99, Math.trunc(Number.isFinite(total) ? total : 1)));
    const place = Math.max(1, Math.min(count, Math.trunc(Number.isFinite(position) ? position : 1)));
    if (place === this.standingPosition && count === this.standingTotal) return;
    this.standingPosition = place;
    this.standingTotal = count;
    const group = this.query(".race-standing");
    const placeElement = this.query(".race-place");
    for (const element of [group, placeElement]) {
      if (!element) continue;
      element.dataset.standingPosition = String(place);
      element.dataset.standingTotal = String(count);
      element.style.setProperty("--standings-position", String(place));
      element.style.setProperty("--standings-total", String(count));
    }
    if (placeElement) {
      const offset = Hud.RANK_OFFSETS[Math.min(place, Hud.RANK_OFFSETS.length) - 1];
      placeElement.style.setProperty("--place-rank", String(offset));
      placeElement.setAttribute("aria-label", `第 ${place} 名，共 ${count} 位车手`);
    }
  }

  setRiderSteer(steer: number) {
    this.riderPortrait.setSteer(steer);
  }

  setTime(milliseconds: number, racing = true) {
    setGlyphRun(this.query("[data-race-time]"), raceClock(milliseconds));
    this.query("[data-item-tip]")?.toggleAttribute("hidden", !(racing && milliseconds > 0 && milliseconds < 8000));
  }

  setBestLap(milliseconds: number | null) {
    setGlyphRun(this.query("[data-best-lap]"), raceClock(milliseconds ?? 0));
  }

  setRaceCounts(collisions: number, boosts: number) {
    this.setText("[data-hit-count]", `${collisions} 次`);
    this.setText("[data-boost-count]", `${boosts} 次`);
  }

  setGridPreview(visible: boolean) {
    this.query("[data-grid-preview]")?.classList.toggle("is-hidden", !visible);
  }

  setSpeed(kilometersPerHour: number) {
    const finiteSpeed = Number.isFinite(kilometersPerHour) ? kilometersPerHour : 0;
    this.skin?.setSpeed(finiteSpeed);
    const speed = Math.max(0, Math.min(999, Math.round(finiteSpeed)));
    if (this.instrument === "retro") {
      const angle = speedometerAngle(finiteSpeed).toFixed(1);
      this.query("[data-tacho-needle]")?.setAttribute("transform", `rotate(${angle} 80 80)`);
    }
    if (this.earlyRefReady) {
      const bounded = Math.max(0, Math.min(300, finiteSpeed));
      const angle = -120 + (bounded / 300) * 240;
      this.query("[data-era-needle]")?.style.setProperty("rotate", `${angle.toFixed(1)}deg`);
    }
    if (speed === this.lastSpeed) return;
    this.lastSpeed = speed;
    const digits = String(speed);
    setGlyphRun(this.query("[data-speed]"), this.instrument === "classic" ? digits.padStart(3, "0") : digits,
      this.instrument === "classic" ? "0123456789" : "1234567890");
    this.query("[data-tacho]")?.classList.toggle("is-moving", speed > 0);
    if (this.instrument !== "classic") return;

    const scale = this.query("[data-speed-scale]");
    const segments = Math.min(SPEED_SEGMENTS, Math.floor(speed * SPEED_SEGMENTS / SPEED_SCALE_KMH));
    scale?.querySelectorAll("i").forEach((segment, index) => segment.classList.toggle("is-lit", index < segments));
  }

  private setNitroCapacity(capacity: number) {
    const count = Number.isFinite(capacity) ? Math.trunc(capacity) : 2;
    this.nitroCapacity = Math.max(1, Math.min(MAX_NITRO_SLOTS, count));
    for (const slot of this.root.querySelectorAll<HTMLElement>("[data-item-slot]")) {
      slot.hidden = Number(slot.dataset.itemSlot) >= this.nitroCapacity;
    }
  }

  setGauge(ratio: number, charges: number) {
    const shell = this.query("[data-nitro-shell]");
    const clamped = Number.isFinite(ratio) ? Math.max(0, Math.min(1, ratio)) : 0;
    shell?.style.setProperty("--charge", `${(clamped * 100).toFixed(2)}%`);
    shell?.setAttribute("aria-valuenow", String(Math.round(clamped * 100)));
    shell?.classList.toggle("is-full", clamped >= 0.999);
    shell?.classList.toggle("is-charging", clamped > 0);
    const itemCount = Math.max(0, Math.min(this.nitroCapacity, Math.floor(charges)));
    this.query("[data-nitro-ready]")?.toggleAttribute("hidden", itemCount === 0);
    for (const slot of this.root.querySelectorAll<HTMLElement>("[data-item-slot]")) {
      const ready = Number(slot.dataset.itemSlot) < itemCount;
      if (slot.classList.contains("is-ready") === ready) continue;
      slot.classList.toggle("is-ready", ready);
      slot.setAttribute("aria-label", ready ? "氮气已就绪" : "空道具栏");
    }
  }

  setDrift(active: boolean, charge: number) {
    const status = this.query("[data-drift-status]");
    status?.classList.toggle("is-active", active);
    const fill = this.query("[data-slip-fill]");
    if (fill) fill.style.transform = `scaleX(${active ? Math.max(0, Math.min(1, charge)) : 0})`;
  }

  setBoost(active: boolean, nitro = false) {
    this.skin?.setBoost(nitro);
    const hud = this.query(".hud");
    hud?.classList.toggle("is-boosting", active);
  }

  flashImpact() {
    this.clearImpact();
    this.query("[data-tacho]")?.classList.add("is-impact");
    this.impactTimer = window.setTimeout(() => this.clearImpact(), 240);
  }

  private clearImpact() {
    window.clearTimeout(this.impactTimer);
    this.query("[data-tacho]")?.classList.remove("is-impact");
  }

  setWrongWay(active: boolean) {
    this.query("[data-wrong-way]")?.classList.toggle("is-hidden", !active);
  }

  setMinimap(x: number, y: number, heading: number) {
    this.mapPosition.x = x;
    this.mapPosition.y = y;
    this.mapPosition.heading = heading;
    const marker = this.query<SVGSVGElement>("[data-minimap-marker]");
    if (!marker) {
      return;
    }
    this.drawMap(marker);
  }

  setMapEnabled(enabled: boolean) {
    const button = this.query<HTMLButtonElement>('[data-hud-action="map"]');
    if (button) button.disabled = !enabled;
  }

  toggleMap() {
    const button = this.query<HTMLButtonElement>('[data-hud-action="map"]');
    if (!button?.getClientRects().length || button.matches(":disabled") ||
        button.closest("[inert]") || getComputedStyle(button).visibility !== "visible") return false;

    this.setMapAnchor((this.mapAnchor + 1) % MAP_ANCHORS.length);
    return true;
  }

  private drawMap(marker: SVGSVGElement) {
    const { x, y, heading } = this.mapPosition;
    const gridHeading = this.track?.startYaw ?? 0;
    const road = this.query<SVGGElement>("[data-minimap-road]");
    road?.setAttribute("transform",
      `translate(128 115) scale(-2.8) rotate(${gridHeading * 180 / Math.PI}) translate(${-x} ${-y})`);
    marker.style.rotate = `${gridHeading - heading}rad`;
  }

  private setMapAnchor(index: number) {
    this.mapAnchor = index;
    const anchor = MAP_ANCHORS[index];
    const map = this.query("[data-race-map]");
    if (map) map.dataset.mapAnchor = anchor.position;
    this.setText("[data-map-position]", anchor.label);
  }

  notice(text: string, duration = 1800, kind: "good" | "warn" = "good") {
    const element = this.query("[data-race-notice]");
    if (!element) {
      return;
    }
    window.clearTimeout(this.noticeTimer);
    element.textContent = text;
    element.className = `race-notice is-visible ${kind}`;
    this.noticeTimer = window.setTimeout(() => {
      element.classList.remove("is-visible");
    }, duration);
  }

  noticeLap(lap: number, milliseconds: number, best: boolean) {
    const element = this.query("[data-race-notice]");
    if (!element) return;
    window.clearTimeout(this.noticeTimer);
    const label = best ? "最佳单圈" : `第 ${lap} 圈`;
    element.innerHTML =
      `<span class="race-notice-line"><span>${label}</span><strong>${raceClock(milliseconds)}</strong></span>`;
    element.className = "race-notice is-visible good";
    this.noticeTimer = window.setTimeout(() => {
      element.classList.remove("is-visible");
    }, 2200);
  }

  showNitroAcquired(charges: number) {
    this.cancelNitroAnimations();
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const flash = this.query("[data-nitro-flash]");
    if (flash) {
      this.nitroAnimations.push(flash.animate([
        { opacity: 0.94 },
        { opacity: 0.72, offset: 0.24 },
        { opacity: 0 },
      ], { duration: 460, easing: "ease-out" }));
    }
    const slot = this.query(`[data-item-slot="${Math.min(charges, this.nitroCapacity) - 1}"]`);
    if (slot) {
      this.nitroAnimations.push(slot.animate([
        { transform: "scale(.9)", boxShadow: "0 0 0 0 #fff4a6" },
        { transform: "scale(1.08)", boxShadow: "0 0 7px 3px #ffc765", offset: 0.38 },
        { transform: "scale(1)", boxShadow: "0 0 4px 11px transparent" },
      ], { delay: 70, duration: 380, easing: "ease-out" }));
    }
  }

  private cancelNitroAnimations() {
    for (const animation of this.nitroAnimations) animation.cancel();
    this.nitroAnimations.length = 0;
  }

  showFinalLap() {
    window.clearTimeout(this.noticeTimer);
    this.query("[data-race-notice]")?.classList.remove("is-visible");
    this.showRaceCallout("last-lap");
  }

  showFinish() {
    this.clearRaceFeedback();
    this.hideCountdown();
    this.setMapEnabled(false);
    this.setWrongWay(false);
    this.setGridPreview(false);
    this.query(".hud")?.classList.add("is-finishing");
    this.touchRoot?.setAttribute("inert", "");
    this.query("[data-finish-stage]")?.removeAttribute("hidden");
    this.showRaceCallout("finish");
  }

  hideFinishCallout() {
    this.hideRaceCallout();
  }

  showFinishTimes(result: RaceResult) {
    this.hideRaceCallout();
    const times = this.query<HTMLElement>("[data-finish-times]");
    if (!times) return;
    this.refreshEraArt();

    const totalText = raceClock(result.totalTime);
    // GF3044 displays the overall PB beside the authored “最佳单圈” artwork.
    const bestText = raceClock(result.bestTime);
    const values = {
      total: totalText,
      best: bestText,
      crash: String(result.collisionCount),
      boost: String(result.nitroCount),
    };
    for (const [field, value] of Object.entries(values)) {
      const cell = this.query(`[data-finish-${field}]`);
      if (!cell) continue;
      cell.dataset.value = value;
      cell.innerHTML = practiceGlyphs(value);
    }
    times.dataset.record = String(result.isRecord);
    this.query("[data-finish-newrecord]")?.toggleAttribute("hidden", !result.isRecord);
    times.hidden = false;
    this.setText(
      "[data-finish-times-status]",
      `${result.isRecord ? "新纪录，" : ""}比赛时间 ${totalText}，` +
        `最佳单圈栏显示整场最佳纪录 ${bestText}，` +
        `撞击 ${result.collisionCount} 次，氮气使用 ${result.nitroCount} 次`,
    );
    times.focus({ preventScroll: true });
  }

  private clearFinishStage() {
    this.query(".hud")?.classList.remove("is-finishing");
    this.touchRoot?.removeAttribute("inert");
    this.query("[data-finish-stage]")?.setAttribute("hidden", "");
    const times = this.query("[data-finish-times]");
    times?.setAttribute("hidden", "");
    times?.removeAttribute("data-record");
    for (const cell of times?.querySelectorAll("[data-value]") ?? []) {
      cell.replaceChildren();
      cell.removeAttribute("data-value");
    }
    this.query("[data-finish-newrecord]")?.setAttribute("hidden", "");
    this.setText("[data-finish-times-status]", "");
    this.hideRaceCallout();
  }

  private refreshEraArt() {
    const late = this.hudEra === "late";
    const layer = this.query("[data-countdown-layer]");
    if (layer) {
      if (late) layer.dataset.hudEra = "late";
      else delete layer.dataset.hudEra;
    }
    const record = this.query("[data-finish-newrecord]");
    const image = record?.querySelector<HTMLImageElement>("img");
    if (!record || !image) return;
    const src = late ? NEW_RECORD_ART.lateSrc : NEW_RECORD_ART.src;
    if (image.getAttribute("src") !== src) image.src = src;
    image.width = late ? NEW_RECORD_ART.lateWidth : NEW_RECORD_ART.width;
    image.height = late ? NEW_RECORD_ART.lateHeight : NEW_RECORD_ART.height;
    if (late) record.dataset.hudEra = "late";
    else delete record.dataset.hudEra;
  }

  private showRaceCallout(kind: RaceCallout) {
    const callout = this.query("[data-race-callout]");
    if (!callout || (callout.dataset.kind === "finish" && kind !== "finish")) return;
    window.clearTimeout(this.calloutTimer);
    window.clearTimeout(this.calloutExitTimer);
    const spec = RACE_CALLOUTS[kind];
    const late = this.hudEra === "late";
    const duration = late && "lateDuration" in spec ? spec.lateDuration : spec.duration;
    const exitLeadMs = late && "lateExitLeadMs" in spec ? spec.lateExitLeadMs : spec.exitLeadMs;
    const art = document.createElement("img");
    art.className = "race-callout-art";
    art.src = late ? spec.lateSrc : spec.src;
    art.width = late ? spec.lateWidth : spec.width;
    art.height = late ? spec.lateHeight : spec.height;
    art.alt = "";
    art.setAttribute("aria-hidden", "true");
    callout.querySelector(".race-callout-art")?.remove();
    callout.classList.remove("is-exiting");
    callout.append(art);
    callout.dataset.kind = kind;
    callout.hidden = false;
    this.setText("[data-race-callout-label]", spec.text);
    if (duration !== null) {
      if (exitLeadMs > 0 && duration > exitLeadMs) {
        this.calloutExitTimer = window.setTimeout(() => {
          callout.classList.add("is-exiting");
        }, duration - exitLeadMs);
      }
      this.calloutTimer = window.setTimeout(() => this.hideRaceCallout(), duration);
    }
  }

  private hideRaceCallout() {
    window.clearTimeout(this.calloutTimer);
    window.clearTimeout(this.calloutExitTimer);
    const callout = this.query("[data-race-callout]");
    if (!callout) return;
    callout.hidden = true;
    callout.classList.remove("is-exiting");
    delete callout.dataset.kind;
    this.setText("[data-race-callout-label]", "");
  }

  private clearRaceFeedback() {
    this.hideRaceCallout();
    this.query("[data-nitro-ready]")?.setAttribute("hidden", "");
    this.cancelNitroAnimations();
    window.clearTimeout(this.noticeTimer);
    this.query("[data-race-notice]")?.classList.remove("is-visible");
  }

  showCountdown(signal: (typeof GRID_SIGNALS)[number]) {
    const layer = this.query("[data-countdown-layer]");
    if (!layer) {
      return;
    }
    const art = this.hudEra === "late" ? COUNTDOWN_ART.late : COUNTDOWN_ART.early;
    layer.classList.remove("is-hidden");
    if (this.hudEra === "late") layer.dataset.hudEra = "late";
    else delete layer.dataset.hudEra;
    this.setText("[data-countdown]", signal);
    for (const image of layer.querySelectorAll<HTMLImageElement>("[data-signal]")) {
      const imageName = image.dataset.signal === "开始" ? "start" : image.dataset.signal;
      const src = `${art.base}/${imageName}.png`;
      const width = imageName === "start" && "startWidth" in art ? art.startWidth : art.width;
      const height = imageName === "start" && "startHeight" in art ? art.startHeight : art.height;
      if (image.getAttribute("src") !== src) image.src = src;
      if (image.width !== width) image.width = width;
      if (image.height !== height) image.height = height;
      image.hidden = image.dataset.signal !== signal;
    }
  }

  hideCountdown() {
    this.query("[data-countdown-layer]")?.classList.add("is-hidden");
  }

  showLoading() {
    this.query("[data-loading]")?.removeAttribute("hidden");
    const panel = this.query("[data-loading-panel]");
    panel?.removeAttribute("hidden");
    panel?.focus({ preventScroll: true });
    this.setLoadingProgress(0);
  }

  setLoadingProgress(progress: number) {
    const bar = this.query<HTMLProgressElement>("[data-loading-progress]");
    const value = Math.max(0, Math.min(100, Math.floor(progress * 100)));
    if (bar) bar.value = value;
    const step = Math.floor(value / 25) * 25;
    const text = step === 100 ? "准备起跑" : step > 0 ? `加载中 ${step}%` : "加载赛道和车辆";
    const status = this.query("[data-loading-status]");
    if (status && status.textContent !== text) status.textContent = text;
  }

  hideLoading() {
    this.query("[data-loading]")?.setAttribute("hidden", "");
    this.query("[data-loading-panel]")?.setAttribute("hidden", "");
    this.query("[data-loading-error]")?.setAttribute("hidden", "");
    this.setText("[data-loading-hint]", "");
    this.setText("[data-loading-status]", "");
  }

  showLoadError(message: string) {
    this.query("[data-loading]")?.removeAttribute("hidden");
    this.query("[data-loading-error]")?.removeAttribute("hidden");
    this.setText("[data-loading-hint]", message);
    this.query('[data-modal-action="retry"]')?.focus({ preventScroll: true });
  }

  showPause() {
    const dialog = this.query<HTMLDialogElement>("[data-pause-overlay]");
    if (dialog && !dialog.open) dialog.showModal();
  }

  hidePause() {
    this.query<HTMLDialogElement>("[data-pause-overlay]")?.close();
  }

  setMuted(muted: boolean) {
    const button = this.query<HTMLElement>('[data-hud-action="mute"]');
    if (!button) {
      return;
    }
    button.innerHTML = muted ? mutedIcon : speakerIcon;
    button.setAttribute("aria-label", muted ? "开启声音" : "静音");
    button.classList.toggle("is-muted", muted);
  }

  private hideAll() {
    this.clearFinishStage();
    this.clearImpact();
    this.clearRaceFeedback();
    this.hideLoading();
    this.hideCountdown();
    this.hidePause();
  }

  private onClick = (event: MouseEvent) => {
    const target = event.target as HTMLElement;

    const hudButton = target.closest<HTMLButtonElement>("[data-hud-action]");
    if (event.detail > 0) hudButton?.blur();
    const hudAction = hudButton?.dataset.hudAction;
    if (hudAction === "map") {
      this.toggleMap();
      return;
    }
    if (hudAction === "pause") {
      this.actions.onPause();
      return;
    }
    if (hudAction === "mute") {
      this.setMuted(this.actions.onToggleMute());
      return;
    }
    if (hudAction === "fullscreen") {
      this.actions.onFullscreen();
      return;
    }

    const modalAction = target.closest<HTMLElement>("[data-modal-action]")?.dataset.modalAction;
    if (modalAction === "resume") {
      this.actions.onResume();
    } else if (modalAction === "restart") {
      this.actions.onRestart();
    } else if (modalAction === "quit") {
      this.actions.onQuit();
    } else if (modalAction === "retry") {
      this.actions.onRetry();
    } else if (modalAction === "cancel-load") {
      this.actions.onCancelLoad();
    }
  };

  private query<T extends Element = HTMLElement>(selector: string) {
    return this.root.querySelector<T>(selector);
  }

  private setText(selector: string, text: string) {
    const element = this.query(selector);
    if (element && element.textContent !== text) {
      element.textContent = text;
    }
  }
}
