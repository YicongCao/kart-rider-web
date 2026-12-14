import { expect, test } from "playwright/test";
import { createHash } from "node:crypto";
import type { Gf3044RaceFrame } from "../src/game/gf3044-race-core";
import { RECONNECT_MS, unpackSnapshot, type ResponseMessage, type RoomState } from "../src/online/protocol";
import { Race } from "../server/race";
import { Rooms, type Archive, type Peer, type Session } from "../server/rooms";

function scripted(finish: number, fault = false) {
  let step = 0;
  const masks: number[] = [];
  return {
    masks,
    step(mask: number) {
      if (fault) throw Error("test fault");
      step++;
      masks.push(mask);
    },
    checkpoint: () => Uint8Array.of(step & 255, step >> 8),
    frame: () => ({
      state: { step },
      race: {
        lap: Number(step >= 10) + Number(step >= 30) + Number(step >= finish),
        lapProgress: 0, finished: step >= finish,
      },
    }) as Gf3044RaceFrame,
  };
}

class Client implements Peer {
  state!: RoomState;
  token = "";
  seat = -1;
  closed = false;
  snapshots: ReturnType<typeof unpackSnapshot>[] = [];
  session!: Session;
  send(message: ResponseMessage | Uint8Array) {
    if (message instanceof Uint8Array) this.snapshots.push(unpackSnapshot(message.slice().buffer));
    else if (message.type === "room") this.state = message;
    else if (message.type === "welcome") {
      this.token = message.token;
      this.seat = message.seat;
    }
  }
  close() { this.closed = true; }
  enter(rooms: Rooms, code = "", resume = "", now = 0) {
    const result = rooms.enter({ code, resume }, this, now);
    if (typeof result === "string") return result;
    this.session = result;
    return "ok";
  }
  receive(type: string, data = {}, now = 10) {
    this.session.receive({ type, ...data }, now);
  }
  ready() {
    this.receive("loaded", { build: "build" });
    this.receive("ready", { ready: true });
  }
}

function setup(times = [50, 100], fault = false) {
  const saved: Archive[] = [];
  const rooms = new Rooms({
    build: "build", limit: 2, create: seat => scripted(times[seat], fault),
    save: record => saved.push(record),
  });
  const host = new Client();
  const guest = new Client();
  expect(host.enter(rooms)).toBe("ok");
  expect(guest.enter(rooms, host.state.code)).toBe("ok");
  return { rooms, saved, host, guest };
}

test("input sequence, bounds, short taps, held timeout and fixed 20 Hz snapshots", () => {
  const cars = [scripted(Infinity), scripted(Infinity)];
  const race = new Race(seat => cars[seat], 100);
  const snapshots: number[] = [];
  const tick = (step: number) => race.tick(race.startsAt + step * 2, bytes => {
    snapshots.push(unpackSnapshot(bytes.slice().buffer).snapshot.step);
  });
  const send = (seq: number, step: number, mask: number) =>
    race.input(0, race.id, { seq, step, mask }, race.startsAt + 1);
  expect(race.input(0, "old", { seq: 1, step: 1, mask: 1 }, race.startsAt)).toBe(false);
  expect(send(1, 126, 1)).toBe(false);
  expect(send(1, 1, 128)).toBe(false);
  expect(send(1, 1, 12)).toBe(false);
  expect(send(1, 1.1, 0)).toBe(false);
  expect(send(1, 1, 17)).toBe(true);
  expect(send(1, 2, 0)).toBe(false);
  expect(send(2, 1, 1)).toBe(true);
  tick(0);
  expect(cars[0].masks).toHaveLength(0);
  tick(278);
  expect(cars[0].masks.slice(0, 3)).toEqual([17, 1, 1]);
  expect(cars[0].masks.slice(250, 253)).toEqual([1, 0, 0]);
  expect(cars[1].masks.every(mask => !mask)).toBe(true);
  expect(send(3, 1, 1)).toBe(false);
  expect(send(3, 275, 2)).toBe(true);
  tick(279);
  expect(cars[0].masks.at(-1)).toBe(2);
  expect(snapshots).toEqual(Array.from({ length: 11 }, (_, index) => (index + 1) * 25));
});

test("loaded gate, room capacity, version checks, tied finish and rematch with new ID", () => {
  const { host, guest, rooms, saved } = setup([75, 75]);
  const visitor = new Client();
  expect(visitor.enter(rooms, host.state.code)).not.toBe("ok");
  expect(host.token).not.toBe(guest.token);
  expect(JSON.stringify(guest.state)).not.toContain(host.token);
  host.ready();
  guest.receive("loaded", { build: "bad" });
  guest.receive("ready", { ready: true });
  expect(host.state.phase).toBe("room");
  guest.ready();
  const { startsAt, raceId } = guest.state;
  expect(host.state.raceId).toBe(raceId);
  expect(guest.state.phase).toBe("racing");
  rooms.tick(startsAt + 160);
  rooms.tick(startsAt + 200);
  expect(guest.state.results).toEqual(host.state.results);
  expect(saved).toHaveLength(1);
  const final = createHash("sha256").update(Uint8Array.of(75, 0)).digest("hex");
  expect(saved[0].cars.map(car => car.final)).toEqual([final, final]);
  expect(saved[0].results).toEqual([0, 1].map(seat => ({
    seat, rank: 1, timeMs: 150, bestMs: 20, gapMs: 0,
  })));
  guest.receive("rematch", { raceId });
  expect(guest.state.phase).toBe("results");
  host.receive("rematch", { raceId });
  expect(guest.state.phase).toBe("room");
  expect(guest.state.players.every(member => !member.ready)).toBe(true);
  host.ready();
  guest.ready();
  expect(guest.state.raceId).not.toBe(raceId);
  host.receive("input", { raceId, seq: 1, step: 1, mask: 1 });
  guest.receive("input", { raceId: guest.state.raceId, seq: 1, step: 1, mask: 1, seat: 0 });
  guest.receive("finish", { timeMs: 1 });
  rooms.tick(guest.state.startsAt + 180);
  expect(saved[1].cars.map(car => car.inputs)).toEqual([[], []]);
});

