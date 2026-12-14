import type { KartInput } from "../types";
import {
  replayInputFrame,
  type FrameReplayResult,
} from "./gf3044-frame-clock";

export type GameAction = "pause" | "reset" | "map" | "mute" | "confirm";
type ActionHandler = (action: GameAction, event: KeyboardEvent) => boolean | void;

type SteeringDirection = -1 | 0 | 1;

/**
 * Original input arbitration: the most recent left/right press owns steering.
 * Releasing an older direction while the newer one remains held must not
 * cancel the newer direction.
 */
export class SteeringOwnership {
  private owner: SteeringDirection = 0;
  private sequence = 0;
  private readonly held = new Map<
    string,
    { direction: Exclude<SteeringDirection, 0>; sequence: number }
  >();

  get steer(): SteeringDirection {
    return this.owner;
  }

  press(source: string, direction: Exclude<SteeringDirection, 0>): void {
    this.held.set(source, { direction, sequence: ++this.sequence });
    this.owner = direction;
  }

  release(source: string): void {
    if (!this.held.has(source)) return;
    this.held.delete(source);

    let latest: { direction: Exclude<SteeringDirection, 0>; sequence: number } | undefined;
    for (const held of this.held.values()) {
      if (latest === undefined || held.sequence > latest.sequence) {
        latest = held;
      }
    }
    this.owner = latest?.direction ?? 0;
  }

  clear(): void {
    this.held.clear();
    this.owner = 0;
  }
}

const BLOCKED_KEYS = new Set([
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Space",
  "ShiftLeft",
  "ShiftRight",
]);

export class InputController {
  private pressed = new Set<string>();
  private steering = new SteeringOwnership();
  private blocked = false;
  private readonly touchTargets = new Map<number, HTMLElement | null>();
  private sampled = this.snapshot();
  private sampledSince = -Infinity;
  private changes: { at: number; keys: KartInput }[] = [];
  private throttlePresses: number[] = [];
  private releasedAt = -Infinity;

  constructor(
    private readonly actionHandler: ActionHandler,
    private readonly onChange?: (keys: KartInput, at: number) => void,
  ) {
    window.addEventListener("keydown", this.onKeyDown, { passive: false });
    window.addEventListener("keyup", this.onKeyUp);
    window.addEventListener("blur", this.releaseAll);
  }

  bindTouch(root: HTMLElement) {
    for (const element of root.querySelectorAll<HTMLElement>("[data-control]")) {
      element.addEventListener("pointerdown", (event) => {
        event.preventDefault();
        if (this.blocked || event.timeStamp < this.releasedAt) return;
        element.setPointerCapture?.(event.pointerId);
        this.setTouch(event, element);
      });
      if (element.dataset.control === "left" || element.dataset.control === "right") {
        element.addEventListener("pointermove", (event) => {
          if (!this.touchTargets.has(event.pointerId) || event.timeStamp < this.releasedAt) return;
          const hit = document.elementFromPoint(event.clientX, event.clientY);
          const direction = hit?.closest<HTMLElement>('[data-control="left"], [data-control="right"]');
          this.setTouch(event, direction && root.contains(direction) ? direction : null);
        });
      }
      const release = (event: PointerEvent) => {
        if (!this.touchTargets.has(event.pointerId) || event.timeStamp < this.releasedAt) return;
        this.setTouch(event, null);
        this.touchTargets.delete(event.pointerId);
      };
      element.addEventListener("pointerup", release);
      element.addEventListener("pointercancel", release);
      element.addEventListener("lostpointercapture", release);
    }
  }

  takeThrottlePressInWindow(goAt: number, windowMs: number): number | undefined {
    const eligible = this.throttlePresses.find(
      (at) => Math.abs(at - goAt) <= windowMs + 1e-6,
    );
    this.throttlePresses.length = 0;
    return eligible;
  }

  setBlocked(blocked: boolean) {
    if (this.blocked === blocked) return;
    this.blocked = blocked;
    this.releaseAll();
  }

  snapshot(): KartInput {
    if (this.blocked) {
      return { throttle: false, brake: false, steer: 0, drift: false, boost: false };
    }
    return {
      throttle:
        this.pressed.has("KeyW") ||
        this.pressed.has("ArrowUp") ||
        this.pressed.has("touch:throttle"),
      brake:
        this.pressed.has("KeyS") ||
        this.pressed.has("ArrowDown") ||
        this.pressed.has("touch:brake"),
      steer: this.steering.steer,
      drift:
        this.pressed.has("ShiftLeft") ||
        this.pressed.has("ShiftRight") ||
        this.pressed.has("touch:drift"),
      boost:
        this.pressed.has("ControlLeft") ||
        this.pressed.has("ControlRight") ||
        this.pressed.has("Space") ||
        this.pressed.has("touch:boost"),
    };
  }

  // A throttle release and re-press can both arrive between animation frames.
  // Replay the intermediate states in order, giving each at least one physics tick.
  advanceFrame(
    start: number, end: number, tickMs: number,
    advance: (seconds: number, keys: KartInput) => void,
  ) {
    if (this.blocked) {
      this.changes.length = 0;
      return;
    }
    let cursor = start;
    let count = 0;
    for (const change of this.changes) {
      const at = Math.max(cursor, change.at, this.sampledSince + tickMs);
      if (at > end) break;
      if (at > cursor) advance((at - cursor) / 1000, this.sampled);
      this.sampled = change.keys;
      this.sampledSince = at;
      cursor = at;
      count++;
    }
    if (count) this.changes.splice(0, count);
    if (end > cursor) advance((end - cursor) / 1000, this.sampled);
  }

