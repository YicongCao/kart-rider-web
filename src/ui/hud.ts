import { mountKartInstrument, type KartInstrument } from "./kart-instrument";
import "./race-hud.css";
import "./early-hud.css";
import "./practice-transitions.css";
import type { SpeedChannelId } from "../game/kart-tuning";
import type { TrackInfo } from "../types";
import { localRaceAsset } from "../game/local-race-assets";
import { RETRO_DIAL, speedometerAngle } from "./retro-speedometer";
import { EARLY_DIAL } from "./early-speedometer";
import earlyDigits from "./early-speed.svg?url";
import earlyUnit from "./early-kmh.svg?url";
import earlyNitro from "./early-nitro.svg?url";
import { HUD_EARLY_ASSETS, type HudEra } from "./hud-era";

export const GRID_SIGNALS = ["开始", "1", "2", "3"] as const;

const LAP_CUE = { enter: 100, hold: 700, exit: 300 };
const RACE_CALLOUTS = {
  "second-lap": {
    text: "第二圈",
    early: ["2lap", 690, 185],
    src: "/assets/ui/gf3044/hud/2lap.png",
    width: 195,
    height: 68,
  },
  "last-lap": {
    text: "最后一圈",
    early: ["finallap", 1284, 179],
    src: "/assets/ui/race/callouts/slices/finallap.png",
    width: 248,
    height: 67,
  },
  finish: {
    text: "完成",
    early: ["finish", 825, 185],
    src: "/assets/ui/race/callouts/slices/finish.png",
    width: 143,
    height: 67,
  },
} as const;

const NEW_RECORD_ART = {
  src: "/assets/ui/race/callouts/slices/newrecord.png",
  width: 192,
  height: 70,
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
  nitroCapacity: number;
  targetLaps: number;
  tachometerName: unknown;
  speedChannel: SpeedChannelId;
  hudEra: HudEra;
}

export interface HudActions {
  onPause: () => void;
  onReset: () => void;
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
const resetIcon = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 5v6h6M21 19v-6h-6M3 11a9 9 0 0 1 16-4M21 13a9 9 0 0 1-16 4"/></svg>`;
const steerIcon = `<svg viewBox="0 0 100 100" aria-hidden="true">
  <path class="touch-fan" d="M12 32Q32 16 64 5C83-2 94 6 89 24Q81 50 89 76C94 94 83 102 64 95Q32 84 12 68Q-9 50 12 32Z"/>
  <path d="M60 32Q46 47 46 50Q46 53 60 68L38 52Q35 50 38 48Z"/>
</svg>`;
const driftIcon = `<svg viewBox="0 -3 52 36" aria-hidden="true">
  <g transform="rotate(-16 26 10)" fill-rule="evenodd">
    <path d="M10 18v-6l4-3 3-6Q18 1 21 1h11q3 0 4 2l3 6 3 3v6h-3v3h-5v-3H18v3h-5v-3ZM20 4l-2 5h17l-2-5Zm-6 8v3h6v-2Zm24 0-6 1v2h6Z"/>
  </g>
  <path d="M17 25q1 2 6 3t5 4h-5q0-1-5-2t-5-4ZM38 20q-6 4 1 6t7 6h-5q1-1-5-4t-3-7Z"/>
</svg>`;
const throttleIcon = `<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M3 13 16 2l13 11v6L16 10 3 19Zm0 11 13-10 13 10v6l-13-8-13 8Z"/></svg>`;
const brakeIcon = `<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M3 7l13 9L29 7v7L16 25 3 14Z"/></svg>`;

function raceClock(milliseconds: number, compact = false) {
  const hundredths = Math.max(0, Math.floor(milliseconds / 10));
  return [Math.floor(hundredths / 6000), Math.floor(hundredths / 100) % 60, hundredths % 100]
    .map((part, index) => String(part).padStart(compact && index === 0 ? 1 : 2, "0")).join(":");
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

// Keep a real text node per character. Only cells whose glyph changes repaint.
function setGlyphRun(element: HTMLElement | null, text: string, alphabet = "0123456789:") {
  if (!element || (element.dataset.value === text && element.dataset.alphabet === alphabet)) return;
  element.dataset.value = text;
  element.dataset.alphabet = alphabet;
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
  }
}

export class Hud {
  private root: HTMLElement;
  private actions: HudActions;
  private noticeTimer = 0;
  private calloutTimer = 0;
  private readonly calloutImages = new Map<string, HTMLImageElement>();
  private lapAnimation?: Animation;
  private nitroAnimations: Animation[] = [];
  private impactTimer = 0;
  private resetFlashTimer = 0;
  private resetFlashAnimations: Animation[] = [];
  private track: TrackInfo | null = null;
  private mapAnchor = 0;
  private mapPosition = { x: 128, y: 128, heading: 0 };
  private instrument: Instrument = "classic";
  private skinName = "";
  private skin: KartInstrument | null = null;
  private targetLaps = 2;
  private nitroCapacity = 2;
  private lastSpeed = -1;
  private hudEra: HudEra = "late";
  private earlyReady = false;
  private lastCharge = "";
  private lastCharges = -1;
  private lastNeedle = "";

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

