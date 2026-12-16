import { Box3, Material, Mesh, NotEqualStencilFunc, ReplaceStencilOp, SkinnedMesh, Vector3 } from "three";
import type { TrackInfo, Vec3 } from "../types";
import { AudioManager } from "../game/audio";
import { getSelectableCharacters, loadCharacterCatalog } from "../game/character-catalog";
import { getSelectableKarts, loadKartCatalog } from "../game/kart-catalog";
import { resolveKartTuning } from "../game/kart-tuning";
import { modelOutlinesEnabled } from "../game/model-outline";
import { KartView } from "../game/kart-view";
import { KartVehicle, type VehicleState } from "../game/vehicle";
import { RaceWorld } from "../game/world";
import { skidMarkEmissionWanted } from "../game/skid-marks";
import type { Gf3044RaceFrame } from "../game/gf3044-race-core";
import { GRID_SIGNALS, Hud } from "../ui/hud";
import { readHudEra } from "../ui/hud-era";
import { WrongWayWarning } from "../ui/wrong-way-warning";
import { COUNTDOWN_MS, MAX_SEATS, STEP_MS, type RemoteBody, type RaceSpec } from "./protocol";
import type { RenderFrame } from "./timeline";
import { formatTime } from "../util/format";
import { nickname, RaceStandings } from "./race-standings";
import { teams } from "./ui";
import "./race.css";

const characters = ["dao", "bazzi", "dizni", "ethi", "kephi", "marid", "mos", "uni"];

function elementVisible(element: HTMLElement) {
  if (!element.offsetWidth || !element.offsetHeight) return false;
  if (typeof element.checkVisibility === "function") {
    return element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
  }
  for (let node: HTMLElement | null = element; node; node = node.parentElement) {
    const style = getComputedStyle(node);
    if (style.visibility !== "visible" || style.opacity === "0") return false;
  }
  return true;
}

function laps(steps: number[]) {
  return steps.map((step, i) => (step - (steps[i - 1] ?? 0)) * STEP_MS);
}

// Only presentation data is reconstructed here. Prediction uses the original wire bodies.
function remoteState(body: RemoteBody, step: number): VehicleState {
  const { x, y, z, vx, vz, yaw, pitch, roll, verticalSpeed, grounded } = body;
  const boostKind = body.boostKind === 1 ? "start" : body.boostKind === 3 ? "nitro" :
    body.boostKind === 2 || body.boostKind === 4 ? "drift" : "none";
  return {
    x, y, z, yaw, roll, yawRate: body.yawRate, rollRate: 0,
    suspension: { grounded, pitch, roll, verticalSpeed, travel: [], heave: 0, surfaceHeight: grounded ? y : null,
      frontContact: 0, rearContact: 0 },
    speed: vx * Math.sin(yaw) + vz * Math.cos(yaw),
    lateralSpeed: vx * Math.cos(yaw) - vz * Math.sin(yaw),
    planarSpeed: Math.hypot(vx, vz), worldSpeed: Math.hypot(vx, vz, verticalSpeed),
    drifting: body.drifting, driftPose: body.driftPose,
    driftPhase: body.driftPhase === 1 ? "trigger" : body.driftPhase === 2 ? "active" :
      body.driftPhase === 3 ? "decay" : "none",
    boostKind, lastBoostKind: boostKind, boosting: body.boostRemaining > 0,
    boostElapsed: body.boostElapsed, boostRemaining: body.boostRemaining,
    gauge: body.gauge01, n2oCharges: body.n2o, lap: body.lap, time: step * STEP_MS / 1000,
    boostCount: 0, miniBoostCount: 0, nitroCount: 0, collisionCount: 0, impactSpeed: 0,
    progress: 0, lapProgress: 0, lateralOffset: 0,
  };
}

class CarView extends KartView {
  private originals = new Map<Material, Pick<Material,
    "transparent" | "opacity" | "depthWrite" | "stencilWrite" | "stencilRef" | "stencilFunc" | "stencilZPass">>();
  resetSeq?: number;
  readonly tag = new Vector3();
  private height = 0;

