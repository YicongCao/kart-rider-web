/**
 * Sourced channel + kart parameter synthesis for KartVehicle.
 *
 * This module has no Three.js or DOM dependencies.
 *
 * Provenance boundaries:
 * - Actual GF3044 client archive (`bin/国服GF3044_经典画面版/KartRider_GF_3044.zip.001+.002`):
 *   - `KartRider_GF_3044/Data/zeta_00000.rho5`: `zeta_/cn/content/channel.xml`
 *     (25,608 B, MD5 `125c4d66d9bb8ccf2da87f48130b21bc`) defines active CN channel speed
 *     codes (`createSpeed='7'` unified/标准速度, `'4'` infinite/无限, legacy `'3'/'0'/'1'/'2'`
 *     for S0/S1/S2/S3), alongside `class.xml` (2,168 B, MD5 `4b4fa005f04a73a65d8cd08da2c8c8e0`),
 *     `gameConfig.xml`, and `newGameConfig.xml`.
 *   - `KartRider_GF_3044/Data/kart_00000.rho5`: per-kart `param@cn.xml` / `param.xml`
 *     `<BodyParam>` attributes (e.g. `kart_/cotton6/param@cn.xml` 1,312 B MD5
 *     `803ff98c0b904fcdcdb1fd654058813d`; `kart_/cotton1/param.xml` 274 B MD5
 *     `bc07abf08b02ed55dcc6355bc9e921df`), exported into `public/assets/karts/<id>/kart_meta.json`.
 *   - `KartRider_GF_3044/Launcher.exe` (3,908,096 B, SHA-256
 *     `52d7e51e02d0982dff45e85239f9b87b4740c4669566669f22929d00d27ba401`):
 *     `ExcData.SpeedType::SpeedTypeData` (codes `7` 标准/Integration, `3` S0, `0` S1, `1` S2,
 *     `2` S3, `10` 复古初级&S1, `11` 复古L3&S2, `12` 复古L2, `13` 复古L1&S3, `14` 复古Pro),
 *     `ExcData.SpeedPatch::SpeedPatcData` (disabled by default: `SpeedPatch_Use = 0`),
 *     `KartRider.StartGameData::GetDefaultSpac` / `GetKartSpac` / `PrStartTimeAttack`,
 *     and embedded `Profile\KartSpec.xml` (e.g. `<id82>` = `cotton6`, `<id11>` = `cotton1`,
 *     `<id0>` = modern default V1/X kart).
 * - Separate P3563 client (`work/client`, NOT GF3044):
 *   - `Launcher.dll` confirms `KartSpec::GetScaledValue(raw * scale + fallback, default)`
 *     parsing and is the sole source for the `kr-retro-l3` row (`ExcData.SpeedType::KR()`),
 *     which does not exist in GF3044 `Launcher.exe`.
 *   - `DEFAULT_TUNING` in `vehicle.ts` remains unchanged as the P3563 S7 live-captured
 *     baseline (`forwardAccel=2304`, `dragFactor=0.667`, `driftEscapeForce=4200`, matching
 *     GF3044 `KartSpec.xml` `<id0>`) for direct `new KartVehicle()` callers and unsourced karts.
 */

import type { KartMeta } from "../types";
import type { SupportDimensions } from "./contact-force";
import { DEFAULT_TUNING, type VehicleTuning } from "./vehicle";

export type SpeedChannelId =
  | "cn-s7"
  | "cn-s0"
  | "cn-s1"
  | "cn-s2"
  | "cn-s3"
  | "cn-s4"
  | "cn-retro-rookie"
  | "cn-retro-l3"
  | "cn-retro-l2"
  | "cn-retro-l1"
  | "cn-retro-pro"
  | "kr-retro-l3";

export interface SpeedChannelSpec {
  readonly id: SpeedChannelId;
  readonly label: string;
  readonly region: "cn" | "kr";
  /** GF3044 `zeta_00000.rho5/zeta_/cn/content/channel.xml` `createSpeed` code, or null. */
  readonly gf3044SpeedCode: number | null;
  /** GF3044 `Launcher.exe` `ExcData.SpeedType` code (`0..14`), or null if P3563-only. */
  readonly gf3044LauncherSpeedType: number | null;
  /** Explicit provenance of the numeric base row (never relabel S7 as L3). */
  readonly source: string;
  readonly mass: number;
  readonly airFriction: number;
  readonly dragFactor: number;
  readonly forwardAccel: number;
  readonly backwardAccel: number;
  readonly gripBrake: number;
  readonly slipBrake: number;
  readonly maxSteerDeg: number;
  readonly steerConstraint: number;
  readonly frontGripFactor: number;
  readonly rearGripFactor: number;
  readonly driftTriggerFactor: number;
  readonly driftTrigTime: number;
  readonly driftSlipFactor: number;
  readonly driftEscapeForce: number;
  readonly cornerDrawFactor: number;
  readonly steerLeanFactor: number;
  readonly driftMaxGauge: number;
  /** Added to KartSpec.TransAccelFactor (N2O multiplier when UseTransformBooster is true). */
  readonly transAccelFactorDelta: number;
  /** Added to KartSpec.BoostAccelFactor (regular boost / mini-boost multiplier). */
  readonly boostAccelFactorDelta: number;
  /** Added to KartSpec.NormalBoosterTime (milliseconds). */
  readonly normalBoosterTimeMs: number;
}

