import {
  type AnimationAction,
  type AnimationClip,
  AnimationMixer,
  LoopOnce,
  LoopRepeat,
  type Object3D,
  Quaternion,
  Vector3,
} from "three";
import type {
  KartAnimationsData,
  KartMeta,
  KartSequenceAnimation,
  KartTransformState,
} from "../types";

interface NormalizedVisibilityKey {
  tSec: number;
  visible: boolean;
}

interface ResolvedVisibilityTrack {
  nodeName: string;
  node: Object3D | null;
  keys: NormalizedVisibilityKey[];
}

interface ResolvedSequence {
  name: string;
  durationSec: number;
  visibility: ResolvedVisibilityTrack[];
}

interface NodeRestPose {
  node: Object3D;
  position: Vector3;
  quaternion: Quaternion;
  scale: Vector3;
}

export interface KartAnimatorDebugState {
  enabled: boolean;
  state: KartTransformState;
  activeSequence: string | null;
  activeClip: string | null;
  stateElapsed: number;
  availableClips: string[];
  availableVisibilitySequences: string[];
  warnings: string[];
}

const DEFAULT_STATES: Record<KartTransformState, string> = {
  idle: "f00",
  transformIn: "f01",
  boost: "f02",
  transformOut: "f03",
};

function detectVisibilityKeyScale(sequences: Record<string, KartSequenceAnimation>): number {
  let sawMilliseconds = false;
  let sawFractionalSeconds = false;
  for (const sequence of Object.values(sequences)) {
    const durationSec = Math.max(0, (sequence.durationMs ?? 0) / 1000);
    for (const track of sequence.visibility ?? []) {
      for (const key of track.keys ?? []) {
        if (!Number.isFinite(key.t) || key.t <= 0) continue;
        if (durationSec > 0 && key.t > durationSec * 1.05) {
          sawMilliseconds = true;
        } else if (key.t > 10) {
          sawMilliseconds = true;
        } else if (!Number.isInteger(key.t) && (durationSec === 0 || key.t <= durationSec * 1.05)) {
          sawFractionalSeconds = true;
        }
      }
    }
  }
  if (sawMilliseconds) return 0.001;
  if (sawFractionalSeconds) return 1;
  return 0.001;
}

function evaluateVisibilityKeys(
  keys: readonly NormalizedVisibilityKey[],
  timeSec: number,
): boolean | null {
  if (keys.length === 0) return null;
  let visible = keys[0].visible;
  for (let i = 1; i < keys.length; i += 1) {
    if (keys[i].tSec <= timeSec + 1e-6) {
      visible = keys[i].visible;
    } else {
      break;
    }
  }
  return visible;
}

function resolveStateSequenceName(
  meta: KartMeta | null,
  state: KartTransformState,
): string | null {
  const states = meta?.transform?.states;
  if (states && state in states) {
    const configured = states[state];
    return typeof configured === "string" && configured.trim().length > 0
      ? configured.trim()
      : null;
  }
  return DEFAULT_STATES[state];
}

function extractClipTargetNodeName(trackName: string): string | null {
  const dotIndex = trackName.lastIndexOf(".");
  const path = dotIndex > 0 ? trackName.slice(0, dotIndex) : trackName;
  const slashIndex = path.lastIndexOf("/");
  const name = (slashIndex >= 0 ? path.slice(slashIndex + 1) : path).trim();
  return name.length > 0 ? name : null;
}

export class KartAnimator {
  readonly enabled: boolean;

  private readonly root: Object3D;
  private readonly mixer: AnimationMixer;
  private readonly clips = new Map<string, AnimationClip>();
  private readonly actions = new Map<string, AnimationAction>();
  private readonly sequences = new Map<string, ResolvedSequence>();
  private readonly stateSequenceNames: Record<KartTransformState, string | null>;
  private readonly fallbackTransformDurationSec: number;
  private readonly restPoses: NodeRestPose[] = [];
  private readonly restVisibility = new Map<Object3D, boolean>();
  private readonly warnings: string[] = [];

  private currentState: KartTransformState = "idle";
  private activeAction: AnimationAction | null = null;
  private activeClipName: string | null = null;
  private activeSequenceName: string | null = null;
  private activeDurationSec = 0;
  private stateElapsed = 0;

