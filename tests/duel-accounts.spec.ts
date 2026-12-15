import { expect, test } from "playwright/test";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Accounts, normalizeNickname, type BattleSummary } from "../server/accounts";
import { openAccountDatabase } from "../server/database";

let root: string;
let site: string;
let data: string;
let file: string;
let db: DatabaseSync;
let accounts: Accounts;

function reopen() {
  db.close();
  db = openAccountDatabase(site, file);
  accounts = new Accounts(db);
}

test.beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "duel-accounts-"));
  site = join(root, "site");
  data = join(root, "races");
  file = join(data, "accounts.sqlite");
  mkdirSync(site);
  mkdirSync(data);
  db = openAccountDatabase(site, file);
  accounts = new Accounts(db);
});

test.afterEach(() => {
  if (db.isOpen) db.close();
  rmSync(root, { recursive: true });
});

function race(size = 2): BattleSummary {
  return {
    raceId: "first", roomCode: "ABC234", build: "duel-1/village_I04/cotton6/cn-s7/3:hash",
    trackId: "village_I04", laps: 3, speed: "cn-s7", rules: "v2", startedAt: 1000, finishedAt: 201000, invalid: false,
    players: Array.from({ length: size }, (_, seat) => ({
      accountId: accounts.createAccount("选手" + seat, 100).account.id,
      seat, kartId: "kart" + seat, timeMs: 150000 + seat * 1000, lapTimes: [49000, 51000, 50000 + seat * 1000],
    })),
  };
}

test("private WAL database, migration on reopen, refusal of public paths and future versions", () => {
  expect(db.prepare("PRAGMA user_version").get()?.user_version).toBe(1);
  expect(db.prepare("PRAGMA foreign_keys").get()?.foreign_keys).toBe(1);
  expect(db.prepare("PRAGMA busy_timeout").get()?.timeout).toBeGreaterThan(0);
  expect(db.prepare("PRAGMA journal_mode").get()?.journal_mode).toBe("wal");
  expect(readdirSync(data).sort()).toEqual(["accounts.sqlite", "accounts.sqlite-shm", "accounts.sqlite-wal"]);
  const alias = join(root, "alias");
  symlinkSync(site, alias);
  for (const dir of [site, alias]) {
    expect(() => openAccountDatabase(site, join(dir, "public.sqlite"))).toThrow("Unsafe");
  }
  expect(readdirSync(site)).toEqual([]);
  db.exec("PRAGMA user_version = 2");
  db.close();
  expect(() => openAccountDatabase(site, file)).toThrow("Unsupported");
});

test("NFKC, code point bounds and nickname error codes", () => {
  expect(normalizeNickname("　小ＫＡＲＴ９　")).toEqual({ nickname: "小KART9", nicknameKey: "小kart9" });
  expect(normalizeNickname("１２").nickname).toBe("12");
  expect(normalizeNickname("𠮷".repeat(12)).nickname).toHaveLength(24);
  for (const name of [null, 33, {}, "车 手", "a　b", "e\u0301跑", "a\nb", "\t车手", "a\u2028b",
    "a\u200db", "ab\uFE0F", "a\u200bb", "a\u202eb", "\uFEFF跑跑", "ab\0", "a\ud800b",
    "a\u3164b", "a😄", "<script>", "x' OR 1=1"]) {
    expect(() => accounts.createAccount(name)).toThrow("nickname_characters");
  }
  for (const name of ["短", "𠮷".repeat(13), "a".repeat(1000)]) {
    expect(() => accounts.createAccount(name)).toThrow("nickname_length");
  }
  expect(() => accounts.createAccount("　 ")).toThrow("nickname_empty");
  expect(() => accounts.createAccount("__")).toThrow("nickname_content");
  expect(db.prepare("SELECT count(*) AS n FROM accounts").get()?.n).toBe(0);
});

