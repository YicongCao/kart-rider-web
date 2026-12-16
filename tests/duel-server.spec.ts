import { expect, test } from "playwright/test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { createRaceSpec, type DriverState, type PackManifest } from "../src/online/simulation";
import { COUNTDOWN_MS, GRID_HOLD_MS, GRID_TIMEOUT_MS, RECONNECT_MS, type ChatMessage } from "../src/online/protocol";
import { Accounts } from "../server/accounts";
import { lockGrid, type Catalog } from "../server/catalog";
import { Race, type WorldFactory } from "../server/race";
import { Rooms, type Admission, type Peer, type Session } from "../server/rooms";
import { openBattleStore, writeReplay, type Archive } from "../server/settlement";
import { createDuelServer } from "../server/http";
import { once } from "node:events";
import { WebSocket } from "ws";

const catalog: Catalog = {
  build: "v2", channel: "cn-s7",
  tracks: [
    { id: "village_I04", laps: 3, name: "城镇 运河", theme: "城镇" },
    { id: "ice", laps: 2, name: "冰山", theme: "冰山" },
  ],
  karts: [{ id: "cotton6", name: "棉花糖SR" }, { id: "cotton1", name: "棉花糖" }],
};
const manifest: PackManifest = {
  buildId: catalog.build, version: 2, wasm: "", karts: "", scene: "", rules: "", simulation: "",
  configUrl: "", wasmUrl: "",
  tracks: catalog.tracks.map(track => ({ ...track, hash: track.id, bytes: 0, url: "" })),
  vehicles: catalog.karts.map(kart => ({ ...kart, hash: kart.id, modelUrl: "" })),
};

let root: string;
let site: string;
let db: DatabaseSync;
let closeStore: () => void;
let accounts: Accounts;
let rooms: Rooms;
let saved: Archive[];
let times: number[];
let masks: number[];
let fault: boolean;
let nextId: number;

// Test-only World. Its fixed crossing steps keep control-plane tests independent of vehicle physics.
const scripted: WorldFactory = spec => {
  let stepNumber = 0;
  const drivers = new Map<number, DriverState>();
  for (const { seat } of spec.entries) drivers.set(seat, {
    seat, mask: 0, rank: 1, lapSteps: [], finishStep: null, dnfStep: null, disconnected: false,
    protected: false, protectedUntil: 0, crossedStart: false, resetSeq: 0, contactSeq: 0, contacts: 0,
  });
  return {
    get stepNumber() { return stepNumber; },
    driver: seat => drivers.get(seat)!,
    snapshotFor: (seat, clock) => Uint8Array.of(seat, clock.ack),
    step({ step, masks: input, dnfBefore = 0 }) {
      if (fault) throw Error("scripted fault");
      stepNumber = step;
      masks.push(input[0]);
      for (const [seat, state] of drivers) {
        if (dnfBefore & (1 << seat)) state.dnfStep = step;
        if (state.finishStep || state.dnfStep) continue;
        const finish = times[seat] ?? 50 + seat;
        if (step === finish) state.finishStep = step;
        if (step === finish || (step % 10 === 0 && step < spec.laps * 10)) state.lapSteps.push(step);
      }
    },
  };
};

function open() {
  ({ db, accounts, close: closeStore } = openBattleStore(site, root, join(root, "accounts.sqlite")));
  rooms = new Rooms({ catalog, manifest, limit: 5, accounts,
    createRace: (spec, now) => new Race(spec, now, scripted),
    save: archive => { saved.push(archive); writeReplay(root, archive); },
  });
}

test.beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "mp-v2-"));
  site = join(root, "site");
  mkdirSync(site);
  saved = [];
  times = [];
  masks = [];
  fault = false;
  nextId = 0;
  open();
});

test.afterEach(() => {
  closeStore();
  rmSync(root, { recursive: true });
});

type State = {
  code: string; phase: string; revision: number; specId: string; trackId: string; host: number;
  raceId: string; startsAt: number; invalid: boolean; settling: boolean;
  roster: { seat: number; nickname: string }[];
  players: { seat: number; nickname: string; loaded: boolean; ready: boolean; kartId: string }[];
  results: { rank: number | null; xpAwarded: number; dnfReason: string | null }[];
};

class Client implements Peer {
  readonly account = accounts.createAccount("车手" + nextId++).account;
  state!: State;
  token = "";
  seat = -1;
  closed = false;
  errors: string[] = [];
  chat: ChatMessage[] = [];
  history?: ChatMessage[];
  snapshots: Uint8Array[] = [];
  session!: Session;

  send(message: Record<string, unknown> | Uint8Array) {
    if (message instanceof Uint8Array) this.snapshots.push(message);
    else if (message.type === "chat") this.chat.push(message as ChatMessage);
    else if (message.type === "chat:history") this.history = message.messages as ChatMessage[];
    else if (message.type === "room") this.state = message as State;
    else if (message.type === "welcome") {
      this.token = String(message.token);
      this.seat = Number(message.seat);
    } else if (message.type === "error") this.errors.push(String(message.message));
  }

  close() { this.closed = true; }