  constructor(
    root: Object3D,
    clips: readonly AnimationClip[],
    meta: KartMeta | null,
    animationsData: KartAnimationsData | null,
  ) {
    this.root = root;
    this.enabled = Boolean(meta?.transform?.enabled);
    this.fallbackTransformDurationSec =
      typeof meta?.transform?.timeMs === "number" &&
      Number.isFinite(meta.transform.timeMs) &&
      meta.transform.timeMs > 0
        ? meta.transform.timeMs / 1000
        : 0;
    this.stateSequenceNames = {
      idle: resolveStateSequenceName(meta, "idle"),
      transformIn: resolveStateSequenceName(meta, "transformIn"),
      boost: resolveStateSequenceName(meta, "boost"),
      transformOut: resolveStateSequenceName(meta, "transformOut"),
    };

    const poseNodes = new Set<Object3D>();
    for (const clip of clips) {
      if (!clip?.name) continue;
      this.clips.set(clip.name, clip);
      for (const track of clip.tracks) {
        const nodeName = extractClipTargetNodeName(track.name);
        if (!nodeName) continue;
        const node = this.root.getObjectByName(nodeName);
        if (node) poseNodes.add(node);
      }
    }
    for (const node of poseNodes) {
      this.restPoses.push({
        node,
        position: node.position.clone(),
        quaternion: node.quaternion.clone(),
        scale: node.scale.clone(),
      });
    }

    const rawSequences = animationsData?.sequences ?? {};
    const timeScale = detectVisibilityKeyScale(rawSequences);
    for (const [name, sequence] of Object.entries(rawSequences)) {
      if (!sequence || typeof sequence !== "object") continue;
      const durationSec =
        typeof sequence.durationMs === "number" && Number.isFinite(sequence.durationMs)
          ? Math.max(0, sequence.durationMs / 1000)
          : 0;
      const visibility: ResolvedVisibilityTrack[] = [];
      for (const track of sequence.visibility ?? []) {
        if (!track || typeof track.node !== "string" || !Array.isArray(track.keys)) {
          continue;
        }
        const node = this.root.getObjectByName(track.node) ?? null;
        if (node && !this.restVisibility.has(node)) {
          this.restVisibility.set(node, node.visible);
        }
        const keys: NormalizedVisibilityKey[] = track.keys
          .filter(
            (key) =>
              key &&
              typeof key.t === "number" &&
              Number.isFinite(key.t) &&
              typeof key.visible === "boolean",
          )
          .map((key) => ({ tSec: Math.max(0, key.t * timeScale), visible: key.visible }))
          .sort((a, b) => a.tSec - b.tSec);
        visibility.push({ nodeName: track.node, node, keys });
      }
      this.sequences.set(name, { name, durationSec, visibility });
    }

    this.mixer = new AnimationMixer(this.root);
    for (const [name, clip] of this.clips) {
      this.actions.set(name, this.mixer.clipAction(clip));
    }

    // Apply idle (f00) immediately on load so transform parts do not start all visible.
    this.enterState("idle", true);
  }

  get state(): KartTransformState {
    return this.currentState;
  }

  get activeSequence(): string | null {
    return this.activeSequenceName;
  }

  getDebugState(): KartAnimatorDebugState {
    return {
      enabled: this.enabled,
      state: this.currentState,
      activeSequence: this.activeSequenceName,
      activeClip: this.activeClipName,
      stateElapsed: this.stateElapsed,
      availableClips: Array.from(this.clips.keys()),
      availableVisibilitySequences: Array.from(this.sequences.keys()),
      warnings: [...this.warnings],
    };
  }

  reset() {
    this.mixer.stopAllAction();
    this.activeAction = null;
    this.activeClipName = null;
    this.activeSequenceName = null;
    this.activeDurationSec = 0;
    this.stateElapsed = 0;
    for (const rest of this.restPoses) {
      rest.node.position.copy(rest.position);
      rest.node.quaternion.copy(rest.quaternion);
      rest.node.scale.copy(rest.scale);
      rest.node.updateMatrix();
    }
    for (const [node, visible] of this.restVisibility) {
      node.visible = visible;
    }
    this.currentState = "idle";
    this.enterState("idle", true);
  }

