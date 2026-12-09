import { createDualInstrumentScene, DUAL_SCENE_TEXTURES } from "./kart-instrument-dual";
import { KART_INSTRUMENT_SKINS, type InstrumentLayer, type Rect } from "./kart-instrument-skins";

const SKIN_URL = "/assets/ui/gf3044/skins";
const MAX_DISPLAY_SPEED = 999;

export interface KartInstrument {
  setSpeed(kmh: number): void;
  setBoost(active: boolean): void;
  dispose(): void;
}

function drawPanel(context: CanvasRenderingContext2D, texture: HTMLImageElement, frame: Rect, uv?: Rect) {
  if (uv) context.drawImage(texture, ...uv, ...frame);
  else context.drawImage(texture, ...frame);
}

function drawDigits(
  context: CanvasRenderingContext2D,
  texture: HTMLImageElement,
  layer: Extract<InstrumentLayer, { kind: "CharPanel" }>,
  speed: number,
) {
  const [glyphWidth, glyphHeight] = layer.fontSize;
  const [fontX, fontY] = layer.fontPos;
  const [x, y, width] = layer.frame;
  const advance = glyphWidth + (layer.spaceOffset ?? 0);
  const digits = String(speed).padStart(layer.minDigits, "0");
  const runWidth = glyphWidth + (digits.length - 1) * advance;
  const left = layer.centerAlign ? x + (width - runWidth) / 2 : x;

  for (let index = 0; index < digits.length; index++) {
    const glyphIndex = layer.fontStr.indexOf(digits[index]);
    if (glyphIndex < 0) continue;
    context.drawImage(texture, fontX + glyphIndex * glyphWidth, fontY, glyphWidth, glyphHeight,
      left + index * advance, y, glyphWidth, glyphHeight);
  }
}

function drawGraduation(
  context: CanvasRenderingContext2D,
  texture: HTMLImageElement,
  layer: Extract<InstrumentLayer, { kind: "Graduation" }>,
  kmh: number,
) {
  const [minimum, maximum] = layer.values;
  const [startDegrees, endDegrees] = layer.degrees;
  const ratio = (Math.min(maximum, Math.max(minimum, kmh)) - minimum) / (maximum - minimum);
  const radians = (startDegrees + ratio * (endDegrees - startDegrees)) * Math.PI / 180;
  const [x, y, width, height] = layer.frame;
  const [axisX, axisY] = layer.axis;

  context.save();
  context.translate(x + axisX, y + axisY);
  context.rotate(radians);
  context.drawImage(texture, ...layer.uv, -axisX, -axisY, width, height);
  context.restore();
}

export function mountKartInstrument(host: HTMLElement, name: string): KartInstrument | null {
  if (!Object.hasOwn(KART_INSTRUMENT_SKINS, name)) return null;
  const skin = KART_INSTRUMENT_SKINS[name];
  const doc = host.ownerDocument;
  const canvas = doc.createElement("canvas");
  const context = canvas.getContext("2d");
  if (!context) return null;

  const root = doc.createElement("div");
  root.dataset.kartInstrument = name;
  root.dataset.textureState = "loading";
  root.style.setProperty("--skin-width", String(skin.size[0]));
  root.style.setProperty("--skin-height", String(skin.size[1]));
  root.setAttribute("role", "img");
  root.style.pointerEvents = "none";

  const fallback = doc.createElement("span");
  fallback.setAttribute("aria-hidden", "true");
  fallback.style.font = "700 22px/1.1 ui-monospace, monospace";
  canvas.setAttribute("aria-hidden", "true");
  [canvas.width, canvas.height] = skin.size;
  canvas.style.maxWidth = "100%";
  canvas.style.height = "auto";
  canvas.style.verticalAlign = "top";
  canvas.hidden = true;
  root.append(canvas, fallback);
  host.append(root);

  const dualScene = name === "dual" && doc.defaultView
    ? createDualInstrumentScene(doc.defaultView, render)
    : null;
  const textureNames = new Set(skin.layers.flatMap(layer =>
    layer.kind === "Play1SPanel" ? DUAL_SCENE_TEXTURES : [layer.texture]));
  const hasNeedle = skin.layers.some(layer => layer.kind === "Graduation");
  const textures = new Map<string, HTMLImageElement>();
  let kmh = 0;
  let displaySpeed = 0;
  let boosting = false;
  let disposed = false;
  let loaded = 0;
  let textureFailed = false;

  function updateLabel() {
    fallback.textContent = `${displaySpeed} km/h`;
    root.setAttribute("aria-label", `时速 ${displaySpeed} 公里每小时`);
  }

  function render() {
    if (disposed || textureFailed || loaded !== textureNames.size || !context) return;
    context.clearRect(0, 0, canvas.width, canvas.height);
    const state = boosting ? "boost" : "idle";
    for (const layer of skin.layers) {
      if (layer.kind === "Play1SPanel") {
        dualScene?.draw(context, textures);
        continue;
      }
      if (layer.when && layer.when !== state) continue;
      const texture = textures.get(layer.texture)!;
      switch (layer.kind) {
        case "Panel": drawPanel(context, texture, layer.frame, layer.uv); break;
        case "CharPanel": drawDigits(context, texture, layer, displaySpeed); break;
        case "Graduation": drawGraduation(context, texture, layer, kmh); break;
      }
    }
  }

  function onLoad() {
    if (disposed || textureFailed) return;
    loaded += 1;
    if (loaded !== textureNames.size) return;
    root.dataset.textureState = "ready";
    canvas.hidden = false;
    fallback.hidden = true;
    render();
  }

  function onError() {
    if (disposed) return;
    textureFailed = true;
    root.dataset.textureState = "missing";
  }

  updateLabel();
  for (const textureName of textureNames) {
    const image = doc.createElement("img");
    image.decoding = "async";
    textures.set(textureName, image);
    image.addEventListener("load", onLoad, { once: true });
    image.addEventListener("error", onError, { once: true });
    // The whitelist supplies literal paths, including @cn and @zz atlas names.
    image.src = `${SKIN_URL}/${name}/${textureName}`;
  }

  return {
    setSpeed(speed) {
      if (disposed) return;
      const clamped = Number.isFinite(speed) ? Math.min(MAX_DISPLAY_SPEED, Math.max(0, speed)) : 0;
      if (kmh === clamped) return;
      kmh = clamped;
      const rounded = Math.round(kmh);
      const changed = displaySpeed !== rounded;
      if (changed) {
        displaySpeed = rounded;
        updateLabel();
      }
      if (changed || hasNeedle) render();
    },
    setBoost(active) {
      if (disposed || boosting === active) return;
      boosting = active;
      dualScene?.setBoost(active);
      render();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      dualScene?.dispose();
      for (const image of textures.values()) {
        image.removeEventListener("load", onLoad);
        image.removeEventListener("error", onError);
        image.removeAttribute("src");
      }
      textures.clear();
      root.remove();
      canvas.width = 0;
      canvas.height = 0;
    },
  };
}
