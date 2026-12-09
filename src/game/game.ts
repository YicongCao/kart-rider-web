import { MathUtils, Vector3 } from "three";
import type {
  CharacterCatalog,
  KartCatalogEntry,
  KartTransformState,
  RacePhase,
  TrackInfo,
  TrackRecord,
  Vec3,
} from "../types";
import { AudioManager } from "./audio";
import {
  createLegacyDaoCatalog,
  getSelectableCharacters,
  isSelectableCharacter,
  loadCharacterCatalog,
  readPersistedCharacterId,
  writePersistedCharacterId,
} from "./character-catalog";
import { ChaseCamera, type RouteGradeSample } from "./chase-camera";
import { InputController } from "./input";
import {
  getSelectableKarts,
  isSelectableKart,
  loadKartCatalog,
} from "./kart-catalog";
import { KartView } from "./kart-view";
import { RaceWorld } from "./world";
import {
  DEFAULT_SPEED_CHANNEL_ID,
  isSpeedChannelId,
  raceRecordKey,
  resolveKartTuning,
  SPEED_CHANNEL_IDS,
  type ResolvedKartTuning,
  type SpeedChannelId,
} from "./kart-tuning";
import {
  FIXED_STEP_SECONDS,
  KartVehicle,
  type VehicleState,
  type VehicleTuning,
} from "./vehicle";
import { automaticRecoveryIndex, courseRecoveryDelay } from "./course-recovery";
import { trackSurface } from "./track-surface";
import { Menu } from "../ui/menu";
import { GRID_SIGNALS, Hud, type RaceResult } from "../ui/hud";

const TOTAL_LAPS = 2;
const RECORD_KEY = "kart-rider-remake.records.v1";
const GRID_INTRO_SECONDS = 3.6;
const START_SIGNAL_SECONDS = 1.3;
// Visible seconds after the line. The final three seconds leave time to read the result.
const FINISH_GAP_AT = 2;
const FINISH_TIMES_AT = 3;
const FINISH_RESULT_AT = 6;

interface FinishPlayback {
  elapsed: number;
  stage: "finish" | "gap" | "times" | "result";
  result: RaceResult;
}

interface StoredRecords {
  [trackId: string]: TrackRecord;
}

interface DebugSnapshot {
  phase: RacePhase;
  track: string | null;
  kart: string | null;
  kartModelUrl: string | null;
  selectedCharacterId: string;
  characterId: string | null;
  characterModelUrl: string | null;
  speedChannel: SpeedChannelId;
  tuningSource: ResolvedKartTuning["source"] | null;
  tuning: VehicleTuning | null;
  transformState: KartTransformState;
  time: number;
  lap: number;
  speedKmh: number;
  gauge: number;
  n2oCharges: number;
  drifting: boolean;
  boosting: boolean;
  boostKind: VehicleState["boostKind"];
  miniBoostCount: number;
  nitroCount: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  lateralSpeed: number;
  lapProgress: number;
  driftPhase: VehicleState["driftPhase"];
  suspension: VehicleState["suspension"];
}

const sleep = (milliseconds: number) =>
  new Promise((resolve) => window.setTimeout(resolve, milliseconds));

function normalizeAngle(value: number) {
  let angle = value % (Math.PI * 2);
  if (angle > Math.PI) angle -= Math.PI * 2;
  if (angle < -Math.PI) angle += Math.PI * 2;
  return angle;
}

function groundSpeed(state: VehicleState) {
  return Math.hypot(state.speed, state.lateralSpeed);
}

export class Game {
  private canvas: HTMLCanvasElement;
  private menuRoot: HTMLElement;
  private gameUiRoot: HTMLElement;
  private tracks: TrackInfo[] = [];
  private karts: KartCatalogEntry[] = [];
  private characterCatalog = createLegacyDaoCatalog();
  private records: StoredRecords = {};
  private menu: Menu;
  private hud: Hud;
  private audio = new AudioManager();
  private input: InputController;
  private world: RaceWorld;
  private kartView: KartView;
  private vehicle: KartVehicle | null = null;
  private phase: RacePhase = "menu";
  private selectedTrackId = "";
  private selectedKartId = "";
  private selectedCharacterId = this.characterCatalog.defaultCharacterId;
  private selectedSpeedChannelId: SpeedChannelId = DEFAULT_SPEED_CHANNEL_ID;
  private currentTrack: TrackInfo | null = null;
  private currentKart: KartCatalogEntry | null = null;
  private currentTuning: ResolvedKartTuning | null = null;
  private routeForward: [number, number, number] = [0, 0, 1];
  private routeGrade: RouteGradeSample = { grade: 0, forwardX: 0, forwardZ: 1 };
  private lastFrame = 0;
  private animationFrame = 0;
  private raceGeneration = 0;
  private lapStartTime = 0;
  private laps: number[] = [];
  private currentLap = 0;
  private previousProgress = 0;
  private routeHint = -1;
  private lastRacePosition: Vec3 = [0, 0, 0];
  private offCourseSeconds = 0;
  private lastGroundedRouteIndex = 0;
  private progressInitialized = false;
  private lapArmed = false;
  private bestLap = Number.POSITIVE_INFINITY;
  private wrongWay = false;
  private previousBoostCount = 0;
  private previousNitroEarned = 0;
  private previousCollisionCount = 0;
  private kartLoaded = false;
  private gridElapsed = 0;
  private countdownBeat = 0;
  private chaseCamera = new ChaseCamera();
  private cameraTarget = new Vector3();
  private finishPlayback: FinishPlayback | null = null;
  private readonly reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  private debug = false;

