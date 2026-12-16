import { MathUtils, Matrix4, Vector3 } from "three";

import type {
  CharacterCatalog,
  KartInput,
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
import { DriveCameraWriter } from "./gf3044-drive-camera";
import { InputController, type GameAction } from "./input";
import { readGf3044DebugQuery, resolveGf3044DebugRuntime, type PracticeEngine } from "./gf3044-debug-settings";
import { Gf3044SceneRayRuntime } from "./gf3044-scene-ray";
import { resetGf3044CoreShadowRuntimeStats } from "./gf3044-core-shadow";
import {
  getGf3044WasmStats,
  resetGf3044WasmStats,
} from "./gf3044-wasm-stats";
import {
  GF3044_FRAME_CLOCK_MAX_STEP_MS,
  Gf3044FrameClock,
  getSharedGf3044FrameClock,
  type FrameReplayResult,
} from "./gf3044-frame-clock";
import {
  getSelectableKarts,
  isSelectableKart,
  loadKartCatalog,
} from "./kart-catalog";
import { KartView } from "./kart-view";
import { createKartSimTrack } from "./kartsim-track";
import { KartSimVehicle } from "./kartsim-vehicle";
import type { Route } from "./route";
import type { TrackCollision } from "./track-collision";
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
import { Menu } from "../ui/menu";
import { GRID_SIGNALS, Hud, type RaceResult } from "../ui/hud";
import { DEFAULT_HUD_ERA, type HudEra } from "../ui/hud-era";
import { WrongWayWarning } from "../ui/wrong-way-warning";
import { Gf3044VehicleStep } from "./gf3044-vehicle-step";
import {
  GF3044_RACE_EVENT_TYPE,
  GF3044_RACE_MAX_FRAME_MS,
  getSharedGf3044RaceCore,
  type Gf3044RaceCoreRuntime,
} from "./gf3044-race-core";

const gf3044DebugQuery = readGf3044DebugQuery();
const {
  gf3044WasmVehicleStep: GF3044_VEHICLE_STEP_QUERY,
  gf3044WasmSceneRay: GF3044_SCENE_RAY_QUERY,
  gf3044WasmSupport: GF3044_NATIVE_SUPPORT_QUERY,
  gf3044WasmAttitude: GF3044_NATIVE_ATTITUDE_QUERY,
  gf3044WasmKernel: GF3044_WASM_KERNEL_QUERY,
  gf3044WasmDrivetrain: GF3044_WASM_DRIVETRAIN_QUERY,
  gf3044WasmGauge: GF3044_WASM_GAUGE_QUERY,
  gf3044WasmAttitudeWriter: GF3044_NATIVE_ATTITUDE_WRITER_QUERY,
  gf3044WasmFrameClock: GF3044_WASM_FRAME_CLOCK_QUERY,
  gf3044WasmCamera: GF3044_WASM_CAMERA_QUERY,
  gf3044WasmDriveCamera: GF3044_WASM_DRIVE_CAMERA_QUERY,
  gf3044WasmTrackMechanics: GF3044_WASM_TRACK_MECHANICS_QUERY,
  gf3044WasmCollision: GF3044_WASM_COLLISION_QUERY,
  gf3044CoreShadow: GF3044_CORE_SHADOW_QUERY,
  gf3044DirectionJump: GF3044_DIRECTION_JUMP_QUERY,
  gf3044WallCountersteer: GF3044_WALL_COUNTERSTEER_QUERY,
} = resolveGf3044DebugRuntime(gf3044DebugQuery);

const GRID_INTRO_SECONDS = 3.6;
const START_SIGNAL_SECONDS = 1.3;
const FINISH_CALLOUT_END = 1.2;
const FINISH_STATS_AT = 2.8;
const FINISH_ROOM_AT = 8.15;
const CAMERA_TRACE_LIMIT = 480;

interface FinishPlayback {
  elapsed: number;
  stage: "callout" | "camera" | "stats";
  result: RaceResult;
  parked: boolean;
}

/**
 * Actual writer of the rendered camera for the current debug frame. This is
 * deliberately separate from `wasmCameraPath`: the chaser path can still be
 * `wasm` while the finish camera is owned by the legacy TS orbit.
 */
type CameraOwner =
  | "none"
  | "countdown-grid-ts"
  | "chase-ts"
  | "chase-ts-fallback"
  | "chase-wasm"
  | "drive-wasm"
  | "drive-ts-fallback"
  | "race-core-wasm"
  | "reset-hold"
  | "finish-ts"
  | "frozen";

interface CameraTraceFrame {
  serial: number;
  phase: RacePhase;
  owner: CameraOwner;
  chasePath: "ts" | "ts-fallback" | "wasm";
  time: number;
  collisionCount: number;
  position: [number, number, number];
  quaternion: [number, number, number, number];
  fov: number;
}

interface RaceSelection {
  trackId: string;
  kartId: string;
  characterId: string;
  channel: SpeedChannelId;
  hudEra: HudEra;
  engine: PracticeEngine;
}

interface FrameClockStats {
  frames: number;
  steps: number;
  fullSteps: number;
  tailSteps: number;
  maxStepMs: number;
  simulatedMs: number;
  droppedMs: number;
  lastElapsedMs: number;
  lastBacklogMs: number;
  lastSimulatedMs: number;
  lastFoldedTransitions: number;
  lastStepsMs: number[];
}

function createFrameClockStats(): FrameClockStats {
  return {
    frames: 0,
    steps: 0,
    fullSteps: 0,
    tailSteps: 0,
    maxStepMs: 0,
    simulatedMs: 0,
    droppedMs: 0,
    lastElapsedMs: 0,
    lastBacklogMs: 0,
    lastSimulatedMs: 0,
    lastFoldedTransitions: 0,
    lastStepsMs: [],
  };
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
  physicsEngine: "kartsim" | "gf3044" | null;
  tuningSource: ResolvedKartTuning["source"] | KartSimVehicle["source"] | null;
  tuning: VehicleTuning | KartSimVehicle["tuning"] | null;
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
  driftPhase: VehicleState["driftPhase"];
  suspension: VehicleState["suspension"];
  finishParked: boolean;
  headlampsLit: boolean;
  skidMarks: SkidMarkInspect | null;
  wasmCameraVersion: string;
  wasmCameraPath: "ts" | "ts-fallback" | "wasm";
  wasmCameraActive: boolean;
  cameraOwner: CameraOwner;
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
  private vehicle: KartVehicle | KartSimVehicle | null = null;
  private phase: RacePhase = "menu";
  private selectedTrackId = "";
  private selectedKartId = "";
  private selectedCharacterId = "";
  private selectedSpeedChannelId: SpeedChannelId = DEFAULT_SPEED_CHANNEL_ID;
  private selectedHudEra: HudEra = DEFAULT_HUD_ERA;
  private selectedEngine: PracticeEngine = "kartsim";
  private currentTrack: TrackInfo | null = null;
  private currentKart: KartCatalogEntry | null = null;
  private currentTuning: ResolvedKartTuning | Pick<KartSimVehicle, "source" | "channelId" | "tuning"> | null = null;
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
  private previousProgress = 0;
  private routeHint = -1;
  private lastRacePosition: Vec3 = [0, 0, 0];
  private offCourseSeconds = 0;
  private lastGroundedRouteIndex = 0;
  private readonly rearTreads = [new Vector3(), new Vector3(), new Vector3(), new Vector3()];
  private lapArmed = false;
  private bestLap = Number.POSITIVE_INFINITY;
  private readonly wrongWay: WrongWayWarning;
  private previousBoostCount = 0;
  private previousNitroEarned = 0;
  private previousCollisionCount = 0;
  private gridElapsed = 0;
  private startBoostGoAt = Number.NEGATIVE_INFINITY;
  private pendingStartBoostAt = Number.POSITIVE_INFINITY;
  private countdownBeat = 0;
  private chaseCamera = new ChaseCamera();
  private driveCamera = GF3044_WASM_DRIVE_CAMERA_QUERY ? new DriveCameraWriter() : null;
  private sceneRay: Gf3044SceneRayRuntime | null = null;
  private raceCore: Gf3044RaceCoreRuntime | null = null;
  private raceCoreWasActive = false;
  private cameraOwner: CameraOwner = "none";
  private cameraTraceSerial = 0;
  private cameraTrace: CameraTraceFrame[] = [];
  private cameraTarget = new Vector3();
  private cameraRight = new Vector3();
  private cameraUp = new Vector3();
  private cameraBack = new Vector3();
  private cameraBasis = new Matrix4();
  private finishPlayback: FinishPlayback | null = null;
  private frameClock: Gf3044FrameClock | null = null;
  private vehicleStep: Gf3044VehicleStep | null = null;
  private frameClockActive = false;
  private frameClockInstallAttemptAt = Number.NEGATIVE_INFINITY;
  private frameClockLoadFailed = false;
  private frameClockStats = createFrameClockStats();
  private readonly reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  private orientationSuspended = false;
  private debug = false;

  constructor(canvas: HTMLCanvasElement, menuRoot: HTMLElement, gameUiRoot: HTMLElement) {
    this.canvas = canvas;
    this.menuRoot = menuRoot;
    this.gameUiRoot = gameUiRoot;
    this.world = new RaceWorld(canvas, GF3044_DIRECTION_JUMP_QUERY);
    this.kartView = new KartView(this.world.scene);
    if (GF3044_WASM_CAMERA_QUERY) {
      this.chaseCamera.setWasmCamera(true);
      void import("./gf3044-wasm-browser")
        .then((loader) => loader.installSharedGf3044Camera())
        .catch(() => {
          /* Missing/unavailable WASM falls back to the TS camera per frame. */
        });
    }
    this.input = new InputController(this.onAction);
    window.addEventListener("blur", this.cancelStartBoostRequest);
    this.hud = new Hud(gameUiRoot, {
      onPause: () => this.pause(),
      onReset: () => this.resetVehicle(),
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
    this.wrongWay = new WrongWayWarning(this.hud, this.audio);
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
      onToggleMute: () => this.toggleMute(),
      onFullscreen: () => void this.toggleFullscreen(),
    }, gf3044DebugQuery);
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
    const previousFrame = this.lastFrame;
    const elapsed = previousFrame > 0 ? Math.max(0, (now - previousFrame) / 1000) : 0;
    const rawDelta = Math.min(0.1, elapsed);
    const frameStart = previousFrame > 0 ? previousFrame : now;
    this.lastFrame = now;
    if (this.orientationSuspended) return;
    if (this.phase !== "racing") {
      this.input.discardTransitions(this.phase === "countdown");
    }
    if (GF3044_WASM_FRAME_CLOCK_QUERY && !this.frameClock) {
      this.ensureFrameClock();
    }

    if (this.phase === "menu" || this.phase === "loading") {
      this.audio.update(rawDelta, 0, false, false, false);
      return;
    }

    if (this.phase === "racing" && this.vehicle) {
      const vehicle = this.vehicle;
      const pressAt = this.input.takeThrottlePressInWindow(
        this.startBoostGoAt, vehicle.tuning.startBoostWindow * 1000,
      );
      if (pressAt !== undefined) this.pendingStartBoostAt = Math.min(pressAt, this.pendingStartBoostAt);
      const frameClock = GF3044_WASM_FRAME_CLOCK_QUERY && this.frameClockActive
        && !this.vehicle.raceCoreActive
        ? this.frameClock
        : null;
      const coreActive = vehicle.raceCoreActive;
      const useVehicleClock = coreActive || vehicle instanceof KartSimVehicle;
      let stepAt = frameClock || useVehicleClock ? frameStart : now - rawDelta * 1000;
      const observation = this.vehicleStep && {
        previousMs: previousFrame, nowMs: now, startMs: stepAt, clock: !!frameClock,
        segments: 0, seconds: 0, before: vehicle.stepRemainderSeconds,
      };
      const drive = (seconds: number, keys: KartInput, exact: boolean) => {
        if (stepAt + 1e-6 >= this.pendingStartBoostAt) {
          vehicle.primeStartBoost();
          this.pendingStartBoostAt = Number.POSITIVE_INFINITY;
        }
        const input = {
          throttle: Number(keys.throttle),
          brake: Number(keys.brake),
          steer: -keys.steer, // Positive physics yaw turns left on the chase camera.
          drift: keys.drift,
          boost: keys.boost,
        };
        if (exact && vehicle instanceof KartVehicle) vehicle.stepSubstep(seconds, input);
        else vehicle.step(seconds, input);
        if (observation) {
          observation.segments++;
          observation.seconds += seconds;
        }
        stepAt += seconds * 1000;
      };
      if (frameClock) {
        const elapsedMs = elapsed * 1000;
        const backlogMs = frameClock.push(elapsedMs);
        const replay = this.input.advanceFrameWithClock(
          frameStart,
          now,
          (maxStepMs) => frameClock.take(maxStepMs),
          (seconds, keys) => drive(seconds, keys, true),
        );
        this.recordFrameClock(elapsedMs, backlogMs, replay);
      } else {
        const end = useVehicleClock ? Math.min(now, frameStart + GF3044_RACE_MAX_FRAME_MS) : now;
        const inputTickMs = vehicle instanceof KartSimVehicle ? 0 : FIXED_STEP_SECONDS * 1000;
        this.input.advanceFrame(stepAt, end, inputTickMs, (seconds, keys) => {
          drive(seconds, keys, false);
        });
        if (end < now) {
          this.input.advanceFrame(end, now, 0, () => {});
          if (this.pendingStartBoostAt <= now) this.pendingStartBoostAt = Number.POSITIVE_INFINITY;
        }
      }
      if (observation) this.vehicleStep?.observe({ ...observation, after: vehicle.stepRemainderSeconds });
      this.updateRace(vehicle.state, rawDelta, coreActive);
    } else if (this.phase === "finished") {
      if (!document.hidden) this.updateFinish(elapsed, rawDelta);
    } else if (this.phase === "paused") {
      this.audio.update(rawDelta, 0, false, false, false);
    } else if (this.phase === "countdown" && this.vehicle) {
      this.audio.update(
        rawDelta,
        0,
        this.input.snapshot().throttle,
        false,
        false,
      );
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
    this.world.update(rawDelta, this.phase === "racing");
    this.world.render(blur);
  };

  /**
   * Resolve/install the frame-clock kernel. The countdown gives the lazy
   * fetch time to finish; if it is still absent when racing starts, the race
   * stays on the legacy TS frame path instead of switching clocks mid-race.
   */
  private ensureFrameClock() {
    if (!GF3044_WASM_FRAME_CLOCK_QUERY || this.frameClock) return;
    const shared = getSharedGf3044FrameClock();
    if (shared) {
      if (shared.stateSize < 8) {
        this.frameClockLoadFailed = true;
        return;
      }
      this.frameClock = new Gf3044FrameClock(shared);
      this.frameClockLoadFailed = false;
      return;
    }
    const now = performance.now();
    if (now - this.frameClockInstallAttemptAt < 1000) return;
    this.frameClockInstallAttemptAt = now;
    void import("./gf3044-frame-clock-browser")
      .then((loader) => loader.installSharedGf3044FrameClock())
      .then(() => {
        const installed = getSharedGf3044FrameClock();
        if (!installed) return;
        this.frameClock = new Gf3044FrameClock(installed);
        this.frameClockLoadFailed = false;
      })
      .catch(() => {
        this.frameClockLoadFailed = true;
      });
  }

  private async prepareRaceCore(): Promise<void> {
    if (this.raceCore) return;
    try {
      const loader = await import("./gf3044-race-core-browser");
      await loader.installSharedGf3044RaceCore();
      this.raceCore = getSharedGf3044RaceCore();
    } catch {
      this.raceCore = null;
    }
  }

  /**
   * Upload the current track, route and tuning, then attach the single-owner
   * core to the vehicle. Any failure leaves the TypeScript kernel in charge.
   */
  private attachRaceCore(): void {
    if (!this.raceCore || !(this.vehicle instanceof KartVehicle)) return;
    const { route, collision } = this.world;
    if (!route || !collision) {
      this.raceCore = null;
      return;
    }
    try {
      const core = this.raceCore;
      if (!core) return;
      core.reset();
      core.configure(this.vehicle.tuning, this.lapRule.laps);
      core.loadTrack(collision.coreGeometry());
      const trackId = this.world.track?.id ?? this.currentTrack?.id;
      if (trackId) {
        core.loadMechanics(
          collision.mechanicGeometry(trackId, GF3044_DIRECTION_JUMP_QUERY),
        );
      }
      core.loadRoute({
        points: route.points,
        length: route.length,
        halfWidth: route.halfWidth,
      });
      const start = route.points[0];
      const yaw = Math.atan2(start.f[0], start.f[2]);
      const height = collision.groundHeight(start.p[0], start.p[1], start.p[2]) ?? start.p[1];
      core.setPose(start.p[0], height, start.p[2], yaw);
      this.vehicle.attachRaceCore(core);
    } catch (error) {
      console.warn("GF3044 竞赛内核启用失败，回退 TS", error);
      this.raceCore = null;
    }
  }

  /**
   * Drop partially accumulated physics time and latched input across a
   * suspension boundary (pause, restart, orientation/portrait overlay).
   *
   * The wall-clock origin is reset too, so a stall or a suspended rAF period
   * cannot become a 500 ms catch-up on the next racing frame. Orientation
   * handling must call this with `releaseInput = true` on both suspend and
   * resume (pause()/resume() already do); it deliberately does not change
   * the manual pause phase, which the orientation branch owns.
   */
  private resetRacingClock(resetStats = false, releaseInput = false) {
    this.wrongWay.reset();
    this.frameClock?.reset();
    this.vehicle?.resetFrameAccumulator();
    if (releaseInput) {
      this.input.releaseAll();
      this.cancelStartBoostRequest();
    }
    this.lastFrame = performance.now();
    if (resetStats) this.frameClockStats = createFrameClockStats();
  }

  private cancelStartBoostRequest = () => {
    this.pendingStartBoostAt = Number.POSITIVE_INFINITY;
    if (this.vehicle instanceof KartVehicle) this.vehicle.cancelStartBoostRequest();
  };

  private recordFrameClock(
    elapsedMs: number,
    backlogMs: number,
    replay: FrameReplayResult,
  ) {
    const stats = this.frameClockStats;
    stats.frames += 1;
    stats.steps += replay.steps.length;
    for (const step of replay.steps) {
      if (step.dtMs === GF3044_FRAME_CLOCK_MAX_STEP_MS) {
        stats.fullSteps += 1;
      } else {
        stats.tailSteps += 1;
      }
      stats.maxStepMs = Math.max(stats.maxStepMs, step.dtMs);
    }
    stats.simulatedMs += replay.simulatedMs;
    stats.droppedMs += Math.max(0, elapsedMs - backlogMs);
    stats.lastElapsedMs = elapsedMs;
    stats.lastBacklogMs = backlogMs;
    stats.lastSimulatedMs = replay.simulatedMs;
    stats.lastFoldedTransitions = replay.folded;
    stats.lastStepsMs = replay.steps.map((step) => step.dtMs);
  }

  private async startRace(selection: RaceSelection) {
    const { trackId, kartId, characterId, channel, hudEra, engine } = selection;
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
      if (engine === "wasm") {
        await this.prepareRaceCore();
      }
      if (GF3044_WASM_TRACK_MECHANICS_QUERY && this.world.directionJumpAt) {
        await import("./gf3044-wasm-browser")
          .then((loader) => loader.installSharedGf3044TrackMechanics())
          .catch(() => {});
      }
      if (generation !== this.raceGeneration) return;
      this.selectedEngine = engine;
      this.resetRaceState(track, channel);
      this.world.update(0);
      this.world.render();
      const portrait = this.hud.portraitCanvas;
      if (portrait) this.kartView.drawPortrait(this.world.renderer, portrait);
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
    }
  }

  private raceSelection(trackId: string): RaceSelection {
    return {
      trackId,
      kartId: this.selectedKartId || this.menu.getSelectedKartId(),
      characterId: this.selectedCharacterId || this.menu.getSelectedCharacterId(),
      channel: this.selectedSpeedChannelId,
      hudEra: this.selectedHudEra,
      engine: this.menu.getPhysicsEngine(),
    };
  }

  private hasLoadedTrack(track: TrackInfo) {
    return this.loadedTrackId === track.id && this.world.track?.id === track.id &&
      this.world.route !== null && this.world.collision !== null;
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
    if (document.documentElement.classList.contains("is-orientation-gate")) return;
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
  }

  private focusRoomStart() {
    const prior = this.launchFocus;
    this.launchFocus = null;
    const target = prior?.isConnected ? prior : this.menuRoot.querySelector<HTMLElement>('[data-menu-action="start"]');
    target?.focus({ preventScroll: true });
  }

  private createGf3044Vehicle(
    track: TrackInfo, channel: SpeedChannelId, route: Route, collision: TrackCollision,
    position: { x: number; y: number; z: number }, yaw: number,
  ) {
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
    /* Track-level multipliers only. This sampler does not claim a native
       A39040 surface mode; the vehicle keeps its mode-0 fallback until real
       contact data supplies one. */
    const surfaceAt = () => trackSurface(track.id);
    this.currentTuning = resolveKartTuning(
      channel,
      this.currentKart?.id ?? null,
      this.kartView.meta,
    );
    const sceneRay = GF3044_SCENE_RAY_QUERY ? new Gf3044SceneRayRuntime() : null;
    this.sceneRay = sceneRay;
    const vehicle = new KartVehicle({
      position,
      yaw,
      speed: 0,
      tuning:
        GF3044_WASM_KERNEL_QUERY ||
        GF3044_WASM_DRIVETRAIN_QUERY ||
        GF3044_WASM_GAUGE_QUERY ||
        GF3044_WASM_COLLISION_QUERY ||
        GF3044_CORE_SHADOW_QUERY
          ? {
              ...this.currentTuning.tuning,
              ...(GF3044_WASM_KERNEL_QUERY
                ? { gf3044WasmKernel: true }
                : {}),
              ...(GF3044_WASM_DRIVETRAIN_QUERY
                ? { gf3044WasmDrivetrain: true }
                : {}),
              ...(GF3044_WASM_GAUGE_QUERY
                ? { gf3044WasmGauge: true }
                : {}),
              ...(GF3044_WASM_COLLISION_QUERY
                ? { gf3044WasmCollision: true }
                : {}),
              ...(GF3044_CORE_SHADOW_QUERY
                ? { gf3044CoreShadow: true }
                : {}),
            }
          : this.currentTuning.tuning,
      startAtSeconds: 0,
      route: localSampler,
      sweepGround: collision.sweepGround.bind(collision),
      directionJumpAt: this.world.directionJumpAt,
      useWasmDirectionJump: GF3044_WASM_TRACK_MECHANICS_QUERY,
      wallContactAt: collision.queryWall.bind(collision),
      wallCountersteerTrial: GF3044_WALL_COUNTERSTEER_QUERY,
      nativeAttitudeShadow: GF3044_NATIVE_ATTITUDE_QUERY,
      nativeSupportShadow: GF3044_NATIVE_SUPPORT_QUERY,
      nativeAttitudeWriter: GF3044_NATIVE_ATTITUDE_WRITER_QUERY,
      groundHeightAt: sceneRay
        ? (x, z, _progress, height, ceiling) => collision.groundHeightWithSceneRay(sceneRay, x, height, z, ceiling ?? Infinity)
        : (x, z, _progress, height, ceiling) => collision.groundHeight(x, height, z, ceiling),
      surfaceAt,
    });
    vehicle.prepareGf3044Wasm();
    sceneRay?.prepare();
    return vehicle;
  }

  private resetRaceState(track: TrackInfo, channel: SpeedChannelId) {
    const { route, collision } = this.world;
    if (!route || !collision || !this.currentKart) {
      return;
    }
    resetGf3044WasmStats();
    if (GF3044_VEHICLE_STEP_QUERY) this.vehicleStep = new Gf3044VehicleStep();
    this.startBoostGoAt = Number.NEGATIVE_INFINITY;
    this.frameClockActive = false;
    this.resetRacingClock(true, true);
    this.markCameraOwner("none");
    this.cameraTrace = [];
    this.cameraTraceSerial = 0;
    if (GF3044_WASM_FRAME_CLOCK_QUERY) this.ensureFrameClock();
    resetGf3044CoreShadowRuntimeStats();
    this.world.resize();
    this.world.skidMarks?.clear();
    this.kartView.setGroundTrailEnabled(this.world.skidMarks === null);
    this.audio.setKartEngine(this.kartView.meta?.parameters?.EngineSound);
    const start = route.points[0];
    const yaw = Math.atan2(start.f[0], start.f[2]);
    if (this.selectedEngine === "kartsim") this.world.kartSimTrack ??= createKartSimTrack(collision, track.id);
    else this.world.kartSimTrack = null;
    const { kartSimTrack } = this.world;
    const startHeight = this.world.groundHeight(...start.p) ?? start.p[1];
    const position = { x: start.p[0], y: startHeight, z: start.p[2] };
    if (kartSimTrack) {
      this.vehicle = new KartSimVehicle(kartSimTrack, this.currentKart, this.kartView.meta, channel, position, yaw);
      this.currentTuning = { channelId: channel, source: this.vehicle.source, tuning: this.vehicle.tuning };
    } else {
      this.vehicle = this.createGf3044Vehicle(track, channel, route, collision, position, yaw);
    }
    this.driveCamera?.prepare();
    this.finishPlayback = null;
    this.lapRule = practiceLapRule(track.id);
    this.raceCoreWasActive = false;
    if (this.selectedEngine === "wasm") this.attachRaceCore();
    this.lapStartTime = 0;
    this.currentLap = 0;
    this.bestLap = Number.POSITIVE_INFINITY;
    this.previousBoostCount = 0;
    this.previousNitroEarned = 0;
    this.previousCollisionCount = 0;
    this.routeForward = [start.f[0], start.f[1], start.f[2]];
    this.hud.show(track, {
      kartId: this.currentKart?.id ?? null,
      nitroCapacity: this.vehicle.tuning.n2oCapacity,
      targetLaps: this.lapRule.laps,
      tachometerName: this.kartView.meta?.parameters?.TachometerName,
      speedChannel: this.selectedSpeedChannelId,
      hudEra: this.selectedHudEra,
    });
    this.hud.setMuted(this.audio.isMuted());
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
    this.driveCamera?.reset();
    this.phase = "countdown";
    this.hud.hideCountdown();
    this.updateGridCamera(this.vehicle.state, 0);
  }

  private updateGrid(delta: number) {
    if (!this.vehicle) return;
    const { steer, throttle, drift } = this.input.snapshot();
    this.kartView.updateGrid(
      this.vehicle.state,
      delta,
      steer,
      throttle,
      drift && throttle,
    );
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
    this.frameClockActive =
      GF3044_WASM_FRAME_CLOCK_QUERY && this.frameClock !== null &&
      !this.vehicle.raceCoreActive;
    this.frameClock?.reset();
    this.hud.setMapEnabled(true);
    this.hud.setLap(1, this.lapRule.laps);
    const goOvershootMs = Math.max(
      0,
      (this.gridElapsed - (GRID_INTRO_SECONDS + 3)) * 1000,
    );
    this.startBoostGoAt = performance.now() - goOvershootMs;
    if (this.vehicle instanceof KartVehicle) {
      this.vehicle.setStartAt(0, true);
      this.vehicle.primeThrottleHeld(this.input.snapshot().throttle);
    }
    this.hud.showCountdown("开始");
    this.audio.sfx("countGo");
  }

  private updateRace(state: VehicleState, delta: number, startedWithCore = this.vehicle?.raceCoreActive) {
    if (!this.currentTrack || !this.vehicle) {
      return;
    }
    const route = this.world.route;
    if (!route) {
      return;
    }
    if (this.vehicle instanceof KartSimVehicle && this.vehicle.consumeResetRequest()) {
      this.resetVehicle(true);
      return;
    }
    const position: Vec3 = [state.x, state.y, state.z];
    const warp = route.data.warp;
    if (warp && route.crossesWarp(this.lastRacePosition, position)) {
      this.wrongWay.reset();
      this.vehicle.resetPose(...warp.to, warp.yaw, groundSpeed(state));
      state = this.vehicle.state;
      this.routeHint = route.warpIndex + 1;
      this.lastGroundedRouteIndex = this.routeHint;
      const warpSample = route.query(state.x, state.z, this.routeHint, state.y);
      this.routeGrade = route.sampleGrade(warpSample);
      this.chaseCamera.reset(warp.yaw, state.y, this.routeGrade.grade);
      this.driveCamera?.reset();
      this.kartView.resetTrail();
      this.world.skidMarks?.tick(0, false, null);
      if (this.vehicle.raceCoreActive) this.raceCore?.setRouteHint(this.routeHint);
    }
    this.lastRacePosition = [state.x, state.y, state.z];
    const sample = route.query(state.x, state.z, this.routeHint, state.y);
    this.routeHint = sample.index;
    if (!this.vehicle.raceCoreActive) {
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
    }
    this.routeForward = sample.forward;
    this.routeGrade = route.sampleGrade(sample);
    const { steer, throttle } = this.input.snapshot();
    this.kartView.update(
      state,
      delta,
      sample,
      steer,
      this.world.groundHeight,
      false,
      throttle,
    );
    this.updateSkidMarks(state, delta);
    this.updateChaseCamera(delta, state);
    if (this.countdownBeat && state.time >= START_SIGNAL_SECONDS) {
      this.hud.hideCountdown();
      this.hud.setGridPreview(false);
      this.countdownBeat = 0;
    }

    const committedRace = startedWithCore ? this.vehicle.lastCommittedRace : null;
    const coreRace = this.vehicle.raceCoreActive ? committedRace : null;
    const timeMs = committedRace?.finished ? Math.round(committedRace.finishTime * 1000) : state.time * 1000;
    this.hud.setTime(timeMs, this.phase === "racing");
    this.hud.setSpeed(state.worldSpeed * 3.6);
    this.hud.setGauge(state.gauge, state.n2oCharges);
    this.hud.setDrift(state.drifting, state.gauge);
    this.hud.setBoost(state.boostKind === "start" || state.boostKind === "nitro", state.boostKind === "nitro");

    this.updateMinimap(state);

    if (coreRace) this.routeForward = [...coreRace.forward] as Vec3;

    if (state.boostCount > this.previousBoostCount) {
      if (state.lastBoostKind === "start") {
        this.audio.sfx("boostStart");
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

    if (committedRace) {
      if (coreRace) this.consumeRaceCoreEvents();
      this.syncCoreRace(timeMs, committedRace);
      if (this.phase !== "racing") return;
    }

    if (state.velocity && this.phase === "racing") {
      const pitch = state.suspension?.pitch ?? 0;
      this.wrongWay.update(timeMs, this.routeForward, {
        yaw: state.yaw, pitch: coreRace ? -pitch : pitch,
        vx: state.velocity.x, vz: state.velocity.z,
        vy: coreRace && state.suspension ? state.suspension.verticalSpeed : state.velocity.y,
      });
    } else {
      this.wrongWay.reset();
    }
    if (coreRace) return;

    const progressDelta = sample.s - this.previousProgress;
    const halfLap = route.length * 0.5;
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
    if (this.vehicle instanceof KartSimVehicle) {
      this.vehicle.setRouteProgress(sample, route.length, this.currentLap + Number(wrappedForward));
    }

    if (wrappedForward) {
      this.lapArmed = false;
      this.currentLap += 1;
      const lapTime = state.time - this.lapStartTime;
      this.bestLap = Math.min(this.bestLap, lapTime);
      this.hud.setBestLap(this.bestLap * 1000);
      this.lapStartTime = state.time;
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
        this.audio.sfx("finalLap");
      }
    }
  }

  private consumeRaceCoreEvents() {
    if (!this.vehicle?.raceCoreActive || !this.raceCore) return;
    for (const event of this.raceCore.drainEvents()) {
      if (event.type === GF3044_RACE_EVENT_TYPE.reset) {
        this.wrongWay.reset();
        this.world.skidMarks?.tick(0, false, null);
        this.audio.sfx("reset");
        this.hud.flashReset();
      }
    }
  }

  private syncCoreRace(
    timeMs: number,
    race: NonNullable<KartVehicle["lastCommittedRace"]>,
  ) {
    this.lapArmed = race.lapArmed;
    this.previousProgress = race.progress;
    this.lapStartTime = race.lapStart;
    const bestLapMs = Math.round(race.bestLap * 1000);
    if (race.lap > 0) this.bestLap = bestLapMs / 1000;
    if (race.lap > this.currentLap) {
      const lapTimeMs = Math.round(race.lastLap * 1000);
      this.currentLap = race.lap;
      this.hud.setBestLap(bestLapMs);
      if (this.currentLap >= this.lapRule.laps || race.finished) {
        this.finishRace(timeMs);
        return;
      }
      this.hud.setLap(this.currentLap + 1, this.lapRule.laps);
      this.hud.noticeLap(
        this.currentLap,
        lapTimeMs,
        lapTimeMs <= bestLapMs,
      );
      if (this.currentLap === this.lapRule.laps - 1) {
        this.audio.sfx("finalLap");
      }
    }
    if (race.finished) this.finishRace(timeMs);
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
      state.y,
      "countdown-grid-ts",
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
        this.world.groundHeight,
      )
        ? this.rearTreads
        : null;
    }
    skidMarks.tick(delta, emissionWanted, treads);
  }

  private markCameraOwner(owner: CameraOwner) {
    this.cameraOwner = owner;
  }

  private recordCameraWrite(owner: CameraOwner) {
    this.cameraOwner = owner;
    const camera = this.world.camera;
    const state = this.vehicle?.state;
    const position = camera.position;
    const quaternion = camera.quaternion;
    this.cameraTraceSerial += 1;
    this.cameraTrace.push({
      serial: this.cameraTraceSerial,
      phase: this.phase,
      owner,
      chasePath: this.chaseCamera.wasmCameraPath,
      time: state?.time ?? 0,
      collisionCount: state?.collisionCount ?? 0,
      position: [position.x, position.y, position.z],
      quaternion: [quaternion.x, quaternion.y, quaternion.z, quaternion.w],
      fov: camera.fov,
    });
    if (this.cameraTrace.length > CAMERA_TRACE_LIMIT) {
      this.cameraTrace.shift();
    }
  }

  private updateChaseCamera(delta: number, state: VehicleState, snap = false) {
    if (this.vehicle?.raceCoreActive && this.raceCore && this.phase === "racing") {
      const frame = this.vehicle.raceCoreDebugFrame();
      const pose = frame?.camera;
      if (pose?.initialized) {
        const camera = this.world.camera;
        camera.position.set(pose.x, pose.y, pose.z);
        camera.up.set(pose.upX, pose.upY, pose.upZ);
        camera.lookAt(pose.targetX, pose.targetY, pose.targetZ);
        if (Math.abs(camera.fov - pose.fov) > 0.001) {
          camera.fov = pose.fov;
          camera.updateProjectionMatrix();
        }
        this.raceCoreWasActive = true;
        this.recordCameraWrite("race-core-wasm");
        return;
      }
    }
    if (this.raceCoreWasActive) {
      this.raceCoreWasActive = false;
      this.chaseCamera.reset(state.yaw, state.y, this.routeGrade.grade);
    }
    const probeFloor = this.world.groundHeight;
    // Keep the fallback current while Drive owns the view. With both flags
    // set the existing Chase selector retains ownership.
    const chasePose = this.chaseCamera.step(
      delta,
      state,
      this.routeGrade,
      probeFloor,
      snap,
    );
    const drive = this.phase === "racing" && this.vehicle ? this.driveCamera : null;
    const drivePose = drive && this.vehicle
      ? drive.step(state, this.vehicle.physicsSnapshot.orientation, this.routeGrade, probeFloor)
      : null;
    const pose = drivePose ?? chasePose;
    const owner: CameraOwner = drive ? (drivePose ? "drive-wasm" : "drive-ts-fallback")
      : this.chaseCamera.wasmCameraPath === "wasm" ? "chase-wasm"
      : this.chaseCamera.wasmCameraPath === "ts-fallback"
        ? "chase-ts-fallback"
        : "chase-ts";
    const camera = this.world.camera;
    if (pose.orientation) {
      this.cameraTarget.set(pose.targetX, pose.targetY, pose.targetZ);
      this.cameraRight.set(
        pose.orientation.rightX,
        pose.orientation.rightY,
        pose.orientation.rightZ,
      );
      this.cameraUp.set(
        pose.orientation.upX,
        pose.orientation.upY,
        pose.orientation.upZ,
      );
      this.cameraBack.set(
        -pose.orientation.forwardX,
        -pose.orientation.forwardY,
        -pose.orientation.forwardZ,
      );
      this.cameraBasis.makeBasis(
        this.cameraRight,
        this.cameraUp,
        this.cameraBack,
      );
      camera.position.set(pose.positionX, pose.positionY, pose.positionZ);
      camera.quaternion.setFromRotationMatrix(this.cameraBasis);
      if (Math.abs(camera.fov - pose.fov) > 0.001) {
        camera.fov = pose.fov;
        camera.updateProjectionMatrix();
      }
      this.recordCameraWrite(owner);
      return;
    }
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
    this.recordCameraWrite(owner);
  }

  private placeCamera(
    state: VehicleState, orbitYaw: number, distance: number, height: number,
    lookYaw: number, lookAhead: number, fov: number, lookHeight: number, leftOffset = 0,
    anchorY = state.y, owner: CameraOwner = "countdown-grid-ts",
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
    const cameraFloor = this.world.groundHeight(camera.position.x, anchorY, camera.position.z);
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
    this.recordCameraWrite(owner);
  }

  private finishRace(timeMs: number) {
    if (this.phase !== "racing" || !this.currentTrack || !this.currentKart || !this.vehicle) {
      return;
    }
    let bestLapMs = this.bestLap * 1000;
    if (this.vehicle.lastCommittedRace) {
      timeMs = Math.round(timeMs);
      bestLapMs = Math.round(bestLapMs);
    }
    this.phase = "finished";
    this.wrongWay.reset();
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
      bestLap: Math.min(previous?.bestLap ?? Infinity, bestLapMs),
      runs: (previous?.runs ?? 0) + 1,
      bestRun: isRecord
        ? { laps: this.lapRule.laps, kartId: this.currentKart.id, collisionCount, nitroCount }
        : previous?.bestRun,
    };
    writePracticeRecords(this.records);
    this.roomRecordsChanged = true;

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
    else this.markCameraOwner("frozen");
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
            world.groundHeight,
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
      MathUtils.lerp(6.8, 7.5, arc), MathUtils.lerp(2.5, 1.85, arc), state.yaw, 0.18, fov, 0.77,
      0, state.y, "finish-ts");
  }

  private pause() {
    if (this.phase !== "racing") {
      return;
    }
    this.phase = "paused";
    this.resetRacingClock(false, true);
    this.kartView.setHeadlamps(false);
    this.hud.showPause();
    this.markCameraOwner("frozen");
  }

  suspendForOrientation() {
    if (this.orientationSuspended) return;
    this.orientationSuspended = true;
    this.input.setBlocked(true);
    this.resetRacingClock(false, true);
    this.markCameraOwner("frozen");
  }

  resumeFromOrientation() {
    if (!this.orientationSuspended) return;
    this.orientationSuspended = false;
    this.input.setBlocked(false);
    this.resetRacingClock(false, true);
  }

  private resume() {
    if (this.phase !== "paused") {
      return;
    }
    this.phase = "racing";
    this.lastFrame = performance.now();
    this.resetRacingClock(false, true);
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
    this.frameClockActive = false;
    this.resetRacingClock(true);
    this.finishPlayback = null;
    this.releasePendingEquipment();
    this.phase = "menu";
    this.markCameraOwner("none");
    this.clearLoadError();
    this.endLaunch();
    this.input.releaseAll();
    this.hud.hide();
    this.kartView.setVisible(false);
    this.kartView.resetTrail();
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
    const surface = this.world.kartSimTrack ?? collision;
    if (automatic) {
      const index = automaticRecoveryIndex(route, surface, this.lastGroundedRouteIndex);
      const point = route.points[index];
      sample = route.query(point.p[0], point.p[2], index, point.p[1]);
    }
    let resetHeight = surface.groundHeight(sample.x, sample.y, sample.z);
    if (resetHeight === null) {
      for (let offset = 0; offset < route.points.length; offset++) {
        const index = sample.index - offset;
        const point = route.pointAt(index);
        resetHeight = surface.groundHeight(...point.p);
        if (resetHeight !== null) {
          sample = route.query(point.p[0], point.p[2], index, resetHeight);
          break;
        }
      }
    }
    const yaw = Math.atan2(sample.forward[0], sample.forward[2]);
    const height = resetHeight ?? sample.y;
    this.wrongWay.reset();
    this.vehicle.resetPose(sample.x, height, sample.z, yaw);
    this.lastRacePosition = [sample.x, height, sample.z];
    this.offCourseSeconds = 0;
    this.routeGrade = route.sampleGrade(sample);
    this.chaseCamera.reset(yaw, height, this.routeGrade.grade);
    this.driveCamera?.reset();
    this.markCameraOwner("reset-hold");
    if (Math.abs(sample.s - this.previousProgress) > route.length * 0.5) this.lapArmed = false;
    this.previousProgress = sample.s;
    this.routeHint = sample.index;
    this.lastGroundedRouteIndex = sample.index;
    this.kartView.resetTrail();
    this.world.skidMarks?.tick(0, false, null);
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
    if (document.documentElement.classList.contains("is-orientation-gate")) return;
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
    const gf3044Vehicle = () => this.vehicle instanceof KartVehicle ? this.vehicle : null;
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
          physicsEngine: this.vehicle instanceof KartSimVehicle ? "kartsim" : this.vehicle ? "gf3044" : null,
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
          driftPhase: state?.driftPhase ?? "none",
          suspension: state?.suspension ?? null,
          finishParked: this.finishPlayback?.parked ?? false,
          headlampsLit: this.kartView.headlampsLit,
          skidMarks: this.world.skidMarks?.inspect() ?? null,
          wasmCameraVersion: this.chaseCamera.wasmCameraVersion,
          wasmCameraPath: this.chaseCamera.wasmCameraPath,
          wasmCameraActive: this.chaseCamera.wasmCameraActive,
          cameraOwner: this.cameraOwner,
        };
      },
      frameClock: () => ({
        enabled: GF3044_WASM_FRAME_CLOCK_QUERY,
        moduleReady: this.frameClock !== null,
        active: this.frameClockActive,
        loadFailed: this.frameClockLoadFailed,
        stats: {
          ...this.frameClockStats,
          lastStepsMs: [...this.frameClockStats.lastStepsMs],
        },
      }),
      inputState: () => ({ ...this.input.snapshot() }),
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
      gf3044WasmStats: () => getGf3044WasmStats(),
      gf3044VehicleStepStats: () => this.vehicleStep?.stats() ?? null,
      gf3044NativeAttitudeStats: () => gf3044Vehicle()?.gf3044NativeAttitudeStats() ?? null,
      gf3044NativeSupportStats: () => gf3044Vehicle()?.gf3044NativeSupportStats() ?? null,
      gf3044SceneRayStats: () => this.sceneRay?.stats() ?? null,
      gf3044DriveCameraStats: () => this.driveCamera?.stats() ?? null,
      gf3044CoreShadowStats: () =>
        gf3044Vehicle()?.gf3044CoreShadowStats() ?? null,
      gf3044RaceCoreStats: () =>
        this.vehicle?.raceCoreActive ? this.raceCore?.stats() ?? null : null,
      gf3044RaceCoreMechanics: () =>
        this.vehicle?.raceCoreActive ? this.raceCore?.mechanicState() ?? null : null,
      gf3044RaceCoreSnapshot: () => {
        if (!this.vehicle?.raceCoreActive) return null;
        const frame = this.vehicle.raceCoreDebugFrame();
        return frame ? {
          vehicle: frame.state,
          race: frame.race,
          camera: frame.camera,
        } : null;
      },
      gf3044RaceCoreFault: () => gf3044Vehicle()?.raceCoreFaultReason ?? null,
      cameraTrace: () => this.cameraTrace.map((frame) => ({
        ...frame,
        position: [...frame.position] as [number, number, number],
        quaternion: [...frame.quaternion] as [number, number, number, number],
      })),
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
      camera: this.world.camera,
      game: this,
    };
  }
}
