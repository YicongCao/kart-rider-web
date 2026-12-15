import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { transaction } from "./database";

export type AccountErrorCode =
  | "nickname_empty" | "nickname_length" | "nickname_characters" | "nickname_content" | "nickname_taken"
  | "invalid_registration" | "invalid_battle" | "battle_conflict" | "invalid_history";

export class AccountError extends Error {
  readonly code: AccountErrorCode;

  constructor(code: AccountErrorCode) {
    super(code);
    this.code = code;
  }
}

const forbidden = /[\p{C}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/u;

export function normalizeNickname(value: unknown) {
  if (typeof value !== "string" || forbidden.test(value)) throw new AccountError("nickname_characters");
  const nickname = value.trim().normalize("NFKC").trim();
  if (!nickname) throw new AccountError("nickname_empty");
  const length = Array.from(nickname).length;
  if (length < 2 || length > 12) throw new AccountError("nickname_length");
  if (!/^[\p{Unified_Ideograph}A-Za-z0-9_]+$/u.test(nickname)) throw new AccountError("nickname_characters");
  if (/^_+$/.test(nickname)) throw new AccountError("nickname_content");
  // Only ASCII letters have case in this alphabet.
  return { nickname, nicknameKey: nickname.toLowerCase() };
}

export type Account = {
  id: string;
  nickname: string;
  createdAt: number;
  experience: number;
};

export type Registration = { token: string; proof: string };

export type Profile = Account & {
  races: number;
  validRaces: number;
  finishes: number;
  wins: number;
  bestFinishMs: number | null;
  level: number;
};

type Starter = { accountId: string; seat: number; kartId: string };
type DnfReason = "timeout" | "left" | "disconnect";

export type BattleStart = {
  raceId: string;
  roomCode: string;
  trackId: string;
  laps: number;
  build: string;
  rules: string;
  speed: string;
  startedAt: number;
  players: Starter[];
};

export type BattlePlayer = Starter & {
  timeMs: number | null;
  lapTimes: number[];
  dnfReason?: DnfReason | null;
};

export type BattleSummary = Omit<BattleStart, "players"> & {
  finishedAt: number;
  invalid: boolean;
  invalidReason?: string;
  players: BattlePlayer[];
};

type Result = {
  seat: number;
  kartId: string;
  rank: number | null;
  finishMs: number | null;
  bestLapMs: number | null;
  gapMs: number | null;
  dnf: boolean;
  dnfReason: DnfReason | null;
};

type Award = {
  seat: number;
  participationXp: number;
  finishXp: number;
  placeXp: number;
  xpAwarded: number;
};

export type HistoryEntry = Result & Award & {
  raceId: string;
  trackId: string;
  laps: number;
  speed: string;
  playerCount: number;
  startedAt: number;
  finishedAt: number | null;
  status: "pending" | "finished" | "invalid";
  invalidReason: string | null;
  xpVersion: number;
};

function hash(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

function identifier(value: string) {
  return typeof value === "string" && /^[\w.-]{1,128}$/.test(value);
}

function integer(value: number, min = 0) {
  return Number.isSafeInteger(value) && value >= min;
}

function validateStart(battle: BattleStart) {
  if (!battle || !identifier(battle.raceId) || typeof battle.roomCode !== "string" ||
      !/^[A-Z2-9]{6}$/.test(battle.roomCode) || !identifier(battle.trackId) || !identifier(battle.speed) ||
      !integer(battle.laps, 1) || battle.laps > 3 || !integer(battle.startedAt) ||
      !Array.isArray(battle.players) || battle.players.length < 2 || battle.players.length > 8) {
    throw new AccountError("invalid_battle");
  }
  for (const version of [battle.build, battle.rules]) {
    if (typeof version !== "string" || !version || version.length > 1024 || forbidden.test(version)) {
      throw new AccountError("invalid_battle");
    }
  }
  const seats = new Set<number>();
  const accounts = new Set<string>();
  for (const player of battle.players) {
    // Exported kart IDs include spaces, e.g. "r8_3 S".
    if (!player || !identifier(player.accountId) || typeof player.kartId !== "string" ||
        !/^[\w.-][\w. -]{0,127}$/.test(player.kartId) || !integer(player.seat) || player.seat > 7 ||
        seats.has(player.seat) || accounts.has(player.accountId)) {
      throw new AccountError("invalid_battle");
    }
    seats.add(player.seat);
    accounts.add(player.accountId);
  }
}

function validateResults(battle: BattleSummary) {
  if (!integer(battle.finishedAt, battle.startedAt) || typeof battle.invalid !== "boolean" ||
      (battle.invalidReason !== undefined && (!battle.invalid || !identifier(battle.invalidReason)))) {
    throw new AccountError("invalid_battle");
  }
  if (battle.invalid) return;
  for (const { timeMs, lapTimes, dnfReason } of battle.players) {
    if (!Array.isArray(lapTimes) || lapTimes.length > battle.laps ||
        Array.from(lapTimes).some(ms => !integer(ms, 1))) throw new AccountError("invalid_battle");
    if (timeMs === null) {
      if (lapTimes.length >= battle.laps || !["timeout", "left", "disconnect"].includes(dnfReason ?? "")) {
        throw new AccountError("invalid_battle");
      }
    } else if (dnfReason != null || !integer(timeMs, 1) || lapTimes.length !== battle.laps ||
        timeMs !== lapTimes.reduce((sum, lap) => sum + lap, 0)) {
      throw new AccountError("invalid_battle");
    }
  }
}

const resultColumns = `p.seat, p.kart_id AS kartId, p.rank, p.finish_ms AS finishMs, p.best_lap_ms AS bestLapMs,
  p.gap_ms AS gapMs, p.dnf, p.dnf_reason AS dnfReason`;
const awardColumns = `p.participation_xp AS participationXp, p.finish_xp AS finishXp,
  p.place_xp AS placeXp, p.xp_awarded AS xpAwarded`;
const historyColumns = `r.race_id AS raceId, r.track_id AS trackId, r.laps, r.speed,
  r.player_count AS playerCount, r.started_at AS startedAt, r.finished_at AS finishedAt, r.status,
  r.invalid_reason AS invalidReason, r.xp_version AS xpVersion, ${resultColumns}, ${awardColumns}`;

const accountColumns = "a.id, a.nickname, a.created_at AS createdAt, a.experience";

export class Accounts {
  private readonly db: DatabaseSync;
  readonly #registrationKey = randomBytes(32);

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  private proof(token: string) {
    return createHmac("sha256", this.#registrationKey).update(token).digest("base64url");
  }

  // A cookie round trip before claiming a name also makes a lost registration reply recoverable.
  issueRegistration(): Registration {
    const token = randomBytes(32).toString("base64url");
    return { token, proof: this.proof(token) };
  }

  private verifyRegistration(registration: Registration) {
    const { token, proof } = registration ?? {};
    if (typeof token !== "string" || !/^[\w-]{43}$/.test(token) ||
        typeof proof !== "string" || !/^[\w-]{43}$/.test(proof) ||
        !timingSafeEqual(Buffer.from(this.proof(token)), Buffer.from(proof))) {
      throw new AccountError("invalid_registration");
    }
    return token;
  }

  createAccount(value: unknown, now = Date.now(), registration?: Registration) {
    const token = registration === undefined ? randomBytes(32).toString("base64url") : this.verifyRegistration(registration);
    const { nickname, nicknameKey } = normalizeNickname(value);
    const account = { id: randomUUID(), nickname, createdAt: now, experience: 0 };
    return transaction(this.db, () => {
      if (registration) {
        const bound = this.authenticate(token, now);
        if (bound) return { token, account: bound };
      }
      const result = this.db.prepare(`INSERT INTO accounts(id, nickname, nickname_key, created_at)
        VALUES (?, ?, ?, ?) ON CONFLICT(nickname_key) DO NOTHING`).run(account.id, nickname, nicknameKey, now);
      if (!result.changes) throw new AccountError("nickname_taken");
      this.db.prepare(`INSERT INTO sessions(token_hash, account_id, created_at, last_seen_at)
        VALUES (?, ?, ?, ?)`).run(hash(token), account.id, now, now);
      return { token, account };
    });
  }

  authenticate(token: unknown, now = Date.now()): Account | null {
    if (typeof token !== "string" || !/^[\w-]{43}$/.test(token)) return null;
    const digest = hash(token);
    const row = this.db.prepare(`SELECT ${accountColumns} FROM accounts a
      JOIN sessions s ON s.account_id = a.id WHERE s.token_hash = ?`).get(digest);
    if (!row) return null;
    this.db.prepare("UPDATE sessions SET last_seen_at = max(last_seen_at, ?) WHERE token_hash = ?")
      .run(now, digest);
    return { ...row } as Account;
  }

  getProfile(accountId: string): Profile | null {
    const row = this.db.prepare(`SELECT ${accountColumns}, count(p.race_id) AS races,
      count(*) FILTER (WHERE r.status = 'finished') AS validRaces,
      count(p.finish_ms) AS finishes, count(*) FILTER (WHERE p.rank = 1) AS wins,
      min(p.finish_ms) AS bestFinishMs
      FROM accounts a LEFT JOIN race_participants p ON a.id = p.account_id
      LEFT JOIN races r ON p.race_id = r.race_id WHERE a.id = ? GROUP BY a.id`).get(accountId);
    if (!row) return null;
    const profile = row as Omit<Profile, "level">;
    return { ...profile, level: 1 + Math.floor(profile.experience / 100) };
  }

  getHistory(accountId: string, { limit = 20, cursor }: {
    limit?: number;
    cursor?: Pick<HistoryEntry, "startedAt" | "raceId">;
  } = {}): HistoryEntry[] {
    if (!integer(limit, 1) || (cursor !== undefined &&
        (!cursor || !integer(cursor.startedAt) || !identifier(cursor.raceId)))) {
      throw new AccountError("invalid_history");
    }
    const rows = this.db.prepare(`SELECT ${historyColumns}
      FROM race_participants p JOIN races r ON r.race_id = p.race_id
      WHERE p.account_id = ? AND (? IS NULL OR (r.started_at, r.race_id) < (?, ?))
      ORDER BY r.started_at DESC, r.race_id DESC LIMIT ?`)
      .all(accountId, cursor?.startedAt ?? null, cursor?.startedAt ?? null,
        cursor?.raceId ?? null, Math.min(limit, 50));
    return rows.map(row => ({ ...row, dnf: Boolean(row.dnf) } as HistoryEntry));
  }

  getBattle(accountId: string, raceId: string) {
    const own = this.db.prepare(`SELECT p.lap_times AS lapTimes, ${historyColumns}
      FROM race_participants p JOIN races r ON r.race_id = p.race_id
      WHERE p.account_id = ? AND p.race_id = ?`).get(accountId, raceId);
    if (!own) return null;
    const results = this.db.prepare(`SELECT p.nickname, ${resultColumns}
      FROM race_participants p WHERE p.race_id = ? ORDER BY p.rank IS NULL, p.rank, p.seat`).all(raceId);
    const entry = { ...own, dnf: Boolean(own.dnf) } as HistoryEntry;
    return {
      ...entry,
      lapTimes: JSON.parse(String(own.lapTimes)) as number[],
      results: results.map(row => ({ ...row, dnf: Boolean(row.dnf) } as Result & { nickname: string })),
    };
  }

  // Call at the start signal, before anyone can leave the roster.
  startBattle(battle: BattleStart) {
    validateStart(battle);
    return transaction(this.db, () => this.ensureStart(battle));
  }

  private ensureStart(battle: BattleStart) {
    const { raceId, roomCode, trackId, laps, build, rules, speed, startedAt, players } = battle;
    const fields = [raceId, roomCode, trackId, laps, build, rules, speed, startedAt, players.length];
    const insert = this.db.prepare(`INSERT INTO races
      (race_id, room_code, track_id, laps, build, rules, speed, started_at, player_count, xp_version, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'pending') ON CONFLICT(race_id) DO NOTHING`).run(...fields);
    if (insert.changes) {
      const add = this.db.prepare(`INSERT INTO race_participants(race_id, account_id, nickname, seat, kart_id)
        VALUES (?, ?, (SELECT nickname FROM accounts WHERE id = ?), ?, ?)`);
      for (const { accountId, seat, kartId } of players) add.run(raceId, accountId, accountId, seat, kartId);
      return true;
    }

    // Replays may arrive in result order. Never rebind a seat to a new account or kart.
    const prior = this.db.prepare(`SELECT p.account_id, p.seat, p.kart_id
      FROM races r JOIN race_participants p ON p.race_id = r.race_id
      WHERE r.race_id = ? AND r.room_code = ? AND r.track_id = ? AND r.laps = ? AND r.build = ?
        AND r.rules = ? AND r.speed = ? AND r.started_at = ? AND r.player_count = ?`).all(...fields);
    if (prior.length !== players.length || players.some(player => !prior.some(row =>
      row.account_id === player.accountId && row.seat === player.seat && row.kart_id === player.kartId))) {
      throw new AccountError("battle_conflict");
    }
    return false;
  }

  // Single-server startup only, after replaying any complete, trusted results.
  invalidateInterruptedBattles(now = Date.now()) {
    return this.db.prepare(`UPDATE races SET status = 'invalid', invalid_reason = 'restart',
      finished_at = max(started_at, ?) WHERE status = 'pending'`).run(now).changes;
  }

  recordBattle(summary: BattleSummary) {
    validateStart(summary);
    validateResults(summary);
    return transaction(this.db, () => {
      this.ensureStart(summary);
      const { raceId, finishedAt, invalid, invalidReason } = summary;
      const result = this.db.prepare(`UPDATE races SET status = ?, finished_at = ?, invalid_reason = ?
        WHERE race_id = ? AND status = 'pending'`).run(invalid ? "invalid" : "finished", finishedAt,
          invalid ? invalidReason ?? "simulation" : null, raceId);
      if (result.changes && !invalid) this.settle(summary);
      const awards = this.db.prepare(`SELECT p.seat, ${awardColumns}
        FROM race_participants p WHERE race_id = ? ORDER BY seat`).all(raceId);
      return { inserted: Boolean(result.changes), awards: awards.map(row => ({ ...row } as Award)) };
    });
  }

  private settle({ raceId, players }: BattleSummary) {
    const times = players.flatMap(player => player.timeMs ?? []);
    const save = this.db.prepare(`UPDATE race_participants SET rank = ?, finish_ms = ?, lap_times = ?,
      best_lap_ms = ?, gap_ms = ?, dnf = ?, dnf_reason = ?, participation_xp = ?, finish_xp = ?, place_xp = ?
      WHERE race_id = ? AND account_id = ? RETURNING xp_awarded`);
    const credit = this.db.prepare("UPDATE accounts SET experience = experience + ? WHERE id = ?");
    for (const { accountId, timeMs, lapTimes, dnfReason } of players) {
      const rank = timeMs === null ? null : 1 + times.filter(time => time < timeMs).length;
      const gap = timeMs === null ? null : timeMs - Math.min(...times);
      const participated = timeMs !== null || (dnfReason === "timeout" && lapTimes.length > 0);
      // XP v1 counts strictly slower finishers, so ties and DNF never inflate the bonus.
      const bonus = timeMs === null ? 0 : Math.min(3, times.filter(time => time > timeMs).length);
      const row = save.get(rank, timeMs, JSON.stringify(lapTimes), lapTimes.length ? Math.min(...lapTimes) : null,
        gap, Number(timeMs === null), dnfReason ?? null, participated ? 2 : 0, timeMs === null ? 0 : 8, bonus,
        raceId, accountId);
      if (!row) throw new AccountError("battle_conflict");
      if (row.xp_awarded) credit.run(row.xp_awarded, accountId);
    }
  }
}