  constructor(canvas: HTMLCanvasElement, menuRoot: HTMLElement, gameUiRoot: HTMLElement) {
    this.canvas = canvas;
    this.menuRoot = menuRoot;
    this.gameUiRoot = gameUiRoot;
    this.world = new RaceWorld(canvas);
    this.kartView = new KartView(this.world.scene);
    this.input = new InputController(this.onAction);
    this.hud = new Hud(gameUiRoot, {
      onPause: () => this.pause(),
      onResume: () => this.resume(),
      onRestart: () => void this.restart(),
      onQuit: () => this.quitToMenu(),
      onRetry: () => void this.startRace(this.selectedTrackId),
      onSkipFinish: () => this.showFinishResult(),
      onToggleMute: () => this.toggleMute(),
      onFullscreen: () => void this.toggleFullscreen(),
    });
    this.menu = new Menu(menuRoot, [], [], this.records, {
      onSelect: (trackId) => {
        this.selectedTrackId = trackId;
        void this.audio.unlock();
      },
      onSelectKart: (kartId) => {
        this.selectedKartId = kartId;
        void this.audio.unlock();
      },
      onStart: (trackId, channel) => this.startFromRoom(trackId, channel),
      onToggleMute: () => this.toggleMute(),
      onFullscreen: () => void this.toggleFullscreen(),
    });
    window.addEventListener("pointerdown", this.unlockAudio, { once: true });
    document.addEventListener("visibilitychange", () => {
      this.lastFrame = performance.now();
      if (document.hidden && this.phase === "racing") {
        this.pause();
      }
    });
    this.animationFrame = requestAnimationFrame(this.frame);
  }

  async init(characterCatalog: CharacterCatalog | Promise<CharacterCatalog> = loadCharacterCatalog()) {
    this.records = this.readRecords();
    const [response, kartCatalog, characters] = await Promise.all([
      fetch("/assets/tracks.json"),
      loadKartCatalog(),
      characterCatalog,
    ]);
    if (!response.ok) {
      throw new Error("无法读取赛道列表");
    }
    this.tracks = (await response.json()) as TrackInfo[];
    this.karts = getSelectableKarts(kartCatalog);
    if (this.karts.length === 0) {
      throw new Error("没有可用的已导出车辆");
    }
    this.characterCatalog = characters;
    this.selectedCharacterId = readPersistedCharacterId(
      characters.characters,
      undefined,
      characters.defaultCharacterId,
    );
    if (!this.selectedCharacterId) {
      throw new Error("没有可用的人物");
    }
    this.menu = new Menu(this.menuRoot, this.tracks, this.karts, this.records, {
      onSelect: (trackId) => {
        this.selectedTrackId = trackId;
        void this.audio.unlock().then(() => this.audio.playMenu());
      },
      onSelectKart: (kartId) => {
        this.selectedKartId = kartId;
        void this.audio.unlock().then(() => this.audio.playMenu());
      },
      onStart: (trackId, channel) => this.startFromRoom(trackId, channel),
      onToggleMute: () => this.toggleMute(),
      onFullscreen: () => void this.toggleFullscreen(),
    });
    this.menu.mount();
    this.menu.setMuted(this.audio.isMuted());
    this.menu.show(this.selectedTrackId || this.tracks[0]?.id);
    this.selectedTrackId = this.menu.getSelectedId();
    this.selectedKartId = this.menu.getSelectedKartId();
    this.hud.hide();
    this.exposeDebugApi();
  }

  getSelectedCharacterId(): string {
    return this.selectedCharacterId;
  }

  selectCharacter(id: string): void {
    const character = this.characterCatalog.characters.find((entry) => entry.id === id);
    if (!isSelectableCharacter(character)) {
      throw new Error(`人物 ${id} 不可用`);
    }
    this.selectedCharacterId = character.id;
    writePersistedCharacterId(character.id);
  }

  private frame = (now: number) => {
    this.animationFrame = requestAnimationFrame(this.frame);
    const elapsed = this.lastFrame > 0 ? Math.max(0, (now - this.lastFrame) / 1000) : 0;
    const rawDelta = Math.min(0.1, elapsed);
    this.lastFrame = now;
    if (this.phase !== "racing") this.input.discardTransitions();

    if (this.phase === "menu" || this.phase === "loading") {
      this.audio.update(rawDelta, 0, false, false, false);
      return;
    }

    if (this.phase === "racing" && this.vehicle) {
      const vehicle = this.vehicle;
      this.input.advanceFrame(now - rawDelta * 1000, now, FIXED_STEP_SECONDS * 1000, (seconds, keys) => {
        vehicle.step(seconds, {
          throttle: Number(keys.throttle),
          brake: Number(keys.brake),
          steer: -keys.steer, // Positive physics yaw turns left on the chase camera.
          drift: keys.drift,
          boost: keys.boost,
        });
      });
      this.updateRace(vehicle.state, rawDelta);
    } else if (this.phase === "finished") {
      if (!document.hidden) this.updateFinish(elapsed, rawDelta);
    } else if (this.phase === "paused") {
      this.audio.update(rawDelta, 0, false, false, false);
    } else if (this.phase === "countdown" && this.vehicle) {
      this.audio.update(rawDelta, 0, false, false, false);
      // Keep beats in real time on slower GPUs, while still presenting each number after a stall.
      if (!document.hidden) this.updateGrid(Math.min(1, elapsed));
    }

    let blur = 0;
    if (this.phase === "racing" && this.vehicle) {
      const state = this.vehicle.state;
      this.audio.update(
        rawDelta,
        groundSpeed(state),
        this.input.snapshot().throttle,
        state.drifting,
        state.boosting,
      );
      if (state.boostKind === "drift") {
        blur = 0.035 * MathUtils.smoothstep(state.boostElapsed, 0, 0.1) *
          MathUtils.smoothstep(state.boostRemaining, 0, 0.18);
      }
    }
    this.world.update(rawDelta);
    this.world.render(blur);
  };

