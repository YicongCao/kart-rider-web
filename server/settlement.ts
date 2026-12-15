import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { AccountError, Accounts, type BattleStart, type BattleSummary } from "./accounts";
import { acquireServerLock, openAccountDatabase } from "./database";
import type { RaceEngine } from "./race";

export type Archive = ReturnType<RaceEngine["journal"]> & {
  raceId: string;
  build: string;
  specId: string;
  trackId: string;
  finishedAt: number;
  invalid: boolean;
  results: ReturnType<RaceEngine["results"]>;
};

// Account IDs remain in SQLite. Replay files carry only public grid numbers and race data.
export function summaryFor(start: BattleStart, archive: Archive): BattleSummary {
  const players = start.players.map(player => {
    const result = archive.results.find(row => row.seat === player.seat);
    if (!archive.invalid && !result) throw new AccountError("invalid_battle");
    return { ...player, timeMs: result?.timeMs ?? null, lapTimes: result?.lapTimes ?? [],
      dnfReason: result?.dnfReason };
  });
  return { ...start, finishedAt: archive.finishedAt, invalid: archive.invalid, players };
}

export function writeReplay(directory: string, archive: Archive) {
  const path = join(directory, archive.raceId + ".json");
  writeFileSync(path + ".tmp", JSON.stringify(archive), { mode: 0o600, flush: true });
  renameSync(path + ".tmp", path);
}

export function openBattleStore(site: string, directory: string,
    filename = process.env.ACCOUNT_DB || join(directory, "accounts.sqlite")) {
  const lock = acquireServerLock(site, filename);
  let db: DatabaseSync | undefined;
  function close() {
    db?.close();
    lock.close();
  }
  try {
    db = openAccountDatabase(site, filename);
    const accounts = new Accounts(db);
    recoverBattles(db, accounts, directory);
    return { db, accounts, close };
  } catch (error) {
    close();
    throw error;
  }
}

// Reconcile the narrow interval between durable replay creation and the SQLite commit.
function recoverBattles(db: DatabaseSync, accounts: Accounts, directory: string) {
  const pending = db.prepare(`SELECT race_id AS raceId, room_code AS roomCode, track_id AS trackId,
    laps, build, rules, speed, started_at AS startedAt FROM races WHERE status = 'pending'`).all();
  for (const race of pending) {
    if (!/^[a-f0-9-]{36}$/.test(String(race.raceId))) continue;
    const path = join(directory, race.raceId + ".json");
    if (!existsSync(path)) continue;
    const players = db.prepare(`SELECT seat, account_id AS accountId, kart_id AS kartId
      FROM race_participants WHERE race_id = ?`).all(race.raceId);
    const raw = readFileSync(path, "utf8");
    try {
      const archive: Archive = JSON.parse(raw);
      if (archive.raceId !== race.raceId || archive.build !== race.build || archive.trackId !== race.trackId ||
          archive.specId !== race.rules || !Array.isArray(archive.results)) continue;
      accounts.recordBattle(summaryFor({ ...race, players } as BattleStart, archive));
    } catch (error) {
      if (!(error instanceof AccountError || error instanceof SyntaxError || error instanceof TypeError)) throw error;
      console.error("赛果文件无效", race.raceId);
    }
  }
  accounts.invalidateInterruptedBattles();
}