  enter(code = "", now = 0, resume = "", account = this.account) {
    const request: Admission = { code, resume, nickname: account.nickname, accountId: account.id };
    const result = rooms.enter(request, this, now);
    if (typeof result === "string") return result;
    this.session = result;
    return "ok";
  }

  act(type: string, now = 0, data = {}) {
    this.session.receive({ type, revision: this.state.revision, specId: this.state.specId, ...data }, now);
  }

  gridReady(now: number, data = {}) {
    this.act("gridReady", now, { raceId: this.state.raceId, build: catalog.build, ...data });
  }
}

function group(size = 2) {
  const clients: Client[] = [];
  for (let index = 0; index < size; index++) {
    const client = new Client();
    expect(client.enter(clients[0]?.state.code)).toBe("ok");
    clients.push(client);
  }
  return clients;
}

function enterGrid(clients: Client[], now = 0) {
  const [host, ...guests] = clients;
  for (const player of clients) player.act("loaded", now, { build: catalog.build });
  for (const guest of guests) guest.act("ready", now, { ready: true });
  host.act("start", now);
  expect(host.state.phase).toBe("grid");
  expect(host.state.startsAt).toBe(0);
  return host.state.raceId;
}

function launch(clients: Client[], now = 0) {
  const [host] = clients;
  enterGrid(clients, now);
  for (const player of clients) player.gridReady(now);
  rooms.tick(now + GRID_HOLD_MS);
  expect(host.state.phase).toBe("countdown");
  return host.state.startsAt;
}

test("last visible grid acknowledgement gates the entire countdown and the first driving step", () => {
  const pair = group();
  const [host, guest] = pair;
  const raceId = enterGrid(pair);
  expect(rooms.running).toBe(1);
  expect(host.snapshots).toHaveLength(1);
  expect(guest.snapshots).toHaveLength(1);
  host.gridReady(10);
  host.gridReady(20, { seat: guest.seat });
  guest.gridReady(30, { revision: host.state.revision - 1 });
  guest.gridReady(40, { raceId: "old" });
  guest.gridReady(50, { specId: undefined });
  guest.gridReady(60, { build: "old" });
  guest.act("loaded", 70, { build: catalog.build });
  host.act("chat", 80, { text: "正在入场" });
  expect(host.errors.pop()).toContain("无法发送");
  host.session.receive({ type: "input", raceId, seq: 10, step: 1, mask: 2 }, 100);
  rooms.tick(6000);
  expect(host.state.phase).toBe("grid");
  expect(masks).toEqual([]);
  expect(accounts.getHistory(host.account.id)).toEqual([]);
  guest.gridReady(6100);
  guest.gridReady(6600);
  rooms.tick(7099);
  expect(guest.state.phase).toBe("grid");
  rooms.tick(7100);
  const start = 7100 + 3200;
  for (const player of pair) expect(player.state).toMatchObject({ phase: "countdown", raceId, startsAt: start });
  host.gridReady(7200);
  host.session.receive({ type: "input", raceId, seq: 1, step: 1, mask: 1 }, 7300);
  rooms.tick(start - 1);
  expect(masks).toEqual([]);
  expect(accounts.getHistory(host.account.id)).toEqual([]);
  rooms.tick(start);
  expect(host.state.phase).toBe("racing");
  expect(masks).toEqual([]);
  rooms.tick(start + 2);
  expect(masks).toEqual([1]);
});

test("grid failure, timeout, disconnect and replacement invalidate pending acknowledgements", () => {
  const pair = group();
  const [host, guest] = pair;
  const failed = enterGrid(pair);
  const { revision, code } = host.state;
  host.gridReady(1);
  guest.act("gridFailed", 2, { raceId: failed, build: catalog.build });
  expect(host.state).toMatchObject({ phase: "waiting", revision: revision + 1, raceId: "" });
  expect(host.errors.pop()).toContain("加载失败");
  expect(host.state.players.every(player => !player.ready && !player.loaded)).toBe(true);
  const expired = enterGrid(pair, 10);
  guest.gridReady(11);
  host.gridReady(12, { raceId: failed });
  host.act("gridFailed", 13, { raceId: failed, build: catalog.build });
  const deadline = 10 + GRID_TIMEOUT_MS;
  rooms.tick(deadline - 1);
  expect(host.state.phase).toBe("grid");
  host.gridReady(deadline);
  expect(host.state.phase).toBe("waiting");
  expect(host.errors.pop()).toContain("超时");
  expect(rooms.running).toBe(0);
  const canceled = enterGrid(pair, deadline + 1);
  expect(canceled).not.toBe(expired);
  host.gridReady(deadline + 2);
  guest.gridReady(deadline + 3);
  guest.session.disconnect(deadline + 4);
  expect(host.state.phase).toBe("waiting");
  const replacement = new Client();
  expect(replacement.enter(code, deadline + 5, guest.token, guest.account)).toBe("ok");
  const fresh = enterGrid([host, replacement], deadline + 6);
  host.gridReady(deadline + 7);
  guest.gridReady(deadline + 8, { raceId: fresh, revision: host.state.revision });
  replacement.gridReady(deadline + 9, { raceId: canceled });
  rooms.tick(deadline + 2000);
  expect(host.state.phase).toBe("grid");
  replacement.gridReady(deadline + 30000);
  rooms.tick(deadline + 31000);
  expect(host.state.phase).toBe("countdown");
  expect(accounts.getHistory(host.account.id)).toEqual([]);
  expect(saved).toEqual([]);
});