  private async startRace(trackId: string) {
    const track = this.tracks.find((candidate) => candidate.id === trackId);
    if (!track) {
      return;
    }
    const kartId = this.selectedKartId || this.menu.getSelectedKartId();
    const kart = this.karts.find((candidate) => candidate.id === kartId);
    const character = this.characterCatalog.characters.find((entry) => entry.id === this.selectedCharacterId);
    this.raceGeneration += 1;
    const generation = this.raceGeneration;
    this.selectedTrackId = trackId;
    this.phase = "loading";
    this.finishPlayback = null;
    this.input.releaseAll();
    (document.activeElement as HTMLElement | null)?.blur();
    this.world.update(0);
    this.world.render();
    this.menu.hide();
    if (!this.hud.touchRoot) {
      this.hud.mount();
      this.input.bindTouch(this.hud.touchRoot ?? this.gameUiRoot);
    }
    this.hud.hide();
    if (!isSelectableKart(kart)) {
      this.phase = "menu";
      this.hud.showLoadError(`所选车辆不可用 (${kartId || "unknown"})`);
      return;
    }
    if (!isSelectableCharacter(character)) {
      this.phase = "menu";
      this.hud.showLoadError(`所选人物不可用 (${this.selectedCharacterId})`);
      return;
    }
    void this.audio.unlock();
    this.audio.stopRace();
    this.audio.playRace(track.music);
    this.audio.sfx("click");

    const needTrackLoad = !(
      this.currentTrack?.id === track.id &&
      this.world.route !== null &&
      this.world.track?.id === track.id
    );
    const needKartLoad = !(
      this.kartLoaded &&
      this.currentKart?.id === kart.id &&
      this.kartView.isLoadedFor(kart.id, character.id)
    );

    try {
      if (needTrackLoad || needKartLoad) {
        this.hud.showLoading(track);
        let worldProgress = needTrackLoad ? 0 : 1;
        let kartProgress = needKartLoad ? 0 : 1;
        const report = () => {
          if (generation !== this.raceGeneration || this.phase !== "loading") return;
          const total = worldProgress * 0.82 + kartProgress * 0.18;
          this.hud.setLoadingProgress(total, total >= 0.99 ? "准备起跑" : "加载中");
        };
        const tasks: Array<Promise<void>> = [];
        if (needTrackLoad) {
          tasks.push(
            this.world.load(track, (progress, hint) => {
              if (generation !== this.raceGeneration || this.phase !== "loading") return;
              worldProgress = Math.max(worldProgress, progress);
              this.hud.setLoadingProgress(worldProgress * 0.82 + kartProgress * 0.18, hint);
            }),
          );
        }
        if (needKartLoad) {
          this.kartLoaded = false;
          this.currentKart = null;
          tasks.push(
            this.kartView.load(kart, (progress) => {
              kartProgress = progress;
              report();
            }, character),
          );
        }
        const results = await Promise.allSettled(tasks);
        if (generation !== this.raceGeneration) {
          return;
        }
        for (const result of results) {
          if (result.status === "rejected") throw result.reason;
        }
        this.kartLoaded = true;
        this.currentKart = kart;
        this.currentTrack = track;
        this.hud.setLoadingProgress(1, "准备起跑");
        await sleep(150);
      }
    } catch (error) {
      if (generation !== this.raceGeneration) {
        return;
      }
      if (!this.kartView.isLoadedFor(kart.id, character.id)) {
        this.kartLoaded = false;
        this.currentKart = null;
      }
      this.phase = "menu";
      this.hud.showLoadError(
        error instanceof Error && error.message ? error.message : "赛道或车辆加载失败",
      );
      this.audio.stopRace();
      this.audio.playMenu();
      return;
    }

    if (generation !== this.raceGeneration) {
      return;
    }
    this.currentTrack = track;
    this.currentKart = kart;
    this.beginSession(track);
    this.hud.hideLoading();
    this.hud.show(track);
    this.hud.setMuted(this.audio.isMuted());
    this.kartView.setVisible(true);
    this.resetRaceState(track);
  }

  private beginSession(track: TrackInfo) {
    if (!this.world.route) {
      throw new Error("赛道路线缺失");
    }
    this.world.route.query(track.start[0], track.start[2]);
    this.vehicle = null;
  }