/**
 * Active default GF3044 CN unified channel (`channel.xml` `createSpeed='7'`,
 * `speedIndiCombine` / `speedTeamCombine` / `speedIndiNewbie`).
 */
export const DEFAULT_SPEED_CHANNEL_ID: SpeedChannelId = "cn-s7";

// GF3044 kart_00000.rho5/kart_/cotton6/model.1s, ReKart.rootBounds.
// The setup at A2E533–A2E592 caps the lateral half extent at 0.98 m.
const COTTON6_SUPPORT_DIMENSIONS: SupportDimensions = Object.freeze({
  halfWidth: 0.8389550447463989,
  halfLength: (1.2145220041275024 + 1.1202284097671509) / 2,
});

const S7_BASE = {
  mass: 100,
  airFriction: 3,
  dragFactor: 0.75,
  forwardAccel: 2150,
  backwardAccel: 1725,
  gripBrake: 2070,
  slipBrake: 1415,
  maxSteerDeg: 10,
  steerConstraint: 22.25,
  frontGripFactor: 5,
  rearGripFactor: 5,
  driftTriggerFactor: 0.2,
  driftTrigTime: 0.2,
  driftSlipFactor: 0.2,
  driftEscapeForce: 2600,
  cornerDrawFactor: 0.18,
  steerLeanFactor: 0,
  driftMaxGauge: 4300,
  transAccelFactorDelta: -0.0045,
  boostAccelFactorDelta: -0.006,
  normalBoosterTimeMs: 0,
} as const;

const RETRO_L3_BASE = {
  mass: 100,
  airFriction: 3,
  dragFactor: 0.763,
  forwardAccel: 2400,
  backwardAccel: 1950,
  gripBrake: 2340,
  slipBrake: 1560,
  maxSteerDeg: 10,
  steerConstraint: 22.8,
  frontGripFactor: 5,
  rearGripFactor: 5,
  driftTriggerFactor: 0.2,
  driftTrigTime: 0.2,
  driftSlipFactor: 0.2,
  driftEscapeForce: 3300,
  cornerDrawFactor: 0.2,
  steerLeanFactor: 0,
  driftMaxGauge: 5000,
  transAccelFactorDelta: 0,
  boostAccelFactorDelta: 0,
  normalBoosterTimeMs: 0,
} as const;

/**
 * Sourced speed channel base rows from GF3044 `Launcher.exe`
 * (`ExcData.SpeedType::SpeedTypeData` + embedded `Profile\KartSpec.xml` base),
 * cross-referenced with GF3044 `zeta_00000.rho5/zeta_/cn/content/channel.xml`
 * and `class.xml`.
 *
 * Differences vs P3563 `Launcher.dll` (`work/client`, separate client build):
 * - 9 of 10 CN rows (`cn-s7`, `cn-s0..s4`, `cn-retro-rookie`, `cn-retro-l3`,
 *   `cn-retro-l2`, `cn-retro-pro`) match identically.
 * - `cn-retro-l1` uses GF3044 `Launcher.exe` `SpeedType=13` (`复古L1&S3`:
 *   `dragFactor=0.801`, `forwardAccel=2900`, `driftEscapeForce=3700`,
 *   `driftMaxGauge=6000`); P3563 `Launcher.dll` had `0.772 / 2700 / 3550 / 5550`.
 * - `kr-retro-l3` exists only in P3563 `Launcher.dll` (`ExcData.SpeedType::KR()`,
 *   not in GF3044 `Launcher.exe`) and is retained with explicit P3563 provenance.
 */