test("two connections enforce one name, private hash and durable authentication", () => {
  const { account, token } = accounts.createAccount("　Ａb_车手 ", 100);
  expect(account).toEqual({ id: expect.any(String), nickname: "Ab_车手", createdAt: 100, experience: 0 });
  expect(Buffer.from(token, "base64url")).toHaveLength(32);
  const second = openAccountDatabase(site, file);
  try {
    expect(() => new Accounts(second).createAccount("ab＿车手")).toThrow("nickname_taken");
  } finally {
    second.close();
  }
  reopen();
  expect(() => accounts.createAccount("AB_车手")).toThrow("nickname_taken");
  for (const bad of [null, {}, token + "\n", account.id, "x".repeat(43), "' OR 1=1"]) {
    expect(accounts.authenticate(bad, 150)).toBeNull();
  }
  expect(accounts.authenticate(token, 300)).toEqual(account);
  expect(accounts.authenticate(token, 200)).toEqual(account);
  const digest = createHash("sha256").update(token).digest("hex");
  expect(db.prepare("SELECT * FROM sessions").all()).toEqual([{
    token_hash: digest, account_id: account.id, created_at: 100, last_seen_at: 300,
  }]);
  expect(db.prepare("SELECT * FROM accounts").get()).toEqual({
    id: account.id, nickname: "Ab_车手", nickname_key: "ab_车手", created_at: 100, experience: 0,
  });
  expect(accounts.getProfile(account.id)).toEqual({
    ...account, level: 1, races: 0, validRaces: 0, finishes: 0, wins: 0, bestFinishMs: null,
  });
  for (const name of readdirSync(data)) expect(readFileSync(join(data, name)).includes(token)).toBe(false);
});

test("a pre-issued cookie binds once across tabs and recovers a lost response after restart", () => {
  const registration = accounts.issueRegistration();
  expect(accounts.authenticate(registration.token)).toBeNull();
  const forged = { ...registration, token: accounts.issueRegistration().token };
  expect(() => accounts.createAccount("注册", 100, forged)).toThrow("invalid_registration");
  const first = accounts.createAccount("注册", 100, registration);
  expect(accounts.createAccount("新名字", 200, registration)).toEqual(first);
  expect(db.prepare("SELECT count(*) AS n FROM accounts").get()?.n).toBe(1);
  reopen();
  expect(accounts.authenticate(registration.token)).toEqual(first.account);
  expect(accounts.createAccount("新名字").account.id).not.toBe(first.account.id);
});

test("account creation rolls back if the session cannot be persisted", () => {
  db.exec("CREATE TRIGGER reject BEFORE INSERT ON sessions BEGIN SELECT RAISE(ABORT, 'session failed'); END");
  expect(() => accounts.createAccount("车手")).toThrow("session failed");
  db.exec("DROP TRIGGER reject");
  expect(accounts.createAccount("车手").account.experience).toBe(0);
});