test("chat uses the current seat, normalizes Unicode and rejects cross-room and late sends", () => {
  const [host, guest] = group();
  const [other] = group(1);
  const { code } = host.state;
  guest.act("chat", 0, { code: other.state.code, text: "跨房" });
  const invalid = [undefined, null, 42, {}, "", "  \r\n", "\0", "控\t制", "a\u202e", "a\ud800", "🏁".repeat(81)];
  for (const text of invalid) guest.act("chat", 0, { text });
  expect(guest.errors).toHaveLength(invalid.length + 1);
  expect(host.chat).toEqual([]);
  const text = "<img src=x onerror=alert(1)>";
  guest.act("chat", 1, { code, text: " " + text + "\r\n你好 ", id: 99, nickname: "伪造", seat: 7, system: true });
  expect(host.chat).toEqual([{ type: "chat", id: 1, code, seat: 1, nickname: guest.account.nickname,
    system: false, text: text + " 你好" }]);
  guest.act("chat", 1000, { text: "太快" });
  expect(guest.errors.at(-1)).toContain("太快");
  guest.act("chat", 1001, { text: "🏁".repeat(80) });
  expect(host.chat[1].text).toBe("🏁".repeat(80));
  expect(host.chat).toEqual(guest.chat);
  expect(other.chat).toEqual([]);
  guest.act("leave", 1002);
  const replacement = new Client();
  expect(replacement.enter(code, 1003)).toBe("ok");
  expect(replacement.history).toEqual(guest.chat);
  guest.act("chat", 2001, { text: "已离房" });
  expect(host.chat).toHaveLength(2);
  expect(replacement.chat).toHaveLength(0);
});

test("five successes per rolling 10 seconds follow accounts across seat changes and new revisions", () => {
  const [host, guest] = group();
  const { code } = host.state;
  const [outside] = group(1);
  for (let i = 0; i < 5; i++) guest.act("chat", i * 1000, { text: "消息" + i });
  guest.act("chat", 5000, { text: "太快" });
  guest.act("leave", 5100);
  const replacement = new Client();
  expect(replacement.enter(code, 5200)).toBe("ok");
  replacement.act("chat", 5200, { text: "新玩家" });
  expect(guest.enter(code, 5300)).toBe("ok");
  expect(guest.seat).toBe(2);
  host.act("selectTrack", 5400, { trackId: "ice" });
  guest.act("selectKart", 5500, { kartId: "cotton1" });
  guest.act("chat", 9999, { text: "仍太快" });
  expect(guest.errors).toEqual(Array(2).fill("发送太快，请稍后再试"));
  guest.act("chat", 10000, { text: "换座后" });
  guest.act("chat", 11000, { text: "继续" });
  expect(host.chat.map(row => row.seat)).toEqual([1, 1, 1, 1, 1, 1, 2, 2]);
  expect(host.chat[0].nickname).toBe(guest.account.nickname);
  expect(host.chat[5].nickname).toBe(replacement.account.nickname);
  expect(outside.chat).toEqual([]);
});

test("chat history follows room lifetime and restores the latest 50 on join and resume", () => {
  const [host] = group(1);
  const { code } = host.state;
  for (let index = 0; index < 51; index++) host.act("chat", index * 2000, { text: String(index) });
  const guest = new Client();
  expect(guest.enter(code, 100000)).toBe("ok");
  expect(guest.history).toHaveLength(50);
  expect(guest.history).toEqual(host.chat.slice(1));
  host.session.disconnect(100001);
  guest.act("chat", 100002, { text: "断线期间" });
  const resumed = new Client();
  expect(resumed.enter(code, 100003, host.token, host.account)).toBe("ok");
  expect(resumed.history).toEqual([...host.chat.slice(2), ...guest.chat]);
  resumed.act("chat", 100004, { text: "仍有限流" });
  expect(resumed.errors).toHaveLength(1);
  host.act("chat", 102000, { text: "旧连接" });
  resumed.act("chat", 102000, { text: "回来了" });
  expect(guest.chat.map(item => item.id)).toEqual([52, 53]);
  expect(guest.chat[1].nickname).toBe(host.account.nickname);
  guest.act("leave", 102001);
  resumed.act("leave", 102002);
  expect(rooms.count).toBe(0);
  expect(host.enter(code, 102003)).toBe("房间不存在或已关闭");
  expect(host.enter("", 102004)).toBe("ok");
  expect(host.history).toEqual([]);
});

