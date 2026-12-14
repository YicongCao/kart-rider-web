import { Vector3 } from "three";
import type { TrackInfo } from "../types";
import { AudioManager } from "../game/audio";
import { getSelectableCharacters, loadCharacterCatalog } from "../game/character-catalog";
import { getSelectableKarts, loadKartCatalog } from "../game/kart-catalog";
import { resolveKartTuning } from "../game/kart-tuning";
import { KartView } from "../game/kart-view";
import { KartVehicle } from "../game/vehicle";
import { RaceWorld } from "../game/world";
import { skidMarkEmissionWanted } from "../game/skid-marks";
import type { Gf3044RaceFrame } from "../game/gf3044-race-core";
import { GRID_SIGNALS, Hud } from "../ui/hud";
import { DRIVERS, STEP_MS } from "./protocol";
import type { RenderFrame } from "./timeline";
import "./race.css";

export class RaceView {
  readonly world: RaceWorld;
  readonly audio = new AudioManager();
  readonly hud: Hud;
  private readonly karts: KartView[];
  private readonly badge: HTMLElement;
  private readonly place: HTMLElement;
  private readonly rival: SVGCircleElement;
  private readonly treads = Array.from({ length: 4 }, () => new Vector3());
  private previous?: Gf3044RaceFrame;
  private beat = -1;
  private lastRender = 0;
  private watching = false;
  private seat = 0;

  constructor(canvas: HTMLCanvasElement, root: HTMLElement, menu: () => void, reset: () => void) {
    this.world = new RaceWorld(canvas, false);
    this.karts = [new KartView(this.world.scene), new KartView(this.world.scene)];
    this.hud = new Hud(root, {
      onPause: menu, onResume: menu, onQuit: menu, onRestart: menu, onCancelLoad: menu, onRetry: menu,
      onReset: reset,
      onToggleMute: () => this.audio.toggleMute(),
      onFullscreen: () => {
        if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
        else void document.documentElement.requestFullscreen?.().catch(() => {});
      },
    });
    this.hud.mount();
    root.classList.add("duel-race");
    const pause = root.querySelector<HTMLButtonElement>('[data-hud-action="pause"]')!;
    pause.title = "菜单（Esc）";
    pause.setAttribute("aria-label", "比赛菜单");
    this.place = root.querySelector(".race-place")!;
    this.badge = document.createElement("div");
    this.badge.className = "duel-rival";
    root.querySelector(".race-hud")!.append(this.badge);
    this.rival = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    this.rival.setAttribute("r", "4.5");
    this.rival.setAttribute("fill", "#34e3ff");
    this.rival.setAttribute("stroke", "#052258");
    root.querySelector("[data-minimap-road]")!.append(this.rival);
    this.hud.hide();
  }

  async load() {
    const [tracks, catalog, characters] = await Promise.all([
      fetch("/assets/tracks.json").then(response => response.json() as Promise<TrackInfo[]>),
      loadKartCatalog(), loadCharacterCatalog(),
    ]);
    const track = tracks.find(entry => entry.id === "village_I04");
    const kart = getSelectableKarts(catalog).find(entry => entry.id === "cotton6");
    const riders = getSelectableCharacters(characters);
    if (!track || !kart) throw Error("对战资源不完整");
    await Promise.all([
      this.world.load(track, () => {}),
      this.hud.prepareEra("early"),
      ...this.karts.map((view, seat) => {
        const rider = riders.find(entry => entry.id === ["dao", "bazzi"][seat]);
        if (!rider) throw Error("车手资源不完整");
        return view.load(kart, undefined, rider);
      }),
    ]);
  }

  start(seat: number) {
    this.seat = seat;
    this.watch(false);
    this.lastRender = 0;
    this.beat = -1;
    this.previous = undefined;
    const track = this.world.track!;
    const meta = this.karts[seat].meta;
    this.hud.show(track, {
      kartId: "cotton6", targetLaps: 3, speedChannel: "cn-s7", hudEra: "early",
      nitroCapacity: resolveKartTuning("cn-s7", "cotton6", meta).tuning.n2oCapacity,
      tachometerName: meta?.parameters?.TachometerName,
    });
    this.hud.setMuted(this.audio.isMuted());
    this.hud.setGridPreview(false);
    this.hud.setMapEnabled(true);
    this.world.resize();
    this.world.skidMarks?.clear();
    for (const [index, view] of this.karts.entries()) {
      view.resetTrail();
      view.setVisible(true);
      view.setGroundTrailEnabled(index !== seat || this.world.skidMarks === null);
    }
    const portrait = this.hud.portraitCanvas;
    if (portrait) this.karts[seat].drawPortrait(this.world.renderer, portrait);
    this.audio.setKartEngine(meta?.parameters?.EngineSound);
    this.audio.playRace(track.music);
  }

  stop() {
    this.hud.hide();
    this.audio.stopRace();
  }

  private watch(enabled: boolean) {
    this.watching = enabled;
    this.badge.closest(".race-hud")!.classList.toggle("duel-watching", enabled);
  }