test("eight starters, tied ranks, private details, 61 XP after retries and restart, then rematch", () => {
  const match = race(8);
  const [first, second, third, , , timeout, left, dropped] = match.players;
  second.timeMs = first.timeMs;
  second.lapTimes = first.lapTimes;
  third.kartId = "r8_3 S";
  Object.assign(timeout, { timeMs: null, lapTimes: [41000], dnfReason: "timeout" });
  Object.assign(left, { timeMs: null, lapTimes: [41000], dnfReason: "left" });
  Object.assign(dropped, { timeMs: null, lapTimes: [41000], dnfReason: "disconnect" });
  expect(accounts.startBattle(match)).toBe(true);
  expect(accounts.startBattle(match)).toBe(false);
  expect(accounts.getHistory(first.accountId)[0]).toMatchObject({ status: "pending", xpAwarded: 0 });
  expect(() => accounts.recordBattle({ ...match, trackId: "ice" })).toThrow("battle_conflict");
  match.players.reverse();
  const settled = accounts.recordBattle(match);
  expect(settled.inserted).toBe(true);
  expect(settled.awards.map(row => row.xpAwarded)).toEqual([13, 13, 12, 11, 10, 2, 0, 0]);
  expect(accounts.recordBattle(match)).toEqual({ ...settled, inserted: false });
  reopen();
  expect(accounts.recordBattle(match)).toEqual({ ...settled, inserted: false });
  expect(db.prepare("SELECT sum(experience) AS xp FROM accounts").get()?.xp).toBe(61);
  expect(db.prepare("SELECT sum(xp_awarded) AS xp FROM race_participants").get()?.xp).toBe(61);
  expect(accounts.getProfile(second.accountId)).toMatchObject({ experience: 13, wins: 1, bestFinishMs: 150000 });
  expect(accounts.getHistory(third.accountId)[0]).toEqual({
    raceId: "first", trackId: "village_I04", laps: 3, speed: "cn-s7", seat: 2, kartId: "r8_3 S",
    playerCount: 8, status: "finished", invalidReason: null, rank: 3, finishMs: 152000, bestLapMs: 49000,
    gapMs: 2000, dnf: false, dnfReason: null, xpAwarded: 12, startedAt: 1000, finishedAt: 201000,
    xpVersion: 1, participationXp: 2, finishXp: 8, placeXp: 2,
  });
  const detail = accounts.getBattle(third.accountId, match.raceId)!;
  expect(detail.lapTimes).toEqual(third.lapTimes);
  expect(detail.results.map(row => row.rank)).toEqual([1, 1, 3, 4, 5, null, null, null]);
  expect(detail.results[5]).toEqual({
    nickname: "选手5", kartId: "kart5", seat: 5, rank: null, finishMs: null, bestLapMs: 41000,
    gapMs: null, dnf: true, dnfReason: "timeout",
  });
  expect(JSON.stringify(detail)).not.toContain(first.accountId);
  expect(accounts.getBattle(accounts.createAccount("旁观者").account.id, match.raceId)).toBeNull();
  expect(accounts.recordBattle({ ...match, raceId: "again" }).inserted).toBe(true);
  expect(accounts.getProfile(first.accountId)).toMatchObject({
    races: 2, validRaces: 2, finishes: 2, experience: 26, wins: 2,
  });
  expect(accounts.getProfile(left.accountId)).toMatchObject({ experience: 0, wins: 0, finishes: 0 });
});

test("server faults and interrupted races stay void, all-DNF is valid with lap-based participation", () => {
  const match = race();
  const [first, second] = match.players;
  const id = first.accountId;
  accounts.recordBattle({ ...match, invalid: true });
  expect(accounts.recordBattle(match).inserted).toBe(false);
  expect(accounts.getHistory(id)[0]).toMatchObject({
    status: "invalid", finishMs: null, bestLapMs: null, rank: null, xpAwarded: 0, dnf: false,
  });
  accounts.startBattle({ ...match, raceId: "interrupted", startedAt: 2000 });
  reopen();
  expect(accounts.invalidateInterruptedBattles(3000)).toBe(1);
  expect(accounts.invalidateInterruptedBattles(4000)).toBe(0);
  expect(accounts.getHistory(id)[0]).toMatchObject({ status: "invalid", invalidReason: "restart", xpAwarded: 0 });
  Object.assign(first, { timeMs: null, lapTimes: [], dnfReason: "timeout" });
  Object.assign(second, { timeMs: null, lapTimes: [51000], dnfReason: "timeout" });
  accounts.recordBattle({ ...match, raceId: "timeout", startedAt: 4000 });
  expect(accounts.getHistory(id)[0]).toMatchObject({ status: "finished", dnf: true, xpAwarded: 0 });
  expect(accounts.getProfile(id)).toMatchObject({
    races: 3, validRaces: 1, finishes: 0, experience: 0, wins: 0, bestFinishMs: null,
  });
  expect(accounts.getProfile(second.accountId)).toMatchObject({ experience: 2, wins: 0 });
});

