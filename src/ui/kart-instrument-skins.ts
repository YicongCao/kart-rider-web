import { DUAL_DASHBOARD_ORIGIN } from "./kart-instrument-dual";

type Point = readonly [x: number, y: number];
type Size = readonly [width: number, height: number];
type Range = readonly [min: number, max: number];
export type Rect = readonly [x: number, y: number, width: number, height: number];

interface TextureLayer {
  texture: string;
  frame: Rect;
  when?: "idle" | "boost";
}

interface Panel extends TextureLayer {
  kind: "Panel";
  uv?: Rect;
}

interface CharPanel extends TextureLayer {
  kind: "CharPanel";
  fontPos: Point;
  fontSize: Size;
  fontStr: string;
  spaceOffset?: number;
  centerAlign?: boolean;
  minDigits: 1 | 3;
}

interface Graduation extends TextureLayer {
  kind: "Graduation";
  uv: Rect;
  axis: Point;
  degrees: Range;
  values: Range;
}

export type InstrumentLayer = Panel | CharPanel | Graduation | { kind: "Play1SPanel" };

export interface InstrumentSkin {
  size: Size;
  layers: readonly InstrumentLayer[];
}

// nine and nine_lodi have identical control bytes and distinct texture folders.
const nine: InstrumentSkin = {
  size: [200, 74],
  layers: [
    { kind: "Panel", texture: "tachoBG_1.png", frame: [0, 0, 200, 74], when: "idle" },
    { kind: "Panel", texture: "tachoBG_2.png", frame: [0, 0, 200, 74], when: "boost" },
    { kind: "Panel", texture: "icon1_1.png", frame: [61, 7, 32, 22] },
    { kind: "Panel", texture: "icon2_1.png", frame: [104, 7, 32, 22] },
    {
      kind: "CharPanel", texture: "number1.png", frame: [60, 36, 100, 33], when: "idle",
      fontPos: [0, 0], fontSize: [27, 33], fontStr: "1234567890", spaceOffset: -2, minDigits: 3,
    },
    {
      kind: "CharPanel", texture: "number2.png", frame: [60, 36, 100, 33], when: "boost",
      fontPos: [0, 0], fontSize: [27, 33], fontStr: "1234567890", spaceOffset: -2, minDigits: 3,
    },
  ],
};

function dualFrame(x: number, y: number, width: number, height: number): Rect {
  return [x + DUAL_DASHBOARD_ORIGIN[0], y + DUAL_DASHBOARD_ORIGIN[1], width, height];
}

