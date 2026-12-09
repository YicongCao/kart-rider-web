import description from "./kart-instrument-dual.scene.json" with { type: "json" };

type Vector = readonly number[];
type Key = readonly [tick: number, value: Vector, incoming: Vector, outgoing: Vector];
type Phase = "idle" | "engage" | "release";

interface SceneLayer {
  texture: string;
  corners: readonly Vector[];
  opacity?: readonly Key[];
  scale?: {
    origin: readonly Vector[];
    axes: readonly (readonly Vector[])[];
    keys: readonly Key[];
  };
}

interface SceneVariant {
  durationMs: number;
  layers: readonly SceneLayer[];
}

// The exporter verifies the key and quad layouts before emitting the scene.
const variants = description.variants as unknown as Readonly<Record<Phase, SceneVariant>>;
const { box, camera, target, zoom, basePlaneWidth } = description.view;
export const DUAL_DASHBOARD_ORIGIN = [70, 118] as const;
export const DUAL_SCENE_TEXTURES = description.textures.map(({ entry }) => entry.split("/").at(-1)!);

const [left, top, width, height] = box;
const panelLeft = left + DUAL_DASHBOARD_ORIGIN[0];
const panelTop = top + DUAL_DASHBOARD_ORIGIN[1];
const focal = width / basePlaneWidth * zoom * (target[1] - camera[1]);

function sampleCurve(keys: readonly Key[], elapsed: number): Vector {
  const first = keys[0];
  const last = keys[keys.length - 1];
  if (elapsed <= first[0]) return first[1];
  if (elapsed >= last[0]) return last[1];
  const end = keys.findIndex(([tick]) => elapsed < tick);
  const [startTick, startValue, , outgoing] = keys[end - 1];
  const [endTick, endValue, incoming] = keys[end];
  const t = (elapsed - startTick) / (endTick - startTick);
  const t2 = t * t;
  const t3 = t2 * t;
  return startValue.map((value, axis) =>
    (2 * t3 - 3 * t2 + 1) * value + (t3 - 2 * t2 + t) * outgoing[axis] +
    (-2 * t3 + 3 * t2) * endValue[axis] + (t3 - t2) * incoming[axis]);
}

function project(point: Vector) {
  const pixelScale = focal / (point[1] - camera[1]);
  return [
    panelLeft + width / 2 + (point[0] - target[0]) * pixelScale,
    panelTop + height / 2 - (point[2] - target[2]) * pixelScale,
  ];
}

function layerCorners(layer: SceneLayer, elapsed: number) {
  const motion = layer.scale;
  if (!motion) return layer.corners;
  const [sx, sy, sz] = sampleCurve(motion.keys, elapsed);
  return motion.origin.map((corner, index) => {
    const [xAxis, yAxis, zAxis] = motion.axes[index];
    return corner.map((value, axis) => value + sx * xAxis[axis] + sy * yAxis[axis] + sz * zAxis[axis]);
  });
}

export function createDualInstrumentScene(view: Window, redraw: () => void) {
  let phase: Phase = "idle";
  let elapsed = 0;
  let started = 0;
  let frame: number | undefined;

  function cancelFrame() {
    if (frame !== undefined) view.cancelAnimationFrame(frame);
    frame = undefined;
  }

  function advance(now: number) {
    frame = undefined;
    const duration = variants[phase].durationMs;
    elapsed = Math.min(duration, Math.max(0, now - started));
    if (elapsed < duration) frame = view.requestAnimationFrame(advance);
    else if (phase === "release") phase = "idle";
    redraw();
  }

  return {
    // Only a running N2O boost drives the X-generation transform panels.
    setBoost(active: boolean) {
      cancelFrame();
      phase = active ? "engage" : "release";
      elapsed = 0;
      started = view.performance.now();
      frame = view.requestAnimationFrame(advance);
    },
    draw(context: CanvasRenderingContext2D, textures: ReadonlyMap<string, HTMLImageElement>) {
      context.save();
      context.beginPath();
      context.rect(panelLeft, panelTop, width, height);
      context.clip();
      for (const layer of variants[phase].layers) {
        const opacity = layer.opacity ? sampleCurve(layer.opacity, elapsed)[0] : 1;
        if (opacity <= 0) continue;
        context.globalAlpha = Math.min(opacity, 1);
        const [first, second] = layerCorners(layer, elapsed);
        const [x, y] = project(first);
        const [right, bottom] = project(second);
        context.drawImage(textures.get(layer.texture)!, x, y, right - x, bottom - y);
      }
      context.restore();
    },
    dispose: cancelFrame,
  };
}