  measureHeight() {
    // Measure once in model space. A kart with no rider uses its own roof.
    this.model.updateWorldMatrix(true, true);
    const inverse = this.model.matrixWorld.clone().invert();
    const bounds = new Box3();
    const part = new Box3();
    this.model.traverseVisible(node => {
      if (!(node instanceof Mesh) || node.userData.role || [node.material].flat().some(m => m.transparent)) return;
      const shape = node instanceof SkinnedMesh ? node : node.geometry;
      if (!shape.boundingBox) shape.computeBoundingBox();
      part.copy(shape.boundingBox!).applyMatrix4(inverse.clone().multiply(node.matrixWorld));
      bounds.union(part);
    });
    this.height = bounds.isEmpty() ? 2.1 : bounds.max.y;
  }

  projectTag() {
    this.model.localToWorld(this.tag.set(0, this.height, 0));
  }

  ghost(enabled: boolean) {
    if (enabled === !!this.originals.size) return;
    if (enabled) {
      this.root.traverse(node => {
        if (!(node instanceof Mesh)) return;
        for (const material of [node.material].flat()) {
          if (this.originals.has(material)) continue;
          const { transparent, opacity, depthWrite, stencilWrite, stencilRef, stencilFunc, stencilZPass } = material;
          this.originals.set(material, { transparent, opacity, depthWrite, stencilWrite, stencilRef, stencilFunc, stencilZPass });
          // Faded bodies no longer write depth. Mark their pixels so the later
          // shell only blends once along the rim, never over the interior.
          if (!transparent && this.rigInfo?.outlineCount) {
            material.stencilWrite = true;
            material.stencilRef = 1;
            material.stencilZPass = ReplaceStencilOp;
            if (node.userData.outline) material.stencilFunc = NotEqualStencilFunc;
          }
          material.transparent = true;
          material.depthWrite = false;
          material.opacity *= .45;
          material.needsUpdate = true;
        }
      });
    } else {
      for (const [material, values] of this.originals) {
        Object.assign(material, values);
        material.needsUpdate = true;
      }
      this.originals.clear();
    }
  }
}

export class RaceView {
  readonly world: RaceWorld;
  readonly audio = new AudioManager();
  readonly hud: Hud;
  private readonly wrongWay: WrongWayWarning;
  private readonly hudEra = readHudEra();
  private readonly karts = new Map<number, CarView>();
  private readonly markers: SVGCircleElement[];
  private readonly standings: RaceStandings;
  private targetLaps = 0;
  private followed = -1;
  private trackId = "";
  private contactSeq = 0;
  private readonly badge: HTMLElement;
  private readonly place: HTMLElement;
  private readonly treads = Array.from({ length: 4 }, () => new Vector3());
  private previous?: Gf3044RaceFrame;
  private beat: number = GRID_SIGNALS.length;
  private lastRender = 0;
  private watching = false;

  constructor(canvas: HTMLCanvasElement, private readonly root: HTMLElement, menu: () => void, reset: () => void) {
    this.world = new RaceWorld(canvas, false, modelOutlinesEnabled());
    this.hud = new Hud(root, {
      onPause: menu, onResume: menu, onQuit: menu, onRestart: menu, onCancelLoad: menu, onRetry: menu,
      onReset: reset,
      onToggleMute: () => this.audio.toggleMute(),
      onFullscreen: () => {
        if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
        else void document.documentElement.requestFullscreen?.().catch(() => {});
      },
    });
    this.wrongWay = new WrongWayWarning(this.hud, this.audio);
    this.hud.mount();
    root.classList.add("duel-race");
    const pause = root.querySelector<HTMLButtonElement>('[data-hud-action="pause"]')!;
    pause.title = "菜单（Esc）";
    pause.setAttribute("aria-label", "比赛菜单");
    this.place = root.querySelector(".race-place")!;
    this.badge = document.createElement("div");
    this.badge.className = "duel-rival";
    const hud = root.querySelector<HTMLElement>(".race-hud")!;
    hud.append(this.badge);
    this.standings = new RaceStandings(hud);
    this.markers = Array.from({ length: MAX_SEATS }, (_, seat) => {
      const marker = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      marker.dataset.seat = String(seat);
      marker.setAttribute("r", "3");
      marker.setAttribute("fill", teams[seat]);
      marker.setAttribute("stroke", "#fff");
      root.querySelector("[data-minimap-road]")!.append(marker);
      return marker;
    });
    this.hud.hide();
  }