export const KART_INSTRUMENT_SKINS: Readonly<Record<string, InstrumentSkin>> = {
  ht: {
    size: [256, 200],
    layers: [
      { kind: "Panel", texture: "ht@zz.png", frame: [0, 0, 256, 200], uv: [0, 0, 256, 200] },
      {
        kind: "Graduation", texture: "ht@zz.png", frame: [60, 108, 65, 12], uv: [191, 200, 65, 12],
        axis: [64, 5], degrees: [-43.5, 140], values: [0, 380],
      },
      { kind: "Panel", texture: "ht@zz.png", frame: [203, 10, 52, 12], uv: [85, 200, 52, 12], when: "idle" },
      { kind: "Panel", texture: "ht@zz.png", frame: [203, 10, 52, 12], uv: [138, 200, 52, 12], when: "boost" },
      {
        kind: "CharPanel", texture: "ht@zz.png", frame: [182, 119, 58, 29],
        fontPos: [16, 213], fontSize: [24, 29], fontStr: "0123456789", spaceOffset: -2, minDigits: 3,
      },
    ],
  },
  bike: {
    size: [240, 172],
    layers: [
      { kind: "Panel", texture: "bike@cn.png", frame: [0, 0, 240, 172], uv: [0, 0, 240, 172] },
      {
        kind: "Graduation", texture: "bike@cn.png", frame: [86, 62, 49, 10], uv: [287, 92, 50, 8],
        axis: [49, 5], degrees: [-15, 195], values: [0, 375],
      },
      { kind: "Panel", texture: "bike@cn.png", frame: [11, 90, 37, 20], uv: [286, 0, 37, 20], when: "idle" },
      { kind: "Panel", texture: "bike@cn.png", frame: [11, 90, 37, 20], uv: [286, 20, 37, 20], when: "boost" },
      {
        kind: "CharPanel", texture: "bike@cn.png", frame: [103, 92, 162, 18],
        fontPos: [0, 185], fontSize: [21, 18], fontStr: "0123456789", minDigits: 3,
      },
    ],
  },
  angel: {
    size: [243, 177],
    layers: [
      { kind: "Panel", texture: "angel@cn.png", frame: [0, 0, 243, 177], uv: [0, 0, 243, 177] },
      {
        kind: "Graduation", texture: "angel@cn.png", frame: [86, 62, 49, 10], uv: [287, 92, 50, 8],
        axis: [49, 5], degrees: [-15, 195], values: [0, 375],
      },
      { kind: "Panel", texture: "angel@cn.png", frame: [11, 90, 37, 20], uv: [286, 0, 37, 20], when: "idle" },
      { kind: "Panel", texture: "angel@cn.png", frame: [11, 90, 37, 20], uv: [286, 20, 37, 20], when: "boost" },
      {
        kind: "CharPanel", texture: "angel@cn.png", frame: [103, 92, 162, 18],
        fontPos: [0, 185], fontSize: [21, 18], fontStr: "0123456789", minDigits: 3,
      },
    ],
  },
  pylon: {
    size: [285, 171],
    layers: [
      { kind: "Panel", texture: "pylon@cn.png", frame: [0, 0, 285, 171], uv: [0, 0, 285, 171] },
      {
        kind: "Graduation", texture: "pylon@cn.png", frame: [156, 66, 58, 8], uv: [272, 171, 58, 8],
        axis: [54, 4], degrees: [-70, 150], values: [0, 360],
      },
      { kind: "Panel", texture: "pylon@cn.png", frame: [74, 88, 43, 24], uv: [285, 0, 43, 24], when: "idle" },
      { kind: "Panel", texture: "pylon@cn.png", frame: [74, 86, 43, 28], uv: [285, 23, 43, 28], when: "boost" },
      {
        kind: "CharPanel", texture: "pylon@cn.png", frame: [205, 78, 60, 25],
        fontPos: [0, 171], fontSize: [21, 25], fontStr: "0123456789", minDigits: 3,
      },
    ],
  },
  cotton: {
    size: [249, 160],
    layers: [
      { kind: "Panel", texture: "cotton@cn.png", frame: [0, 0, 249, 160], uv: [0, 0, 249, 160] },
      {
        kind: "Graduation", texture: "cotton@cn.png", frame: [26, 76, 54, 10], uv: [284, 113, 55, 10],
        axis: [54, 4], degrees: [-90, 180], values: [0, 375],
      },
      { kind: "Panel", texture: "cotton@cn.png", frame: [162, 23, 43, 26], uv: [284, 0, 42, 26], when: "idle" },
      { kind: "Panel", texture: "cotton@cn.png", frame: [162, 23, 43, 26], uv: [284, 26, 42, 26], when: "boost" },
      {
        kind: "CharPanel", texture: "cotton@cn.png", frame: [144, 92, 63, 31],
        fontPos: [0, 170], fontSize: [22, 31], fontStr: "0123456789", minDigits: 3,
      },
    ],
  },
  nine,
  nine_lodi: nine,
  dual: {
    // Keep the dashboard bottom and include the scene above the digits.
    size: [343, 76 + DUAL_DASHBOARD_ORIGIN[1]],
    layers: [
      { kind: "Panel", texture: "X_Draft_Off_0.png", frame: dualFrame(173, 28, 100, 45) },
      { kind: "Panel", texture: "X_N2O_Off.png", frame: dualFrame(-70, 28, 100, 45) },
      { kind: "Panel", texture: "X_N2O_On.png", frame: dualFrame(-70, 28, 100, 45), when: "boost" },
      { kind: "Play1SPanel" },
      {
        kind: "CharPanel", texture: "X_Num_2.png", frame: dualFrame(65, 3, 66, 45),
        fontPos: [0, 0], fontSize: [24, 42], fontStr: "1234567890", spaceOffset: -2, minDigits: 1, centerAlign: true,
      },
      {
        kind: "CharPanel", texture: "X_Num_1.png", frame: dualFrame(65, 3, 66, 45),
        fontPos: [0, 0], fontSize: [24, 42], fontStr: "1234567890", spaceOffset: -2, minDigits: 1, centerAlign: true,
      },
      { kind: "Panel", texture: "X_BlinkRoad_1.png", frame: dualFrame(42, 47, 120, 29), uv: [0, 0, 120, 29] },
    ],
  },
};
