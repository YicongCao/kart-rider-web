import { MathUtils, Vector3 } from "three";

/**
 * Runtime experiment switch (off by default): `?gf3044WasmKernel=1` enables
 * the GF3044 0xA39040 WASM force kernel for A/B runs and smoke tests. The
 * default tuning path is untouched when the parameter is absent.
 */
const GF3044_WASM_KERNEL_QUERY =
  typeof window !== "undefined" &&
  new URLSearchParams(window.location.search).get("gf3044WasmKernel") === "1";
/** P2 switch: A387C0 longitudinal drivetrain kernel only (A/B isolation). */
const GF3044_WASM_DRIVETRAIN_QUERY =
  typeof window !== "undefined" &&
  new URLSearchParams(window.location.search).get("gf3044WasmDrivetrain") ===
    "1";

import type {
  CharacterCatalog,
  CharacterCatalogEntry,
  KartCatalogEntry,
  KartTransformState,
  RacePhase,
  TrackInfo,
  Vec3,
} from "../types";
import { AudioManager } from "./audio";
import {
  getSelectableCharacters,
  isSelectableCharacter,
  loadCharacterCatalog,
  readPersistedCharacterId,
} from "./character-catalog";
import { loadCharacterModel } from "./character-model";
import { ChaseCamera, type RouteGradeSample } from "./chase-camera";
import { InputController, type GameAction } from "./input";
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
  resolveKartTuning,
  SPEED_CHANNEL_IDS,
  type ResolvedKartTuning,
  type SpeedChannelId,
} from "./kart-tuning";
import {
  FINISH_STOP_SPEED,
  FIXED_STEP_SECONDS,
  KartVehicle,
  type VehicleState,
  type VehicleTuning,
} from "./vehicle";
import { automaticRecoveryIndex, courseRecoveryDelay } from "./course-recovery";
import {
  practiceLapRule,
  practiceRecordKey,
  readPracticeRecords,
  roomPracticeRecords,
  writePracticeRecords,
  type PracticeRecords,
} from "./practice-records";
import { surfaceAllowsSkidMarks, trackSurface } from "./track-surface";
import { skidMarkEmissionWanted, type SkidMarkInspect } from "./skid-marks";
import {
  GHOST_DEFAULT_OPACITY,
  GHOST_SAMPLE_INTERVAL_MS,
  GhostPlayback,
  GhostRecorder,
  GhostStore,
  continuousCourseDelta,
  type GhostRun,
} from "./time-trial-ghost";
import { Menu } from "../ui/menu";
import { GRID_SIGNALS, Hud, type RaceResult } from "../ui/hud";
import type { HudEra } from "../ui/hud-era";

const GRID_INTRO_SECONDS = 3.6;
const START_SIGNAL_SECONDS = 1.3;
const FINISH_CALLOUT_END = 1.2;
const FINISH_STATS_AT = 2.8;
const FINISH_ROOM_AT = 8.15;

interface FinishPlayback {
  elapsed: number;
  stage: "callout" | "camera" | "stats";
  result: RaceResult;
  parked: boolean;
}

interface RaceSelection {
  trackId: string;
  kartId: string;
  characterId: string;
  channel: SpeedChannelId;
  hudEra: HudEra;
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
  totalLaps: number;
  nativeLaps: number | null;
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
  courseDistance: number;
  driftPhase: VehicleState["driftPhase"];
  suspension: VehicleState["suspension"];
  finishParked: boolean;
  headlampsLit: boolean;
  skidMarks: SkidMarkInspect | null;
  standingPosition: number;
  standingTotal: number;
  ghostAvailable: boolean;
  ghostTrackId: string | null;
  ghostKartId: string | null;
  ghostCharacterId: string | null;
  ghostTotalMs: number | null;
  ghostSampleCount: number;
  ghostLoadedKartId: string | null;
  ghostPlaybackMs: number | null;
  ghostVisible: boolean;
  ghostFinished: boolean;
  ghostFallback: boolean;
  ghostPersisted: boolean | null;
  ghostWarning: string | null;
}

function normalizeAngle(value: number) {
  let angle = value % (Math.PI * 2);
  if (angle > Math.PI) angle -= Math.PI * 2;
  if (angle < -Math.PI) angle += Math.PI * 2;
  return angle;
}

function groundSpeed(state: VehicleState) {
  return Math.hypot(state.speed, state.lateralSpeed);
}

function emptyGhostState(): VehicleState {
  return {
    x: 0,
    y: 0,
    z: 0,
    suspension: null,
    yaw: 0,
    speed: 0,
    lateralSpeed: 0,
    planarSpeed: 0,
    worldSpeed: 0,
    roll: 0,
    yawRate: 0,
    rollRate: 0,
    gauge: 0,
    n2oCharges: 0,
    boosting: false,
    boostKind: "none",
    lastBoostKind: "none",
    drifting: false,
    driftPhase: "none",
    boostCount: 0,
    miniBoostCount: 0,
    nitroCount: 0,
    collisionCount: 0,
    impactSpeed: 0,
    progress: 0,
    lapProgress: 0,
    lap: 0,
    lateralOffset: 0,
    boostRemaining: 0,
    boostElapsed: 0,
    time: 0,
  };
}

