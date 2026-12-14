import { createHash, randomBytes, randomInt } from "node:crypto";
import {
  RECONNECT_MS, type Member, type ResponseMessage, type RoomState,
} from "../src/online/protocol";
import { Race, type SimulationFactory } from "./race";

export interface Peer {
  send(value: ResponseMessage | Uint8Array): void;
  close(): void;
}

interface Slot extends Member {
  peer: Peer | null;
  token: string;
  expires: number;
}

export interface Admission {
  code: string;
  resume: string;
}

export interface Session {
  receive(data: Record<string, unknown>, now: number): void;
  disconnect(now: number): void;
}

export interface Archive {
  raceId: string;
  build: string;
  invalid: boolean;
  steps: number;
  maxBacklog: number;
  results: RoomState["results"];
  cars: { seat: number; laps: number[]; inputs: [number, number][]; steps: number; final: string | null }[];
}

interface Config {
  build: string;
  limit: number;
  create: SimulationFactory;
  save(record: Archive): void;
}

function newCode() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  return Array.from({ length: 6 }, () => alphabet[randomInt(alphabet.length)]).join("");
}

export class Rooms {
  private readonly rooms = new Map<string, Room>();
  accepting = true;

  constructor(private readonly config: Config) {}

  get count() { return this.rooms.size; }
  get running() { return [...this.rooms.values()].filter(room => room.race).length; }

  enter(request: Admission, peer: Peer, now: number): Session | string {
    if (!this.accepting && !request.resume) return "正在更新，请稍后再试";
    let code = request.code;
    if (!code && !request.resume) {
      if (this.count >= this.config.limit) return "房间已满，请稍后再试";
      do { code = newCode(); } while (this.rooms.has(code));
      this.rooms.set(code, new Room(code, this.config, now, () => this.accepting));
    }
    const room = this.rooms.get(code);
    if (!room) return "房间不存在或已关闭";
    return room.enter(peer, request.resume, now);
  }

  tick(now: number) {
    for (const [code, room] of this.rooms) {
      if (!room.tick(now)) this.rooms.delete(code);
    }
  }
}

class Room {
  private readonly slots = new Map<number, Slot>();
  private host = 0;
  private idleUntil: number;
  private result: Pick<RoomState, "raceId" | "results" | "invalid"> | null = null;
  race: Race | null = null;

  constructor(readonly code: string, private readonly config: Config, now: number, private readonly accepting: () => boolean) {
    this.idleUntil = now + 15 * 60_000;
  }

  private broadcast(data: ResponseMessage | Uint8Array) {
    for (const slot of this.slots.values()) slot.peer?.send(data);
  }

  private announce(now: number) {
    this.broadcast({
      type: "room", code: this.code, host: this.host, now,
      version: `1 · ${this.config.build.slice(-8)}`,
      players: Array.from(this.slots.values(), ({ seat, connected, loaded, ready }) =>
        ({ seat, connected, loaded, ready })),
      phase: this.race ? "racing" : this.result ? "results" : "room",
      raceId: this.race?.id ?? this.result?.raceId ?? "",
      startsAt: this.race?.startsAt ?? 0,
      results: this.result?.results ?? [], invalid: this.result?.invalid ?? false,
    });
  }

