import type { AudioManager } from "../game/audio";
import type { Gf3044RaceState } from "../game/gf3044-race-core";
import type { Vec3 } from "../types";
import type { Hud } from "./hud";

const MAX_HEADING_COS = -0.5;
const MIN_REVERSE_SPEED = Math.fround(20 / 3.6);
const SHOW_MS = 1_000;
const HIDE_MS = 300;

type Motion = Pick<Gf3044RaceState, "yaw" | "pitch" | "vx" | "vy" | "vz">;

export function drivingWrongWay(forward: Readonly<Vec3>, motion: Motion) {
  const [courseX, courseY, courseZ] = forward;
  const length = Math.hypot(courseX, courseY, courseZ);
  if (!(length > 1e-6)) return false;
  const { yaw, pitch, vx, vy, vz } = motion;
  const heading = (Math.sin(yaw) * courseX + Math.cos(yaw) * courseZ) * Math.cos(pitch)
    + Math.sin(pitch) * courseY;
  const speed = vx * courseX + vy * courseY + vz * courseZ;
  return Math.fround(heading / length) <= MAX_HEADING_COS && speed / length <= -MIN_REVERSE_SPEED;
}

export class WrongWayWarning {
  private active = false;
  private lastMs = -1;
  private changingSinceMs?: number;

  constructor(
    private readonly hud: Pick<Hud, "setWrongWay">,
    private readonly audio: Pick<AudioManager, "sfx">,
  ) {}

  update(timeMs: number, forward: Readonly<Vec3>, motion: Motion, audible = true) {
    if (!Number.isFinite(timeMs) || timeMs < 0) return this.reset();
    if (timeMs === this.lastMs) return;
    if (timeMs < this.lastMs) this.reset();
    this.lastMs = timeMs;
    const wrong = drivingWrongWay(forward, motion);
    if (wrong === this.active) {
      this.changingSinceMs = undefined;
      return;
    }
    this.changingSinceMs ??= timeMs;
    if (timeMs - this.changingSinceMs < (wrong ? SHOW_MS : HIDE_MS)) return;
    this.changingSinceMs = undefined;
    this.active = wrong;
    this.hud.setWrongWay(wrong);
    if (wrong && audible) this.audio.sfx("wrongWay");
  }

  reset() {
    if (this.active) this.hud.setWrongWay(false);
    this.active = false;
    this.lastMs = -1;
    this.changingSinceMs = undefined;
  }
}