  private resetRaceState(track: TrackInfo) {
    const { route, collision } = this.world;
    if (!route || !collision) {
      return;
    }
    this.audio.setKartEngine(this.kartView.meta?.parameters?.EngineSound);
    const start = route.points[0];
    const yaw = Math.atan2(start.f[0], start.f[2]);
    const localSampler = {
      length: route.length,
      nearest: (x: number, z: number, hint = -1, height?: number) => {
        const sample = route.query(x, z, hint, height);
        return {
          x: sample.x,
          y: sample.y,
          z: sample.z,
          tangentX: sample.forward[0],
          tangentZ: sample.forward[2],
          rightX: sample.right[0],
          rightZ: sample.right[2],
          progress: sample.s,
          lateral: sample.lateral,
          segment: sample.index,
        };
      },
    };
    const surfaceAt = () => trackSurface(track.id);
    const startHeight = collision.groundHeight(start.p[0], start.p[1], start.p[2]) ?? start.p[1];
    this.currentTuning = resolveKartTuning(
      this.selectedSpeedChannelId,
      this.currentKart?.id ?? null,
      this.kartView.meta,
    );
    this.vehicle = new KartVehicle({
      position: { x: start.p[0], y: startHeight, z: start.p[2] },
      yaw,
      speed: 0,
      tuning: this.currentTuning.tuning,
      startAtSeconds: 0,
      route: localSampler,
      sweepGround: collision.sweepGround.bind(collision),
      wallContactAt: collision.queryWall.bind(collision),
      groundHeightAt: (x, z, _progress, height, ceiling) => collision.groundHeight(x, height, z, ceiling),
      surfaceAt,
    });
    this.finishPlayback = null;
    this.lapStartTime = 0;
    this.laps = [];
    this.currentLap = 0;
    this.bestLap = Number.POSITIVE_INFINITY;
    this.previousBoostCount = 0;
    this.previousNitroEarned = 0;
    this.previousCollisionCount = 0;
    this.routeForward = [start.f[0], start.f[1], start.f[2]];
    this.wrongWay = false;
    this.hud.setLap(0, TOTAL_LAPS);
    this.hud.setTime(0);
    this.hud.setGauge(0, 0);
    this.hud.setDrift(false, 0);
    this.hud.setWrongWay(false);
    this.kartView.resetTrail();
    this.kartView.setVisible(true);
    const sample = route.query(start.p[0], start.p[2]);
    this.previousProgress = 0;
    this.routeHint = 0;
    this.lastGroundedRouteIndex = 0;
    this.lastRacePosition = [start.p[0], startHeight, start.p[2]];
    this.offCourseSeconds = 0;
    this.progressInitialized = true;
    this.lapArmed = false;
    this.kartView.update(this.vehicle.state, 0.016, sample, 0, undefined, true);
    this.updateMinimap(this.vehicle.state);
    this.gridElapsed = 0;
    this.countdownBeat = 0;
    this.routeGrade = route.sampleGrade(sample);
    this.chaseCamera.reset(yaw, startHeight, this.routeGrade.grade);
    this.phase = "countdown";
    this.hud.hideCountdown();
    this.updateGridCamera(this.vehicle.state, 0);
  }

  private updateGrid(delta: number) {
    if (!this.vehicle) return;
    this.kartView.updateGrid(this.vehicle.state, delta, this.input.snapshot().steer);
    this.gridElapsed += delta;
    const remaining = GRID_INTRO_SECONDS + 3 - this.gridElapsed;
    this.updateGridCamera(this.vehicle.state, Math.min(1, this.gridElapsed / GRID_INTRO_SECONDS));
    if (this.gridElapsed < GRID_INTRO_SECONDS) return;
    if (remaining > 0) {
      const beat = Math.ceil(remaining);
      if (beat !== this.countdownBeat) {
        this.countdownBeat = beat;
        this.hud.showCountdown(GRID_SIGNALS[beat]);
        this.audio.sfx("countdown");
      }
      return;
    }
    this.phase = "racing";
    this.hud.setLap(1, TOTAL_LAPS);
    this.vehicle.setStartAt(0);
    this.vehicle.primeThrottleHeld(this.input.snapshot().throttle);
    this.hud.showCountdown("开始");
    this.audio.sfx("start");
  }