  private feedback({ confirmed, snapshot, seat }: RenderFrame) {
    const previous = this.previous;
    this.previous = confirmed;
    if (!previous || previous.state.step === confirmed.state.step) return;
    const { state, race } = confirmed;
    if (state.collisionCount > previous.state.collisionCount) {
      this.hud.flashImpact();
      this.audio.sfx(state.impactSpeed >= 10 ? "crash" : "collide");
    }
    if (state.resetCount > previous.state.resetCount) {
      this.hud.flashReset();
      this.audio.sfx("reset");
    }
    if (state.boostCount > previous.state.boostCount) {
      this.audio.sfx(state.boostKind === 1 ? "boostStart" : state.boostKind === 3 ? "booster" : "boostDrift");
    }
    if (state.n2o + state.nitroCount > previous.state.n2o + previous.state.nitroCount) {
      this.hud.showNitroAcquired(state.n2o);
    }
    if (race.wrongWay && !previous.race.wrongWay) this.audio.sfx("wrongWay");
    if (race.lap <= previous.race.lap) return;
    const laps = snapshot.drivers[seat].laps;
    if (race.finished) {
      this.audio.sfx("finish");
      return;
    }
    this.hud.noticeLap(laps.length, laps.at(-1)!, laps.at(-1) === Math.min(...laps));
    if (race.lap === 2) {
      this.hud.showFinalLap();
      this.audio.sfx("finalLap");
    }
  }

  render(frame: RenderFrame, at: number, connected: boolean) {
    const { seat, frames, elapsed, snapshot } = frame;
    const own = snapshot.drivers[seat];
    const other = snapshot.drivers[1 - seat];
    const follow = own.laps.length === 3 || own.dnf ? 1 - seat : seat;
    const changing = this.watching !== (follow !== seat);
    if (changing) this.watch(follow !== seat);
    const delta = this.lastRender ? Math.min(0.1, Math.max(0, (at - this.lastRender) / 1000)) : 0;
    this.lastRender = at;
    const beat = elapsed > 1000 ? -1 : Math.min(3, Math.max(0, Math.ceil(-elapsed / 1000)));
    if (beat !== this.beat) {
      if (beat < 0) this.hud.hideCountdown();
      else {
        this.hud.showCountdown(GRID_SIGNALS[beat]);
        this.audio.sfx(beat ? "countdown" : "countGo");
      }
      this.beat = beat;
    }
    const { route, camera, collision, skidMarks } = this.world;
    const ground = collision!.groundHeight.bind(collision);
    const cars = frames.map((sample, index) => {
      const state = KartVehicle.raceCoreState(sample);
      const segment = route!.query(state.x, state.z, sample.race.routeIndex, state.y);
      const view = this.karts[index];
      view.setVisible(!snapshot.drivers[index].dnf);
      view.update(state, delta, segment, -sample.state.steer, ground, !delta, !!sample.state.throttle);
      return state;
    });
    const state = cars[follow];
    const pose = frames[follow].camera;
    camera.position.set(pose.x, pose.y, pose.z);
    camera.up.set(pose.upX, pose.upY, pose.upZ);
    camera.lookAt(pose.targetX, pose.targetY, pose.targetZ);
    if (camera.fov !== pose.fov) {
      camera.fov = pose.fov;
      camera.updateProjectionMatrix();
    }
    if (skidMarks && !this.watching) {
      const emit = skidMarkEmissionWanted({
        drifting: state.drifting, grounded: state.suspension?.grounded !== false,
        planarSpeed: state.planarSpeed, lateralSpeed: state.lateralSpeed,
        forwardSpeed: state.speed, allowOnSurface: true,
      });
      const valid = emit && this.karts[seat].rearTreadWorldPositions(this.treads, state, ground);
      skidMarks.tick(delta, !!valid, valid ? this.treads : null);
    }
    this.feedback(frame);
    const driver = snapshot.drivers[follow];
    this.hud.setWrongWay(frames[follow].race.wrongWay);
    this.hud.setRaceCounts(state.collisionCount, state.nitroCount);
    this.hud.setLap(Math.min(3, driver.laps.length + 1), 3);
    this.hud.setTime(Math.max(0, Math.min(elapsed, snapshot.step * STEP_MS + 200)), elapsed >= 0);
    this.hud.setBestLap(driver.laps.length ? Math.min(...driver.laps) : null);
    this.hud.setSpeed(state.worldSpeed * 3.6);
    this.hud.setGauge(state.gauge, state.n2oCharges);
    this.hud.setDrift(state.drifting, state.gauge);
    this.hud.setBoost(state.boostKind === "start" || state.boostKind === "nitro", state.boostKind === "nitro");
    const map = this.world.track!.minimapProjection;
    if (map) {
      const point = (index: number) => [
        128 + (cars[index].x - map.centerX) * map.scale,
        128 + (cars[index].z + map.centerY) * map.scale,
      ];
      const [mapX, mapY] = point(follow);
      this.hud.setMinimap(mapX, mapY, state.yaw);
      const [rivalX, rivalY] = point(1 - follow);
      this.rival.setAttribute("cx", String(rivalX));
      this.rival.setAttribute("cy", String(rivalY));
      this.rival.style.display = snapshot.drivers[1 - follow].dnf ? "none" : "";
    }
    this.place.dataset.rank = String(own.rank);
    this.place.setAttribute("aria-label", `第 ${own.rank} 名，共 2 位车手`);
    const seconds = Math.ceil((snapshot.deadline - snapshot.step) * STEP_MS / 1000);
    const label = other.dnf ? "未完赛" : other.laps.length === 3 ? "已完赛" :
      connected ? `${other.laps.length + 1}/3 圈` : "掉线";
    const text = `${this.watching ? "观赛" : `第 ${other.rank} 名`}  ${DRIVERS[1 - seat]}  ${label}` +
      (seconds <= 30 ? `  ${seconds}s` : "");
    if (this.badge.textContent !== text) this.badge.textContent = text;
    this.audio.update(delta, state.planarSpeed, !!frames[follow].state.throttle, state.drifting, state.boosting);
    this.world.update(delta, elapsed >= 0);
    this.world.render();
  }
}