export class Game {
  private canvas: HTMLCanvasElement;
  private menuRoot: HTMLElement;
  private gameUiRoot: HTMLElement;
  private tracks: TrackInfo[] = [];
  private karts: KartCatalogEntry[] = [];
  private characters: CharacterCatalog["characters"] = [];
  private records: PracticeRecords = {};
  private roomRecordsChanged = false;
  private menu: Menu;
  private hud: Hud;
  private audio = new AudioManager();
  private input: InputController;
  private world: RaceWorld;
  private kartView: KartView;
  private ghostView: KartView;
  private ghosts = new GhostStore();
  private ghostRun: GhostRun | null = null;
  private ghostPlayback: GhostPlayback | null = null;
  private ghostRecorder: GhostRecorder | null = null;
  private ghostRouteHint = 0;
  private ghostLastRenderSeconds = -1;
  private ghostVisible = false;
  private ghostFinished = false;
  private ghostFallback = false;
  private ghostWarning: string | null = null;
  private ghostPersisted: boolean | null = null;
  private readonly ghostState = emptyGhostState();
  private lapCrossingTimesMs: number[] = [];
  private standingPosition = 1;
  private standingTotal = 1;
  private vehicle: KartVehicle | null = null;
  private phase: RacePhase = "menu";
  private selectedTrackId = "";
  private selectedKartId = "";
  private selectedCharacterId = "";
  private selectedSpeedChannelId: SpeedChannelId = DEFAULT_SPEED_CHANNEL_ID;
  private selectedHudEra: HudEra = "early";
  private currentTrack: TrackInfo | null = null;
  private currentKart: KartCatalogEntry | null = null;
  private currentTuning: ResolvedKartTuning | null = null;
  private routeForward: [number, number, number] = [0, 0, 1];
  private routeGrade: RouteGradeSample = { grade: 0, forwardX: 0, forwardZ: 1 };
  private lastFrame = 0;
  private animationFrame = 0;
  private raceGeneration = 0;
  private worldLoad: Promise<void> | null = null;
  private loadedTrackId: string | null = null;
  private pendingStart: RaceSelection | null = null;
  private failedStart: RaceSelection | null = null;
  private launchFocus: HTMLElement | null = null;
  private lapRule = practiceLapRule("");
  private lapStartTime = 0;
  private currentLap = 0;
  private courseDistance = 0;
  private previousProgress = 0;
  private routeHint = -1;
  private lastRacePosition: Vec3 = [0, 0, 0];
  private offCourseSeconds = 0;
  private lastGroundedRouteIndex = 0;
  private readonly rearTreads = [new Vector3(), new Vector3(), new Vector3(), new Vector3()];
  private lapArmed = false;
  private bestLap = Number.POSITIVE_INFINITY;
  private wrongWay = false;
  private previousBoostCount = 0;
  private previousNitroEarned = 0;
  private previousCollisionCount = 0;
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
    this.ghostView = new KartView(this.world.scene);
    this.ghostView.setGhostMode(true, { opacity: GHOST_DEFAULT_OPACITY });
    this.input = new InputController(this.onAction);
    this.hud = new Hud(gameUiRoot, {
      onPause: () => this.pause(),
      onResume: () => this.resume(),
      onRestart: () => void this.restart(),
      onQuit: () => this.quitToMenu(),
      onRetry: () => {
        if (this.failedStart) void this.startRace(this.failedStart);
      },
      onCancelLoad: () => this.cancelLaunch(),
      onToggleMute: () => this.toggleMute(),
      onFullscreen: () => void this.toggleFullscreen(),
    });
    window.addEventListener("keydown", this.onTransitionKey, true);
    menuRoot.addEventListener("click", this.onRoomInteract, true);
    menuRoot.addEventListener("change", this.clearLoadError, true);
    this.menu = this.createMenu();
    window.addEventListener("pointerdown", this.unlockAudio);
    document.addEventListener("visibilitychange", () => {
      this.lastFrame = performance.now();
      if (document.hidden && this.phase === "racing") {
        this.pause();
      }
    });
    this.animationFrame = requestAnimationFrame(this.frame);
  }

  async init(characterCatalog: CharacterCatalog | Promise<CharacterCatalog> = loadCharacterCatalog()) {
    this.records = readPracticeRecords();
    this.ghosts = new GhostStore();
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
    this.characters = getSelectableCharacters(characters);
    this.selectedCharacterId = readPersistedCharacterId(this.characters, undefined, characters.defaultCharacterId);
    if (!this.selectedCharacterId) {
      throw new Error("没有可用的人物");
    }
    this.menu = this.createMenu();
    this.menu.setCharacters(this.characters);
    this.menu.setSelectedCharacter(this.selectedCharacterId, { persist: false });
    this.menu.mount();
    this.menu.setMuted(this.audio.isMuted());
    this.menu.show(this.selectedTrackId || this.tracks[0]?.id);
    this.selectedTrackId = this.menu.getSelectedId();
    this.selectedKartId = this.menu.getSelectedKartId();
    this.hud.hide();
    this.exposeDebugApi();
  }

  private createMenu() {
    return new Menu(this.menuRoot, this.tracks, this.karts, roomPracticeRecords(this.tracks, this.records), {
      onSelect: (trackId) => {
        this.selectedTrackId = trackId;
        void this.audio.unlock().then(() => this.audio.playMenu());
      },
      onSelectKart: (kartId) => {
        this.selectedKartId = kartId;
        void this.audio.unlock().then(() => this.audio.playMenu());
      },
      onSelectCharacter: (characterId) => {
        this.selectedCharacterId = characterId;
        void this.audio.unlock().then(() => this.audio.playMenu());
      },
      loadCharacterPreview: (id) => loadCharacterModel(this.requireCharacter(id)),
      onStart: (trackId, channel, hudEra) => this.startFromRoom(trackId, channel, hudEra),
      hasGhost: (trackId) => this.availableGhost(trackId) !== null,
      onToggleMute: () => this.toggleMute(),
      onFullscreen: () => void this.toggleFullscreen(),
    });
  }

  getSelectedCharacterId() {
    return this.selectedCharacterId;
  }

  selectCharacter(id: string) {
    const character = this.requireCharacter(id);
    this.selectedCharacterId = character.id;
    this.menu.setSelectedCharacter(character.id);
  }

  private requireCharacter(id: string) {
    const entry = this.characters.find((character) => character.id === id);
    if (!isSelectableCharacter(entry)) throw new Error(`人物 ${id} 不可用`);
    return entry;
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

  private async startRace(selection: RaceSelection) {
    const { trackId, kartId, characterId, channel, hudEra } = selection;
    const track = this.tracks.find((candidate) => candidate.id === trackId);
    if (!track) return;
    const kart = this.karts.find((candidate) => candidate.id === kartId);
    const generation = ++this.raceGeneration;
    if (this.menuRoot.contains(document.activeElement)) {
      this.launchFocus = document.activeElement as HTMLElement;
    }
    this.failedStart = null;
    this.pendingStart = selection;
    this.selectedTrackId = trackId;
    this.selectedHudEra = hudEra;
    this.phase = "loading";
    this.finishPlayback = null;
    this.input.releaseAll();
    if (!this.hud.touchRoot) {
      this.hud.mount();
      this.input.bindTouch(this.hud.touchRoot ?? this.gameUiRoot);
    }
    this.hud.hide();

    try {
      if (!isSelectableKart(kart)) {
        throw new Error(`所选车辆不可用 (${kartId || "unknown"})`);
      }
      const character = this.requireCharacter(characterId);
      void this.audio.unlock();
      this.audio.stopRace();
      this.audio.sfx("click");

      const hasTrack = this.hasLoadedTrack(track);
      const hasKart = this.kartView.isLoadedFor(kart.id, character.id);
      if (!hasTrack || !hasKart) {
        this.menuRoot.inert = true;
        this.hud.showLoading();
        let worldProgress = hasTrack ? 1 : 0;
        let kartProgress = hasKart ? 1 : 0;
        const report = () => {
          if (generation === this.raceGeneration && this.phase === "loading") {
            this.hud.setLoadingProgress(worldProgress * 0.82 + kartProgress * 0.18);
          }
        };
        report();
        const results = await Promise.allSettled([
          this.loadWorld(track, generation, (progress) => {
            worldProgress = progress;
            report();
          }),
          hasKart ? undefined : this.kartView.load(kart, (progress) => {
            kartProgress = Math.max(kartProgress, progress);
            report();
          }, character).then(() => {
            kartProgress = 1;
            report();
          }),
        ]);
        if (generation !== this.raceGeneration) return;
        for (const result of results) {
          if (result.status === "rejected") throw result.reason;
        }
      }
      if (generation !== this.raceGeneration) return;
      if (!this.hasLoadedTrack(track) || !this.kartView.isLoadedFor(kart.id, character.id)) {
        throw new Error("赛道或车辆加载失败");
      }

      this.currentTrack = track;
      this.currentKart = kart;
      await this.hud.prepareEra(hudEra);
      await this.prepareGhost(track, kart, this.requireCharacter(characterId), generation);
      if (generation !== this.raceGeneration) return;
      this.resetRaceState(track, channel);
      this.world.update(0);
      this.world.render();
      this.menu.hide();
      this.endLaunch();
      this.audio.playRace(track.music);
    } catch (error) {
      if (generation !== this.raceGeneration) return;
      this.raceGeneration += 1;
      this.endLaunch();
      this.phase = "menu";
      this.failedStart = selection;
      if (this.menuRoot.classList.contains("is-hidden")) this.menu.show(trackId);
      this.hud.hide();
      this.hud.showLoadError(
        error instanceof Error && error.message ? error.message : "赛道或车辆加载失败",
      );
      this.audio.stopRace();
      this.audio.playMenu();
      this.ghostRecorder = null;
      this.ghostPlayback = null;
      this.ghostRun = null;
      this.setGhostVisible(false);
      this.ghostView.unloadKart();
    }
  }

  private raceSelection(trackId: string): RaceSelection {
    return {
      trackId,
      kartId: this.selectedKartId || this.menu.getSelectedKartId(),
      characterId: this.selectedCharacterId || this.menu.getSelectedCharacterId(),
      channel: this.selectedSpeedChannelId,
      hudEra: this.selectedHudEra,
    };
  }

  private hasLoadedTrack(track: TrackInfo) {
    return this.loadedTrackId === track.id && this.world.track?.id === track.id &&
      this.world.route !== null && this.world.collision !== null;
  }

  private availableGhost(trackId: string): GhostRun | null {
    const run = this.ghosts.get(trackId);
    if (!run) return null;
    // Lap counts are part of the track's native rule. Do not replay a trace
    // whose gate count no longer matches the exported course.
    return run.laps === practiceLapRule(trackId).laps ? run : null;
  }

  private async prepareGhost(
    track: TrackInfo,
    playerKart: KartCatalogEntry,
    playerCharacter: CharacterCatalogEntry,
    generation: number,
  ) {
    const run = this.availableGhost(track.id);
    this.ghostFallback = false;
    this.ghostWarning = null;
    this.ghostPersisted = null;
    if (!run) {
      this.ghostRun = null;
      this.ghostPlayback = null;
      this.setGhostVisible(false);
      this.ghostView.unloadKart();
      return;
    }

    this.ghostRun = run;
    this.ghostPersisted = this.ghosts.hasPersisted(track.id);
    try {
      this.ghostPlayback = new GhostPlayback(run);
    } catch (error) {
      this.ghostRun = null;
      this.ghostPlayback = null;
      this.ghostPersisted = null;
      this.ghostWarning = error instanceof Error ? error.message : String(error);
      this.setGhostVisible(false);
      this.ghostView.unloadKart();
      return;
    }
    if (generation !== this.raceGeneration) return;

    let ghostKart = this.karts.find((kart) => kart.id === run.kartId) ?? playerKart;
    let ghostCharacter = this.characters.find((character) => character.id === run.characterId) ??
      playerCharacter;
    if (ghostKart.id !== run.kartId) this.ghostFallback = true;
    if (ghostCharacter.id !== run.characterId) this.ghostFallback = true;

    let ghostModelLoaded = false;
    try {
      await this.ghostView.load(ghostKart, undefined, ghostCharacter);
      ghostModelLoaded = true;
    } catch (error) {
      this.ghostWarning = error instanceof Error ? error.message : String(error);
      if (ghostKart.id !== playerKart.id || ghostCharacter.id !== playerCharacter.id) {
        try {
          await this.ghostView.load(playerKart, undefined, playerCharacter);
          this.ghostFallback = true;
          ghostModelLoaded = true;
        } catch (fallbackError) {
          this.ghostWarning =
            `${this.ghostWarning}; fallback: ${fallbackError instanceof Error ? fallbackError.message : String(fallbackError)}`;
        }
      }
    }
    if (generation !== this.raceGeneration) return;
    if (!ghostModelLoaded) {
      // Do not keep an invisible entrant in the ranking.
      this.ghostRun = null;
      this.ghostPlayback = null;
      this.ghostPersisted = null;
      this.setGhostVisible(false);
      this.ghostView.unloadKart();
      return;
    }
    this.setGhostVisible(false);
  }

  private setGhostVisible(visible: boolean) {
    this.ghostVisible = visible;
    this.ghostView.setVisible(visible);
  }

  private async loadWorld(track: TrackInfo, generation: number, report: (progress: number) => void) {
    // RaceWorld publishes into a single scene. Let its prior writer settle before
    // touching that scene, and skip any queued launch that has been superseded.
    while (this.worldLoad) {
      await this.worldLoad.catch(() => {});
      if (generation !== this.raceGeneration) return;
    }
    if (this.hasLoadedTrack(track)) {
      report(1);
      return;
    }
    this.loadedTrackId = null;
    const load = this.world.load(track, report);
    this.worldLoad = load;
    try {
      await load;
      this.loadedTrackId = track.id;
    } finally {
      this.worldLoad = null;
    }
  }

  private endLaunch() {
    this.pendingStart = null;
    this.menuRoot.inert = false;
    this.hud.hideLoading();
  }

  private clearLoadError = () => {
    if (!this.failedStart) return;
    this.failedStart = null;
    this.hud.hideLoading();
  };

  private onRoomInteract = (event: MouseEvent) => {
    if (event.target instanceof Element && event.target.closest("button, a[href]")) {
      this.clearLoadError();
    }
  };

  private onTransitionKey = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing) return;
    if (event.key === "F5" && (this.phase !== "menu" ||
        (event.repeat && this.menuRoot.querySelector('[data-menu-action="start"]')))) {
      event.preventDefault();
    }
    if (event.key !== "Escape") return;
    if (this.pendingStart || this.failedStart) {
      event.preventDefault();
      if (!event.repeat) this.cancelLaunch();
    } else if (this.phase === "racing" || this.phase === "paused") {
      // Suppress the native cancel event on the dialog opened by this same key.
      event.preventDefault();
      if (event.repeat) return;
      if (this.phase === "paused") this.resume();
      else this.pause();
    }
  };

  private cancelLaunch() {
    if (!this.pendingStart && !this.failedStart) return;
    this.raceGeneration += 1;
    this.releasePendingEquipment();
    this.phase = "menu";
    this.clearLoadError();
    this.endLaunch();
    if (this.menuRoot.classList.contains("is-hidden")) this.menu.show(this.selectedTrackId);
    this.audio.playMenu();
    this.focusRoomStart();
  }

  private releasePendingEquipment() {
    const pending = this.pendingStart;
    if (pending && !this.kartView.isLoadedFor(pending.kartId, pending.characterId)) {
      this.kartView.unloadKart();
    }
    if (pending) {
      this.ghostRun = null;
      this.ghostPlayback = null;
      this.setGhostVisible(false);
      this.ghostView.unloadKart();
    }
  }

  private focusRoomStart() {
    const prior = this.launchFocus;
    this.launchFocus = null;
    const target = prior?.isConnected ? prior : this.menuRoot.querySelector<HTMLElement>('[data-menu-action="start"]');
    target?.focus({ preventScroll: true });
  }

  private resetRaceState(track: TrackInfo, channel: SpeedChannelId) {
    const { route, collision } = this.world;
    if (!route || !collision) {
      return;
    }
    this.world.skidMarks?.clear();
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
      channel,
      this.currentKart?.id ?? null,
      this.kartView.meta,
    );
    this.vehicle = new KartVehicle({
      position: { x: start.p[0], y: startHeight, z: start.p[2] },
      yaw,
      speed: 0,
      tuning: GF3044_WASM_KERNEL_QUERY
        ? { ...this.currentTuning.tuning, gf3044WasmKernel: true }
        : GF3044_WASM_DRIVETRAIN_QUERY
          ? { ...this.currentTuning.tuning, gf3044WasmDrivetrain: true }
        : this.currentTuning.tuning,
      startAtSeconds: 0,
      route: localSampler,
      sweepGround: collision.sweepGround.bind(collision),
      wallContactAt: collision.queryWall.bind(collision),
      groundHeightAt: (x, z, _progress, height, ceiling) => collision.groundHeight(x, height, z, ceiling),
      surfaceAt,
    });
    this.finishPlayback = null;
    this.lapRule = practiceLapRule(track.id);
    this.lapCrossingTimesMs = [];
    this.ghostRecorder = new GhostRecorder({
      trackId: track.id,
      kartId: this.currentKart?.id ?? this.selectedKartId,
      characterId: this.kartView.rigInfo?.characterId ?? this.selectedCharacterId,
      channel,
      laps: this.lapRule.laps,
    }, GHOST_SAMPLE_INTERVAL_MS);
    this.ghostRecorder.sample(0, start.p[0], startHeight, start.p[2], yaw, 0, true);
    try {
      this.ghostPlayback = this.ghostRun ? new GhostPlayback(this.ghostRun) : null;
    } catch {
      this.ghostPlayback = null;
      this.ghostRun = null;
    }
    this.ghostRouteHint = 0;
    this.ghostLastRenderSeconds = -1;
    this.ghostFinished = false;
    this.setGhostVisible(false);
    this.ghostView.resetTrail();
    this.lapStartTime = 0;
    this.currentLap = 0;
    this.courseDistance = 0;
    this.bestLap = Number.POSITIVE_INFINITY;
    this.previousBoostCount = 0;
    this.previousNitroEarned = 0;
    this.previousCollisionCount = 0;
    this.routeForward = [start.f[0], start.f[1], start.f[2]];
    this.wrongWay = false;
    this.hud.show(track, {
      kartId: this.currentKart?.id ?? null,
      nitroCapacity: this.currentTuning.tuning.n2oCapacity,
      targetLaps: this.lapRule.laps,
      tachometerName: this.kartView.meta?.parameters?.TachometerName,
      speedChannel: this.selectedSpeedChannelId,
      hudEra: this.selectedHudEra,
    });
    this.hud.setMuted(this.audio.isMuted());
    this.standingPosition = 1;
    this.standingTotal = this.ghostPlayback ? 2 : 1;
    this.hud.setStandings(this.standingPosition, this.standingTotal);
    this.kartView.resetTrail();
    this.kartView.setVisible(true);
    const sample = route.query(start.p[0], start.p[2]);
    this.previousProgress = 0;
    this.routeHint = 0;
    this.lastGroundedRouteIndex = 0;
    this.lastRacePosition = [start.p[0], startHeight, start.p[2]];
    this.offCourseSeconds = 0;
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
    const { steer, throttle } = this.input.snapshot();
    this.kartView.updateGrid(this.vehicle.state, delta, steer, throttle);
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
    this.hud.setMapEnabled(true);
    this.hud.setLap(1, this.lapRule.laps);
    this.vehicle.setStartAt(0);
    this.vehicle.primeThrottleHeld(this.input.snapshot().throttle);
    this.hud.showCountdown("开始");
    this.audio.sfx("countGo");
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
      this.ghostRecorder?.cut();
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
    const { steer, throttle } = this.input.snapshot();
    this.kartView.update(
      state,
      delta,
      sample,
      steer,
      this.world.collision?.groundHeight.bind(this.world.collision),
      false,
      throttle,
    );
    this.updateGhost(state.time);
    this.updateSkidMarks(state, delta);
    this.updateChaseCamera(delta, state);
    if (this.countdownBeat && state.time >= START_SIGNAL_SECONDS) {
      this.hud.hideCountdown();
      this.hud.setGridPreview(false);
      this.countdownBeat = 0;
    }

    const timeMs = state.time * 1000;
    this.hud.setTime(timeMs, this.phase === "racing");
    this.hud.setSpeed(state.worldSpeed * 3.6);
    this.hud.setGauge(state.gauge, state.n2oCharges);
    this.hud.setDrift(state.drifting, state.gauge);
    this.hud.setBoost(state.boostKind === "start" || state.boostKind === "nitro", state.boostKind === "nitro");

    this.updateMinimap(state);

    const forwardDot =
      Math.sin(state.yaw) * this.routeForward[0] + Math.cos(state.yaw) * this.routeForward[2];
    const isWrong = forwardDot < -0.35 && Math.abs(state.speed) > 3;
    if (isWrong !== this.wrongWay) {
      this.wrongWay = isWrong;
      this.hud.setWrongWay(isWrong);
      if (isWrong) this.audio.sfx("wrongWay");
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
    const halfLap = route.length * 0.5;
    // Continuous race distance: crossing the start line backwards subtracts
    // only the small signed distance, while a gate-approved forward wrap adds
    // the small forward remainder. Lap count still comes exclusively from the
    // `lapArmed` gate below, so reversing over the line never grants a lap.
    this.courseDistance += continuousCourseDelta(
      this.previousProgress,
      sample.s,
      route.length,
    );
    // A backward pass through the start line invalidates the armed lap.
    if (progressDelta > halfLap) this.lapArmed = false;
    if (
      !this.lapArmed &&
      progressDelta > 0 && progressDelta <= halfLap &&
      sample.s > route.length * 0.2 &&
      sample.s < route.length * 0.8
    ) {
      this.lapArmed = true;
    }
    const wrappedForward =
      this.lapArmed &&
      progressDelta < -halfLap &&
      this.previousProgress > route.length * 0.7 &&
      sample.s < route.length * 0.3;
    this.previousProgress = sample.s;

    if (wrappedForward) {
      this.lapArmed = false;
      this.currentLap += 1;
      this.lapCrossingTimesMs.push(timeMs);
      const lapTime = state.time - this.lapStartTime;
      this.bestLap = Math.min(this.bestLap, lapTime);
      this.hud.setBestLap(this.bestLap * 1000);
      this.lapStartTime = state.time;
      this.recordGhostSample(state, true);
      this.updateStanding(timeMs, this.courseDistance);
      if (this.currentLap >= this.lapRule.laps) {
        this.finishRace(timeMs);
        return;
      }
      this.hud.setLap(this.currentLap + 1, this.lapRule.laps);
      this.hud.noticeLap(
        this.currentLap,
        lapTime * 1000,
        lapTime <= this.bestLap,
      );
      if (this.currentLap === this.lapRule.laps - 1) {
        this.hud.showFinalLap();
        this.audio.sfx("finalLap");
      }
    }
    this.recordGhostSample(state);
    this.updateStanding(timeMs, this.courseDistance);
  }

  /**
   * Render the stored trace on the shared race clock. The ghost has its own
   * synthetic VehicleState and never enters the collision, audio, or input
   * paths.
   */
  private updateGhost(timeSeconds: number) {
    const playback = this.ghostPlayback;
    const run = this.ghostRun;
    const route = this.world.route;
    if (!playback || !run || !route) {
      this.ghostFinished = false;
      this.setGhostVisible(false);
      return;
    }

    const timeMs = Math.max(0, timeSeconds * 1000);
    this.ghostFinished = timeMs >= run.totalMs;
    if (this.ghostFinished && timeMs > run.totalMs + 1_500) {
      this.setGhostVisible(false);
      return;
    }

    const pose = playback.sampleAt(timeMs);
    const sample = route.query(pose.x, pose.z, this.ghostRouteHint, pose.y);
    this.ghostRouteHint = sample.index;
    const state = this.ghostState;
    state.x = pose.x;
    state.y = pose.y;
    state.z = pose.z;
    state.yaw = pose.yaw;
    state.speed = pose.speed;
    state.lateralSpeed = 0;
    state.planarSpeed = Math.abs(pose.speed);
    state.worldSpeed = Math.abs(pose.speed);
    state.progress = sample.s;
    state.lapProgress = sample.s / route.length;
    state.lateralOffset = sample.lateral;
    state.time = timeSeconds;
    state.suspension = null;

    const dt = this.ghostLastRenderSeconds < 0
      ? 0.016
      : Math.max(0.001, Math.min(0.1, timeSeconds - this.ghostLastRenderSeconds));
    const snap = this.ghostLastRenderSeconds < 0 || timeSeconds < this.ghostLastRenderSeconds;
    this.ghostLastRenderSeconds = timeSeconds;
    this.setGhostVisible(true);
    this.ghostView.update(state, dt, sample, 0, undefined, snap);
  }

  private recordGhostSample(state: VehicleState, force = false) {
    this.ghostRecorder?.sample(
      state.time * 1000,
      state.x,
      state.y,
      state.z,
      state.yaw,
      this.courseDistance,
      force,
    );
  }

  private updateStanding(timeMs: number, playerDistance: number) {
    const total = this.ghostPlayback ? 2 : 1;
    let position = 1;
    if (this.ghostPlayback) {
      const ghostDistance = this.ghostPlayback.distanceAt(timeMs);
      position = playerDistance + 0.001 >= ghostDistance ? 1 : 2;
    }
    this.standingPosition = position;
    this.standingTotal = total;
    this.hud.setStandings(position, total);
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

  private updateSkidMarks(state: VehicleState, delta: number) {
    const skidMarks = this.world.skidMarks;
    if (!skidMarks) {
      return;
    }
    const track = this.currentTrack;
    const emissionWanted = track
      ? skidMarkEmissionWanted({
          drifting: state.drifting,
          grounded: state.suspension?.grounded !== false,
          planarSpeed: state.planarSpeed,
          lateralSpeed: state.lateralSpeed,
          forwardSpeed: state.speed,
          allowOnSurface: surfaceAllowsSkidMarks(track.id),
        })
      : false;
    let treads: Vector3[] | null = null;
    if (emissionWanted && this.world.collision) {
      treads = this.kartView.rearTreadWorldPositions(
        this.rearTreads,
        state,
        this.world.collision.groundHeight.bind(this.world.collision),
      )
        ? this.rearTreads
        : null;
    }
    skidMarks.tick(delta, emissionWanted, treads);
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
    if (Math.abs(pose.roll) > 1e-5) {
      camera.rotateZ(pose.roll);
    }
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
    if (this.phase !== "racing" || !this.currentTrack || !this.currentKart || !this.vehicle) {
      return;
    }
    this.phase = "finished";
    this.input.releaseAll();
    this.kartView.setHeadlamps(false);
    this.audio.sfx("finish");
    const channel = this.currentTuning?.channelId ?? this.selectedSpeedChannelId;
    const key = practiceRecordKey(this.currentTrack.id, channel, this.lapRule.laps);
    const previous = this.records[key];
    const previousBest = previous?.bestTime ?? Infinity;
    const isRecord = timeMs < previousBest;
    const bestTime = isRecord ? timeMs : previousBest;
    const { collisionCount, nitroCount } = this.vehicle.state;
    const result: RaceResult = {
      totalTime: timeMs,
      bestTime,
      isRecord,
      collisionCount,
      nitroCount,
    };
    this.records[key] = {
      bestTime,
      bestLap: Math.min(previous?.bestLap ?? Infinity, this.bestLap * 1000),
      runs: (previous?.runs ?? 0) + 1,
      bestRun: isRecord
        ? { laps: this.lapRule.laps, kartId: this.currentKart.id, collisionCount, nitroCount }
        : previous?.bestRun,
    };
    writePracticeRecords(this.records);
    this.roomRecordsChanged = true;

    const racerTotal = this.ghostRun ? 2 : 1;
    const finalPosition = this.ghostRun && this.ghostRun.totalMs < timeMs ? 2 : 1;
    this.standingPosition = finalPosition;
    this.standingTotal = racerTotal;
    this.hud.setStandings(finalPosition, racerTotal);
    this.saveGhost(timeMs, this.vehicle.state);
    this.setGhostVisible(false);

    this.vehicle.beginFinishCoast();
    const initialState = this.vehicle.state;
    const parked =
      (initialState.suspension?.grounded ?? true) &&
      groundSpeed(initialState) <= FINISH_STOP_SPEED;
    if (parked) {
      this.vehicle.stepFinishCoast(0, 0);
    }

    this.hud.setTime(timeMs, false);
    this.hud.setBoost(false);
    this.hud.showFinish();
    this.finishPlayback = { result, elapsed: 0, stage: "callout", parked };
    if (!this.reducedMotion.matches) this.updateFinishCamera(this.vehicle.state, 0);
  }

  private saveGhost(timeMs: number, state: VehicleState) {
    const recorder = this.ghostRecorder;
    this.ghostRecorder = null;
    if (!recorder) return;
    const run = recorder.build(timeMs, this.lapCrossingTimesMs, {
      x: state.x,
      y: state.y,
      z: state.z,
      yaw: state.yaw,
      distance: this.courseDistance,
    });
    if (!run) {
      this.ghostWarning = "本次轨迹未满足影子保存条件";
      return;
    }
    const saved = this.ghosts.save(run);
    this.ghostPersisted = saved === "persisted";
    this.ghostRun = run;
    this.ghostPlayback = null;
    this.ghostWarning = saved === "persisted" ? null : "本次影子仅在当前页面可用";
  }

  private computeFinishCoastSteer(state: VehicleState): number {
    const route = this.world.route;
    if (route && route.points.length > 0) {
      const sample = route.query(state.x, state.z, this.routeHint, state.y);
      let targetIndex = sample.index;
      let lookahead = 0;
      const maxSteps = Math.min(route.points.length, 24);
      for (let step = 0; step < maxSteps && lookahead < 12; step++) {
        if (targetIndex === route.warpIndex) break;
        const current = route.pointAt(targetIndex);
        const nextIndex = (targetIndex + 1) % route.points.length;
        const next = route.pointAt(nextIndex);
        lookahead += Math.hypot(next.p[0] - current.p[0], next.p[2] - current.p[2]);
        targetIndex = nextIndex;
      }
      const target = route.pointAt(targetIndex);
      const dx = target.p[0] - state.x;
      const dz = target.p[2] - state.z;
      if (dx * dx + dz * dz > 1e-4) {
        const desiredYaw = Math.atan2(dx, dz);
        return MathUtils.clamp(normalizeAngle(desiredYaw - state.yaw), -0.65, 0.65);
      }
    }
    const desiredYaw = Math.atan2(this.routeForward[0], this.routeForward[2]);
    return MathUtils.clamp(normalizeAngle(desiredYaw - state.yaw), -0.65, 0.65);
  }

  private updateFinish(elapsed: number, delta: number) {
    const playback = this.finishPlayback;
    if (!playback) return;
    playback.elapsed += Math.min(1, elapsed);
    this.kartView.setHeadlamps(false);

    const { vehicle, world } = this;
    const route = world.route;
    if (vehicle) {
      if (!playback.parked) {
        const coastSteer = this.computeFinishCoastSteer(vehicle.state);
        const { state, parked } = vehicle.stepFinishCoast(delta, coastSteer);
        playback.parked = parked;
        if (route) {
          const sample = route.query(state.x, state.z, this.routeHint, state.y);
          this.routeHint = sample.index;
          this.routeForward = sample.forward;
          this.routeGrade = route.sampleGrade(sample);
          this.kartView.update(
            state,
            delta,
            sample,
            coastSteer,
            world.collision?.groundHeight.bind(world.collision),
            false,
            false,
          );
        }
        this.updateMinimap(state);
        this.audio.update(delta, groundSpeed(state), false, false, false);
      } else {
        this.kartView.updateGrid(vehicle.state, delta, this.input.snapshot().steer, false);
        this.audio.update(delta, 0, false, false, false);
      }
      if (!this.reducedMotion.matches) {
        this.updateFinishCamera(vehicle.state, playback.elapsed);
      }
    } else {
      this.audio.update(delta, 0, false, false, false);
    }

    if (playback.stage === "stats") {
      if (playback.elapsed >= FINISH_ROOM_AT) this.quitToMenu();
    } else if (playback.elapsed >= FINISH_STATS_AT) {
      playback.stage = "stats";
      this.hud.showFinishTimes(playback.result);
    } else if (playback.stage === "callout" && playback.elapsed >= FINISH_CALLOUT_END) {
      playback.stage = "camera";
      this.hud.hideFinishCallout();
    }
  }

  private updateFinishCamera(state: VehicleState, elapsed: number) {
    const arc = MathUtils.smootherstep(elapsed, 0, FINISH_ROOM_AT);
    const fov = MathUtils.radToDeg(2 * Math.atan(
      Math.tan(MathUtils.degToRad(45 / 2)) * Math.max(1, 0.76 / this.world.camera.aspect),
    ));
    this.placeCamera(state, state.yaw + MathUtils.lerp(1.9, 3.55, arc),
      MathUtils.lerp(6.8, 7.5, arc), MathUtils.lerp(2.5, 1.85, arc), state.yaw, 0.18, fov, 0.77);
  }

  private pause() {
    if (this.phase !== "racing") {
      return;
    }
    this.phase = "paused";
    this.input.releaseAll();
    this.kartView.setHeadlamps(false);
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
  }

  private restart() {
    const track = this.currentTrack;
    if (this.phase !== "paused" || !track || !this.currentTuning) return;
    this.input.releaseAll();
    this.resetRaceState(track, this.currentTuning.channelId);
    this.audio.stopRace();
    this.audio.playRace(track.music);
  }

  private quitToMenu() {
    const trackId = this.pendingStart?.trackId ?? this.failedStart?.trackId ?? this.currentTrack?.id;
    this.raceGeneration += 1;
    this.finishPlayback = null;
    this.releasePendingEquipment();
    this.phase = "menu";
    this.clearLoadError();
    this.endLaunch();
    this.input.releaseAll();
    this.hud.hide();
    this.kartView.setVisible(false);
    this.kartView.resetTrail();
    this.ghostRecorder = null;
    this.ghostPlayback = null;
    this.ghostRun = null;
    this.ghostFinished = false;
    this.standingPosition = 1;
    this.standingTotal = 1;
    this.hud.setStandings(1, 1);
    this.setGhostVisible(false);
    this.ghostView.unloadKart();
    this.audio.stopRace();
    this.audio.playMenu();
    if (this.roomRecordsChanged) {
      this.menu.refreshRecords(roomPracticeRecords(this.tracks, this.records));
      this.roomRecordsChanged = false;
    }
    this.menu.show(trackId);
    this.focusRoomStart();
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
    const resetDelta = continuousCourseDelta(this.previousProgress, sample.s, route.length);
    // Resetting may move the kart backwards; never let it mint forward
    // progress. A same-spot manual reset has a zero delta.
    if (resetDelta < 0) this.courseDistance += resetDelta;
    if (Math.abs(sample.s - this.previousProgress) > route.length * 0.5) this.lapArmed = false;
    this.previousProgress = sample.s;
    this.routeHint = sample.index;
    this.lastGroundedRouteIndex = sample.index;
    this.kartView.resetTrail();
    this.ghostRecorder?.cut();
    this.recordGhostSample(this.vehicle.state, true);
    this.updateStanding(this.vehicle.state.time * 1000, this.courseDistance);
    this.audio.sfx("reset");
    this.hud.flashReset();
  }

  private onAction = (action: GameAction) => {
    if (action === "pause") {
      if (this.phase === "racing") this.pause();
      else if (this.phase === "paused") this.resume();
    } else if (action === "reset") {
      this.resetVehicle();
    } else if (action === "map") {
      return this.phase === "racing" && !document.hidden && this.hud.toggleMap();
    } else if (action === "mute") {
      this.toggleMute();
      return true;
    } else if (action === "confirm") {
      if (this.phase === "menu") {
        this.menu.confirm();
      } else if (this.phase === "paused") {
        this.resume();
      }
    }
  };

  private unlockAudio = () => {
    if (this.audio.isUnlocked()) return;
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

  private selectKart(kartId: string) {
    if (!this.karts.some((entry) => entry.id === kartId)) {
      throw new Error(`车辆 ${kartId} 不在已导出车辆列表中`);
    }
    this.selectedKartId = kartId;
    this.menu.setSelectedKart(kartId);
  }

  private startFromRoom(trackId: string, channel: SpeedChannelId, hudEra: HudEra) {
    if (this.phase !== "menu") return;
    this.selectedSpeedChannelId = channel;
    this.selectedHudEra = hudEra;
    void this.startRace(this.raceSelection(trackId));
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
          totalLaps: this.lapRule.laps,
          nativeLaps: this.lapRule.native,
          speedKmh: state ? state.worldSpeed * 3.6 : 0,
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
          courseDistance: this.courseDistance,
          driftPhase: state?.driftPhase ?? "none",
          suspension: state?.suspension ?? null,
          finishParked: this.finishPlayback?.parked ?? false,
          headlampsLit: this.kartView.headlampsLit,
          skidMarks: this.world.skidMarks?.inspect() ?? null,
          standingPosition: this.standingPosition,
          standingTotal: this.standingTotal,
          ghostAvailable: this.ghostRun !== null,
          ghostTrackId: this.ghostRun?.trackId ?? null,
          ghostKartId: this.ghostRun?.kartId ?? null,
          ghostCharacterId: this.ghostRun?.characterId ?? null,
          ghostTotalMs: this.ghostRun?.totalMs ?? null,
          ghostSampleCount: this.ghostRun ? this.ghostRun.samples.length / 7 : 0,
          ghostLoadedKartId: this.ghostView.kart?.id ?? null,
          ghostPlaybackMs: state ? state.time * 1000 : null,
          ghostVisible: this.ghostVisible && this.ghostView.root.visible,
          ghostFinished: Boolean(this.ghostRun && state &&
            state.time * 1000 >= this.ghostRun.totalMs),
          ghostFallback: this.ghostFallback,
          ghostPersisted: this.ghostPersisted,
          ghostWarning: this.ghostWarning,
        };
      },
      startTrack: (id: string, kartId?: string, channelId?: string, characterId?: string) => {
        if (kartId) this.selectKart(kartId);
        if (channelId) this.setSpeedChannel(channelId);
        if (characterId) this.selectCharacter(characterId);
        return this.startRace(this.raceSelection(id));
      },
      selectKart: (id: string) => this.selectKart(id),
      selectCharacter: (id: string) => this.selectCharacter(id),
      setSpeedChannel: (channelId: string) => this.setSpeedChannel(channelId),
      speedChannels: () => [...SPEED_CHANNEL_IDS],
      quit: () => this.quitToMenu(),
      tracks: () => this.tracks.map((track) => track.id),
      karts: () => this.karts.map((kart) => kart.id),
      characters: () => this.characters.map((entry) => entry.id),
      characterCatalog: () => this.characters.map((entry) => ({ ...entry })),
      selectedCharacter: () => this.getSelectedCharacterId(),
    };
    (window as Window & { kartGame?: typeof api }).kartGame = api;
    (window as Window & { __kartDebug?: unknown }).__kartDebug = {
      world: this.world,
      kartView: this.kartView,
      ghostView: this.ghostView,
      camera: this.world.camera,
      game: this,
    };
  }
}