  update(boosting: boolean, dt: number, snap = false) {
    const step = Number.isFinite(dt) && dt > 0 ? dt : 0;
    if (snap) {
      this.reset();
      if (!this.enabled || !boosting) {
        return;
      }
    }

    if (!this.enabled) {
      this.advanceActive(step);
      return;
    }

    if (boosting) {
      if (this.currentState === "idle" || this.currentState === "transformOut") {
        this.enterState("transformIn", false);
      }
    } else if (this.currentState === "boost" || this.currentState === "transformIn") {
      this.enterState("transformOut", false);
    }

    this.advanceActive(step);

    if (this.currentState === "transformIn" && this.stateElapsed >= this.activeDurationSec) {
      this.enterState("boost", false);
    } else if (
      this.currentState === "transformOut" &&
      this.stateElapsed >= this.activeDurationSec
    ) {
      this.enterState("idle", false);
    }
  }

  dispose() {
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.root);
    this.actions.clear();
    this.clips.clear();
    this.sequences.clear();
    this.activeAction = null;
  }

  private enterState(state: KartTransformState, initial: boolean) {
    this.currentState = state;
    this.stateElapsed = 0;

    const seqName = this.stateSequenceNames[state];
    const clip = seqName ? this.clips.get(seqName) ?? null : null;
    const action = seqName ? this.actions.get(seqName) ?? null : null;
    const sequence = seqName ? this.sequences.get(seqName) ?? null : null;
    const isOneShot = state === "transformIn" || state === "transformOut";

    if (!clip && !sequence) {
      if (!initial || this.enabled) {
        this.recordWarning(
          `State "${state}" sequence "${seqName ?? "(none)"}" has no clip or visibility track; keeping previous pose.`,
        );
      }
      if (isOneShot) {
        const nextState: KartTransformState = state === "transformIn" ? "boost" : "idle";
        this.enterState(nextState, false);
      } else {
        if (this.activeAction) {
          this.activeAction.paused = true;
        }
        this.activeSequenceName = null;
      }
      return;
    }

    if (action && clip) {
      if (this.activeAction && this.activeAction !== action) {
        this.activeAction.stop();
      }
      action.setLoop(isOneShot ? LoopOnce : LoopRepeat, isOneShot ? 1 : Infinity);
      action.clampWhenFinished = isOneShot;
      action.enabled = true;
      action.paused = false;
      action.setEffectiveTimeScale(1);
      action.setEffectiveWeight(1);
      action.reset().play();
      this.activeAction = action;
      this.activeClipName = seqName;
    } else if (this.activeAction) {
      // Hold previous TRS pose when the new state only defines visibility tracks.
      this.activeAction.paused = true;
    }

    this.activeSequenceName = sequence ? seqName : null;

    const clipDuration = clip?.duration ?? 0;
    const seqDuration = sequence?.durationSec ?? 0;
    const measuredDuration = Math.max(clipDuration, seqDuration);
    this.activeDurationSec =
      measuredDuration > 0
        ? measuredDuration
        : isOneShot
          ? this.fallbackTransformDurationSec
          : 0;

    // Evaluate mixer first, then apply visibility tracks so visibility always wins.
    this.mixer.update(0);
    this.applyActiveVisibility(0);
  }

  private advanceActive(dt: number) {
    this.stateElapsed += dt;
    if (this.activeAction) {
      this.mixer.update(dt);
    }
    this.applyActiveVisibility(this.stateElapsed);
  }

  private applyActiveVisibility(elapsedSec: number) {
    if (!this.activeSequenceName) return;
    const sequence = this.sequences.get(this.activeSequenceName);
    if (!sequence || sequence.visibility.length === 0) return;
    const isOneShot =
      this.currentState === "transformIn" || this.currentState === "transformOut";
    let sampleTime = Math.max(0, elapsedSec);
    if (this.activeDurationSec > 0) {
      sampleTime = isOneShot
        ? Math.min(sampleTime, this.activeDurationSec)
        : sampleTime % this.activeDurationSec;
    } else {
      sampleTime = 0;
    }
    for (const track of sequence.visibility) {
      if (!track.node) continue;
      const visible = evaluateVisibilityKeys(track.keys, sampleTime);
      if (visible !== null) {
        track.node.visible = visible;
      }
    }
  }

  private recordWarning(message: string) {
    if (!this.warnings.includes(message)) {
      this.warnings.push(message);
    }
  }
}