test("chat closes during countdown and racing, returns for results, stays out of replay", () => {
  const [host, guest] = group();
  host.act("chat", 0, { text: "赛前留言" });
  const start = launch([host, guest]);
  host.act("chat", start - 1, { text: "倒数留言" });
  guest.act("chat", start, { text: "比赛留言" });
  expect(host.state.phase).toBe("racing");
  expect(host.errors).toHaveLength(1);
  expect(guest.errors).toHaveLength(1);
  host.act("chat", start + 200, { text: "结算留言" });
  expect(host.state.phase).toBe("results");
  host.act("rematch", start + 201, { raceId: host.state.raceId });
  expect(host.state.phase).toBe("waiting");
  expect(host.chat).toEqual(guest.chat);
  expect(host.chat.map(row => row.text)).toEqual(["赛前留言", "结算留言"]);
  expect(JSON.stringify(saved)).not.toContain("留言");
  const joiner = new Client();
  expect(joiner.enter(host.state.code, start + 202)).toBe("ok");
  expect(joiner.history).toEqual(host.chat);
});

test("five rooms, eight seats, full-room reconnect, per-account exclusivity and exact errors", () => {
  const hosts = Array.from({ length: 5 }, () => group(1)[0]);
  const [host] = hosts;
  const { code } = host.state;
  const visitor = new Client();
  expect(visitor.enter()).toBe("在线人数达到上限");
  expect(visitor.enter(code, 0, "", host.account)).toBe("你已在此房间，请返回原标签页");
  expect(visitor.enter(hosts[1].state.code, 0, "", host.account)).toBe("请先退出当前房间");
  expect(visitor.enter("BAD")).toBe("房号无效");
  expect(visitor.enter("AAAAAA")).toBe("房间不存在或已关闭");
  for (let i = 1; i < 8; i++) expect(new Client().enter(code)).toBe("ok");
  host.session.disconnect(1);
  expect(visitor.enter(code, 2)).toBe("房间已满，最多 8 人");
  expect(visitor.enter(code, 3, host.token)).toBe("重连超时，请重新加入");
  const replacement = new Client();
  expect(replacement.enter(code, 20000, host.token, host.account)).toBe("ok");
  expect(replacement.seat).toBe(0);
  expect(replacement.token).not.toBe(host.token);
  host.act("leave", 20001);
  expect(replacement.state.players).toHaveLength(8);
  expect(JSON.stringify(replacement.state)).not.toContain(host.account.id);
  expect(JSON.stringify(replacement.state)).not.toContain(replacement.token);
  hosts[4].act("leave", 20002);
  expect(rooms.count).toBe(4);
  expect(visitor.enter("", 20003)).toBe("ok");
});

test("sparse seats, host transfer, stale load/ready, track and kart selection, canonical spec", async () => {
  const [host, second, third, fourth] = group(4);
  const { code } = host.state;
  const revision = host.state.revision;
  second.act("selectTrack", 0, { trackId: "ice" });
  expect(second.errors.pop()).toBe("仅房主可选择赛道");
  host.act("selectTrack", 0, { trackId: "missing" });
  second.act("selectKart", 0, { kartId: "missing" });
  expect(host.errors.pop()).toBe("该赛道暂不可用");
  expect(second.errors.pop()).toBe("该车辆暂不可用");
  second.act("loaded", 0, { build: "old" });
  expect(second.errors.pop()).toBe("版本已更新，请刷新页面");
  second.act("loaded", 0, { build: "v2" });
  second.act("ready", 0, { ready: true });
  host.act("selectTrack", 0, { trackId: "ice" });
  expect(host.state.revision).toBe(revision + 1);
  second.act("loaded", 0, { build: "v2", revision });
  second.act("ready", 0, { ready: true, revision });
  expect(host.state.players.every(row => !row.ready && !row.loaded)).toBe(true);
  host.act("loaded", 0, { build: "v2" });
  third.act("selectKart", 0, { kartId: "cotton1" });
  expect(host.state.players.every(row => !row.loaded)).toBe(true);
  second.act("leave");
  expect(host.state.players.map(row => row.seat)).toEqual([0, 2, 3]);
  expect(host.state.host).toBe(0);
  host.act("leave");
  expect(third.state.host).toBe(2);
  const spec = await createRaceSpec(manifest, "race", "ice", [
    { seat: 2, grid: 0, kartId: "cotton1" }, { seat: 3, grid: 1, kartId: "cotton6" },
  ]);
  expect(third.state.specId).toBe(spec.specId);
  launch([third, fourth]);
  expect(third.snapshots.at(-1)?.[0]).toBe(2);
  expect(new Client().enter(code)).toBe("本局已开始，等房主返回房间后再加入");
});