export const SPEED_CHANNELS: Readonly<Record<SpeedChannelId, SpeedChannelSpec>> = {
  "cn-s7": {
    id: "cn-s7",
    label: "国服标准 (S7 统一速度)",
    region: "cn",
    gf3044SpeedCode: 7,
    gf3044LauncherSpeedType: 7,
    source: "GF3044 zeta_00000.rho5 channel.xml createSpeed=7 + GF3044 Launcher.exe SpeedType=7 (标准/Integration)",
    ...S7_BASE,
  },
  "cn-s0": {
    id: "cn-s0",
    label: "国服慢速 (S0)",
    region: "cn",
    gf3044SpeedCode: 3,
    gf3044LauncherSpeedType: 3,
    source: "GF3044 zeta_00000.rho5 channel.xml createSpeed=3 + GF3044 Launcher.exe SpeedType=3 (慢速S0)",
    mass: 100,
    airFriction: 3,
    dragFactor: 0.7,
    forwardAccel: 1620,
    backwardAccel: 1500,
    gripBrake: 1500,
    slipBrake: 1200,
    maxSteerDeg: 10,
    steerConstraint: 20,
    frontGripFactor: 5,
    rearGripFactor: 5,
    driftTriggerFactor: 0.2,
    driftTrigTime: 0.2,
    driftSlipFactor: 0.2,
    driftEscapeForce: 1850,
    cornerDrawFactor: 0.13,
    steerLeanFactor: 0,
    driftMaxGauge: 5050,
    transAccelFactorDelta: -0.22,
    boostAccelFactorDelta: 0,
    normalBoosterTimeMs: 0,
  },
  "cn-s1": {
    id: "cn-s1",
    label: "国服普通 (S1)",
    region: "cn",
    gf3044SpeedCode: 0,
    gf3044LauncherSpeedType: 0,
    source: "GF3044 zeta_00000.rho5 channel.xml createSpeed=0 + GF3044 Launcher.exe SpeedType=0 (普通S1)",
    mass: 100,
    airFriction: 3,
    dragFactor: 0.735,
    forwardAccel: 1950,
    backwardAccel: 1500,
    gripBrake: 1800,
    slipBrake: 1250,
    maxSteerDeg: 10,
    steerConstraint: 22,
    frontGripFactor: 5,
    rearGripFactor: 5,
    driftTriggerFactor: 0.2,
    driftTrigTime: 0.2,
    driftSlipFactor: 0.2,
    driftEscapeForce: 2350,
    cornerDrawFactor: 0.15,
    steerLeanFactor: 0,
    driftMaxGauge: 3970,
    transAccelFactorDelta: -0.006,
    boostAccelFactorDelta: 0,
    normalBoosterTimeMs: 0,
  },
  "cn-s2": {
    id: "cn-s2",
    label: "国服快速 (S2)",
    region: "cn",
    gf3044SpeedCode: 1,
    gf3044LauncherSpeedType: 1,
    source: "GF3044 zeta_00000.rho5 channel.xml createSpeed=1 + GF3044 Launcher.exe SpeedType=1 (快速S2)",
    mass: 100,
    airFriction: 3,
    dragFactor: 0.7621,
    forwardAccel: 2350,
    backwardAccel: 1950,
    gripBrake: 2340,
    slipBrake: 1580,
    maxSteerDeg: 10,
    steerConstraint: 22.5,
    frontGripFactor: 5,
    rearGripFactor: 5,
    driftTriggerFactor: 0.2,
    driftTrigTime: 0.2,
    driftSlipFactor: 0.2,
    driftEscapeForce: 3300,
    cornerDrawFactor: 0.18,
    steerLeanFactor: 0,
    driftMaxGauge: 4880,
    transAccelFactorDelta: -0.003,
    boostAccelFactorDelta: 0,
    normalBoosterTimeMs: 0,
  },
  "cn-s3": {
    id: "cn-s3",
    label: "国服高速 (S3)",
    region: "cn",
    gf3044SpeedCode: 2,
    gf3044LauncherSpeedType: 2,
    source: "GF3044 zeta_00000.rho5 channel.xml createSpeed=2 + GF3044 Launcher.exe SpeedType=2 (高速S3)",
    mass: 100,
    airFriction: 3,
    dragFactor: 0.79,
    forwardAccel: 2900,
    backwardAccel: 2175,
    gripBrake: 2610,
    slipBrake: 1740,
    maxSteerDeg: 10,
    steerConstraint: 23,
    frontGripFactor: 5,
    rearGripFactor: 5,
    driftTriggerFactor: 0.2,
    driftTrigTime: 0.2,
    driftSlipFactor: 0.2,
    driftEscapeForce: 3700,
    cornerDrawFactor: 0.16,
    steerLeanFactor: 0,
    driftMaxGauge: 6000,
    transAccelFactorDelta: -0.005,
    boostAccelFactorDelta: 0,
    normalBoosterTimeMs: 0,
  },
  "cn-s4": {
    id: "cn-s4",
    label: "国服无限加速 (S4)",
    region: "cn",
    gf3044SpeedCode: 4,
    gf3044LauncherSpeedType: 4,
    source: "GF3044 zeta_00000.rho5 channel.xml createSpeed=4 + GF3044 Launcher.exe SpeedType=4 (Integration, S4_DriftMaxGauge=1)",
    ...S7_BASE,
    driftMaxGauge: 1,
  },
  "cn-retro-rookie": {
    id: "cn-retro-rookie",
    label: "国服复古 · 初级&S1",
    region: "cn",
    gf3044SpeedCode: null,
    gf3044LauncherSpeedType: 10,
    source: "GF3044 zeta_00000.rho5 class.xml rookie + GF3044 Launcher.exe SpeedType=10 (复古初级&S1)",
    mass: 100,
    airFriction: 3,
    dragFactor: 0.74,
    forwardAccel: 2000,
    backwardAccel: 1500,
    gripBrake: 1800,
    slipBrake: 1200,
    maxSteerDeg: 10,
    steerConstraint: 22,
    frontGripFactor: 5,
    rearGripFactor: 5,
    driftTriggerFactor: 0.2,
    driftTrigTime: 0.2,
    driftSlipFactor: 0.2,
    driftEscapeForce: 2500,
    cornerDrawFactor: 0.2,
    steerLeanFactor: 0,
    driftMaxGauge: 4000,
    transAccelFactorDelta: 0,
    boostAccelFactorDelta: 0,
    normalBoosterTimeMs: 0,
  },
  "cn-retro-l3": {
    id: "cn-retro-l3",
    label: "国服复古 · L3&S2",
    region: "cn",
    gf3044SpeedCode: null,
    gf3044LauncherSpeedType: 11,
    source: "GF3044 zeta_00000.rho5 class.xml lv3 + GF3044 Launcher.exe SpeedType=11 (复古L3&S2)",
    ...RETRO_L3_BASE,
  },
  "cn-retro-l2": {
    id: "cn-retro-l2",
    label: "国服复古 · L2",
    region: "cn",
    gf3044SpeedCode: null,
    gf3044LauncherSpeedType: 12,
    source: "GF3044 zeta_00000.rho5 class.xml lv2 + GF3044 Launcher.exe SpeedType=12 (复古L2)",
    mass: 100,
    airFriction: 3,
    dragFactor: 0.743,
    forwardAccel: 2500,
    backwardAccel: 2100,
    gripBrake: 2400,
    slipBrake: 1610,
    maxSteerDeg: 10,
    steerConstraint: 22.82,
    frontGripFactor: 5,
    rearGripFactor: 5,
    driftTriggerFactor: 0.2,
    driftTrigTime: 0.2,
    driftSlipFactor: 0.2,
    driftEscapeForce: 3400,
    cornerDrawFactor: 0.2,
    steerLeanFactor: 0,
    driftMaxGauge: 5100,
    transAccelFactorDelta: 0,
    boostAccelFactorDelta: 0,
    normalBoosterTimeMs: 0,
  },
  "cn-retro-l1": {
    id: "cn-retro-l1",
    label: "国服复古 · L1&S3",
    region: "cn",
    gf3044SpeedCode: null,
    gf3044LauncherSpeedType: 13,
    source: "GF3044 zeta_00000.rho5 class.xml lv1 + GF3044 Launcher.exe SpeedType=13 (复古L1&S3)",
    mass: 100,
    airFriction: 3,
    dragFactor: 0.801,
    forwardAccel: 2900,
    backwardAccel: 2175,
    gripBrake: 2610,
    slipBrake: 1740,
    maxSteerDeg: 10,
    steerConstraint: 23,
    frontGripFactor: 5,
    rearGripFactor: 5,
    driftTriggerFactor: 0.2,
    driftTrigTime: 0.2,
    driftSlipFactor: 0.2,
    driftEscapeForce: 3700,
    cornerDrawFactor: 0.2,
    steerLeanFactor: 0,
    driftMaxGauge: 6000,
    transAccelFactorDelta: 0,
    boostAccelFactorDelta: 0,
    normalBoosterTimeMs: 0,
  },
  "cn-retro-pro": {
    id: "cn-retro-pro",
    label: "国服复古 · Pro",
    region: "cn",
    gf3044SpeedCode: null,
    gf3044LauncherSpeedType: 14,
    source: "GF3044 zeta_00000.rho5 class.xml Pro + GF3044 Launcher.exe SpeedType=14 (复古Pro)",
    mass: 100,
    airFriction: 3,
    dragFactor: 0.81,
    forwardAccel: 3800,
    backwardAccel: 2850,
    gripBrake: 3420,
    slipBrake: 2280,
    maxSteerDeg: 10,
    steerConstraint: 23.4,
    frontGripFactor: 5,
    rearGripFactor: 5,
    driftTriggerFactor: 0.2,
    driftTrigTime: 0.2,
    driftSlipFactor: 0.2,
    driftEscapeForce: 4700,
    cornerDrawFactor: 0.2,
    steerLeanFactor: 0,
    driftMaxGauge: 8000,
    transAccelFactorDelta: 0,
    boostAccelFactorDelta: 0,
    normalBoosterTimeMs: 0,
  },
  "kr-retro-l3": {
    id: "kr-retro-l3",
    label: "韩服复古 · L3 (仅 P3563 Launcher KR 增量)",
    region: "kr",
    gf3044SpeedCode: null,
    gf3044LauncherSpeedType: null,
    source: "P3563 Launcher.dll ExcData.SpeedType::L3() + ExcData.SpeedType::KR() (not in GF3044)",
    ...RETRO_L3_BASE,
    dragFactor: roundFloat(RETRO_L3_BASE.dragFactor - 0.005),
    forwardAccel: RETRO_L3_BASE.forwardAccel - 5,
    steerConstraint: roundFloat(RETRO_L3_BASE.steerConstraint + 0.05),
    driftEscapeForce: RETRO_L3_BASE.driftEscapeForce + 150,
    cornerDrawFactor: roundFloat(RETRO_L3_BASE.cornerDrawFactor + 0.005),
    transAccelFactorDelta: roundFloat(RETRO_L3_BASE.transAccelFactorDelta + 0.18),
  },
};

