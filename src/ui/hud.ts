import { mountKartInstrument, type KartInstrument } from "./kart-instrument";
import "./race-hud.css";
import { RETRO_DIAL, speedometerAngle } from "./retro-speedometer";
import { localRaceAsset } from "../game/local-race-assets";
import type { TrackInfo } from "../types";
import { formatTime } from "../util/format";

export const GRID_SIGNALS = ["开始", "1", "2", "3"] as const;

const RACE_CALLOUTS = {
  "last-lap": {
    text: "最后一圈",
    duration: 1100,
    exitLeadMs: 260,
    src: "/assets/ui/race/callouts/slices/finallap.png",
    width: 248,
    height: 67,
  },
  finish: {
    text: "完成",
    duration: null,
    exitLeadMs: 0,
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

const SPEED_SEGMENTS = 19;
// Native captures put the eighth light at about 147 km/h and the tenth at 184.
const SPEED_SCALE_KMH = 350;
const MAX_NITRO_SLOTS = 4;
const MAP_ANCHORS = [
  { position: "inner-right", label: "小地图位于内侧右方" },
  { position: "inner-left", label: "小地图位于内侧左方" },
  { position: "outer-right", label: "小地图位于外侧右方" },
] as const;

type RaceCallout = keyof typeof RACE_CALLOUTS;
type Instrument = "classic" | "v1" | "retro" | "skin";

export interface RaceHudSession {
  kartId?: string | null;
  nitroCapacity?: number;
  targetLaps?: number;
  tachometerName?: unknown;
  speedChannel?: string;
}

interface RaceHudSnapshot {
  kart: string | null;
  tuning: { n2oCapacity: number } | null;
}

function readRaceHudSnapshot() {
  // The caller that only passes a track exposes the loaded kart through this API.
  const api = (window as Window & { kartGame?: { snapshot: () => RaceHudSnapshot } }).kartGame;
  return api?.snapshot();
}

export interface HudActions {
  onPause: () => void;
  onResume: () => void;
  onRestart: () => void;
  onQuit: () => void;
  onRetry: () => void;
  onToggleMute: () => boolean;
  onFullscreen: () => void;
  onSkipFinish?: () => void;
}

export interface RaceResult {
  trackName: string;
  totalTime: number;
  laps: number[];
  bestLap: number;
  isRecord: boolean;
  previousBest: number | null;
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

function artTimeMarkup(text: string) {
  return Array.from(text, (character) => {
    if (character >= "0" && character <= "9") {
      return `<i data-glyph="${character.charCodeAt(0) - 48}"></i>`;
    }
    if (character === ":") return '<i data-glyph="10"></i>';
    if (character === ".") return '<i class="is-dot"></i>';
    return `<span class="art-time-mark">${character}</span>`;
  }).join("");
}

function setArtTime(element: HTMLElement | null, text: string) {
  if (!element || element.dataset.value === text) return;
  element.innerHTML = artTimeMarkup(text);
  element.dataset.value = text;
}

// Keep a real text node per character. Only cells whose glyph changes repaint.
function setGlyphRun(element: HTMLElement | null, text: string, alphabet = "0123456789:") {
  if (!element || element.dataset.value === text && element.dataset.alphabet === alphabet) return;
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
  private calloutExitTimer = 0;
  private nitroAnimations: Animation[] = [];
  private impactTimer = 0;
  private track: TrackInfo | null = null;
  private mapAnchor = 0;
  private mapPosition = { x: 128, y: 128, heading: 0 };
  private instrument: Instrument = "classic";
  private instrumentKartId: string | null = null;
  private skinName: string | null = null;
  private skin: KartInstrument | null = null;
  private targetLaps = 2;
  private nitroCapacity = 2;
  private readCapacityOnGaugeUpdate = false;
  private lastSpeed = -1;
  private finishing = false;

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

        <div class="race-item-tip" data-item-tip hidden>在设置中可以关闭道具说明</div>
        <div class="race-standing" role="group" aria-label="当前排名">
          <div class="race-place" role="img" aria-label="第 1 名，共 1 位车手"><i></i></div>
          <div class="race-driver"><i aria-hidden="true"></i><span>车手</span></div>
        </div>

        <div class="race-score">
          <div class="race-lap">
            <span class="sr-only">圈数</span>
            <span class="race-lap-value"><b data-lap></b><small><span class="sr-only">/</span><span data-total-laps></span></small></span>
          </div>
          <div class="race-clock"><span>比赛时间</span><strong data-race-time></strong></div>
          <div class="race-clock"><span>最佳单圈</span><strong data-best-lap></strong></div>
        </div>

        <div class="race-map" data-race-map data-map-anchor="inner-right">
          <div class="race-map-window">
            <button type="button" class="race-map-switch" data-hud-action="map" aria-label="移动小地图" aria-keyshortcuts="M" title="移动小地图（M）">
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
          </div>
          <div class="race-slip" data-drift-status aria-hidden="true"><i data-slip-fill></i></div>
        </div>

        <div class="race-tacho" data-tacho role="group" aria-label="时速">
          ${RETRO_DIAL}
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

        <div class="finish-stage" data-finish-stage hidden>
          <div class="finish-bar finish-bar-top" aria-hidden="true"></div>
          <div class="finish-bar finish-bar-bottom" aria-hidden="true"></div>
          <div class="finish-times" data-finish-times hidden role="status" aria-live="polite" aria-atomic="true">
            <span class="sr-only" data-finish-times-status></span>
            <div class="finish-newrecord" data-finish-newrecord hidden>
              <img class="finish-newrecord-art" src="${NEW_RECORD_ART.src}" width="${NEW_RECORD_ART.width}" height="${NEW_RECORD_ART.height}" alt="" aria-hidden="true">
            </div>
            <dl class="finish-time-rows" data-finish-time-rows>
              <div class="finish-time-row" data-finish-best-row>
                <dt class="finish-time-key">BEST<span class="sr-only"> 最佳纪录</span></dt>
                <dd class="finish-time-val" data-finish-best></dd>
              </div>
              <div class="finish-time-row" data-finish-total-row>
                <dt class="finish-time-key">TIME<span class="sr-only"> 本次成绩</span></dt>
                <dd class="finish-time-val" data-finish-total></dd>
              </div>
            </dl>
          </div>
          <button type="button" class="finish-skip" data-finish-skip aria-label="跳过完赛演出">跳过</button>
        </div>
      </section>

      <div class="countdown-layer is-hidden" data-countdown-layer role="status" aria-live="assertive" aria-atomic="true">
        <span class="sr-only" data-countdown></span>
        ${GRID_SIGNALS.map(signal => `<img hidden alt="" width="169" height="77" data-signal="${signal}" src="/assets/ui/countdown/${signal === "开始" ? "start" : signal}.png">`).join("")}
      </div>

      <div class="loading-screen is-hidden" data-loading>
        <div class="loading-art"><img data-loading-art alt="" /></div>
        <div class="loading-panel">
          <span class="loading-kicker">赛道加载</span>
          <h2 data-loading-name></h2>
          <div class="loading-progress"><i data-loading-progress></i></div>
          <span class="loading-hint" data-loading-hint>准备中</span>
          <button type="button" class="loading-retry is-hidden" data-modal-action="retry">重试</button>
        </div>
      </div>

      <div class="modal-layer is-hidden" data-pause-overlay>
        <section class="modal-card pause-card" role="dialog" aria-modal="true" aria-label="暂停">
          <h2 class="window-title">菜单</h2>
          <button type="button" class="window-close" data-modal-action="resume" aria-label="继续比赛">×</button>
          <div class="pause-actions">
            <button type="button" data-modal-action="restart"><span aria-hidden="true">⟲</span>重新开始</button>
            <button type="button" data-modal-action="quit"><span aria-hidden="true">☰</span>返回计时赛</button>
          </div>
        </section>
      </div>

      <div class="modal-layer is-hidden" data-result-overlay>
        <section class="modal-card result-card" role="dialog" aria-modal="true" aria-label="比赛结果">
          <h2 class="window-title">计时赛成绩</h2>
          <h3 data-result-name></h3>
          <div class="result-time race-art-time" data-result-time></div>
          <div class="record-badge is-hidden" data-record-badge>新纪录</div>
          <div class="result-stats">
            <div><img loading="lazy" src="/assets/ui/race/laptime_lap.png" width="80" height="22" alt="全场最佳"><strong data-result-best-lap class="race-art-time"></strong></div>
            <div><span>上次最佳</span><strong data-result-previous>--:--.---</strong></div>
          </div>
          <div class="lap-list" data-result-laps></div>
          <div class="modal-actions">
            <button type="button" class="primary-button" data-modal-action="restart">再来一次</button>
            <button type="button" data-modal-action="quit">返回计时赛</button>
          </div>
        </section>
      </div>
    `;

    this.root.addEventListener("click", this.onClick);
    window.addEventListener("keydown", this.onMapKeyDown, { capture: true });
    this.hideAll();
  }

  show(track: TrackInfo, session: RaceHudSession = {}) {
    const snapshot = session.kartId === undefined || session.nitroCapacity === undefined
      ? readRaceHudSnapshot()
      : undefined;
    const kartId = session.kartId === undefined ? snapshot?.kart : session.kartId;
    const matchingSnapshot = snapshot?.kart === kartId ? snapshot : undefined;
    if (session.speedChannel !== undefined || session.tachometerName !== undefined || this.instrumentKartId !== (kartId ?? null)) {
      const retro = session.speedChannel === "kr-retro-l3";
      const name = !retro && typeof session.tachometerName === "string" ? session.tachometerName : "";
      if (name !== this.skinName) {
        this.skin?.dispose();
        const host = this.query("[data-skin-host]");
        this.skin = name && host ? mountKartInstrument(host, name) : null;
        this.skinName = name;
      }
      this.instrument = retro ? "retro" : this.skin ? "skin" : name === "v1_exceed" ? "v1" : "classic";
      this.instrumentKartId = kartId ?? null;
    }
    const capacity = session.nitroCapacity ?? matchingSnapshot?.tuning?.n2oCapacity;
    this.setNitroCapacity(capacity ?? (this.instrument === "v1" ? 3 : 2));
    this.readCapacityOnGaugeUpdate = matchingSnapshot !== undefined && capacity === undefined;

    this.track = track;
    this.clearFinishStage();
    const hud = this.query(".hud");
    if (hud) hud.dataset.instrument = this.instrument;
    hud?.classList.remove("is-hidden");
    this.root.classList.add("hud-active");
    const map = this.query<SVGSVGElement>("[data-minimap]");
    map?.setAttribute("aria-label", `${track.name} 地图`);
    this.query<SVGImageElement>("[data-minimap-image]")?.setAttribute("href", `/assets/${track.minimap}`);
    this.setMapAnchor(0);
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
    this.setLap(1, session.targetLaps ?? 2);
    this.setTime(0, false);
    this.setBestLap(null);
    this.setRaceCounts(0, 0);
    this.lastSpeed = -1;
    this.setSpeed(0);
    this.clearImpact();
    this.clearRaceFeedback();
    this.setGauge(0, 0);
    this.setDrift(false, 0);
    this.setBoost(false);
    this.setWrongWay(false);
    this.hidePause();
    this.hideResult();
  }

  hide() {
    this.skin?.dispose();
    this.skin = null;
    this.skinName = null;
    this.instrumentKartId = null;
    this.query(".hud")?.classList.add("is-hidden");
    this.root.classList.remove("hud-active");
    this.hideAll();
  }

  setLap(lap: number, total = this.targetLaps) {
    if (Number.isInteger(total) && total > 0) this.targetLaps = total;
    const activeLap = Number.isFinite(lap) ? Math.trunc(lap) : 1;
    setGlyphRun(this.query("[data-lap]"), String(Math.max(1, Math.min(this.targetLaps, activeLap))));
    setGlyphRun(this.query("[data-total-laps]"), String(this.targetLaps));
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
    this.skin?.setSpeed(kilometersPerHour);
    const speed = Number.isFinite(kilometersPerHour) ? Math.max(0, Math.min(999, Math.round(kilometersPerHour))) : 0;
    if (this.instrument === "retro" && Number.isFinite(kilometersPerHour)) {
      const angle = speedometerAngle(kilometersPerHour).toFixed(1);
      this.query("[data-tacho-needle]")?.setAttribute("transform", `rotate(${angle} 80 80)`);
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
    if (this.readCapacityOnGaugeUpdate) {
      const capacity = readRaceHudSnapshot()?.tuning?.n2oCapacity;
      if (capacity !== undefined) {
        this.setNitroCapacity(capacity);
        this.readCapacityOnGaugeUpdate = false;
      }
    }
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

  setBoost(active: boolean, nitro = active) {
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

  private advanceMapAnchor() {
    this.setMapAnchor((this.mapAnchor + 1) % MAP_ANCHORS.length);
  }

  private onMapKeyDown = (event: KeyboardEvent) => {
    if (event.code !== "KeyM" || event.defaultPrevented || event.isComposing ||
        event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    const target = event.target;
    if (target instanceof HTMLElement &&
        (target.isContentEditable || target.closest("input, textarea, select"))) return;
    const button = this.query('[data-hud-action="map"]');
    if (!button?.getClientRects().length || button.closest("[inert]")) return;
    event.preventDefault();
    if (!event.repeat) this.advanceMapAnchor();
  };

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
    this.showRaceCallout("last-lap");
  }

  showFinish() {
    this.clearRaceFeedback();
    this.hideCountdown();
    this.setWrongWay(false);
    this.setGridPreview(false);
    this.enterFinishStage();
    this.hideFinishTimes();
    this.showRaceCallout("finish");
  }

  showFinishGap() {
    this.hideCountdown();
    this.setWrongWay(false);
    this.setGridPreview(false);
    this.enterFinishStage();
    this.hideRaceCallout();
    this.hideFinishTimes();
  }

  showFinishTimes(result: RaceResult) {
    this.hideCountdown();
    this.setWrongWay(false);
    this.setGridPreview(false);
    this.enterFinishStage();
    this.hideRaceCallout();

    const times = this.query<HTMLElement>("[data-finish-times]");
    const newRecord = this.query<HTMLElement>("[data-finish-newrecord]");
    const bestEl = this.query<HTMLElement>("[data-finish-best]");
    const totalEl = this.query<HTMLElement>("[data-finish-total]");
    if (!times) return;

    const totalText = raceClock(result.totalTime);
    const bestMs = result.isRecord ? result.totalTime : (result.previousBest ?? result.totalTime);
    const bestText = raceClock(bestMs);

    times.dataset.record = result.isRecord ? "true" : "false";
    if (newRecord) newRecord.hidden = !result.isRecord;
    if (bestEl) {
      bestEl.dataset.value = bestText;
      bestEl.innerHTML = `<span class="sr-only">${bestText}</span><span class="race-art-time finish-art-time" aria-hidden="true">${artTimeMarkup(bestText)}</span>`;
    }
    if (totalEl) {
      totalEl.dataset.value = totalText;
      totalEl.innerHTML = `<span class="sr-only">${totalText}</span><span class="race-art-time finish-art-time" aria-hidden="true">${artTimeMarkup(totalText)}</span>`;
    }
    this.setText(
      "[data-finish-times-status]",
      result.isRecord
        ? `新纪录，最佳纪录 ${bestText}，本次成绩 ${totalText}`
        : `完赛成绩，最佳纪录 ${bestText}，本次成绩 ${totalText}`,
    );
    times.hidden = false;
  }

  private enterFinishStage() {
    const hud = this.query(".hud");
    hud?.classList.add("is-finishing");
    this.touchRoot?.setAttribute("inert", "");
    const stage = this.query<HTMLElement>("[data-finish-stage]");
    if (stage) stage.hidden = false;
    if (!this.finishing) {
      this.finishing = true;
      window.addEventListener("keydown", this.onFinishKeyDown);
    }
  }

  private hideFinishTimes() {
    const times = this.query<HTMLElement>("[data-finish-times]");
    if (times) {
      times.hidden = true;
      delete times.dataset.record;
    }
    const newRecord = this.query<HTMLElement>("[data-finish-newrecord]");
    if (newRecord) newRecord.hidden = true;
    this.setText("[data-finish-times-status]", "");
  }

  private clearFinishStage() {
    if (this.finishing) {
      this.finishing = false;
      window.removeEventListener("keydown", this.onFinishKeyDown);
    }
    this.query(".hud")?.classList.remove("is-finishing");
    this.touchRoot?.removeAttribute("inert");
    const stage = this.query<HTMLElement>("[data-finish-stage]");
    if (stage) stage.hidden = true;
    this.hideFinishTimes();
    this.hideRaceCallout();
  }

  private triggerSkipFinish() {
    if (!this.finishing) return;
    this.actions.onSkipFinish?.();
  }

  private onFinishKeyDown = (event: KeyboardEvent) => {
    if (!this.finishing || event.repeat) return;
    if (event.key !== "Enter" && event.key !== " " && event.key !== "Escape") return;
    const target = event.target as HTMLElement | null;
    // Let the skip button handle its own click activation cleanly without firing twice.
    if (target?.closest("[data-finish-skip]") && (event.key === "Enter" || event.key === " ")) return;
    event.preventDefault();
    this.triggerSkipFinish();
  };

  private showRaceCallout(kind: RaceCallout) {
    const callout = this.query("[data-race-callout]");
    if (!callout || (callout.dataset.kind === "finish" && kind !== "finish")) return;
    window.clearTimeout(this.calloutTimer);
    window.clearTimeout(this.calloutExitTimer);
    const spec = RACE_CALLOUTS[kind];
    const art = document.createElement("img");
    art.className = "race-callout-art";
    art.src = spec.src;
    art.width = spec.width;
    art.height = spec.height;
    art.alt = "";
    art.setAttribute("aria-hidden", "true");
    callout.querySelector(".race-callout-art")?.remove();
    callout.classList.remove("is-exiting");
    callout.append(art);
    callout.dataset.kind = kind;
    callout.hidden = false;
    this.setText("[data-race-callout-label]", spec.text);
    if (spec.duration !== null) {
      if (spec.exitLeadMs > 0 && spec.duration > spec.exitLeadMs) {
        this.calloutExitTimer = window.setTimeout(() => {
          callout.classList.add("is-exiting");
        }, spec.duration - spec.exitLeadMs);
      }
      this.calloutTimer = window.setTimeout(() => this.hideRaceCallout(), spec.duration);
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
    layer.classList.remove("is-hidden");
    this.setText("[data-countdown]", signal);
    for (const image of layer.querySelectorAll<HTMLImageElement>("[data-signal]")) {
      image.hidden = image.dataset.signal !== signal;
    }
  }

  hideCountdown() {
    this.query("[data-countdown-layer]")?.classList.add("is-hidden");
  }

  showLoading(track: TrackInfo) {
    const loading = this.query("[data-loading]");
    loading?.classList.remove("is-hidden");
    const art = this.query<HTMLImageElement>("[data-loading-art]");
    if (art) {
      art.src = `/assets/${track.card}`;
      art.alt = "";
    }
    this.setText("[data-loading-name]", track.name);
    this.query("[data-loading-hint]")?.classList.remove("is-hidden", "is-error");
    this.query(".loading-retry")?.classList.add("is-hidden");
    this.setLoadingProgress(0, "准备中");
  }

  setLoadingProgress(progress: number, hint: string) {
    const bar = this.query<HTMLElement>("[data-loading-progress]");
    if (bar) {
      bar.style.transform = `scaleX(${Math.max(0.03, Math.min(1, progress))})`;
    }
    this.setText("[data-loading-hint]", hint);
  }

  hideLoading() {
    this.query("[data-loading]")?.classList.add("is-hidden");
    this.query("[data-loading-hint]")?.classList.remove("is-error");
    this.query("[data-loading-hint]")?.classList.add("is-hidden");
    this.query(".loading-retry")?.classList.add("is-hidden");
  }

  showLoadError(message: string) {
    this.query("[data-loading]")?.classList.remove("is-hidden");
    const hint = this.query("[data-loading-hint]");
    if (hint) {
      hint.textContent = message;
      hint.classList.remove("is-hidden");
      hint.classList.add("is-error");
    }
    this.query(".loading-retry")?.classList.remove("is-hidden");
  }

  showPause() {
    this.query("[data-pause-overlay]")?.classList.remove("is-hidden");
    this.query(".hud")?.setAttribute("inert", "");
    this.query('[data-modal-action="resume"]')?.focus();
  }

  hidePause() {
    this.query("[data-pause-overlay]")?.classList.add("is-hidden");
    this.query(".hud")?.removeAttribute("inert");
  }

  showResult(result: RaceResult) {
    this.clearFinishStage();
    this.hidePause();
    this.query(".hud")?.classList.add("is-hidden");
    this.query("[data-result-overlay]")?.classList.remove("is-hidden");
    this.query(".hud")?.setAttribute("inert", "");
    this.query('[data-result-overlay] [data-modal-action="restart"]')?.focus();
    this.setText("[data-result-name]", result.trackName);
    setArtTime(this.query("[data-result-time]"), formatTime(result.totalTime));
    setArtTime(this.query("[data-result-best-lap]"), formatTime(result.bestLap));
    this.setText("[data-result-previous]", formatTime(result.previousBest));
    const lapList = this.query<HTMLElement>("[data-result-laps]");
    if (lapList) {
      lapList.innerHTML = result.laps
        .map(
          (time, index) =>
            `<div class="lap-row"><span>第 ${index + 1} 圈</span><strong class="race-art-time">${artTimeMarkup(formatTime(time))}</strong></div>`,
        )
        .join("");
    }
    this.query("[data-record-badge]")?.classList.toggle("is-hidden", !result.isRecord);
  }

  hideResult() {
    this.query("[data-result-overlay]")?.classList.add("is-hidden");
    this.query(".hud")?.removeAttribute("inert");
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
    for (const selector of [
      "[data-loading]",
      "[data-countdown-layer]",
      "[data-pause-overlay]",
      "[data-result-overlay]",
    ]) {
      this.query(selector)?.classList.add("is-hidden");
    }
  }

  private onClick = (event: MouseEvent) => {
    const target = event.target as HTMLElement;
    if (target.closest("[data-finish-skip]") || target.closest("[data-finish-stage]")) {
      this.triggerSkipFinish();
      return;
    }

    const hudButton = target.closest<HTMLButtonElement>("[data-hud-action]");
    if (event.detail > 0) hudButton?.blur();
    const hudAction = hudButton?.dataset.hudAction;
    if (hudAction === "map") {
      this.advanceMapAnchor();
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
