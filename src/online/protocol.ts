export const RULES = "duel-1/village_I04/cotton6/cn-s7/3";
export const STEP_MS = 2;
export const SNAPSHOT_STEPS = 25;
export const MAX_LEAD = 125;
export const RECONNECT_MS = 20_000;
export const MAX_STEPS = 10 * 60_000 / STEP_MS;
export const FINISH_GRACE_STEPS = 30_000 / STEP_MS;
export const ROOM_CODE = /^[A-Z2-9]{6}$/;
export const DRIVERS = ["皮蛋", "宝宝"];

export interface Build {
  wasm: string;
  scene: string;
  simulation: string;
}

export interface MultiplayerBuild extends Build {
  buildId: string;
  catalog: string;
  tracks: string;
  karts: string;
  rules: string;
}

export function buildId(build: Build) {
  return [RULES, build.wasm, build.scene, build.simulation].join(":");
}

export interface Member {
  seat: number;
  connected: boolean;
  loaded: boolean;
  ready: boolean;
}

export interface Result {
  seat: number;
  rank: number | null;
  timeMs: number | null;
  gapMs: number | null;
  bestMs: number | null;
}

export interface RoomState {
  type: "room";
  code: string;
  host: number;
  version: string;
  players: Member[];
  phase: "room" | "racing" | "results";
  raceId: string;
  startsAt: number;
  now: number;
  results: Result[];
  invalid: boolean;
}

export interface Edge {
  seq: number;
  step: number;
  mask: number;
}

export interface Driver {
  ack: number;
  mask: number;
  rank: number;
  laps: number[];
  dnf: boolean;
}

export interface Snapshot {
  raceId: string;
  now: number;
  step: number;
  deadline: number;
  drivers: Driver[];
}

export type ResponseMessage = RoomState |
  { type: "welcome"; seat: number; token: string; code: string } |
  { type: "pong"; sent: number; now: number } |
  { type: "error"; message: string };

export function packSnapshot(snapshot: Snapshot, first: Uint8Array, second: Uint8Array) {
  const header = new TextEncoder().encode(JSON.stringify(snapshot));
  if (header.length > 65535 || first.length !== second.length) throw Error("快照长度错误");
  const bytes = new Uint8Array(2 + header.length + first.length * 2);
  new DataView(bytes.buffer).setUint16(0, header.length, true);
  bytes.set(header, 2);
  bytes.set(first, 2 + header.length);
  bytes.set(second, 2 + header.length + first.length);
  return bytes;
}

export function unpackSnapshot(buffer: ArrayBuffer) {
  const offset = new DataView(buffer).getUint16(0, true) + 2;
  const size = (buffer.byteLength - offset) / 2;
  if (!Number.isInteger(size) || size <= 0) throw Error("无效对战快照");
  const snapshot: Snapshot = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 2, offset - 2)));
  return { snapshot, states: [new Uint8Array(buffer, offset, size), new Uint8Array(buffer, offset + size, size)] };
}

export * from "./simulation/contracts";
export * from "./simulation/wire";
