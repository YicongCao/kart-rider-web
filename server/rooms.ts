import { randomBytes, randomInt, randomUUID } from "node:crypto";
import {
  CHAT_HISTORY, GRID_HOLD_MS, GRID_TIMEOUT_MS, parseChat, MAX_SEATS, RECONNECT_MS, ROOM_CODE,
  type ChatHistory, type ChatMessage, type PackManifest, type RoomPhase,
} from "../src/online/protocol";
import type { Accounts, BattleStart } from "./accounts";
import { lockGrid, type Catalog, type Track } from "./catalog";
import type { RaceEngine, RaceFactory } from "./race";
import { summaryFor, type Archive } from "./settlement";

export interface Peer {
  send(value: Record<string, unknown> | Uint8Array): void;
  close(): void;
}

export interface Admission {
  accountId: string;
  nickname: string;
  code: string;
  resume: string;
}

export interface Session {
  receive(data: Record<string, unknown>, now: number): void;
  disconnect(now: number): void;
}

interface Slot {
  seat: number;
  accountId: string;
  nickname: string;
  kartId: string;
  loaded: boolean;
  ready: boolean;
  loadFailed: boolean;
  peer: Peer | null;
  token: string;
  expires: number;
}

export interface Config {
  catalog: Catalog;
  manifest: PackManifest;
  limit: number;
  createRace: RaceFactory;
  accounts: Accounts;
  save(archive: Archive): void;
}

const idleMs = 15 * 60_000;
const timeout = "重连超时，请重新加入";
const unavailable = "暂时无法保存比赛，请稍后重试";
const draining = "正在更新，请稍后再试";

function newCode() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  return Array.from({ length: 6 }, () => alphabet[randomInt(alphabet.length)]).join("");
}

export class Rooms {
  private readonly rooms = new Map<string, Room>();
  draining = false;

  constructor(readonly config: Config) {
    if (!Number.isInteger(config.limit) || config.limit < 1 || config.limit > 5) throw Error("无效房间上限");
  }

  get count() { return this.rooms.size; }
  get running() { return [...this.rooms.values()].filter(room => room.running).length; }
  get blocked() { return [...this.rooms.values()].some(room => room.blocked) ? unavailable : this.draining ? draining : ""; }
  get accepting() { return !this.blocked; }

  enter(request: Admission, peer: Peer, now: number): Session | string {
    this.tick(now);
    let { code } = request;
    if (code && !ROOM_CODE.test(code)) return "房号无效";
    for (const room of this.rooms.values()) {
      const prior = room.member(request.accountId);
      if (!prior) continue;
      if (room.code !== code) return "请先退出当前房间";
      if (prior.peer) return "你已在此房间，请返回原标签页";
      if (request.resume !== prior.token) return timeout;
      return room.connect(prior, peer, now);
    }
    if (request.resume) return timeout;
    if (this.blocked) return this.blocked;
    if (!code) {
      if (this.count >= this.config.limit) return "在线人数达到上限";
      do { code = newCode(); } while (this.rooms.has(code));
      this.rooms.set(code, new Room(code, this.config, now, () => this.blocked, () => this.rooms.delete(code)));
    }
    return this.rooms.get(code)?.join(request, peer, now) ?? "房间不存在或已关闭";
  }

  tick(now: number) {
    for (const room of this.rooms.values()) room.tick(now);
  }
}

type Standing = Archive["results"][number] & {
  nickname: string; kartId: string; xpAwarded: number; status: "finished" | "dnf";
};

class Room {
  private readonly slots = new Map<number, Slot>();
  private readonly chat: ChatMessage[] = [];
  private readonly chatTimes = new Map<string, number[]>();
  private chatId = 0;
  private host = -1;
  private idleUntil: number;
  private revision = 0;
  private phase: RoomPhase = "waiting";
  private readonly pendingSeats = new Set<number>();
  private gridUntil = 0;
  private track: Track;
  private grid!: ReturnType<typeof lockGrid>;
  private engine?: RaceEngine;
  private roster: (BattleStart["players"][number] & { nickname: string })[] = [];
  private start?: BattleStart;
  private pending?: Archive;
  private retryAt = 0;
  private results: Standing[] = [];
  private invalid = false;

  constructor(readonly code: string, private readonly config: Config, now: number,
      private readonly admissionError: () => string, private readonly dispose: () => void) {
    this.idleUntil = now + idleMs;
    this.track = config.catalog.tracks.find(row => row.id === "village_I04") ?? config.catalog.tracks[0];
  }

  private get starting() { return this.phase === "grid" || this.phase === "countdown"; }
  get running() { return this.starting || this.phase === "racing"; }
  get blocked() { return !!this.pending; }