test("session resume is private, old sockets lose control, and an early finish leaves the other car running", () => {
  const { host, guest, rooms, saved } = setup();
  host.ready();
  guest.ready();
  const { code, raceId, startsAt } = host.state;
  const resume = new Client();
  expect(resume.enter(rooms, code, guest.token)).not.toBe("ok");
  guest.receive("input", { raceId, seq: 1, step: 1, mask: 1 });
  rooms.tick(startsAt + 50);
  guest.session.disconnect(startsAt + 51);
  expect(resume.enter(rooms, code, "unknown")).not.toBe("ok");
  expect(resume.enter(rooms, code, guest.token, startsAt + 60)).toBe("ok");
  resume.receive("loaded", { build: "build" }, startsAt + 61);
  expect(resume.snapshots[0].snapshot.step).toBe(25);
  expect(resume.snapshots[0].snapshot.drivers[1].mask).toBe(0);
  guest.receive("input", { raceId, seq: 2, step: 26, mask: 64 });
  rooms.tick(startsAt + 100);
  expect(saved).toHaveLength(0);
  expect(resume.snapshots.at(-1)?.snapshot.drivers[0].laps.length).toBe(3);
  rooms.tick(startsAt + 200);
  expect(saved[0].cars[1].inputs).toEqual([[1, 1], [26, 0]]);
  expect(saved[0].results[1]).toEqual({ seat: 1, timeMs: 200, bestMs: 20, gapMs: 100, rank: 2 });
  host.receive("leave");
  expect(resume.state.host).toBe(1);
  resume.receive("leave");
  rooms.tick(startsAt + 300);
  expect(rooms.count).toBe(0);
});

test("timeout marks DNF and hands over the room, close time applies to connected stragglers too", () => {
  for (const disconnect of [true, false]) {
    const { host, guest, rooms, saved } = setup([Infinity, 100]);
    host.ready();
    guest.ready();
    const { startsAt, code } = host.state;
    if (disconnect) host.session.disconnect(startsAt);
    for (let elapsed = 0; elapsed < 33_000; elapsed += 1000) rooms.tick(startsAt + elapsed);
    if (disconnect) {
      expect(guest.state.host).toBe(1);
      expect(new Client().enter(rooms, code, host.token, startsAt + RECONNECT_MS + 1)).not.toBe("ok");
    }
    expect(saved[0].results.map(row => row.timeMs)).toEqual([200, null]);
    expect(saved[0].results[1].rank).toBeNull();
    expect(saved[0].steps).toBe(disconnect ? 9500 : 15100);
  }
});

test("engine failure invalidates only one race and draining refuses new rooms", () => {
  const { host, guest, rooms, saved } = setup([50, 100], true);
  host.ready();
  guest.ready();
  const other = new Client();
  expect(other.enter(rooms)).toBe("ok");
  rooms.accepting = false;
  expect(new Client().enter(rooms)).not.toBe("ok");
  rooms.tick(host.state.startsAt + 10);
  expect(guest.state.invalid).toBe(true);
  expect(guest.state.results).toHaveLength(0);
  expect(saved).toHaveLength(1);
  expect(saved[0].cars.every(car => car.final === null)).toBe(true);
  host.receive("rematch", { raceId: host.state.raceId });
  expect(host.state.phase).toBe("results");
  expect(other.state.phase).toBe("room");
  rooms.tick(16 * 60_000);
  expect(rooms.count).toBe(0);
  expect(other.closed).toBe(true);
});

test("drain preserves an active race and reconnection but blocks new starts in existing rooms", () => {
  const { host, guest, rooms, saved } = setup();
  host.ready();
  guest.ready();
  const { startsAt, code } = host.state;
  rooms.accepting = false;
  guest.session.disconnect(startsAt);
  const resumed = new Client();
  expect(resumed.enter(rooms, code, guest.token, startsAt + 5)).toBe("ok");
  rooms.tick(startsAt + 205);
  expect(saved[0].results.map(row => row.timeMs)).toEqual([100, 200]);
  host.receive("rematch", { raceId: host.state.raceId });
  expect(host.state.phase).toBe("results");
  const idle = setup();
  idle.host.ready();
  idle.rooms.accepting = false;
  idle.guest.ready();
  expect(idle.host.state.phase).toBe("room");
});