  private updateRace(state: VehicleState, delta: number) {
    if (!this.currentTrack || !this.vehicle) {
      return;
    }
    const route = this.world.route;
    if (!route) {
      return;
    }
    const position: Vec3 = [state.x, state.y, state.z];
    const warp = route.data.warp;
    if (warp && route.crossesWarp(this.lastRacePosition, position)) {
      this.vehicle.resetPose(...warp.to, warp.yaw, groundSpeed(state));
      state = this.vehicle.state;
      this.routeHint = route.warpIndex + 1;
      this.lastGroundedRouteIndex = this.routeHint;
      const warpSample = route.query(state.x, state.z, this.routeHint, state.y);
      this.routeGrade = route.sampleGrade(warpSample);
      this.chaseCamera.reset(warp.yaw, state.y, this.routeGrade.grade);
      this.kartView.resetTrail();
    }
    this.lastRacePosition = [state.x, state.y, state.z];
    const sample = route.query(state.x, state.z, this.routeHint, state.y);
    this.routeHint = sample.index;
    const delay = courseRecoveryDelay(route, sample, state);
    this.offCourseSeconds = Number.isFinite(delay) ? this.offCourseSeconds + delta : 0;
    if (state.suspension?.grounded && delay === Infinity &&
        Math.hypot(state.x - sample.x, state.z - sample.z) <= route.halfWidth + 2 &&
        Math.abs(state.y - sample.y) < 5) {
      this.lastGroundedRouteIndex = sample.index;
    }
    if (this.offCourseSeconds > delay) {
      this.resetVehicle(true);
      return;
    }
    this.routeForward = sample.forward;
    this.routeGrade = route.sampleGrade(sample);
    this.kartView.update(state, delta, sample, this.input.snapshot().steer,
      this.world.collision?.groundHeight.bind(this.world.collision));
    this.updateChaseCamera(delta, state);
    if (this.countdownBeat && state.time >= START_SIGNAL_SECONDS) {
      this.hud.hideCountdown();
      this.hud.setGridPreview(false);
      this.countdownBeat = 0;
    }

    const timeMs = state.time * 1000;
    this.hud.setTime(timeMs, this.phase === "racing");
    this.hud.setSpeed(groundSpeed(state) * 3.6);
    this.hud.setGauge(state.gauge, state.n2oCharges);
    this.hud.setDrift(state.drifting, state.gauge);
    this.hud.setBoost(state.boostKind === "start" || state.boostKind === "nitro");

    this.updateMinimap(state);

    const forwardDot =
      Math.sin(state.yaw) * this.routeForward[0] + Math.cos(state.yaw) * this.routeForward[2];
    const isWrong = forwardDot < -0.35 && Math.abs(state.speed) > 3;
    if (isWrong !== this.wrongWay) {
      this.wrongWay = isWrong;
      this.hud.setWrongWay(isWrong);
    }

    if (state.boostCount > this.previousBoostCount) {
      if (state.lastBoostKind === "start") {
        this.audio.sfx("boostStart");
        this.hud.notice("完美起步", 1300);
      } else {
        this.audio.sfx(state.lastBoostKind === "drift" ? "boostDrift" : "booster");
      }
      this.hud.setRaceCounts(state.collisionCount, state.nitroCount);
    }
    this.previousBoostCount = state.boostCount;

    // A charge can be spent and refilled within the same rendered frame.
    const nitroEarned = state.n2oCharges + state.nitroCount;
    if (nitroEarned > this.previousNitroEarned) {
      this.hud.showNitroAcquired(state.n2oCharges);
    }
    this.previousNitroEarned = nitroEarned;

    if (state.collisionCount !== this.previousCollisionCount) {
      this.previousCollisionCount = state.collisionCount;
      this.hud.setRaceCounts(state.collisionCount, state.nitroCount);
      this.hud.flashImpact();
      this.audio.sfx(state.impactSpeed >= 10 ? "crash" : "collide");
    }

    const progressDelta = sample.s - this.previousProgress;
    if (
      !this.lapArmed &&
      sample.s > route.length * 0.2 &&
      sample.s < route.length * 0.8
    ) {
      this.lapArmed = true;
    }
    const wrappedForward =
      this.progressInitialized &&
      this.lapArmed &&
      progressDelta < -route.length * 0.5 &&
      this.previousProgress > route.length * 0.7 &&
      sample.s < route.length * 0.3;
    this.previousProgress = sample.s;

    if (wrappedForward) {
      this.lapArmed = false;
      this.currentLap += 1;
      const lapTime = state.time - this.lapStartTime;
      this.laps.push(lapTime);
      this.bestLap = Math.min(this.bestLap, lapTime);
      this.hud.setBestLap(this.bestLap * 1000);
      this.lapStartTime = state.time;
      if (this.currentLap >= TOTAL_LAPS) {
        this.finishRace(timeMs);
        return;
      }
      this.hud.setLap(this.currentLap + 1, TOTAL_LAPS);
      this.hud.noticeLap(
        this.currentLap,
        lapTime * 1000,
        lapTime <= this.bestLap,
      );
      if (this.currentLap === TOTAL_LAPS - 1) {
        this.hud.showFinalLap();
        this.audio.sfx("finalLap");
      }
    }
  }

  private updateMinimap(state: VehicleState) {
    const projection = this.currentTrack?.minimapProjection;
    if (!projection) return;
    const mapX = 128 + (state.x - projection.centerX) * projection.scale;
    const mapY = 128 + (state.z + projection.centerY) * projection.scale;
    this.hud.setMinimap(mapX, mapY, normalizeAngle(state.yaw));
  }

  private updateGridCamera(state: VehicleState, progress: number) {
    if (progress >= 1 || this.reducedMotion.matches) {
      this.updateChaseCamera(0, state, true);
      return;
    }
    // P3563 time trial frames 08–11 descend from above the nose, pass to
    // one side, hold a head-on close-up, then cut to the countdown chase view.
    const descent = MathUtils.smoothstep(progress, 0, 0.62);
    const push = MathUtils.smootherstep(progress, 0.24, 0.78);
    const arc = Math.sin(Math.PI * Math.min(progress / 0.78, 1));
    const aspect = this.world.camera.aspect;
    const fov = MathUtils.lerp(43, 37.5, push);
    const framing = Math.max(1, 0.68 / aspect);
    const portraitFov = MathUtils.radToDeg(
      2 * Math.atan(Math.tan(MathUtils.degToRad(fov / 2)) * framing),
    );
    this.placeCamera(
      state,
      state.yaw + Math.PI - 0.32 * arc,
      MathUtils.lerp(6.5, 4.4, push),
      MathUtils.lerp(7.1, 1.65, descent),
      state.yaw,
      0,
      portraitFov,
      MathUtils.lerp(0.85, 0.73, descent),
      0.66 * arc * MathUtils.smoothstep(aspect, 0.6, 1.4),
    );
  }