  async load(spec: RaceSpec) {
    const [tracks, catalog, riders] = await Promise.all([
      fetch("/assets/tracks.json").then(response => response.json() as Promise<TrackInfo[]>),
      loadKartCatalog().then(getSelectableKarts), loadCharacterCatalog().then(getSelectableCharacters),
    ]);
    const track = tracks.find(entry => entry.id === spec.trackId);
    if (!track) throw Error("赛道资源不完整");
    for (const [seat, view] of this.karts) {
      view.ghost(false);
      if (!spec.entries.some(entry => entry.seat === seat)) {
        view.dispose();
        this.karts.delete(seat);
      }
    }
    const tasks = spec.entries.map(async ({ seat, kartId }) => {
      const kart = catalog.find(entry => entry.id === kartId);
      const rider = riders.find(entry => entry.id === characters[seat]);
      if (!kart?.metaUrl || !rider) throw Error("车手资源不完整");
      const view = this.karts.get(seat) ?? new CarView(this.world.scene);
      this.karts.set(seat, view);
      await view.load(kart, undefined, rider);
      if (view.kart?.id !== kartId || !view.meta) throw Error("车辆资源不完整");
      view.measureHeight();
    });
    if (this.trackId !== track.id) {
      this.trackId = "";
      tasks.push(this.world.load(track, () => {}).then(() => {
        this.standings.setTrack(this.world.trackRoot);
        this.trackId = track.id;
      }));
    }
    const loaded = await Promise.allSettled([...tasks, this.hud.prepareEra(this.hudEra)]);
    for (const result of loaded) if (result.status === "rejected") throw result.reason;
  }

  start(seat: number, spec: RaceSpec) {
    for (const marker of this.markers) marker.style.display = "none";
    this.targetLaps = spec.laps;
    this.standings.reset();
    this.badge.textContent = "";
    this.followed = -1;
    this.contactSeq = 0;
    this.watch(false);
    this.lastRender = 0;
    this.beat = GRID_SIGNALS.length;
    this.previous = undefined;
    this.follow(seat);
    this.world.resize();
    this.world.skidMarks?.clear();
    for (const [index, view] of this.karts) {
      view.resetSeq = undefined;
      view.resetTrail();
      view.setVisible(true);
      view.setGroundTrailEnabled(index !== seat || this.world.skidMarks === null);
    }
    this.audio.playRace(this.world.track!.music);
  }

  async prepareGrid() {
    const signals = [...this.root.querySelectorAll<HTMLImageElement>("[data-signal]")];
    const minimap = new Image();
    minimap.src = `/assets/${this.world.track!.minimap}`;
    await Promise.all([...signals, minimap].map(image => image.decode()));
  }

  gridVisible() {
    const renderer = this.world.renderer;
    if (renderer.getContext().isContextLost()) throw Error("比赛画面加载失败");
    return elementVisible(renderer.domElement) && elementVisible(this.place);
  }

  private follow(seat: number) {
    if (seat === this.followed) return;
    this.wrongWay.reset();
    this.followed = seat;
    const view = this.karts.get(seat)!;
    const meta = view.meta;
    const kartId = view.kart!.id;
    this.hud.show(this.world.track!, {
      kartId, targetLaps: this.targetLaps, speedChannel: "cn-s7", hudEra: this.hudEra,
      nitroCapacity: resolveKartTuning("cn-s7", kartId, meta).tuning.n2oCapacity,
      tachometerName: meta?.parameters?.TachometerName,
    });
    this.hud.setMuted(this.audio.isMuted());
    this.hud.setGridPreview(false);
    this.hud.setMapEnabled(true);
    const portrait = this.hud.portraitCanvas;
    if (portrait) view.drawPortrait(this.world.renderer, portrait);
    this.audio.setKartEngine(meta?.parameters?.EngineSound);
  }