test("host starts only after guests load and ready, countdown cancellation never claims a race", () => {
  const [host] = group(1);
  host.act("start");
  expect(host.errors.pop()).toContain("至少");
  const guest = new Client();
  guest.enter(host.state.code);
  host.act("start");
  expect(host.errors.pop()).toContain("加载");
  for (const client of [host, guest]) client.act("loaded", 0, { build: "v2" });
  host.act("start");
  expect(host.errors.pop()).toContain("准备");
  const start = launch([host, guest]);
  const { raceId, code } = host.state;
  guest.session.disconnect(start - 1);
  expect(host.state.roster).toEqual([]);
  expect(host.state.phase).toBe("waiting");
  expect(host.state.players.every(row => !row.loaded && !row.ready)).toBe(true);
  expect(accounts.getHistory(host.account.id)).toEqual([]);
  const replacement = new Client();
  replacement.enter(code, start, guest.token, guest.account);
  const restart = launch([host, replacement], start);
  expect(host.state.raceId).not.toBe(raceId);
  replacement.act("leave", restart - 1);
  expect(host.state.phase).toBe("waiting");
  expect(saved).toHaveLength(0);
});

test("a reconnect after another starter leaves receives only seat and nickname for the full grid", () => {
  const clients = group(3);
  const [host, guest, leaver] = clients;
  const start = launch(clients);
  const roster = clients.map(({ seat, account }) => ({ seat, nickname: account.nickname }));
  expect(host.state.roster).toEqual(roster);
  rooms.tick(start);
  leaver.act("leave", start + 2);
  guest.session.disconnect(start + 4);
  const refreshed = new Client();
  expect(refreshed.enter(host.state.code, start + 8, guest.token, guest.account)).toBe("ok");
  expect(refreshed.state.players).toHaveLength(2);
  expect(refreshed.state.roster).toEqual(roster);
});

test("eight starters, locked scores after exit, tied finish, DNF and idempotent rematch", () => {
  times = [50, 50, 52, 54, 56, Infinity, Infinity, Infinity];
  const clients = group(8);
  const [host, second, third, , , timeout, left, dropped] = clients;
  const start = launch(clients);
  const { raceId } = host.state;
  rooms.tick(start);
  expect(accounts.getHistory(host.account.id)[0].status).toBe("pending");
  dropped.session.disconnect(start + 5);
  left.act("leave", start + 10);
  second.act("leave", start + 100);
  for (let elapsed = 1000; elapsed <= 30000; elapsed += 1000) rooms.tick(start + elapsed);
  rooms.tick(start + 30100);
  expect(host.state.phase).toBe("results");
  expect(host.state.results.map(row => row.rank)).toEqual([1, 1, 3, 4, 5, null, null, null]);
  expect(host.state.results.map(row => row.xpAwarded)).toEqual([13, 13, 12, 11, 10, 2, 0, 0]);
  expect(accounts.getHistory(second.account.id)[0].finishMs).toBe(100);
  expect(accounts.getHistory(left.account.id)[0].dnfReason).toBe("left");
  expect(accounts.getHistory(dropped.account.id)[0].dnfReason).toBe("disconnect");
  expect(accounts.getHistory(timeout.account.id)[0].dnfReason).toBe("timeout");
  expect(saved).toHaveLength(1);
  expect(JSON.stringify(saved)).not.toContain(host.account.id);
  const now = start + 30200;
  host.act("rematch", now, { raceId });
  expect(host.state.phase).toBe("waiting");
  expect(host.state.players.every(row => !row.loaded && !row.ready)).toBe(true);
  times = [];
  const restart = launch([host, third, clients[3], clients[4], timeout], now);
  expect(host.state.raceId).not.toBe(raceId);
  rooms.tick(restart + 200);
  rooms.tick(restart + 201);
  expect(accounts.getProfile(host.account.id)?.experience).toBe(26);
  expect(saved).toHaveLength(2);
});

test("disconnect expiry and wait/settlement clocks, previous sessions lose control", () => {
  const [host, guest] = group();
  const { code } = host.state;
  host.session.disconnect(0);
  expect(guest.state.host).toBe(0);
  expect(new Client().enter(code, RECONNECT_MS, host.token, host.account)).toBe("重连超时，请重新加入");
  expect(guest.state.host).toBe(1);
  guest.act("chat", 899999, { text: "到期前" });
  expect(guest.chat).toHaveLength(1);
  rooms.tick(900000);
  guest.act("chat", 901000, { text: "到期后" });
  expect(guest.chat).toHaveLength(1);
  expect(guest.errors.at(-1)).toBe("房间已到期");
  expect(rooms.count).toBe(0);
  const pair = group();
  const start = launch(pair, 899999);
  rooms.tick(start + 150);
  expect(pair[0].state.phase).toBe("results");
  rooms.tick(start + 900150);
  expect(rooms.count).toBe(0);
});

test("simulation failure, drain and interrupted startup award nothing", () => {
  const clients = group();
  const start = launch(clients);
  rooms.draining = true;
  expect(new Client().enter()).toContain("正在更新");
  fault = true;
  rooms.tick(start + 100);
  expect(clients[0].state.invalid).toBe(true);
  expect(accounts.getProfile(clients[0].account.id)?.experience).toBe(0);
  rooms.draining = false;
  fault = false;
  const pair = group();
  rooms.tick(launch(pair) + 10);
  closeStore();
  open();
  expect(accounts.getHistory(pair[0].account.id)[0]).toMatchObject({ status: "invalid", invalidReason: "restart" });
});

