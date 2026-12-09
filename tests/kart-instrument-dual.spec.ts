import { expect, test } from "playwright/test";
import { createDualInstrumentScene, DUAL_SCENE_TEXTURES } from "../src/ui/kart-instrument-dual";

test("GF3044 dual dashboard follows the authored Play1SPanel intervals", () => {
  let now = 0;
  let nextFrame = 1;
  const frames = new Map<number, FrameRequestCallback>();
  const view = {
    performance: { now: () => now },
    requestAnimationFrame(callback: FrameRequestCallback) {
      const id = nextFrame++;
      frames.set(id, callback);
      return id;
    },
    cancelAnimationFrame(id: number) { frames.delete(id); },
  } as unknown as Window;
  function advanceTo(time: number) {
    now = time;
    const scheduled = [...frames.values()];
    frames.clear();
    for (const callback of scheduled) callback(now);
  }
  const drawn: Array<{ name: string; alpha: number; bounds: number[] }> = [];
  const context = {
    globalAlpha: 1,
    save() {},
    restore() {},
    beginPath() {},
    rect(...bounds: number[]) { expect(bounds).toEqual([42, 0, 256, 256]); },
    clip() {},
    drawImage(image: { name: string }, ...bounds: number[]) {
      drawn.push({ name: image.name, alpha: this.globalAlpha, bounds });
    },
  };
  const textures = new Map(DUAL_SCENE_TEXTURES.map(name => [name, { name } as unknown as HTMLImageElement]));
  const panel = createDualInstrumentScene(view, () => render());
  function render() {
    drawn.length = 0;
    panel.draw(context as unknown as CanvasRenderingContext2D, textures);
  }
  const names = () => drawn.map(layer => layer.name);

  render();
  expect(names()).toEqual(["타코_기본.png"]);
  expect(drawn[0].bounds[0]).toBeCloseTo(42);
  expect(drawn[0].bounds[2]).toBeCloseTo(256);

  panel.setBoost(true);
  advanceTo(83);
  expect(names()).toEqual(["타코_1단변신_0.png", "타코_1단변신_1.png"]);
  expect(drawn[1].alpha).toBeCloseTo(0.5);
  const firstGlowWidth = drawn[1].bounds[2];
  advanceTo(166);
  expect(drawn[1].alpha).toBe(1);
  expect(drawn[1].bounds[2]).toBeGreaterThan(firstGlowWidth);
  advanceTo(433);
  expect(names()).toEqual(["타코_1단변신_0.png", "타코_1단변신_1.png", "타코_1단변신_2.png"]);
  expect(frames.size).toBe(0);

  panel.setBoost(false);
  advanceTo(433 + 300);
  expect(names()).toEqual(["타코_1단변신_0.png", "타코_1단변신_1.png"]);
  expect(drawn[1].alpha).toBeGreaterThan(0);
  expect(drawn[1].alpha).toBeLessThan(1);
  advanceTo(433 + 433);
  expect(names()).toEqual(["타코_기본.png"]);
  expect(frames.size).toBe(0);

  panel.setBoost(true);
  expect(frames.size).toBe(1);
  panel.dispose();
  expect(frames.size).toBe(0);
});