export const SPEED_CHANNEL_IDS = Object.keys(SPEED_CHANNELS) as SpeedChannelId[];

export function raceRecordKey(trackId: string, channel: SpeedChannelId): string {
  // Existing time trials are stored directly under the track ID.
  return channel === DEFAULT_SPEED_CHANNEL_ID ? trackId : `${channel}/${trackId}`;
}

export function isSpeedChannelId(value: string): value is SpeedChannelId {
  return Object.prototype.hasOwnProperty.call(SPEED_CHANNELS, value);
}

/**
 * Recognized `<BodyParam>` physics parameter keys from GF3044 `kart_meta.json`
 * (`KartSpec::get_KartSpecConfigs`). Used to distinguish karts with sourced XML
 * tuning from unsourced karts (`practice0..3`, `mine1`, etc.).
 */
const PHYSICS_PARAM_KEYS = [
  "Mass",
  "AirFriction",
  "DragFactor",
  "ForwardAccelForce",
  "BackwardAccelForce",
  "GripBrakeForce",
  "SlipBrakeForce",
  "MaxSteerAngle",
  "SteerConstraint",
  "FrontGripFactor",
  "RearGripFactor",
  "DriftTriggerFactor",
  "DriftTriggerTime",
  "DriftSlipFactor",
  "DriftEscapeForce",
  "CornerDrawFactor",
  "DriftLeanFactor",
  "SteerLeanFactor",
  "DriftMaxGauge",
  "DriftGaguePreservePercent",
  "NormalBoosterTime",
  "TransAccelFactor",
  "BoostAccelFactor",
  "StartBoosterTimeSpeed",
  "StartBoosterTime",
  "StartForwardAccelFactorSpeed",
  "driftBoostTick",
  "SpeedSlotCapacity",
] as const;