  enter(peer: Peer, resume: string, now: number): Session | string {
    let slot: Slot;
    if (resume) {
      const reserved = [...this.slots.values()].find(candidate => candidate.token === resume);
      if (!reserved || reserved.expires <= now) return "重连期限已过，请重新加入";
      if (reserved.peer) return "该车位仍在线";
      slot = reserved;
      slot.connected = true;
      slot.expires = Infinity;
      slot.peer = peer;
    } else {
      if (this.race || this.result) return "本局已开始，等房主返回房间后再加入";
      if (this.slots.size === 2) return "房间已有两名车手";
      const seat = this.slots.has(0) ? 1 : 0;
      slot = {
        seat, peer, connected: true, ready: false, loaded: false, expires: Infinity,
        token: randomBytes(32).toString("base64url"),
      };
      if (!this.slots.size) this.host = seat;
      this.slots.set(seat, slot);
    }
    peer.send({ type: "welcome", code: this.code, seat: slot.seat, token: slot.token });
    this.announce(now);
    return {
      receive: (data, time) => {
        if (slot.peer !== peer) return;
        if (data.type === "leave") {
          this.remove(slot, time);
          peer.close();
        } else if (!this.race && !this.accepting() && (data.type === "ready" || data.type === "rematch")) {
          peer.send({ type: "error", message: "正在更新，请稍后再试" });
        } else if (data.type === "ping" && Number.isFinite(data.sent)) {
          peer.send({ type: "pong", sent: Number(data.sent), now: time });
        } else if (data.type === "loaded" && data.build === this.config.build) {
          if (!slot.loaded) {
            slot.loaded = true;
            this.announce(time);
          }
          if (this.race) this.sendSnapshot(peer, time);
        } else if (data.type === "ready" && !this.race && !this.result &&
            typeof data.ready === "boolean" && slot.loaded && data.ready !== slot.ready) {
          slot.ready = data.ready;
          if (this.slots.size === 2 && [...this.slots.values()].every(member => member.ready && member.connected)) {
            try {
              this.race = new Race(this.config.create, time);
            } catch {
              this.result = { raceId: "", invalid: true, results: [] };
              console.error("对战内核初始化失败");
            }
          }
          this.announce(time);
          if (this.race) this.sendSnapshot(null, time);
        } else if (data.type === "input" && this.race && data.raceId === this.race.id &&
            typeof data.step === "number" && typeof data.seq === "number" && typeof data.mask === "number" &&
            Object.keys(data).length === 5) {
          this.race.input(slot.seat, data.raceId, { step: data.step, seq: data.seq, mask: data.mask }, time);
        } else if (data.type === "rematch" && this.result && slot.seat === this.host &&
            data.raceId === this.result.raceId) {
          this.result = null;
          for (const member of this.slots.values()) member.ready = false;
          this.announce(time);
        }
      },
      disconnect: time => {
        if (slot.peer !== peer) return;
        slot.peer = null;
        slot.connected = false;
        slot.loaded = false;
        slot.ready = false;
        slot.expires = time + RECONNECT_MS;
        this.race?.drivers[slot.seat].release(false);
        this.announce(time);
      },
    };
  }

  private sendSnapshot(peer: Peer | null, now: number) {
    if (!this.race) return;
    try {
      const checkpoint = this.race.snapshot(now);
      if (peer) peer.send(checkpoint);
      else this.broadcast(checkpoint);
    } catch {
      this.race.invalid = true;
    }
  }

  private remove(slot: Slot, now: number) {
    slot.peer = null;
    this.slots.delete(slot.seat);
    this.race?.drivers[slot.seat].release(true);
    for (const member of this.slots.values()) {
      this.host = member.seat;
      member.ready = false;
    }
    this.announce(now);
  }

  tick(now: number) {
    for (const slot of this.slots.values()) {
      if (slot.expires <= now) this.remove(slot, now);
    }
    const race = this.race;
    if (race) {
      let cars: Archive["cars"] | undefined;
      try {
        race.tick(now, bytes => this.broadcast(bytes));
        if (race.done && !race.invalid) {
          cars = race.drivers.map(({ simulation, status, inputs }, seat) => ({
            seat, laps: status.laps, inputs, steps: simulation.frame().state.step,
            final: createHash("sha256").update(simulation.checkpoint()).digest("hex"),
          }));
        }
      } catch {
        race.invalid = true;
        console.error("对战模拟异常，本局无效", race.id);
      }
      if (race.done) {
        this.result = { raceId: race.id, results: race.results(), invalid: race.invalid };
        this.race = null;
        this.config.save({
          ...this.result, build: this.config.build, steps: race.step, maxBacklog: race.maxBacklog,
          cars: cars ?? race.drivers.map((driver, seat) => ({
            seat, laps: driver.status.laps, inputs: driver.inputs, steps: 0, final: null,
          })),
        });
        this.idleUntil = now + 15 * 60_000;
        this.announce(now);
      }
    } else if (now >= this.idleUntil) {
      this.broadcast({ type: "error", message: "房间已到期" });
      for (const slot of this.slots.values()) slot.peer?.close();
      return false;
    }
    return this.slots.size > 0;
  }
}