test("a second server cannot recover a live race, even with a complete pending replay", () => {
  const pair = group();
  const start = launch(pair);
  rooms.tick(start);
  const id = pair[0].account.id;
  const contender = () => openBattleStore(site, root, join(root, "accounts.sqlite"));
  expect(() => contender()).toThrow("无法独占账号数据库");
  expect(accounts.getHistory(id)[0]).toMatchObject({ status: "pending", xpAwarded: 0 });

  db.exec("PRAGMA query_only=ON");
  rooms.tick(start + 200);
  expect(saved).toHaveLength(1);
  expect(() => contender()).toThrow("无法独占账号数据库");
  expect(accounts.getHistory(id)[0]).toMatchObject({ status: "pending", xpAwarded: 0 });

  closeStore();
  open();
  expect(accounts.getHistory(id)[0]).toMatchObject({ status: "finished", xpAwarded: 11 });
  closeStore();
  open();
  expect(accounts.getProfile(id)?.experience).toBe(11);
});

test("SQLite failure pauses admission, retries the whole result, replay survives restart", () => {
  const pair = group();
  const start = launch(pair);
  rooms.tick(start);
  db.exec("PRAGMA query_only=ON");
  rooms.tick(start + 200);
  expect(pair[0].state.settling).toBe(true);
  pair[0].act("chat", start + 300, { text: "写入中" });
  expect(pair[0].errors.at(-1)).toContain("无法发送");
  expect(pair[1].chat).toEqual([]);
  expect(rooms.accepting).toBe(false);
  expect(accounts.getHistory(pair[0].account.id)[0]).toMatchObject({ status: "pending", xpAwarded: 0 });
  db.exec("PRAGMA query_only=OFF");
  rooms.tick(start + 1200);
  expect(rooms.accepting).toBe(true);
  expect(accounts.getProfile(pair[0].account.id)?.experience).toBe(11);
  const next = group();
  const launchAt = launch(next);
  rooms.tick(launchAt);
  db.exec("PRAGMA query_only=ON");
  rooms.tick(launchAt + 200);
  closeStore();
  open();
  expect(accounts.getProfile(next[0].account.id)?.experience).toBe(11);
  expect(accounts.getHistory(next[0].account.id)).toHaveLength(1);
});

test("input bounds, short taps, release on timeout, private snapshots and deadline crossing", () => {
  times = [400, 15400];
  const grid = lockGrid(manifest, catalog.tracks[0], [0, 1].map(seat => ({ seat, kartId: "cotton6" })));
  const race = new Race({ ...grid, raceId: "race" }, 0, scripted);
  const input = (seq: number, step: number, mask: number) => race.input(0, { seq, step, mask }, 0);
  expect(input(1, 126, 1)).toBe(false);
  expect(input(1, 1, 12)).toBe(false);
  expect(input(1, 1, 1)).toBe(true);
  expect(input(1, 1, 0)).toBe(false);
  expect(race.input(0, { seq: 2, step: 1, mask: 2 }, race.startsAt)).toBe(true);
  const snapshots: number[] = [];
  for (let i = 1; i <= 31; i++) race.tick(race.startsAt + 1000 * i, (seat, bytes) => {
    if (!seat) snapshots.push(bytes[1]);
  });
  expect(masks.slice(0, 3)).toEqual([1, 2, 2]);
  expect(masks[251]).toBe(0);
  expect(snapshots).toHaveLength(15400 / 25);
  expect(race.results().map(row => row.timeMs)).toEqual([800, 30800]);
});