  private updateChaseCamera(delta: number, state: VehicleState, snap = false) {
    const pose = this.chaseCamera.step(
      delta,
      state,
      this.routeGrade,
      this.world.collision ? (x, y, z) => this.world.collision!.groundHeight(x, y, z) : null,
      snap,
    );
    const camera = this.world.camera;
    camera.position.set(pose.positionX, pose.positionY, pose.positionZ);
    this.cameraTarget.set(pose.targetX, pose.targetY, pose.targetZ);
    camera.lookAt(this.cameraTarget);
    if (Math.abs(camera.fov - pose.fov) > 0.001) {
      camera.fov = pose.fov;
      camera.updateProjectionMatrix();
    }
  }

  private placeCamera(
    state: VehicleState, orbitYaw: number, distance: number, height: number,
    lookYaw: number, lookAhead: number, fov: number, lookHeight: number, leftOffset = 0,
    anchorY = state.y,
  ) {
    const [forwardX, forwardY, forwardZ] = this.routeForward;
    const grade = state.suspension?.grounded === false ? 0 :
      forwardY / Math.max(0.25, forwardX * forwardX + forwardZ * forwardZ);
    const offsetX = -Math.sin(orbitYaw) * distance;
    const offsetZ = -Math.cos(orbitYaw) * distance;
    const aheadX = Math.sin(lookYaw) * lookAhead + Math.cos(orbitYaw) * leftOffset;
    const aheadZ = Math.cos(lookYaw) * lookAhead - Math.sin(orbitYaw) * leftOffset;
    const camera = this.world.camera;
    camera.position.set(
      state.x + offsetX,
      anchorY + height + grade * (offsetX * forwardX + offsetZ * forwardZ),
      state.z + offsetZ,
    );
    const cameraFloor = this.world.collision?.groundHeight(camera.position.x, anchorY, camera.position.z);
    if (cameraFloor != null) camera.position.y = Math.max(camera.position.y, cameraFloor + 0.45);
    this.cameraTarget.set(
      state.x + aheadX,
      anchorY + lookHeight + grade * (aheadX * forwardX + aheadZ * forwardZ),
      state.z + aheadZ,
    );
    camera.lookAt(this.cameraTarget);
    if (Math.abs(camera.fov - fov) > 0.001) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
  }

  private finishRace(timeMs: number) {
    if (this.phase !== "racing" || !this.currentTrack || !this.vehicle) {
      return;
    }
    this.phase = "finished";
    this.input.releaseAll();
    this.audio.sfx("finish");
    const key = raceRecordKey(this.currentTrack.id, this.currentTuning?.channelId ?? this.selectedSpeedChannelId);
    const previous = this.records[key] ?? null;
    const previousBest = previous?.bestTime ?? null;
    const isRecord = previousBest === null || timeMs < previousBest;
    this.records[key] = {
      bestTime: isRecord ? timeMs : previousBest,
      bestLap: Math.min(
        previous?.bestLap ?? Number.POSITIVE_INFINITY,
        this.bestLap * 1000,
      ),
      runs: (previous?.runs ?? 0) + 1,
    };
    if (!Number.isFinite(this.records[key].bestLap)) {
      this.records[key].bestLap = null;
    }
    this.writeRecords(this.records);
    this.menu.refreshRecords(this.records);
    const result: RaceResult = {
      trackName: this.currentTrack.name,
      totalTime: timeMs,
      laps: this.laps.map((lap) => lap * 1000),
      bestLap: this.bestLap * 1000,
      isRecord,
      previousBest,
    };
    this.hud.setTime(timeMs, false);
    this.hud.setBoost(false);
    this.hud.showFinish();
    this.finishPlayback = { result, elapsed: 0, stage: "finish" };
    if (!this.reducedMotion.matches) this.updateFinishCamera(this.vehicle.state, 0);
  }

  private updateFinish(elapsed: number, delta: number) {
    const playback = this.finishPlayback;
    if (!playback || playback.stage === "result") {
      this.audio.update(delta, 0, false, false, false);
      return;
    }
    playback.elapsed += elapsed;
    const { vehicle, world } = this;
    const route = world.route;
    // Coast on the actual road. The results and lap gates have already been sealed.
    if (vehicle && route && !this.reducedMotion.matches) {
      const desiredYaw = Math.atan2(this.routeForward[0], this.routeForward[2]);
      const steer = MathUtils.clamp(normalizeAngle(desiredYaw - vehicle.state.yaw), -0.65, 0.65);
      const state = vehicle.step(delta, { steer });
      const sample = route.query(state.x, state.z, this.routeHint, state.y);
      this.routeHint = sample.index;
      this.routeForward = sample.forward;
      this.kartView.update(state, delta, sample, -steer, world.collision?.groundHeight.bind(world.collision));
      this.updateFinishCamera(state, playback.elapsed);
      this.audio.update(delta, groundSpeed(state), false, false, false);
    } else {
      this.audio.update(delta, 0, false, false, false);
    }
    if (playback.elapsed >= FINISH_RESULT_AT) {
      this.showFinishResult();
    } else if (playback.elapsed >= FINISH_TIMES_AT && playback.stage !== "times") {
      playback.stage = "times";
      this.hud.showFinishTimes(playback.result);
    } else if (playback.elapsed >= FINISH_GAP_AT && playback.stage === "finish") {
      playback.stage = "gap";
      this.hud.showFinishGap();
    }
  }