  /**
   * Replay buffered transitions through the GF3044 frame clock. Step sizes
   * come from `takeStep` (at most 2 ms, with a shorter trailing remainder);
   * input edges split the timeline at their recorded timestamps instead of
   * being padded to a full physics tick.
   */
  advanceFrameWithClock(
    start: number,
    end: number,
    takeStep: (maxStepMs: number) => number,
    advance: (seconds: number, keys: KartInput) => void,
  ): FrameReplayResult {
    if (this.blocked) {
      this.changes.length = 0;
      return {
        steps: [],
        sampled: this.snapshot(),
        consumed: 0,
        folded: 0,
        simulatedMs: 0,
      };
    }
    const result = replayInputFrame(
      start,
      end,
      this.sampled,
      this.changes,
      takeStep,
    );
    for (const step of result.steps) {
      advance(step.dtMs / 1000, step.keys);
    }
    if (result.consumed) this.changes.splice(0, result.consumed);
    this.sampled = result.sampled;
    this.sampledSince = -Infinity;
    return result;
  }

  discardTransitions(keepThrottlePresses = false) {
    if (this.changes.length) this.sampled = this.changes[this.changes.length - 1].keys;
    this.changes.length = 0;
    this.sampledSince = -Infinity;
    if (!keepThrottlePresses) this.throttlePresses.length = 0;
  }

  private recordChange(eventTime = 0, trustedPress = false) {
    if (this.blocked) return;
    const keys = this.snapshot();
    const previous = this.changes.at(-1)?.keys ?? this.sampled;
    if (keys.throttle === previous.throttle && keys.brake === previous.brake &&
        keys.steer === previous.steer && keys.drift === previous.drift && keys.boost === previous.boost) return;
    const now = performance.now();
    const at = eventTime > 0 && eventTime <= now ? eventTime : now;
    if (trustedPress && eventTime > 0 && eventTime <= now &&
        keys.throttle && !previous.throttle) {
      this.throttlePresses.push(eventTime);
    }
    this.changes.push({ at, keys });
    this.onChange?.(keys, at);
  }

  releaseAll = () => {
    this.pressed.clear();
    this.steering.clear();
    for (const target of this.touchTargets.values()) target?.classList.remove("is-down");
    this.touchTargets.clear();
    this.changes.length = 0;
    this.throttlePresses.length = 0;
    this.releasedAt = performance.now();
    this.sampled = this.snapshot();
    this.onChange?.(this.sampled, this.releasedAt);
    this.sampledSince = -Infinity;
  };

  private onKeyDown = (event: KeyboardEvent) => {
    const target = event.target;
    if (event.defaultPrevented || event.isComposing) return;
    if (this.blocked) {
      if (BLOCKED_KEYS.has(event.code)) event.preventDefault();
      return;
    }
    if (target instanceof HTMLElement) {
      if (target.isContentEditable || target.closest("input, textarea, select")) return;
      const activatesControl = event.code === "Enter" || event.code === "Space";
      if (activatesControl && target.closest("button, a[href]")) return;
    }
    if (event.ctrlKey && !event.shiftKey && !event.altKey && event.code === "ControlLeft") {
      event.preventDefault();
    }
    if (BLOCKED_KEYS.has(event.code)) {
      event.preventDefault();
    }
    if (event.repeat || event.timeStamp < this.releasedAt) return;
    if (!this.pressed.has(event.code)) {
      this.pressed.add(event.code);
      if (event.code === "KeyA" || event.code === "ArrowLeft") {
        this.steering.press(event.code, -1);
      } else if (event.code === "KeyD" || event.code === "ArrowRight") {
        this.steering.press(event.code, 1);
      }
      this.recordChange(event.timeStamp, event.isTrusted);
    }

    if (event.code === "Escape" || event.code === "KeyP") {
      this.actionHandler("pause", event);
    } else if (event.code === "KeyR") {
      this.actionHandler("reset", event);
    } else if (event.code === "KeyM" && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
      if (this.actionHandler(event.altKey ? "mute" : "map", event)) event.preventDefault();
    } else if (event.code === "Enter") {
      event.preventDefault();
      this.actionHandler("confirm", event);
    }
  };

  private onKeyUp = (event: KeyboardEvent) => {
    if (this.blocked) {
      this.pressed.delete(event.code);
      this.steering.release(event.code);
      return;
    }
    if (event.timeStamp >= this.releasedAt && this.pressed.delete(event.code)) {
      this.steering.release(event.code);
      this.recordChange(event.timeStamp);
    }
  };

  private setTouch(event: PointerEvent, target: HTMLElement | null) {
    const previous = this.touchTargets.get(event.pointerId);
    if (previous === target) return;
    this.touchTargets.set(event.pointerId, target);
    const source = `pointer:${event.pointerId}`;
    this.steering.release(source);
    if (previous && !Array.from(this.touchTargets.values()).includes(previous)) {
      previous.classList.remove("is-down");
      this.pressed.delete(`touch:${previous.dataset.control}`);
    }
    if (target) {
      target.classList.add("is-down");
      const control = target.dataset.control;
      if (control === "left" || control === "right") {
        this.steering.press(source, control === "left" ? -1 : 1);
      } else {
        this.pressed.add(`touch:${control}`);
      }
    }
    this.recordChange(event.timeStamp, event.type === "pointerdown" && event.isTrusted);
  }
}