  async prepareEra(era: HudEra) {
    if (era === "early" && this.earlyReady) return true;
    const images = Object.values(RACE_CALLOUTS).map(spec => this.calloutImage(era, spec));
    if (era === "early") {
      const assets = HUD_EARLY_ASSETS.map(asset => `/assets/ui/gf3044/hud-early/${asset}`);
      assets.push(earlyDigits, earlyUnit, earlyNitro, "/assets/ui/gf3044/hud/item6.png");
      for (const asset of assets) {
        const image = new Image();
        image.src = asset;
        images.push(image);
      }
    }
    try {
      await Promise.all(images.map(image => image.decode()));
      if (era === "early") this.earlyReady = true;
      return true;
    } catch {
      if (era === "early") await this.prepareEra("late");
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
          <canvas class="race-portrait" width="160" height="160" aria-hidden="true" hidden></canvas>
          <div class="race-driver"><i aria-hidden="true"></i><span>车手</span></div>
        </div>

        <div class="race-score">
          <div class="race-lap">
            <span class="sr-only">圈数</span>
            <span class="race-lap-value"><b data-lap></b><small><span class="sr-only">/</span><span data-total-laps></span></small></span>
          </div>
          <div class="race-clock"><span>比赛时间</span><strong data-race-time></strong></div>
          <div class="race-clock" role="status" aria-atomic="true"><span>最佳单圈</span><strong data-best-lap></strong></div>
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
              <path class="race-early-marker" d="M32 16 54 48H10Z" fill="#ffb600"/>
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
          <svg width="0" height="0" aria-hidden="true"><defs>
            <filter id="race-lap-alpha" color-interpolation-filters="sRGB">
              <feComponentTransfer><feFuncA type="linear" slope="2"/></feComponentTransfer>
            </filter>
          </defs></svg>
          <div class="wrong-way is-hidden" data-wrong-way role="img" aria-label="逆行">
            <img src="/assets/ui/gf3044/hud/wrongway.png" width="128" height="128" alt="" draggable="false">
          </div>
          <div class="race-callout" data-race-callout hidden role="status" aria-live="polite" aria-atomic="true">
            <span class="sr-only" data-race-callout-label></span>
            <div class="race-notice" data-race-notice role="img" hidden></div>
          </div>
          <div class="race-message" data-race-message role="status"></div>
        </div>

        <div class="race-instruments">
          <div class="race-nitro" data-nitro-shell role="meter" aria-label="漂移集气" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">
            <span aria-hidden="true">N₂O</span>
            <div class="race-charge-rail" aria-hidden="true">
              <div class="race-nitro-fill" data-nitro-fill></div>
              <div class="race-nitro-marker" data-nitro-marker></div>
              <div class="race-nitro-flash" data-nitro-flash></div>
            </div>
          </div>
          <div class="race-slip" data-drift-status aria-hidden="true"><i data-slip-fill></i></div>
        </div>

        <div class="race-tacho" data-tacho role="group" aria-label="时速">
          <div data-dial></div>
          <div class="race-tacho-plate" aria-hidden="true"></div>
          <div class="race-tacho-detail" aria-hidden="true"></div>
          <div class="race-v1-exceed" aria-hidden="true"></div>
          <div class="race-speed-scale" data-speed-scale aria-hidden="true">
            ${"<i></i>".repeat(SPEED_SEGMENTS)}
          </div>
          <div class="race-speed">
            <strong data-speed>0</strong><span class="sr-only">km/h</span>
          </div>
        </div>

        <div class="race-kart-skin" data-skin-host></div>

        <div class="race-utility">
          <div class="race-actions">
            <button type="button" data-hud-action="pause" aria-label="暂停" title="暂停（Esc）">${pauseIcon}</button>
            <button type="button" data-hud-action="mute" aria-label="静音" aria-keyshortcuts="Alt+M" title="声音（Alt+M）">${speakerIcon}</button>
            <button type="button" data-hud-action="fullscreen" aria-label="全屏" title="全屏">${fullscreenIcon}</button>
            <button type="button" data-hud-action="reset" aria-label="复位车辆" title="复位车辆（R）">${resetIcon}</button>
          </div>
        </div>

        <div class="touch-controls" data-touch-controls>
          <div class="touch-steer">
            <button type="button" data-control="left" aria-label="向左">${steerIcon}</button>
            <button type="button" data-control="right" aria-label="向右">${steerIcon}</button>
          </div>
          <div class="touch-pedals">
            <button type="button" data-control="boost" aria-label="氮气">N₂O</button>
            <button type="button" data-control="brake" aria-label="刹车">${brakeIcon}</button>
            <button type="button" data-control="throttle" aria-label="加速">${throttleIcon}</button>
            <button type="button" data-control="drift" aria-label="漂移">DRIFT${driftIcon}</button>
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
      <div class="race-reset-flash" data-reset-flash hidden aria-hidden="true"></div>
    `;

    this.root.addEventListener("click", this.onClick);
    this.query("[data-pause-overlay]")?.addEventListener("cancel", (event) => {
      event.preventDefault();
      this.actions.onResume();
    });
    this.hideAll();
  }

  show(track: TrackInfo, session: RaceHudSession) {
    this.hudEra = this.earlyReady ? session.hudEra : "late";
    const early = this.hudEra === "early";
    const retro = early || session.speedChannel === "kr-retro-l3";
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
    this.track = track;
    this.clearFinishStage();
    const hud = this.query(".hud");
    if (hud) {
      hud.dataset.instrument = this.instrument;
      hud.dataset.hudEra = this.hudEra;
      if (session.hudEra !== this.hudEra) hud.dataset.textureState = "missing";
      else delete hud.dataset.textureState;
    }
    const layer = this.query("[data-countdown-layer]")!;
    layer.dataset.hudEra = this.hudEra;
    const grid = early ? "/assets/ui/gf3044/hud-early/grid" : "/assets/ui/countdown";
    for (const image of layer.querySelectorAll<HTMLImageElement>("[data-signal]")) {
      const signal = image.dataset.signal;
      image.src = `${grid}/${signal === "开始" ? "start" : signal}.png`;
    }
    const dial = this.query("[data-dial]")!;
    dial.innerHTML = early ? EARLY_DIAL : RETRO_DIAL;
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
    this.setLap(early ? 0 : 1, session.targetLaps);
    this.setTime(0, false);
    this.setBestLap(null);
    this.setRaceCounts(0, 0);
    this.lastSpeed = -1;
    this.lastCharge = "";
    this.lastCharges = -1;
    this.lastNeedle = "";
    this.setSpeed(0);
    this.clearImpact();
    this.clearRaceFeedback();
    this.setGauge(0, 0);
    this.setDrift(false, 0);
    this.setBoost(false);
    this.setWrongWay(false);
    this.hidePause();
  }

  get portraitCanvas() {
    return this.hudEra === "early" ? this.query<HTMLCanvasElement>(".race-portrait") : null;
  }

  hide() {
    this.skin?.dispose();
    this.skin = null;
    this.skinName = "";
    this.query(".hud")?.classList.add("is-hidden");
    this.root.classList.remove("hud-active");
    this.hideAll();
  }

  setLap(lap: number, total = this.targetLaps) {
    if (Number.isInteger(total) && total > 0) this.targetLaps = total;
    const activeLap = Number.isFinite(lap) ? Math.trunc(lap) : 1;
    const minimum = this.hudEra === "early" ? 0 : 1;
    setGlyphRun(this.query("[data-lap]"), String(Math.max(minimum, Math.min(this.targetLaps, activeLap))),
      "0123456789");
    setGlyphRun(this.query("[data-total-laps]"), String(this.targetLaps));
  }

  setTime(milliseconds: number, racing = true) {
    setGlyphRun(this.query("[data-race-time]"), raceClock(milliseconds, this.hudEra === "early"));
    this.query("[data-item-tip]")?.toggleAttribute("hidden", !(racing && milliseconds > 0 && milliseconds < 8000));
  }

  setBestLap(milliseconds: number | null) {
    setGlyphRun(this.query("[data-best-lap]"), raceClock(milliseconds ?? 0, this.hudEra === "early"));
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
      if (angle !== this.lastNeedle) {
        this.query("[data-tacho-needle]")?.setAttribute("transform", `rotate(${angle} 80 80)`);
        this.lastNeedle = angle;
      }
    }
    if (speed === this.lastSpeed) return;
    this.lastSpeed = speed;
    const digits = String(speed);
    const padded = this.instrument === "classic" || this.hudEra === "early";
    setGlyphRun(this.query("[data-speed]"), padded ? digits.padStart(3, "0") : digits,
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
    const clamped = Number.isFinite(ratio) ? Math.max(0, Math.min(1, ratio)) : 0;
    const charge = `${(clamped * 100).toFixed(2)}%`;
    if (charge !== this.lastCharge) {
      this.lastCharge = charge;
      const shell = this.query("[data-nitro-shell]");
      shell?.style.setProperty("--charge", charge);
      shell?.setAttribute("aria-valuenow", String(Math.round(clamped * 100)));
      shell?.classList.toggle("is-full", clamped >= 0.999);
      shell?.classList.toggle("is-charging", clamped > 0);
    }
    const itemCount = Math.max(0, Math.min(this.nitroCapacity, Math.floor(charges)));
    if (itemCount === this.lastCharges) return;
    this.lastCharges = itemCount;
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

  flashReset() {
    const overlay = this.query<HTMLElement>("[data-reset-flash]");
    const hud = this.query(".hud");
    this.clearResetFlash();
    if (!overlay) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    overlay.hidden = false;
    this.resetFlashAnimations.push(overlay.animate([
      { opacity: 0 },
      { opacity: 0.9, offset: 0.36 },
      { opacity: 0 },
    ], { duration: 400, easing: "ease-out", fill: "both" }));
    if (hud) {
      void hud.offsetWidth;
      hud.classList.add("is-reset-flash");
    }
    this.resetFlashTimer = window.setTimeout(() => this.clearResetFlash(), 460);
  }

  private clearResetFlash() {
    window.clearTimeout(this.resetFlashTimer);
    for (const animation of this.resetFlashAnimations) animation.cancel();
    this.resetFlashAnimations.length = 0;
    const overlay = this.query<HTMLElement>("[data-reset-flash]");
    if (overlay) overlay.hidden = true;
    this.query(".hud")?.classList.remove("is-reset-flash");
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
    const element = this.query("[data-race-message]");
    if (!element) {
      return;
    }
    window.clearTimeout(this.noticeTimer);
    element.removeAttribute("aria-label");
    element.textContent = text;
    element.className = `race-message is-visible ${kind}`;
    this.noticeTimer = window.setTimeout(() => {
      element.classList.remove("is-visible");
    }, duration);
  }

  noticeLap(lap: number, milliseconds: number, best: boolean) {
    if (lap < 1 || lap >= this.targetLaps) return;
    const kind = lap + 1 === this.targetLaps ? "last-lap" : "second-lap";
    if (!this.showRaceCallout(kind)) return;
    const element = this.query("[data-race-notice]");
    if (!element) return;
    const time = raceClock(milliseconds, this.hudEra === "early");
    element.setAttribute("aria-label", `第 ${lap} 圈 ${time}${best ? "，最佳单圈" : ""}`);
    element.innerHTML = `<span class="race-notice-line${best ? " is-best" : ""}" aria-hidden="true"><span></span><strong></strong></span>`;
    if (!best) setGlyphRun(element.querySelector(".race-notice-line > span"), String(lap));
    setGlyphRun(element.querySelector("strong"), time);
    element.hidden = false;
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
      ], { duration: 300, easing: "ease-out" }));
    }
    const slot = this.query(`[data-item-slot="${Math.min(charges, this.nitroCapacity) - 1}"]`);
    if (slot) {
      this.nitroAnimations.push(slot.animate([
        { transform: "scale(.9)", boxShadow: "0 0 0 0 #fff4a6" },
        { transform: "scale(1.08)", boxShadow: "0 0 7px 3px #ffc765", offset: 0.38 },
        { transform: "scale(1)", boxShadow: "0 0 4px 11px transparent" },
      ], { delay: 70, duration: 230, easing: "ease-out" }));
    }
  }

  private cancelNitroAnimations() {
    for (const animation of this.nitroAnimations) animation.cancel();
    this.nitroAnimations.length = 0;
  }

  showFinalLap() {
    if (this.query("[data-race-callout]")?.dataset.kind === "last-lap") return;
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

  private calloutImage(era: HudEra, spec: (typeof RACE_CALLOUTS)[RaceCallout]) {
    const [file, width, height] = spec.early;
    const early = era === "early";
    const src = early ? `/assets/ui/gf3044/hud-early/${file}.png` : spec.src;
    const cached = this.calloutImages.get(src);
    if (cached && (!cached.complete || cached.naturalWidth > 0)) return cached;
    const art = new Image(early ? width : spec.width, early ? height : spec.height);
    art.className = "race-callout-art";
    art.src = src;
    art.alt = "";
    art.setAttribute("aria-hidden", "true");
    this.calloutImages.set(src, art);
    return art;
  }

  private showRaceCallout(kind: RaceCallout) {
    const callout = this.query("[data-race-callout]");
    if (!callout || (callout.dataset.kind === "finish" && kind !== "finish")) return false;
    this.hideRaceCallout();
    const spec = RACE_CALLOUTS[kind];
    const art = this.calloutImage(this.hudEra, spec);
    callout.querySelector(".race-callout-art")?.remove();
    callout.append(art);
    callout.dataset.kind = kind;
    callout.hidden = false;
    this.setText("[data-race-callout-label]", spec.text);
    if (kind !== "finish") {
      const { enter, hold, exit } = LAP_CUE;
      const duration = enter + hold + exit;
      if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
        this.lapAnimation = callout.animate([
          { opacity: 0, scale: ".76", easing: "cubic-bezier(.22,1,.36,1)" },
          { opacity: 1, scale: "1", offset: enter / duration },
          { opacity: 1, scale: "1", offset: (enter + hold) / duration, easing: "ease-in" },
          { opacity: 0, scale: "1.26 .84" },
        ], { duration, fill: "both" });
      }
      this.calloutTimer = window.setTimeout(() => this.hideRaceCallout(), duration);
    }
    return true;
  }

  private hideRaceCallout() {
    window.clearTimeout(this.calloutTimer);
    this.lapAnimation?.cancel();
    this.lapAnimation = undefined;
    const callout = this.query("[data-race-callout]");
    if (!callout) return;
    callout.hidden = true;
    delete callout.dataset.kind;
    this.setText("[data-race-callout-label]", "");
    const notice = this.query("[data-race-notice]");
    if (notice) {
      notice.hidden = true;
      notice.removeAttribute("aria-label");
      notice.replaceChildren();
    }
  }

  private clearRaceFeedback() {
    this.hideRaceCallout();
    this.query("[data-nitro-ready]")?.setAttribute("hidden", "");
    this.cancelNitroAnimations();
    window.clearTimeout(this.noticeTimer);
    const message = this.query("[data-race-message]");
    message?.classList.remove("is-visible");
    message?.replaceChildren();
  }

  showCountdown(signal: (typeof GRID_SIGNALS)[number]) {
    const layer = this.query("[data-countdown-layer]");
    if (!layer) {
      return;
    }
    layer.classList.remove("is-hidden");
    this.setText("[data-countdown]", signal);
    for (const image of layer.querySelectorAll<HTMLImageElement>("[data-signal]")) {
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
    if (hudAction === "reset") {
      this.actions.onReset();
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