  private updateFinishCamera(state: VehicleState, elapsed: number) {
    const arc = MathUtils.smootherstep(elapsed, 0, FINISH_RESULT_AT);
    const fov = MathUtils.radToDeg(2 * Math.atan(
      Math.tan(MathUtils.degToRad(45 / 2)) * Math.max(1, 0.76 / this.world.camera.aspect),
    ));
    this.placeCamera(state, state.yaw + MathUtils.lerp(1.9, 3.55, arc),
      MathUtils.lerp(6.8, 7.5, arc), MathUtils.lerp(2.5, 1.85, arc), state.yaw, 0.18, fov, 0.77);
  }

  private showFinishResult() {
    const playback = this.finishPlayback;
    if (this.phase !== "finished" || !playback || playback.stage === "result") return;
    playback.stage = "result";
    this.hud.showResult(playback.result);
  }

  private pause() {
    if (this.phase !== "racing") {
      return;
    }
    this.phase = "paused";
    this.input.releaseAll();
    this.hud.showPause();
  }

  private resume() {
    if (this.phase !== "paused") {
      return;
    }
    this.phase = "racing";
    this.lastFrame = performance.now();
    this.input.releaseAll();
    this.hud.hidePause();
    (document.activeElement as HTMLElement | null)?.blur();
  }

  private restart() {
    if (!this.selectedTrackId) {
      return;
    }
    this.raceGeneration += 1;
    this.hud.hidePause();
    this.hud.hideResult();
    this.input.releaseAll();
    const track = this.currentTrack;
    if (!track) {
      return;
    }
    this.hud.show(track);
    this.kartView.resetTrail();
    this.kartView.setVisible(true);
    this.hud.setSpeed(0);
    this.hud.setBoost(false);
    this.hud.setGauge(0, 0);
    this.resetRaceState(track);
    this.audio.stopRace();
    this.audio.playRace(track.music);
  }

  private quitToMenu() {
    this.raceGeneration += 1;
    this.finishPlayback = null;
    if (this.phase === "loading" && !this.kartLoaded) {
      this.kartView.unloadKart();
    }
    this.phase = "menu";
    this.input.releaseAll();
    this.hud.hide();
    this.kartView.setVisible(false);
    this.kartView.resetTrail();
    this.audio.stopRace();
    this.audio.playMenu();
    if (this.currentTrack) {
      this.menu.show(this.currentTrack.id);
    } else {
      this.menu.show();
    }
  }

  private resetVehicle(automatic = false) {
    if (!this.vehicle || this.phase !== "racing") {
      return;
    }
    const { route, collision } = this.world;
    if (!route || !collision) {
      return;
    }
    const state = this.vehicle.state;
    let sample = route.query(state.x, state.z, this.routeHint, state.y);
    if (automatic) {
      const index = automaticRecoveryIndex(route, collision, this.lastGroundedRouteIndex);
      const point = route.points[index];
      sample = route.query(point.p[0], point.p[2], index, point.p[1]);
    }
    let resetHeight = collision.groundHeight(sample.x, sample.y, sample.z);
    if (resetHeight === null) {
      for (let offset = 0; offset < route.points.length; offset++) {
        const index = sample.index - offset;
        const point = route.pointAt(index);
        resetHeight = collision.groundHeight(point.p[0], point.p[1], point.p[2]);
        if (resetHeight !== null) {
          sample = route.query(point.p[0], point.p[2], index, resetHeight);
          break;
        }
      }
    }
    const yaw = Math.atan2(sample.forward[0], sample.forward[2]);
    const height = resetHeight ?? sample.y;
    this.vehicle.resetPose(sample.x, height, sample.z, yaw);
    this.lastRacePosition = [sample.x, height, sample.z];
    this.offCourseSeconds = 0;
    this.routeGrade = route.sampleGrade(sample);
    this.chaseCamera.reset(yaw, height, this.routeGrade.grade);
    this.previousProgress = sample.s;
    this.routeHint = sample.index;
    this.lastGroundedRouteIndex = sample.index;
    this.lapArmed =
      sample.s > route.length * 0.2 && sample.s < route.length * 0.8;
    this.kartView.resetTrail();
    this.hud.notice("重置", 900, "warn");
  }