  stop() {
    this.wrongWay.reset();
    this.standings.reset();
    this.badge.textContent = "";
    this.hud.hide();
    this.audio.stopRace();
  }

  private watch(enabled: boolean) {
    this.watching = enabled;
    this.badge.closest(".race-hud")!.classList.toggle("duel-watching", enabled);
  }

  private feedback({ confirmed, snapshot }: RenderFrame) {
    const previous = this.previous;
    const contact = this.contactSeq !== snapshot.local.contactSeq;
    this.contactSeq = snapshot.local.contactSeq;
    this.previous = confirmed;
    if (!previous || previous.state.step === confirmed.state.step) return;
    const { state, race } = confirmed;
    if (contact || state.collisionCount > previous.state.collisionCount) {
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
    if (race.lap <= previous.race.lap) return;
    const times = laps(snapshot.local.lapSteps);
    if (race.finished) {
      this.audio.sfx("finish");
      return;
    }
    this.hud.noticeLap(times.length, times.at(-1)!, times.at(-1) === Math.min(...times));
    if (race.lap === this.targetLaps - 1) {
      this.audio.sfx("finalLap");
    }
  }

  private updateWrongWay({ confirmed, snapshot, watching }: RenderFrame, body?: RemoteBody, forward?: Vec3) {
    if (snapshot.step <= 0 || snapshot.step >= snapshot.deadline) return this.wrongWay.reset();
    if (watching) {
      if (!body || !forward || body.finished || body.dnf || body.disconnected) return this.wrongWay.reset();
      this.wrongWay.update(snapshot.step * STEP_MS, forward, {
        yaw: body.yaw, pitch: body.pitch, vx: body.vx, vy: body.verticalSpeed, vz: body.vz,
      }, false);
      return;
    }
    if (snapshot.local.disconnected || confirmed.race.finished) return this.wrongWay.reset();
    this.wrongWay.update(confirmed.state.step * STEP_MS, confirmed.race.forward, confirmed.state);
  }

  render(frame: RenderFrame, at: number, names: Map<number, string>) {
    const { seat, elapsed, snapshot, local, remotes, follow, watching } = frame;
    const own = snapshot.local;
    const target = follow?.seat ?? seat;
    this.follow(target);
    if (this.watching !== watching) this.watch(watching);
    const delta = this.lastRender ? Math.min(0.1, Math.max(0, (at - this.lastRender) / 1000)) : 0;
    this.lastRender = at;
    const beat = elapsed >= 1000 ? -1 : Math.min(3, Math.max(0, Math.ceil(-elapsed / 1000)));
    if (elapsed >= -COUNTDOWN_MS && beat < this.beat) {
      if (beat < 0) this.hud.hideCountdown();
      else {
        this.hud.showCountdown(GRID_SIGNALS[beat]);
        this.audio.sfx(beat ? "countdown" : "countGo");
      }
      this.beat = beat;
    }
    const { route, camera, collision, skidMarks } = this.world;
    const ground = collision!.groundHeight.bind(collision);
    const map = this.world.track!.minimapProjection;
    const body = remotes.find(remote => remote.seat === target);
    const ownState = KartVehicle.raceCoreState(local);
    let state = ownState;
    let followedForward: Vec3 | undefined;
    const focus = body ?? ownState;
    for (const [index, view] of this.karts) {
      const remote = remotes.find(other => other.seat === index);
      const sample = remote ? remoteState(remote, snapshot.step) : ownState;
      const visible = remote ? !remote.dnf && !remote.finished : !watching;
      const reset = remote?.resetSeq ?? own.resetSeq;
      const snap = !delta || reset !== view.resetSeq;
      if (index === target && reset !== view.resetSeq) this.wrongWay.reset();
      view.resetSeq = reset;
      if (snap) view.resetTrail();
      view.setVisible(visible);
      if (visible) {
        const segment = route!.query(sample.x, sample.z, remote?.routeIndex ?? local.race.routeIndex, sample.y);
        if (index === target && remote) followedForward = segment.forward;
        view.ghost(remote ? remote.protected || remote.disconnected : own.protected);
        view.update(sample, delta, segment, -(remote?.steer ?? local.state.steer), ground, snap,
          remote?.throttle ?? !!local.state.throttle);
        view.projectTag();
      }
      if (index === target) state = sample;
      if (map) {
        const x = 128 + (sample.x - map.centerX) * map.scale;
        const y = 128 + (sample.z + map.centerY) * map.scale;
        if (index === target) this.hud.setMinimap(x, y, sample.yaw);
        const marker = this.markers[index];
        marker.style.display = visible && index !== target ? "" : "none";
        if (visible && index !== target) {
          // Keep nearby markers outside the arrow and distant ones inside the cropped map.
          const dx = (sample.x - focus.x) * map.scale;
          const dy = (sample.z - focus.z) * map.scale;
          const radius = Math.hypot(dx, dy);
          const scale = radius ? Math.min(23, Math.max(10, radius)) / radius : 1;
          marker.setAttribute("cx", String(x + dx * (scale - 1)));
          marker.setAttribute("cy", String(y + dy * (scale - 1)));
        }
      }
    }
    const pose = follow?.camera ?? local.camera;
    camera.position.set(pose.x, pose.y, pose.z);
    camera.up.set(pose.upX, pose.upY, pose.upZ);
    camera.lookAt(pose.targetX, pose.targetY, pose.targetZ);
    if (camera.fov !== pose.fov) {
      camera.fov = pose.fov;
      camera.updateProjectionMatrix();
    }
    if (skidMarks && !watching) {
      const emit = skidMarkEmissionWanted({
        drifting: state.drifting, grounded: state.suspension?.grounded !== false,
        planarSpeed: state.planarSpeed, lateralSpeed: state.lateralSpeed,
        forwardSpeed: state.speed, allowOnSurface: true,
      });
      const valid = emit && this.karts.get(seat)!.rearTreadWorldPositions(this.treads, state, ground);
      skidMarks.tick(delta, !!valid, valid ? this.treads : null);
    }
    this.feedback(frame);
    const times = laps(follow?.lapSteps ?? own.lapSteps);
    this.updateWrongWay(frame, body, followedForward);
    this.hud.setRaceCounts(follow?.collisionCount ?? state.collisionCount, follow?.nitroCount ?? state.nitroCount);
    this.hud.setLap(Math.min(this.targetLaps, times.length + 1), this.targetLaps);
    this.hud.setTime(Math.max(0, Math.min(elapsed, snapshot.step * STEP_MS + 200)), elapsed >= 0);
    this.hud.setBestLap(times.length ? Math.min(...times) : null);
    this.hud.setSpeed((follow?.worldSpeed ?? state.worldSpeed) * 3.6);
    this.hud.setGauge(state.gauge, state.n2oCharges);
    this.hud.setDrift(state.drifting, state.gauge);
    this.hud.setBoost(state.boostKind === "start" || state.boostKind === "nitro", state.boostKind === "nitro");
    const rank = snapshot.remotes.find(remote => remote.seat === target)?.rank ?? own.rank;
    const count = remotes.length + 1;
    this.place.dataset.rank = String(rank ?? "—");
    this.place.style.setProperty("--rank", String(rank ?? 1));
    this.place.style.setProperty("--racers", String(count));
    this.place.setAttribute("aria-label", rank ? "第 " + rank + " 名，共 " + count + " 位车手" : "未完赛");
    const seconds = Math.ceil((snapshot.deadline - snapshot.step) * STEP_MS / 1000);
    const score = own.finishStep ? formatTime(own.finishStep * STEP_MS) : "DNF";
    const label = follow ? "观赛　" + nickname(names, target) : "等待结算";
    const text = watching ? score + "　" + label + "　" + seconds + "s"
      : seconds <= 30 ? seconds + "s" : "";
    if (this.badge.textContent !== text) this.badge.textContent = text;
    if (this.badge.hidden !== !text) this.badge.hidden = !text;
    this.standings.update(snapshot, names);
    this.standings.project(camera, elapsed >= 1000 ? remotes : [], target, this.karts);
    this.audio.update(delta, state.planarSpeed, body?.throttle ?? !!local.state.throttle, state.drifting, state.boosting);
    this.world.update(delta, elapsed >= 0);
    this.world.render();
  }
}
