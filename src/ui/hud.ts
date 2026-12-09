import "./race-hud.css";
import type { TrackInfo } from "../types";
import { localRaceAsset } from "../game/local-race-assets";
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

const TACHO_MAX_KMH = 360;
const TACHO_MIN_ANGLE = -180;
const TACHO_SWEEP_DEG = 270;

type RaceCallout = keyof typeof RACE_CALLOUTS;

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

function speedometerAngle(kilometersPerHour: number) {
  const clamped = Math.max(0, Math.min(TACHO_MAX_KMH, kilometersPerHour));
  return TACHO_MIN_ANGLE + (clamped / TACHO_MAX_KMH) * TACHO_SWEEP_DEG;
}

function buildDialTicks() {
  const ticks: string[] = [];
  for (let kmh = 0; kmh <= TACHO_MAX_KMH; kmh += 15) {
    const major = kmh % 60 === 0;
    const medium = !major && kmh % 30 === 0;
    const angle = speedometerAngle(kmh);
    const radians = (angle * Math.PI) / 180;
    const outer = 58;
    const inner = major ? 50 : medium ? 52.5 : 54.5;
    const x1 = (80 + Math.sin(radians) * inner).toFixed(1);
    const y1 = (80 - Math.cos(radians) * inner).toFixed(1);
    const x2 = (80 + Math.sin(radians) * outer).toFixed(1);
    const y2 = (80 - Math.cos(radians) * outer).toFixed(1);
    const cls = kmh >= 300 ? "tacho-tick is-red" : major ? "tacho-tick is-major" : "tacho-tick";
    ticks.push(`<line class="${cls}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" />`);
  }
  return ticks.join("");
}

const DIAL_TICKS_SVG = buildDialTicks();

export class Hud {
  private root: HTMLElement;
  private actions: HudActions;
  private noticeTimer = 0;
  private calloutTimer = 0;
  private calloutExitTimer = 0;
  private nitroAnimations: Animation[] = [];
  private impactTimer = 0;
  private track: TrackInfo | null = null;
  private overview = false;
  private mapPosition = { x: 128, y: 128, heading: 0 };
  private lastSpeed = -1;
  private lastNeedleSpeed = -1;
  private finishing = false;

  constructor(root: HTMLElement, actions: HudActions) {
    this.root = root;
    this.actions = actions;
  }

  mount() {
    this.mountMarkup();
    void localRaceAsset("minimap-arrow.png").then((url) => {
      const image = this.query<SVGImageElement>("[data-map-arrow-art]");
      if (!image || !url) return;
      image.addEventListener("load", () => image.parentElement?.classList.add("has-arrow-art"), { once: true });
      image.setAttribute("href", url);
    });
  }

  get touchRoot() {
    return this.root.querySelector<HTMLElement>(".touch-controls");
  }