export type KartTuningResolutionKind =
  | "channel+kart-parameters"
  | "fallback-default-tuning"
  | "fallback-channel-base";

export interface ResolvedKartTuning {
  readonly channelId: SpeedChannelId;
  readonly channelLabel: string;
  readonly channelSource: string;
  readonly kartId: string | null;
  readonly source: KartTuningResolutionKind;
  readonly fallbackReason: string | null;
  readonly useTransformBooster: boolean;
  readonly tuning: VehicleTuning;
}

function roundFloat(value: number): number {
  return Math.round(value * 1e9) / 1e9;
}

function parseFiniteNumber(raw: unknown): number | null {
  if (typeof raw === "number") {
    return Number.isFinite(raw) ? raw : null;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (trimmed.length === 0) return null;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function parseBoolean(raw: unknown): boolean | null {
  if (typeof raw === "boolean") return raw;
  if (typeof raw === "number") return raw !== 0;
  if (typeof raw === "string") {
    const lowered = raw.trim().toLowerCase();
    if (lowered === "true" || lowered === "1") return true;
    if (lowered === "false" || lowered === "0") return false;
  }
  return null;
}

/**
 * Mirrors `KartRider.KartSpec::GetScaledValue`:
 * when the attribute parses as a finite number, return `raw * scale + fallback`;
 * when absent or invalid, return `defaultValue`.
 */
function scaledParam(
  params: Record<string, unknown>,
  key: string,
  fallback: number,
  defaultValue: number,
  scale = 1,
): number {
  const raw = parseFiniteNumber(params[key]);
  if (raw === null) return defaultValue;
  return roundFloat(raw * scale + fallback);
}

function hasSourcedPhysicsParams(params: Record<string, unknown> | null | undefined): boolean {
  if (!params || typeof params !== "object") return false;
  for (const key of PHYSICS_PARAM_KEYS) {
    if (parseFiniteNumber(params[key]) !== null) {
      return true;
    }
  }
  return false;
}

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

/**
 * Mirrors `KartRider.StartGameData::StartForwardAccelForce`:
 * `speedForwardAccel * factor + kartForwardAccel / factor`.
 */
export function computeStartForwardAccelForce(
  speedForwardAccel: number,
  kartForwardAccel: number,
  factor: number,
): number {
  if (!Number.isFinite(factor) || factor <= 0) {
    return speedForwardAccel + kartForwardAccel;
  }
  return speedForwardAccel * factor + kartForwardAccel / factor;
}

function buildChannelBaseTuning(channel: SpeedChannelSpec): VehicleTuning {
  const boostAccelFactor = roundFloat(1.5 + channel.boostAccelFactorDelta);
  return {
    ...DEFAULT_TUNING,
    mass: channel.mass,
    airFriction: channel.airFriction,
    dragFactor: channel.dragFactor,
    forwardAccel: channel.forwardAccel,
    backwardAccel: channel.backwardAccel,
    gripBrake: channel.gripBrake,
    slipBrake: channel.slipBrake,
    maxSteerDeg: channel.maxSteerDeg,
    steerConstraint: channel.steerConstraint,
    frontGripFactor: channel.frontGripFactor,
    rearGripFactor: channel.rearGripFactor,
    driftTriggerFactor: channel.driftTriggerFactor,
    driftTrigTime: channel.driftTrigTime,
    driftSlipFactor: channel.driftSlipFactor,
    driftEscapeForce: channel.driftEscapeForce,
    cornerDrawFactor: channel.cornerDrawFactor,
    driftLeanFactor: 0.07,
    steerLeanFactor: roundFloat(channel.steerLeanFactor + 0.01),
    driftMaxGauge: channel.driftMaxGauge,
    n2oCapacity: 2,
    boostDuration: Math.max(0.1, (channel.normalBoosterTimeMs + 3000) / 1000),
    boostAccelFactor,
    nitroBoostAccelFactor: boostAccelFactor,
  };
}

/**
 * Resolve a playable `VehicleTuning` from a sourced speed channel and an
 * exported GF3044 `kart_meta.json` payload.
 *
 * Units and active phases:
 * - `forwardAccel` (N): grip and manual-drift drive force (`B53610`).
 * - `driftEscapeForce` (N): automatic-slip (`previousSlip`) traction replacement (`B53610`).
 * - `backwardAccel` (N): reverse drive force after the low-speed braking interval.
 * - `gripBrake` / `slipBrake` (N): aligned vs slipping brake force.
 * - `dragFactor` (N/(m/s)^2) & `airFriction` (N/(m/s)): grounded quadratic + linear drag (`computeDrag`).
 * - `steerConstraint` (m/s) & `maxSteerDeg` (deg): grip speed attenuation & drift full lock (`B53F80`).
 * - `frontGripFactor` / `rearGripFactor` (dimensionless * weight/rad): lateral axle tire stiffness (`B53F80`).
 * - `cornerDrawFactor` (dimensionless): grip-only forward pull `|lateralForce| * cornerDrawFactor`.
 * - `driftLeanFactor` / `steerLeanFactor` (m): drift vs grip roll torque lever arms.
 * - `driftMaxGauge` (gauge units): N2O charge threshold (`1` in S4 infinite boost).
 * - `boostDuration` (s): N2O duration from `(SpeedType.NormalBoosterTime + 3000 + XML) / 1000`.
 * - `boostAccelFactor` (multiplier): regular N2O and drift mini-boost thrust multiplier (`f00`, non-transform).
 * - `nitroBoostAccelFactor` (multiplier): N2O thrust multiplier (`boostKind === "nitro"`).
 *   When `UseTransformBooster` is true (SR/Z7/HT/9/X/V1), uses `SpeedType.TransAccelFactor + TransAccelFactor`;
 *   otherwise equals `boostAccelFactor`.
 */
export function resolveKartTuning(
  channelId: SpeedChannelId,
  kartId: string | null,
  meta: KartMeta | null | undefined,
): ResolvedKartTuning {
  const channel = SPEED_CHANNELS[channelId];
  const params = meta?.parameters;

  if (!hasSourcedPhysicsParams(params)) {
    const reason = meta == null ? "missing-kart-meta" : "missing-kart-parameters";
    if (channelId === DEFAULT_SPEED_CHANNEL_ID) {
      return {
        channelId: channel.id,
        channelLabel: channel.label,
        channelSource: channel.source,
        kartId,
        source: "fallback-default-tuning",
        fallbackReason: reason,
        useTransformBooster: false,
        tuning: { ...DEFAULT_TUNING },
      };
    }
    return {
      channelId: channel.id,
      channelLabel: channel.label,
      channelSource: channel.source,
      kartId,
      source: "fallback-channel-base",
      fallbackReason: reason,
      useTransformBooster: false,
      tuning: buildChannelBaseTuning(channel),
    };
  }

  const record = params as Record<string, unknown>;

  // KartSpec XML values (`AssignKartProperties` + `GetScaledValue`).
  const kartMass = scaledParam(record, "Mass", 0, 0);
  const kartAirFriction = scaledParam(record, "AirFriction", 0, 0);
  const kartDragFactor = scaledParam(record, "DragFactor", 0, 0);
  const kartForwardAccel = scaledParam(record, "ForwardAccelForce", 0, 0);
  const kartBackwardAccel = scaledParam(record, "BackwardAccelForce", 0, 0);
  const kartGripBrake = scaledParam(record, "GripBrakeForce", 0, 0);
  const kartSlipBrake = scaledParam(record, "SlipBrakeForce", 0, 0);
  const kartMaxSteerDeg = scaledParam(record, "MaxSteerAngle", 0, 0);
  const kartSteerConstraint = scaledParam(record, "SteerConstraint", 0, 0);
  const kartFrontGrip = scaledParam(record, "FrontGripFactor", 0, 0);
  const kartRearGrip = scaledParam(record, "RearGripFactor", 0, 0);
  const kartDriftTriggerFactor = scaledParam(record, "DriftTriggerFactor", 0, 0);
  const kartDriftTrigTime = scaledParam(record, "DriftTriggerTime", 0, 0);
  const kartDriftSlipFactor = scaledParam(record, "DriftSlipFactor", 0, 0);
  const kartDriftEscapeForce = scaledParam(record, "DriftEscapeForce", 0, 0);
  const kartCornerDrawFactor = scaledParam(record, "CornerDrawFactor", 0, 0);
  const kartDriftLeanFactor = scaledParam(record, "DriftLeanFactor", 0.07, 0.07);
  const kartSteerLeanFactor = scaledParam(record, "SteerLeanFactor", 0.01, 0.01);
  const kartDriftMaxGauge = scaledParam(record, "DriftMaxGauge", 0, 0);
  const kartGaugePreserve = scaledParam(record, "DriftGaguePreservePercent", 0, 0);
  const kartSpeedSlots = scaledParam(record, "SpeedSlotCapacity", 0, 2);
  const kartNormalBoosterTimeMs = scaledParam(record, "NormalBoosterTime", 3000, 3000);
  const useTransformBooster =
    parseBoolean(record.UseTransformBooster) ?? Boolean(meta?.transform?.enabled);

  // GF3044 `Launcher.exe` embedded `Profile\KartSpec.xml` gives `1.8 - 0.0045 = 1.7955`
  // when `UseTransformBooster=true` omits `TransAccelFactor` (e.g. `formula2`, `marathon7`,
  // `burst6_w`) and `1.5 - 0.0045 = 1.4955` when `UseTransformBooster=false`.
  const kartBoostAccelFactor = scaledParam(record, "BoostAccelFactor", 0, 1.5);
  const kartTransAccelFactor = scaledParam(
    record,
    "TransAccelFactor",
    0,
    useTransformBooster ? 1.8 : 1.5,
  );

  // `GetDefaultSpac` channel + kart additive composition.
  const mass = Math.max(10, roundFloat(channel.mass + kartMass));
  const airFriction = Math.max(0, roundFloat(channel.airFriction + kartAirFriction));
  const dragFactor = Math.max(0.05, roundFloat(channel.dragFactor + kartDragFactor));
  const forwardAccel = Math.max(100, roundFloat(channel.forwardAccel + kartForwardAccel));
  const backwardAccel = Math.max(100, roundFloat(channel.backwardAccel + kartBackwardAccel));
  const gripBrake = Math.max(100, roundFloat(channel.gripBrake + kartGripBrake));
  const slipBrake = Math.max(100, roundFloat(channel.slipBrake + kartSlipBrake));
  const maxSteerDeg = Math.max(1, roundFloat(channel.maxSteerDeg + kartMaxSteerDeg));
  const steerConstraint = Math.max(1, roundFloat(channel.steerConstraint + kartSteerConstraint));
  const frontGripFactor = Math.max(0.5, roundFloat(channel.frontGripFactor + kartFrontGrip));
  const rearGripFactor = Math.max(0.5, roundFloat(channel.rearGripFactor + kartRearGrip));
  const driftTriggerFactor = Math.max(0.01, roundFloat(channel.driftTriggerFactor + kartDriftTriggerFactor));
  const driftTrigTime = Math.max(0.02, roundFloat(channel.driftTrigTime + kartDriftTrigTime));
  const driftSlipFactor = Math.max(0.01, roundFloat(channel.driftSlipFactor + kartDriftSlipFactor));
  const driftEscapeForce = Math.max(100, roundFloat(channel.driftEscapeForce + kartDriftEscapeForce));
  const cornerDrawFactor = Math.max(0, roundFloat(channel.cornerDrawFactor + kartCornerDrawFactor));
  const driftLeanFactor = Math.max(0, kartDriftLeanFactor);
  const steerLeanFactor = Math.max(0, roundFloat(channel.steerLeanFactor + kartSteerLeanFactor));

  // `default_spac.il`: S4 forces DriftMaxGauge = 1; otherwise SpeedType + KartSpec.
  const driftMaxGauge =
    channel.driftMaxGauge === 1
      ? 1
      : Math.max(1, roundFloat(channel.driftMaxGauge + kartDriftMaxGauge));

  const boostDuration = Math.max(
    0.1,
    roundFloat((channel.normalBoosterTimeMs + kartNormalBoosterTimeMs) / 1000),
  );
  const boostAccelFactor = Math.max(
    1,
    roundFloat(channel.boostAccelFactorDelta + kartBoostAccelFactor),
  );

  // Transform N2O applies only when `UseTransformBooster` is true and the kart's
  // `TransAccelFactor` is a valid positive multiplier (guards anomalous XML like
  // `bike32`'s `-0.01`). Drift mini-boost stays on regular `boostAccelFactor`.
  const nitroBoostAccelFactor =
    useTransformBooster && kartTransAccelFactor > 0.5
      ? Math.max(1, roundFloat(channel.transAccelFactorDelta + kartTransAccelFactor))
      : boostAccelFactor;

  const rawDriftBoostTick = parseFiniteNumber(record.driftBoostTick);
  const miniBoostDuration =
    rawDriftBoostTick !== null && rawDriftBoostTick > 0
      ? roundFloat(rawDriftBoostTick / 1000)
      : DEFAULT_TUNING.miniBoostDuration;

  const rawStartBoostTime =
    parseFiniteNumber(record.StartBoosterTimeSpeed) ??
    parseFiniteNumber(record.StartBoosterTime);
  const startBoostDuration =
    rawStartBoostTime !== null && rawStartBoostTime > 0
      ? roundFloat(rawStartBoostTime / 1000)
      : DEFAULT_TUNING.startBoostDuration;

  const rawStartAccelFactor = parseFiniteNumber(record.StartForwardAccelFactorSpeed);
  const startBoostAccelFactor =
    rawStartAccelFactor !== null && rawStartAccelFactor > 1
      ? roundFloat(
          computeStartForwardAccelForce(
            channel.forwardAccel,
            kartForwardAccel,
            rawStartAccelFactor,
          ) / forwardAccel,
        )
      : DEFAULT_TUNING.startBoostAccelFactor;

  const n2oCapacity = clamp(Math.trunc(kartSpeedSlots), 1, 4);
  const driftGaugePreserveOnImpact = clamp(kartGaugePreserve, 0, 1);
  const usesGf3044Tuning = channel.gf3044LauncherSpeedType !== null;

  return {
    channelId: channel.id,
    channelLabel: channel.label,
    channelSource: channel.source,
    kartId,
    source: "channel+kart-parameters",
    fallbackReason: null,
    useTransformBooster,
    tuning: {
      ...DEFAULT_TUNING,
      mass,
      airFriction,
      dragFactor,
      forwardAccel,
      backwardAccel,
      gripBrake,
      slipBrake,
      maxSteerDeg,
      steerConstraint,
      frontGripFactor,
      rearGripFactor,
      driftTriggerFactor,
      driftTrigTime,
      driftSlipFactor,
      // GF3044 A39F64 uses the speed-attenuated angle during linger/auto-slip.
      assistDriftExit: !usesGf3044Tuning,
      gf3044RoadForces: usesGf3044Tuning,
      supportDimensions: usesGf3044Tuning && kartId === "cotton6"
        ? COTTON6_SUPPORT_DIMENSIONS
        : undefined,
      driftEscapeForce,
      cornerDrawFactor,
      driftLeanFactor,
      steerLeanFactor,
      driftMaxGauge,
      n2oCapacity,
      boostDuration,
      boostAccelFactor,
      nitroBoostAccelFactor,
      miniBoostDuration,
      startBoostDuration,
      startBoostAccelFactor,
      driftGaugePreserveOnImpact,
    },
  };
}