  member(accountId: string) {
    return [...this.slots.values()].find(slot => slot.accountId === accountId);
  }

  private ordered() {
    return [...this.slots.values()].sort((a, b) => a.seat - b.seat);
  }

  private reset() {
    this.revision++;
    for (const player of this.slots.values()) player.loaded = player.ready = player.loadFailed = false;
    this.grid = lockGrid(this.config.manifest, this.track, this.ordered());
  }

  private broadcast(message: Record<string, unknown>) {
    for (const player of this.slots.values()) player.peer?.send(message);
  }

  private announce(now: number) {
    this.broadcast({
      type: "room", code: this.code, host: this.host, now, phase: this.phase,
      build: this.config.catalog.build, revision: this.revision, specId: this.grid.specId,
      trackId: this.track.id, laps: this.track.laps, speed: this.config.catalog.channel,
      roster: this.running ? this.roster.map(({ seat, nickname }) => ({ seat, nickname })) : [],
      entries: this.grid.entries, players: this.ordered().map(slot => ({
        seat: slot.seat, nickname: slot.nickname, kartId: slot.kartId, connected: !!slot.peer,
        ready: slot.ready, loaded: slot.loaded, loadFailed: slot.loadFailed,
      })),
      raceId: this.engine?.spec.raceId ?? this.start?.raceId ?? "",
      startsAt: this.phase === "grid" ? 0 : this.engine?.startsAt ?? 0,
      results: this.results, invalid: this.invalid, settling: this.blocked,
    });
  }

  join(request: Admission, peer: Peer, now: number) {
    if (this.phase !== "waiting") return "本局已开始，等房主返回房间后再加入";
    if (this.slots.size >= MAX_SEATS) return "房间已满，最多 8 人";
    let seat = 0;
    while (this.slots.has(seat)) seat++;
    const karts = this.config.catalog.karts;
    const slot: Slot = {
      seat, nickname: request.nickname, accountId: request.accountId,
      kartId: (karts.find(row => row.id === "cotton6") ?? karts[0]).id,
      peer: null, ready: false, loaded: false, loadFailed: false, expires: Infinity, token: "",
    };
    if (this.host < 0) this.host = seat;
    this.slots.set(seat, slot);
    this.reset();
    return this.connect(slot, peer, now);
  }

  connect(slot: Slot, peer: Peer, now: number): Session {
    slot.peer = peer;
    slot.expires = Infinity;
    slot.token = randomBytes(32).toString("base64url");
    if (this.host < 0) {
      this.host = slot.seat;
      if (this.phase === "waiting" && this.slots.size > 1) this.reset();
    }
    this.engine?.presence(slot.seat, "online");
    peer.send({ type: "welcome", code: this.code, seat: slot.seat, token: slot.token });
    this.announce(now);
    peer.send({ type: "chat:history", code: this.code, messages: this.chat.slice() } satisfies ChatHistory);
    if (this.engine) this.snapshot(slot, now);
    return {
      receive: (data, time) => {
        if (slot.peer !== peer) return;
        this.tick(time);
        if (slot.peer !== peer) return;
        const error = this.handle(slot, data, time);
        if (error) peer.send({ type: "error", message: error, ...(data.type === "chat" && { scope: "chat" }) });
      },
      disconnect: time => {
        if (slot.peer !== peer) return;
        this.tick(time);
        if (slot.peer !== peer) return;
        slot.peer = null;
        slot.loaded = slot.ready = slot.loadFailed = false;
        slot.expires = time + RECONNECT_MS;
        if (this.starting) this.cancel();
        this.engine?.presence(slot.seat, "offline");
        if (!this.expire(time)) this.announce(time);
      },
    };
  }

  private postChat(slot: Slot, data: Record<string, unknown>, now: number) {
    if (data.code !== undefined && data.code !== this.code) return "房号无效";
    if (this.running || this.blocked) return "比赛期间暂时无法发送消息";
    const parsed = parseChat(data.text);
    if ("error" in parsed) return parsed.error;

    // Account limits survive reconnects and changing seats within this room.
    for (const [account, times] of this.chatTimes) {
      if (times.at(-1)! <= now - 10000) this.chatTimes.delete(account);
    }
    const recent = (this.chatTimes.get(slot.accountId) ?? []).filter(time => time > now - 10000);
    const last = recent.at(-1);
    if (recent.length >= 5 || (last !== undefined && now - last < 1000)) return "发送太快，请稍后再试";
    this.chatTimes.set(slot.accountId, [...recent, now]);
    const message: ChatMessage = {
      type: "chat", code: this.code, id: ++this.chatId, system: false,
      seat: slot.seat, nickname: slot.nickname, text: parsed.text,
    };
    this.chat.push(message);
    if (this.chat.length > CHAT_HISTORY) this.chat.shift();
    this.broadcast(message);
  }