  private mountMarkup() {
    this.root.innerHTML = `
      <section class="hud race-hud is-hidden" aria-label="比赛信息">
        <div class="race-slots" aria-label="氮气道具栏">
          <span class="race-slot race-slot-reserve" data-item-slot="1" role="img" aria-label="空道具栏"><img data-slot-art="1" alt="" hidden></span>
          <span class="race-slot race-slot-current" data-item-slot="0" role="img" aria-label="空道具栏"><img data-slot-art="0" alt="" hidden></span>
          <span class="race-nitro-ready" data-nitro-ready role="status" hidden>氮气就绪</span>
        </div>
        <div class="race-item-tip" data-item-tip hidden><b aria-hidden="true">!</b><span>漂移集气，充满后按 Ctrl 加速</span><small>漂移集气，充满后点按氮气</small></div>
        <div class="race-standing" aria-label="当前排名，第 1 名，共 1 人">
          <div class="race-place"><b>1</b><strong>st</strong><small>/1</small></div>
          <div class="race-driver"><b>1</b><span>车手</span></div>
        </div>

        <div class="race-score">
          <div class="race-lap" aria-label="圈数">
            <span class="race-score-tag" aria-hidden="true">LAPS</span>
            <span class="race-lap-value"><b data-lap>1</b><small>/<span data-total-laps>2</span></small></span>
          </div>
          <div class="race-clock"><img src="/assets/ui/race/laptime_time.png" width="84" height="22" alt="比赛时间"><strong data-race-time class="race-art-time"></strong></div>
          <div class="race-clock"><img src="/assets/ui/race/laptime_best.png" width="84" height="22" alt="最佳单圈"><strong data-best-lap class="race-art-time"></strong></div>
        </div>

        <div class="race-map" data-race-map>
          <div class="race-map-window">
            <button type="button" class="race-map-switch" data-hud-action="map" aria-label="全图模式" aria-pressed="false" title="切换局部地图或全图">M</button>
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
            <svg class="race-map-arrow" data-minimap-marker viewBox="0 0 62 47" aria-hidden="true">
              <path d="m31 3 27 40-27-10L4 43Z" fill="#ffd233" stroke="#181206" stroke-width="3.5" stroke-linejoin="round"/>
              <path d="m31 6 22 33-22-8Z" fill="#e59c0c"/>
              <image data-map-arrow-art width="62" height="47" />
            </svg>
          </div>
        </div>

        <div class="grid-preview is-hidden" data-grid-preview>
          <div class="grid-card">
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
          <div class="race-nitro" data-nitro-shell role="meter" aria-label="氮气" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">
            <div class="race-nitro-fill" data-nitro-fill></div>
            <div class="race-nitro-marker" data-nitro-marker></div>
            <div class="race-nitro-full" data-nitro-full></div>
            <div class="race-nitro-flash" data-nitro-flash aria-hidden="true"></div>
          </div>
          <div class="race-slip" data-drift-status aria-hidden="true"><i data-slip-fill></i></div>
        </div>

        <div class="race-tacho" data-tacho data-speed-angle="-180">
          <svg class="race-tacho-dial" viewBox="0 0 160 160" aria-hidden="true">
            <defs>
              <radialGradient id="tacho-face-grad" cx="48%" cy="42%" r="58%">
                <stop offset="0%" stop-color="#3f4b5a" stop-opacity="0.92"/>
                <stop offset="68%" stop-color="#1d2532" stop-opacity="0.94"/>
                <stop offset="100%" stop-color="#0d131c" stop-opacity="0.97"/>
              </radialGradient>
              <linearGradient id="tacho-rim-grad" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stop-color="#f7fbff"/>
                <stop offset="45%" stop-color="#b4c3d4"/>
                <stop offset="100%" stop-color="#607185"/>
              </linearGradient>
              <linearGradient id="tacho-arc-cool" x1="50%" y1="100%" x2="0%" y2="0%">
                <stop offset="0%" stop-color="#eef5fc"/>
                <stop offset="100%" stop-color="#6aa6f7"/>
              </linearGradient>
              <linearGradient id="tacho-arc-mid" x1="0%" y1="100%" x2="100%" y2="0%">
                <stop offset="0%" stop-color="#5d9af5"/>
                <stop offset="100%" stop-color="#3f62df"/>
              </linearGradient>
              <linearGradient id="tacho-arc-red" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stop-color="#ff7436"/>
                <stop offset="100%" stop-color="#dc1d26"/>
              </linearGradient>
              <radialGradient id="tacho-hub-grad" cx="38%" cy="34%" r="65%">
                <stop offset="0%" stop-color="#ff9988"/>
                <stop offset="52%" stop-color="#d82018"/>
                <stop offset="100%" stop-color="#680908"/>
              </radialGradient>
            </defs>
            <circle cx="80" cy="80" r="76" fill="#0d1520" stroke="url(#tacho-rim-grad)" stroke-width="4.5"/>
            <circle cx="80" cy="80" r="70" fill="url(#tacho-face-grad)"/>
            <path d="M 80 144 A 64 64 0 0 1 16 80" fill="none" stroke="url(#tacho-arc-cool)" stroke-width="10" stroke-linecap="butt"/>
            <path d="M 16 80 A 64 64 0 0 1 80 16" fill="none" stroke="url(#tacho-arc-mid)" stroke-width="10" stroke-linecap="butt"/>
            <path d="M 80 16 A 64 64 0 0 1 125.25 34.75" fill="none" stroke="#5372e6" stroke-width="10" stroke-linecap="butt"/>
            <path d="M 125.25 34.75 A 64 64 0 0 1 144 80" fill="none" stroke="url(#tacho-arc-red)" stroke-width="10" stroke-linecap="butt"/>
            <circle cx="80" cy="80" r="59" fill="none" stroke="#0c121b" stroke-width="2"/>
            <g class="tacho-ticks">${DIAL_TICKS_SVG}</g>
            <g class="tacho-scale-labels" fill="#e6eff7" font-size="11" font-weight="700" text-anchor="middle" dominant-baseline="central">
              <text x="80" y="121">0</text>
              <text x="51" y="109">60</text>
              <text x="41" y="80">120</text>
              <text x="52" y="52">180</text>
              <text x="80" y="40">240</text>
              <text x="108" y="52">300</text>
            </g>
            <g class="race-tacho-needle" data-tacho-needle transform="rotate(-180 80 80)">
              <polygon points="80,14 84.5,82 80,93 75.5,82" fill="#f7fbff" stroke="#101824" stroke-width="2" stroke-linejoin="round"/>
              <line x1="80" y1="20" x2="80" y2="78" stroke="#ff5c38" stroke-width="1.4" stroke-linecap="round"/>
            </g>
            <circle cx="80" cy="80" r="14" fill="#131922" stroke="#8596aa" stroke-width="2"/>
            <circle cx="80" cy="80" r="8.5" fill="url(#tacho-hub-grad)"/>
            <circle class="race-tacho-impact-ring" cx="80" cy="80" r="73" fill="none" stroke="#ff3838" stroke-width="6"/>
          </svg>
          <div class="race-speed-plate">
            <span class="race-speed-unit" aria-hidden="true">km/h</span>
            <div class="race-speed" aria-label="时速">
              <strong data-speed>0</strong><span aria-hidden="true" data-speed-digits><i></i><i></i><i></i></span>
            </div>
          </div>
        </div>

        <div class="race-utility">
          <div class="race-actions">
            <button type="button" data-hud-action="pause" aria-label="暂停" title="暂停（Esc）">${pauseIcon}</button>
            <button type="button" data-hud-action="mute" aria-label="静音" title="声音（M）">${speakerIcon}</button>
            <button type="button" data-hud-action="fullscreen" aria-label="全屏" title="全屏">${fullscreenIcon}</button>
          </div>
          <details class="race-stats-drawer" data-race-stats>
            <summary aria-label="展开练习统计">统计</summary>
            <div class="race-map-stats"><span>撞击</span><b data-hit-count>0 次</b><span>加速</span><b data-boost-count>0 次</b></div>
          </details>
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
    this.hideAll();
  }

  show(track: TrackInfo) {
    this.track = track;
    this.clearFinishStage();
    const hud = this.query(".hud");
    hud?.classList.remove("is-hidden");
    this.root.classList.add("hud-active");
    const map = this.query<SVGSVGElement>("[data-minimap]");
    map?.setAttribute("aria-label", `${track.name} 地图`);
    this.query<SVGImageElement>("[data-minimap-image]")?.setAttribute("href", `/assets/${track.minimap}`);
    this.overview = false;
    this.query("[data-race-map]")?.classList.remove("is-overview");
    this.query('[data-hud-action="map"]')?.setAttribute("aria-pressed", "false");
    const statsDrawer = this.query<HTMLDetailsElement>("[data-race-stats]");
    if (statsDrawer) statsDrawer.open = false;
    const gridCard = this.query<HTMLImageElement>("[data-grid-card]");
    if (gridCard) gridCard.src = `/assets/${track.card}`;
    const difficulty = this.query("[data-grid-difficulty]");
    if (difficulty) {
      difficulty.setAttribute("aria-label", `难度 ${track.difficulty} 级`);
      difficulty.innerHTML = Array.from({ length: 6 }, (_, index) =>
        `<i class="${index < track.difficulty ? "filled" : ""}"></i>`,
      ).join("");
    }
    this.setGridPreview(true);
    this.setText("[data-total-laps]", "2");
    this.setLap(1, 2);
    this.setTime(0);
    this.setBestLap(null);
    this.setRaceCounts(0, 0);
    this.lastSpeed = -1;
    this.lastNeedleSpeed = -1;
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
    this.query(".hud")?.classList.add("is-hidden");
    this.root.classList.remove("hud-active");
    this.hideAll();
  }

  setLap(lap: number, total: number) {
    this.setText("[data-lap]", String(Math.max(0, Math.min(total, lap))));
    this.setText("[data-total-laps]", String(total));
  }

  setTime(milliseconds: number, racing = true) {
    const clock = this.query("[data-race-time]");
    const text = raceClock(milliseconds);
    if (clock && clock.dataset.value !== text) {
      if (clock.children.length !== text.length) {
        setArtTime(clock, text);
      } else {
        for (let index = 0; index < text.length; index++) {
          if (text[index] !== clock.dataset.value?.[index]) {
            (clock.children[index] as HTMLElement).dataset.glyph = text[index] === ":" ? "10" : text[index];
          }
        }
        clock.dataset.value = text;
      }
    }
    this.query("[data-item-tip]")?.toggleAttribute("hidden", !(racing && milliseconds > 0 && milliseconds < 8000));
  }

  setBestLap(milliseconds: number | null) {
    setArtTime(
      this.query("[data-best-lap]"),
      milliseconds === null ? raceClock(0) : raceClock(milliseconds),
    );
  }

  setRaceCounts(collisions: number, boosts: number) {
    this.setText("[data-hit-count]", `${collisions} 次`);
    this.setText("[data-boost-count]", `${boosts} 次`);
  }

  setGridPreview(visible: boolean) {
    this.query("[data-grid-preview]")?.classList.toggle("is-hidden", !visible);
  }

  setSpeed(kilometersPerHour: number) {
    const clampedContinuous = Math.max(0, Math.min(999, Number.isFinite(kilometersPerHour) ? kilometersPerHour : 0));
    const dial = this.query<HTMLElement>("[data-tacho]");
    if (Math.abs(clampedContinuous - this.lastNeedleSpeed) >= 0.1 || this.lastNeedleSpeed < 0) {
      this.lastNeedleSpeed = clampedContinuous;
      const angle = speedometerAngle(clampedContinuous);
      const roundedAngle = Number(angle.toFixed(1));
      if (dial) {
        dial.dataset.speedAngle = String(roundedAngle);
        dial.style.setProperty("--needle-angle", `${roundedAngle}deg`);
      }
      this.query<SVGGElement>("[data-tacho-needle]")?.setAttribute("transform", `rotate(${roundedAngle} 80 80)`);
    }

    const speed = Math.max(0, Math.min(999, Math.round(clampedContinuous)));
    if (speed === this.lastSpeed) return;
    this.lastSpeed = speed;
    const digits = String(speed);
    this.setText("[data-speed]", digits);
    dial?.classList.toggle("is-moving", speed > 0);
    dial?.classList.toggle("is-fast", speed >= 160);
    this.query("[data-speed-digits]")?.querySelectorAll("i").forEach((sprite, index) => {
      const digit = digits[index];
      sprite.hidden = digit === undefined;
      if (digit !== undefined) {
        const cell = (Number(digit) + 9) % 10;
        sprite.style.backgroundPositionX = `${cell * 100 / 9}%`;
      }
    });
  }

  setGauge(ratio: number, charges: number) {
    const shell = this.query("[data-nitro-shell]");
    const fill = this.query<HTMLElement>("[data-nitro-fill]");
    const clamped = Math.max(0, Math.min(1, ratio));
    const percent = Math.round(clamped * 100);
    if (fill) fill.style.width = `${(clamped * 146).toFixed(2)}em`;
    const marker = this.query<HTMLElement>("[data-nitro-marker]");
    if (marker) {
      marker.style.left = `${(44 + clamped * 146 - 4).toFixed(2)}em`;
      marker.style.opacity = clamped > 0.001 ? "1" : "0";
    }
    shell?.setAttribute("aria-valuenow", String(percent));
    shell?.classList.toggle("is-full", clamped >= 0.999);
    const itemCount = Math.max(0, Math.min(2, Math.floor(charges)));
    this.query("[data-nitro-ready]")?.toggleAttribute("hidden", itemCount === 0);
    for (let index = 0; index < 2; index++) {
      const slot = this.query<HTMLElement>(`[data-item-slot="${index}"]`);
      const art = this.query<HTMLImageElement>(`[data-slot-art="${index}"]`);
      const full = index < itemCount;
      slot?.classList.toggle("is-ready", full);
      slot?.setAttribute("aria-label", full ? "氮气已就绪" : "空道具栏");
      if (art) {
        if (full && !art.hasAttribute("src")) art.src = "/assets/ui/race/item6.png";
        art.hidden = !full;
      }
    }
  }

  setDrift(active: boolean, charge: number) {
    const status = this.query("[data-drift-status]");
    status?.classList.toggle("is-active", active);
    const fill = this.query("[data-slip-fill]");
    if (fill) fill.style.transform = `scaleX(${active ? Math.max(0, Math.min(1, charge)) : 0})`;
  }

  setBoost(active: boolean) {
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
    if (this.overview) road?.removeAttribute("transform");
    else road?.setAttribute("transform",
      `translate(128 115) scale(-2.8) rotate(${gridHeading * 180 / Math.PI}) translate(${-x} ${-y})`);
    marker.style.left = `${this.overview ? x / 256 * 100 : 50}%`;
    marker.style.top = `${(this.overview ? y : 115) / 256 * 100}%`;
    marker.style.rotate = `${this.overview ? Math.PI - heading : gridHeading - heading}rad`;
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
    const label = `<span class="race-notice-lap">第 ${lap} 圈</span>` +
      (best
        ? '<img class="race-notice-label" src="/assets/ui/race/laptime_best.png" width="84" height="22" alt="最佳单圈">'
        : "");
    element.innerHTML =
      `<span class="race-notice-line">${label}<span class="race-notice-time race-art-time">${artTimeMarkup(raceClock(milliseconds))}</span></span>`;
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
    const slot = this.query(`[data-item-slot="${Math.min(charges, 2) - 1}"]`);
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

    const hudAction = target.closest<HTMLElement>("[data-hud-action]")?.dataset.hudAction;
    if (hudAction === "map") {
      this.overview = !this.overview;
      this.query("[data-race-map]")?.classList.toggle("is-overview", this.overview);
      this.query('[data-hud-action="map"]')?.setAttribute("aria-pressed", String(this.overview));
      const marker = this.query<SVGSVGElement>("[data-minimap-marker]");
      if (marker) this.drawMap(marker);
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
    if (element) {
      element.textContent = text;
    }
  }
}