  private onAction = (action: "pause" | "reset" | "mute" | "confirm", event: KeyboardEvent) => {
    if (action === "pause") {
      if (this.phase === "racing") this.pause();
      else if (this.phase === "paused") this.resume();
      else if (this.phase === "menu" && this.menuRoot.classList.contains("is-hidden")) {
        event.preventDefault();
        this.quitToMenu();
      }
    } else if (action === "reset") {
      this.resetVehicle();
    } else if (action === "mute") {
      this.toggleMute();
    } else if (action === "confirm") {
      if (this.phase === "menu") {
        this.menu.confirm();
      } else if (this.phase === "finished") {
        if (this.finishPlayback?.stage === "result") void this.restart();
        else this.showFinishResult();
      } else if (this.phase === "paused") {
        this.resume();
      }
    }
  };

  private unlockAudio = () => {
    void this.audio.unlock().then(() => {
      if (this.phase === "menu") this.audio.playMenu();
    });
  };

  private toggleMute() {
    const muted = this.audio.toggleMute();
    this.menu.setMuted(muted);
    this.hud.setMuted(muted);
    return muted;
  }

  private async toggleFullscreen() {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await document.documentElement.requestFullscreen();
      }
    } catch {
      // Fullscreen is optional on browsers that do not expose it.
    }
  }

  private readRecords(): StoredRecords {
    try {
      const raw = localStorage.getItem(RECORD_KEY);
      return raw ? (JSON.parse(raw) as StoredRecords) : {};
    } catch {
      return {};
    }
  }

  private writeRecords(records: StoredRecords) {
    try {
      localStorage.setItem(RECORD_KEY, JSON.stringify(records));
    } catch {
      // Private browsing can reject storage; records simply remain in memory.
    }
  }

  private selectKart(kartId: string) {
    if (!this.karts.some((entry) => entry.id === kartId)) {
      throw new Error(`车辆 ${kartId} 不在已导出车辆列表中`);
    }
    this.selectedKartId = kartId;
    this.menu.setSelectedKart(kartId);
  }

  private startFromRoom(trackId: string, channel: SpeedChannelId) {
    this.selectedSpeedChannelId = channel;
    void this.startRace(trackId);
  }

  private setSpeedChannel(channelId: string) {
    if (!isSpeedChannelId(channelId)) {
      throw new Error(`未知频道 ${channelId}，可选频道: ${SPEED_CHANNEL_IDS.join(", ")}`);
    }
    this.selectedSpeedChannelId = channelId;
  }

  private exposeDebugApi() {
    const api = {
      snapshot: (): DebugSnapshot => {
        const state = this.vehicle?.state;
        return {
          phase: this.phase,
          track: this.currentTrack?.id ?? null,
          kart: this.currentKart?.id ?? null,
          kartModelUrl: this.currentKart?.modelUrl ?? null,
          selectedCharacterId: this.selectedCharacterId,
          characterId: this.kartView.rigInfo?.characterId ?? null,
          characterModelUrl: this.kartView.rigInfo?.characterModelUrl ?? null,
          speedChannel: this.currentTuning?.channelId ?? this.selectedSpeedChannelId,
          tuningSource: this.currentTuning?.source ?? null,
          tuning: this.vehicle ? { ...this.vehicle.tuning } : null,
          transformState: this.kartView.animator?.state ?? "idle",
          time: this.finishPlayback ? this.finishPlayback.result.totalTime / 1000 : state?.time ?? 0,
          lap: this.currentLap,
          speedKmh: state ? groundSpeed(state) * 3.6 : 0,
          gauge: state?.gauge ?? 0,
          n2oCharges: state?.n2oCharges ?? 0,
          drifting: state?.drifting ?? false,
          boosting: state?.boosting ?? false,
          boostKind: state?.boostKind ?? "none",
          miniBoostCount: state?.miniBoostCount ?? 0,
          nitroCount: state?.nitroCount ?? 0,
          x: state?.x ?? 0,
          y: state?.y ?? 0,
          z: state?.z ?? 0,
          yaw: state?.yaw ?? 0,
          lateralSpeed: state?.lateralSpeed ?? 0,
          lapProgress: state?.lapProgress ?? 0,
          driftPhase: state?.driftPhase ?? "none",
          suspension: state?.suspension ?? null,
        };
      },
      startTrack: (id: string, kartId?: string, channelId?: string, characterId?: string) => {
        if (kartId) this.selectKart(kartId);
        if (channelId) this.setSpeedChannel(channelId);
        if (characterId) this.selectCharacter(characterId);
        return this.startRace(id);
      },
      selectKart: (id: string) => this.selectKart(id),
      selectCharacter: (id: string) => this.selectCharacter(id),
      setSpeedChannel: (channelId: string) => this.setSpeedChannel(channelId),
      speedChannels: () => [...SPEED_CHANNEL_IDS],
      quit: () => this.quitToMenu(),
      tracks: () => this.tracks.map((track) => track.id),
      karts: () => this.karts.map((kart) => kart.id),
      characters: () => getSelectableCharacters(this.characterCatalog).map((entry) => entry.id),
      characterCatalog: () => getSelectableCharacters(this.characterCatalog).map((entry) => ({ ...entry })),
      selectedCharacter: () => this.getSelectedCharacterId(),
    };
    (window as Window & { kartGame?: typeof api }).kartGame = api;
    (window as Window & { __kartDebug?: unknown }).__kartDebug = {
      world: this.world,
      kartView: this.kartView,
      camera: this.world.camera,
      game: this,
    };
  }
}