  private handle(slot: Slot, data: Record<string, unknown>, now: number): string | void {
    const host = this.host === slot.seat;
    if (data.type === "chat") return this.postChat(slot, data, now);
    if (data.type === "leave") {
      const peer = slot.peer;
      this.remove(slot, now, "left");
      peer?.close();
      return;
    }
    if (data.type === "ping" && Number.isFinite(data.sent)) {
      slot.peer?.send({ type: "pong", sent: data.sent, now });
      return;
    }
    if (data.type === "input") {
      if (this.phase !== "grid" && this.engine && data.raceId === this.engine.spec.raceId && Object.keys(data).length === 5 &&
          typeof data.step === "number" && typeof data.seq === "number" && typeof data.mask === "number") {
        this.engine.input(slot.seat, { step: data.step, seq: data.seq, mask: data.mask }, now);
      }
      return;
    }
    if (data.type === "rematch" && host && this.phase === "results" && data.raceId === this.start?.raceId) {
      if (this.admissionError()) return this.admissionError();
      this.phase = "waiting";
      this.idleUntil = now + idleMs;
      this.start = undefined;
      this.results = [];
      this.invalid = false;
      this.reset();
      this.announce(now);
      return;
    }
    if (data.revision !== this.revision || (data.specId !== undefined && data.specId !== this.grid.specId)) return;
    if (data.type === "gridReady" || data.type === "gridFailed") {
      if (!this.starting || !this.engine || data.raceId !== this.engine.spec.raceId ||
          data.specId !== this.grid.specId || data.build !== this.config.catalog.build) return;
      if (data.type === "gridFailed") {
        this.abortStart(now, "比赛加载失败，请重试");
      } else if (this.phase === "grid" && this.pendingSeats.delete(slot.seat) && !this.pendingSeats.size) {
        this.gridUntil = now + GRID_HOLD_MS;
      }
      return;
    }
    if (data.type === "loaded" || data.type === "loadFailed") {
      if (data.build !== this.config.catalog.build) return "版本已更新，请刷新页面";
      if (this.phase !== "waiting") {
        if (this.engine && data.type === "loaded") this.snapshot(slot, now);
        return;
      }
      slot.loaded = data.type === "loaded";
      slot.loadFailed = !slot.loaded;
      if (!slot.loaded) slot.ready = false;
    } else if (this.phase !== "waiting") {
      return "本局已开始，等房主返回房间后再加入";
    } else if (data.type === "selectTrack") {
      if (!host) return "仅房主可选择赛道";
      const track = this.config.catalog.tracks.find(row => row.id === data.trackId);
      if (!track) return "该赛道暂不可用";
      if (track === this.track) return;
      this.track = track;
      this.reset();
    } else if (data.type === "selectKart") {
      if (data.seat !== undefined && data.seat !== slot.seat) return "只能选择自己的车辆";
      const kart = this.config.catalog.karts.find(row => row.id === data.kartId);
      if (!kart) return "该车辆暂不可用";
      if (kart.id === slot.kartId) return;
      slot.kartId = kart.id;
      this.reset();
    } else if (data.type === "ready" && !host && typeof data.ready === "boolean") {
      if (!slot.loaded) return "请等待加载完成";
      slot.ready = data.ready;
    } else if (data.type === "start") {
      if (!host) return "仅房主可开始比赛";
      if (this.admissionError()) return this.admissionError();
      const slots = this.ordered();
      if (slots.length < 2) return "至少需要 2 人才能开始比赛";
      if (slots.some(row => !row.peer)) return "还有车手未连接";
      if (slots.some(row => !row.loaded)) return "还有车手未加载完成";
      if (slots.some(row => row !== slot && !row.ready)) return "还有车手未准备";
      try {
        this.engine = this.config.createRace({ ...this.grid, raceId: randomUUID() });
      } catch {
        return "比赛加载失败，请重试";
      }
      this.roster = slots.map(({ seat, kartId, accountId, nickname }) => ({ seat, kartId, accountId, nickname }));
      this.phase = "grid";
      this.gridUntil = now + GRID_TIMEOUT_MS;
      for (const player of slots) this.pendingSeats.add(player.seat);
      slot.ready = true;
    } else return;
    this.announce(now);
    if (this.phase === "grid") {
      for (const player of this.slots.values()) this.snapshot(player, now);
    }
  }

