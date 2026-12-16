import { MAX_SEATS } from "./simulation/contracts";

export const RULES = "duel-1/village_I04/cotton6/cn-s7/3";
export const STEP_MS = 2;
export const SNAPSHOT_STEPS = 25;
export const MAX_LEAD = 125;
export const RECONNECT_MS = 20_000;
export const GRID_TIMEOUT_MS = 30_000;
export const GRID_HOLD_MS = 1000;
export type RoomPhase = "waiting" | "grid" | "countdown" | "racing" | "results";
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

export const CHAT_LENGTH = 80;
export const CHAT_HISTORY = 50;
export type ChatRequest = { type: "chat"; code: string; text: string };
export type ChatMessage = ChatRequest & {
  id: number;
  seat: number;
  nickname: string;
  system: false;
};
export type ChatHistory = { type: "chat:history"; code: string; messages: ChatMessage[] };

export function parseChat(value: unknown): { text: string } | { error: string } {
  if (typeof value !== "string") return { error: "请输入消息" };
  const line = value.replace(/\r\n|[\r\n\u2028\u2029]/gu, " ");
  if (/(?!\u200d)[\p{Cc}\p{Cf}\p{Cs}]/u.test(line)) return { error: "消息含有控制字符" };
  const text = line.trim();
  if (!/[^\s\p{Default_Ignorable_Code_Point}]/u.test(text)) return { error: "请输入消息" };
  if (Array.from(text).length > CHAT_LENGTH) return { error: "消息最多 " + CHAT_LENGTH + " 个字符" };
  return { text };
}

export function validChat(message: ChatMessage, code: string) {
  const parsed = parseChat(message?.text);
  return message?.type === "chat" && message.code === code && message.system === false &&
    Number.isSafeInteger(message.id) && message.id > 0 &&
    Number.isInteger(message.seat) && message.seat >= 0 && message.seat < MAX_SEATS &&
    typeof message.nickname === "string" && /^[\p{Unified_Ideograph}A-Za-z0-9_]{2,12}$/u.test(message.nickname) &&
    "text" in parsed && parsed.text === message.text;
}

export type ResponseMessage = RoomState | ChatMessage | ChatHistory |
  { type: "welcome"; seat: number; token: string; code: string } |
  { type: "pong"; sent: number; now: number } |
  { type: "error"; message: string; scope?: "chat" };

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