test("HTTP cookies, single-use tickets, WS capacity, resume, SQLite results and private history", async () => {
  let now = 0;
  const sockets: WebSocket[] = [];
  // Reserve an ephemeral loopback port before binding the exact public origin.
  const probe = (await import("node:net")).createServer();
  probe.listen(0, "127.0.0.1");
  await once(probe, "listening");
  const address = probe.address();
  if (!address || typeof address === "string" || address.port === 5173) throw Error("test port");
  const { port } = address;
  await new Promise<void>(resolve => probe.close(() => resolve()));
  const origin = "http://127.0.0.1:" + port;
  writeFileSync(join(site, "index.html"), "home");
  const server = createDuelServer(site, origin, rooms, () => now);
  server.listen(port, "127.0.0.1");
  await once(server, "listening");
  expect(server.address()).toMatchObject({ port });

  const request = (path: string, cookie = "", data?: unknown, from = origin) =>
    fetch(origin + "/api/" + path, {
      method: data === undefined ? "GET" : "POST",
      headers: { origin: from, cookie, "content-type": "application/json" },
      body: data === undefined ? undefined : JSON.stringify(data),
    });
  const firstCookie = (response: Response) => response.headers.getSetCookie()[0].split(";")[0];
  async function register(nickname: string) {
    const first = await request("account");
    expect(await first.json()).toEqual({ registered: false });
    expect(first.headers.get("set-cookie")).toContain("HttpOnly");
    const response = await request("account", firstCookie(first), { nickname });
    const json = await response.json();
    expect(json.account.nickname).toBe(nickname);
    expect(JSON.stringify(json)).not.toMatch(/token|proof/);
    return firstCookie(response);
  }
  async function issue(cookie: string, code = "", resume = "") {
    const response = await request("ticket", cookie, { code, resume, build: "v2" });
    expect(response.status).toBe(200);
    return (await response.json()).ticket as string;
  }
  async function connect(cookie: string, ticket: string) {
    const ws = new WebSocket(origin.replace("http:", "ws:") + "/race", { origin, headers: { cookie } });
    sockets.push(ws);
    const messages: { type: string; token: string; message: string; seat: number }[] = [];
    let state: State | undefined;
    ws.on("message", (bytes, binary) => {
      if (binary) return;
      const message = JSON.parse(bytes.toString());
      messages.push(message);
      if (message.type === "room") state = message;
    });
    await once(ws, "open");
    ws.send(JSON.stringify({ type: "hello", ticket }));
    await expect.poll(() => !!state || ws.readyState === WebSocket.CLOSED, { intervals: [5] }).toBe(true);
    return {
      ws, messages, get state() { return state!; },
      send(type: string, body = {}) {
        ws.send(JSON.stringify({ type, revision: state!.revision, specId: state!.specId, ...body }));
      },
    };
  }

  try {
    expect((await fetch(origin + "/missing")).status).toBe(404);
    expect((await request("health")).status).toBe(200);
    expect(await (await request("catalog")).json()).toEqual(catalog);
    expect((await request("ticket", "", { build: "v2" })).status).toBe(401);
    expect((await request("account/history")).status).toBe(401);
    expect((await request("account", "", { nickname: "拒绝" })).status).toBe(400);
    expect((await request("account", "", {}, "https://invalid.example")).status).toBe(403);
    expect((await request("account", "", { nickname: "x".repeat(1024) })).status).toBe(413);
    const stale = "kart_account=" + "x".repeat(43);
    const fresh = firstCookie(await request("account", stale));
    const mixed = stale + "; " + fresh;
    const registered = await request("account", mixed, { nickname: "新身份" });
    const identity = await registered.json();
    expect(identity.account.nickname).toBe("新身份");
    expect(await (await request("account", firstCookie(registered))).json()).toEqual(identity);
    expect(await (await request("account", mixed)).json()).toEqual(identity);
    const first = await request("account");
    const proof = firstCookie(first);
    const [a, b] = await Promise.all(["王者", "极速"].map(nickname => request("account", proof, { nickname })));
    const owner = (await a.json()).account;
    expect((await b.json()).account).toEqual(owner);
    const cookie = firstCookie(a);
    expect((await (await request("account", proof)).json()).account).toEqual(owner);
    const other = firstCookie(await request("account"));
    const conflict = await request("account", other, { nickname: owner.nickname });
    expect(conflict.status).toBe(409);
    expect(await conflict.json()).toEqual({ code: "nickname_taken", message: "昵称已被使用，请换一个" });
    const bad = await request("account", other, { nickname: "a" });
    expect((await bad.json()).message).toBe("昵称须为 2–12 个字符");
    expect((await request("ticket", cookie, { build: "old" })).status).toBe(409);
    expect((await request("ticket", cookie, { build: "v2", accountId: "forged" })).status).toBe(400);
    const guestCookie = await register("客人");
    const expired = await issue(cookie);
    now = 10000;
    expect((await connect(cookie, expired)).messages).toHaveLength(0);
    const ticket = await issue(cookie);
    expect((await connect(guestCookie, ticket)).messages).toHaveLength(0);
    const host = await connect(cookie, ticket);
    const code = host.state.code;
    const stranger = new WebSocket(origin.replace("http:", "ws:") + "/race", { origin });
    sockets.push(stranger);
    await once(stranger, "open");
    stranger.send(JSON.stringify({ type: "chat", code, text: "未入座" }));
    await once(stranger, "close");
    expect(host.messages.some(message => message.type === "chat")).toBe(false);
    expect((await connect(cookie, ticket)).messages).toHaveLength(0);
    const cookies = await Promise.all(Array.from({ length: 11 }, (_, i) => register("测试" + i)));
    for (const id of cookies.slice(0, 4)) await connect(id, await issue(id));
    const full = await connect(guestCookie, await issue(guestCookie));
    expect(full.messages[0].message).toBe("在线人数达到上限");
    const guest = await connect(guestCookie, await issue(guestCookie, code));
    const players = [host, guest];
    for (const id of cookies.slice(4, 10)) players.push(await connect(id, await issue(id, code)));
    const visitor = cookies[10];
    expect((await connect(visitor, await issue(visitor, code))).messages[0].message).toBe("房间已满，最多 8 人");
    expect((await connect(cookie, await issue(cookie, code))).messages[0].message).toBe("你已在此房间，请返回原标签页");
    guest.ws.close();
    await once(guest.ws, "close");
    const resume = guest.messages[0].token;
    expect((await connect(visitor, await issue(visitor, code, resume))).messages[0].message).toBe("重连超时，请重新加入");
    players[1] = await connect(guestCookie, await issue(guestCookie, code, resume));
    expect(players[1].messages[0].seat).toBe(1);
    await expect.poll(() => players.every(player => player.state.revision === host.state.revision)).toBe(true);
    for (const player of players) {
      player.send("loaded", { build: "v2" });
      if (player !== host) player.send("ready", { ready: true });
    }
    await expect.poll(() => host.state.players.every(row => row.loaded && (!row.seat || row.ready))).toBe(true);
    host.send("start");
    await expect.poll(() => players.every(player => player.state.phase === "grid")).toBe(true);
    for (const player of players) {
      player.send("gridReady", { raceId: host.state.raceId, build: catalog.build });
      player.send("ping", { sent: now });
    }
    await expect.poll(() => players.every(player => player.messages.some(message => message.type === "pong"))).toBe(true);
    now += GRID_HOLD_MS;
    await expect.poll(() => host.state.phase).toBe("countdown");
    expect(host.state.startsAt).toBe(now + COUNTDOWN_MS);
    now = host.state.startsAt + 200;
    await expect.poll(() => host.state.phase).toBe("results");
    expect(host.state.results).toHaveLength(8);
    expect(host.state.results[0].xpAwarded).toBe(13);
    expect(JSON.stringify(host.state)).not.toContain(owner.id);
    const history = await (await request("account/history?limit=20&cursor=", cookie)).json();
    expect(history.items[0]).toMatchObject({ raceId: host.state.raceId, xpAwarded: 13 });
    const path = "account/battle/" + host.state.raceId;
    expect((await request(path, visitor)).status).toBe(404);
    expect((await request(path)).status).toBe(401);
    const detail = await (await request(path, cookie)).json();
    expect(detail.battle.results).toHaveLength(8);
    expect(JSON.stringify(detail)).not.toContain(owner.id);
    expect((await request("account/history?cursor=bad", cookie)).status).toBe(400);
    expect((await (await request("account", cookie)).json()).account.experience).toBe(13);
    expect(await (await request("health")).json()).toEqual({ build: "v2", rooms: 5, running: 0, accepting: true });
  } finally {
    for (const ws of sockets) ws.terminate();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

test("mid-race resume clears queued inputs and held keys, preserves seat, and rejects late commands", () => {
  times = [Infinity, Infinity];
  const pair = group();
  const [host, guest] = pair;
  const start = launch(pair);
  const { code, raceId } = host.state;
  const input = (seq: number, step: number, mask: number) => ({ type: "input", raceId, seq, step, mask });
  host.session.receive(input(1, 1, 1), start);
  host.session.receive(input(2, 40, 2), start + 2);
  host.session.disconnect(start + 4);
  for (let second = 1; second < 20; second++) rooms.tick(start + 1000 * second);
  rooms.draining = true;
  const recovered = new Client();
  const now = start + 4 + RECONNECT_MS - 1;
  expect(recovered.enter(code, now, host.token, host.account)).toBe("ok");
  expect(recovered.seat).toBe(0);
  expect(recovered.snapshots[0]).toEqual(Uint8Array.of(0, 2));
  expect(masks.slice(0, 2)).toEqual([1, 1]);
  expect(masks.slice(2).every(mask => mask === 0)).toBe(true);
  host.session.receive(input(3, masks.length + 1, 1), now);
  host.act("leave", now);
  recovered.session.receive({ ...input(3, masks.length + 1, 1), seat: 1 }, now);
  recovered.session.receive({ ...input(3, masks.length + 1, 1), raceId: "old" }, now);
  rooms.tick(now + 2);
  expect(masks.at(-1)).toBe(0);
  recovered.session.receive(input(3, masks.length + 1, 2), now + 2);
  rooms.tick(now + 4);
  expect(masks.at(-1)).toBe(2);
  recovered.act("leave", now + 5);
  guest.act("leave", now + 6);
  expect(rooms.count).toBe(0);
  expect(accounts.getHistory(host.account.id)[0]).toMatchObject({ dnfReason: "left", xpAwarded: 0 });
});

test("global deadline accepts a final crossing and times out remaining seats at ten minutes", () => {
  times = [300000, Infinity];
  const pair = group();
  const start = launch(pair);
  for (let elapsed = 1000; elapsed <= 600000; elapsed += 1000) rooms.tick(start + elapsed);
  expect(pair[0].state.phase).toBe("results");
  expect(saved[0].steps).toBe(300000);
  expect(saved[0].results[0].timeMs).toBe(600000);
  expect(saved[0].results[1].dnfReason).toBe("timeout");
});

test("a read-only database at the start signal holds an invalid result until storage recovers", () => {
  const pair = group();
  const start = launch(pair);
  db.exec("PRAGMA query_only=ON");
  rooms.tick(start);
  expect(rooms.accepting).toBe(false);
  expect(pair[0].state.settling).toBe(true);
  expect(accounts.getHistory(pair[0].account.id)).toEqual([]);
  db.exec("PRAGMA query_only=OFF");
  rooms.tick(start + 1000);
  expect(rooms.accepting).toBe(true);
  expect(accounts.getHistory(pair[0].account.id)[0]).toMatchObject({ status: "invalid", xpAwarded: 0 });
});