  private snapshot(slot: Slot, now: number) {
    if (!this.engine || !slot.peer) return;
    try {
      slot.peer.send(this.engine.snapshotFor(slot.seat, now));
    } catch {
      this.finish(now, true);
    }
  }

  private cancel() {
    this.engine = undefined;
    this.pendingSeats.clear();
    this.phase = "waiting";
    this.reset();
  }

  private abortStart(now: number, message: string) {
    this.cancel();
    this.announce(now);
    this.broadcast({ type: "error", message });
  }

  private remove(slot: Slot, now: number, reason: "left" | "disconnect") {
    slot.peer = null;
    this.slots.delete(slot.seat);
    if (!this.slots.size) this.chat.length = 0;
    if (slot.seat === this.host) this.host = this.ordered().find(row => row.peer)?.seat ?? -1;
    if (this.starting) this.cancel();
    else if (this.phase === "waiting") this.reset();
    else if (this.engine) {
      this.engine.presence(slot.seat, reason);
      if (this.engine.done) this.finish(now, false);
    }
    if (!this.slots.size && !this.blocked) this.dispose();
    else if (!this.expire(now)) this.announce(now);
  }

  private expire(now: number) {
    if (this.running || now < this.idleUntil) return false;
    this.broadcast({ type: "error", message: "房间已到期" });
    for (const slot of this.slots.values()) {
      const peer = slot.peer;
      slot.peer = null;
      peer?.close();
    }
    this.slots.clear();
    this.chat.length = 0;
    this.dispose();
    return true;
  }

  tick(now: number) {
    if (this.expire(now)) return;
    if (this.pending && now >= this.retryAt) this.commit(now);
    if (this.engine && this.phase === "grid" && now >= this.gridUntil) {
      if (this.pendingSeats.size) {
        this.abortStart(now, "入场超时，请重新准备");
        return;
      }
      this.engine.startCountdown(now);
      this.phase = "countdown";
      this.announce(now);
    }
    if (this.engine && this.phase === "countdown" && now >= this.engine.startsAt) {
      const { spec, startsAt } = this.engine;
      this.start = {
        raceId: spec.raceId, roomCode: this.code, trackId: spec.trackId, laps: spec.laps,
        build: spec.buildId, rules: spec.specId, speed: spec.channel,
        startedAt: Math.floor(performance.timeOrigin + startsAt), players: this.roster,
      };
      this.phase = "racing";
      try {
        this.config.accounts.startBattle(this.start);
      } catch {
        this.finish(now, true);
        return;
      }
      this.announce(now);
    }
    const expired = [...this.slots.values()].filter(slot => slot.expires <= now);
    for (const slot of expired.sort((a, b) => a.expires - b.expires)) {
      this.advance(slot.expires);
      this.remove(slot, slot.expires, "disconnect");
    }
    this.advance(now);
  }

  private advance(now: number) {
    if (this.phase !== "racing" || !this.engine) return;
    try {
      this.engine.tick(now, (seat, bytes) => this.slots.get(seat)?.peer?.send(bytes));
    } catch {
      this.finish(now, true);
      return;
    }
    if (this.engine.done) this.finish(now, false);
  }

  private finish(now: number, invalid: boolean) {
    if (!this.engine) return;
    if (!this.start) {
      this.abortStart(now, "比赛加载失败，请重试");
      return;
    }
    this.pending = {
      ...this.engine.journal(), raceId: this.start.raceId, build: this.start.build, specId: this.start.rules,
      trackId: this.start.trackId, finishedAt: Math.floor(performance.timeOrigin + now),
      invalid, results: invalid ? [] : this.engine.results(),
    };
    this.engine = undefined;
    this.commit(now);
  }

  private commit(now: number) {
    const archive = this.pending!;
    try {
      this.config.save(archive);
      const result = this.config.accounts.recordBattle(summaryFor(this.start!, archive));
      this.results = archive.results.map(row => {
        const { nickname, kartId } = this.roster.find(member => member.seat === row.seat)!;
        const xpAwarded = result.awards.find(award => award.seat === row.seat)!.xpAwarded;
        return { ...row, nickname, kartId, status: row.dnfReason ? "dnf" : "finished", xpAwarded };
      });
    } catch {
      if (!this.retryAt) this.broadcast({ type: "error", message: unavailable });
      this.retryAt = now + 1000;
      this.announce(now);
      return;
    }
    this.retryAt = 0;
    this.pending = undefined;
    this.phase = "results";
    this.invalid = archive.invalid;
    this.idleUntil = now + idleMs;
    if (this.invalid) this.broadcast({ type: "error", message: "本局无效" });
    this.announce(now);
    if (!this.slots.size) this.dispose();
  }
}