test("only finishers count for the place bonus, leaving after a completed lap awards nothing", () => {
  const match = race();
  const other = match.players[1];
  Object.assign(other, { timeMs: null, lapTimes: [49000], dnfReason: "left" });
  expect(accounts.recordBattle(match).awards.map(row => row.xpAwarded)).toEqual([10, 0]);
});

test("history uses stable descending order, bounded pages and private records", () => {
  const match = race();
  const id = match.players[0].accountId;
  for (let index = 0; index < 55; index++) {
    accounts.recordBattle({ ...match, raceId: String(100 + index), startedAt: index === 0 ? 2000 : 1000 });
  }
  expect(accounts.getHistory(id)).toHaveLength(20);
  expect(accounts.getHistory(id, { limit: 500 })).toHaveLength(50);
  const page = accounts.getHistory(id, { limit: 2 });
  expect(page.map(row => row.raceId)).toEqual(["100", "154"]);
  expect(accounts.getHistory(id, { limit: 1, cursor: page[1] })[0].raceId).toBe("153");
  expect(accounts.getProfile(id)).toMatchObject({ level: 7, experience: 605 });
  for (const limit of [0, -1, 1.5, Infinity]) {
    expect(() => accounts.getHistory(id, { limit })).toThrow("invalid_history");
  }
  expect(accounts.getProfile("' OR 1=1")).toBeNull();
  expect(accounts.getHistory("' OR 1=1")).toEqual([]);
});

test("invalid payloads and write failures leave no rows or credits, then retry succeeds", () => {
  const match = race();
  const [first, second] = match.players;
  for (const corrupt of [
    { raceId: "'); DROP TABLE accounts; --" }, { players: [first] }, { players: Array(9).fill(first) },
    { players: [first, { ...second, seat: 0 }] }, { players: [first, { ...second, accountId: first.accountId }] },
    { players: [first, { ...second, timeMs: -1 }] }, { players: [first, { ...second, timeMs: NaN }] },
    { players: [first, { ...second, lapTimes: [1, 2, 3] }] },
    { players: [first, { ...second, dnfReason: "timeout" as const }] },
    { finishedAt: 0 }, { laps: 0 }, { trackId: "track\0" },
  ]) {
    expect(() => accounts.recordBattle({ ...match, ...corrupt })).toThrow("invalid_battle");
  }
  const readonly = new DatabaseSync(file, { readOnly: true });
  try {
    expect(() => new Accounts(readonly).recordBattle(match)).toThrow(/readonly/i);
  } finally {
    readonly.close();
  }

  expect(() => accounts.recordBattle({
    ...match, players: [first, { ...second, accountId: "missing" }],
  })).toThrow(/constraint/i);
  db.exec(`CREATE TRIGGER fail_second BEFORE UPDATE OF experience ON accounts
    WHEN OLD.nickname = '选手1' BEGIN SELECT RAISE(ABORT, 'credit failed'); END`);
  expect(() => accounts.recordBattle(match)).toThrow("credit failed");
  reopen();
  expect(db.prepare("SELECT count(*) AS n FROM races").get()?.n).toBe(0);
  expect(accounts.getHistory(first.accountId)).toEqual([]);
  expect(accounts.getProfile(first.accountId)?.experience).toBe(0);
  accounts.startBattle(match);
  expect(() => accounts.recordBattle(match)).toThrow("credit failed");
  expect(accounts.getHistory(first.accountId)[0]).toMatchObject({ status: "pending", xpAwarded: 0 });
  expect(accounts.getProfile(first.accountId)?.experience).toBe(0);
  db.exec("DROP TRIGGER fail_second");
  expect(accounts.recordBattle(match).awards.map(row => row.xpAwarded)).toEqual([11, 10]);
});
