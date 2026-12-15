import { lstatSync, realpathSync } from "node:fs";
import { dirname, resolve, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";

const schema = `
  CREATE TABLE accounts (
    id TEXT PRIMARY KEY,
    nickname TEXT NOT NULL,
    nickname_key TEXT NOT NULL UNIQUE,
    created_at INTEGER NOT NULL,
    experience INTEGER NOT NULL DEFAULT 0 CHECK (experience >= 0)
  ) STRICT;
  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY CHECK (length(token_hash) = 64),
    account_id TEXT NOT NULL REFERENCES accounts(id),
    created_at INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE races (
    race_id TEXT PRIMARY KEY,
    room_code TEXT NOT NULL,
    track_id TEXT NOT NULL,
    laps INTEGER NOT NULL CHECK (laps > 0),
    build TEXT NOT NULL,
    rules TEXT NOT NULL,
    speed TEXT NOT NULL,
    player_count INTEGER NOT NULL CHECK (player_count BETWEEN 2 AND 8),
    xp_version INTEGER NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('pending', 'finished', 'invalid')),
    invalid_reason TEXT,
    started_at INTEGER NOT NULL,
    finished_at INTEGER CHECK (finished_at >= started_at)
  ) STRICT;
  CREATE TABLE race_participants (
    race_id TEXT NOT NULL REFERENCES races(race_id),
    account_id TEXT NOT NULL REFERENCES accounts(id),
    nickname TEXT NOT NULL,
    seat INTEGER NOT NULL CHECK (seat BETWEEN 0 AND 7),
    kart_id TEXT NOT NULL,
    rank INTEGER CHECK (rank BETWEEN 1 AND 8),
    finish_ms INTEGER CHECK (finish_ms > 0),
    best_lap_ms INTEGER CHECK (best_lap_ms > 0),
    lap_times TEXT NOT NULL DEFAULT '[]',
    gap_ms INTEGER CHECK (gap_ms >= 0),
    dnf INTEGER NOT NULL DEFAULT 0 CHECK (dnf IN (0, 1)),
    dnf_reason TEXT,
    participation_xp INTEGER NOT NULL DEFAULT 0,
    finish_xp INTEGER NOT NULL DEFAULT 0,
    place_xp INTEGER NOT NULL DEFAULT 0,
    xp_awarded INTEGER GENERATED ALWAYS AS (participation_xp + finish_xp + place_xp) STORED,
    PRIMARY KEY (race_id, account_id),
    UNIQUE (race_id, seat)
  ) STRICT;
  CREATE INDEX participant_history ON race_participants(account_id, race_id);
  PRAGMA user_version = 1;
`;

// Keep all work synchronous, including the version check after acquiring the writer lock.
export function transaction<T>(db: DatabaseSync, write: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = write();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    if (db.isTransaction) db.exec("ROLLBACK");
    throw error;
  }
}

// The caller creates the private data directory and supplies the actual sirv root.
export function openAccountDatabase(siteDir: string,
    filename = process.env.ACCOUNT_DB || resolve(process.env.RACE_DATA || "race-data", "accounts.sqlite")) {
  const site = realpathSync(siteDir);
  const file = resolve(filename);
  const parent = realpathSync(dirname(file));
  const existing = lstatSync(file, { throwIfNoEntry: false });
  if (parent === site || parent.startsWith(site + sep) ||
      (existing && (!existing.isFile() || existing.nlink !== 1))) {
    throw Error("Unsafe account database path");
  }

  const db = new DatabaseSync(file);
  try {
    db.exec("PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 1000");
    if (db.prepare("PRAGMA journal_mode = WAL").get()?.journal_mode !== "wal") {
      throw Error("Account database requires WAL");
    }
    transaction(db, () => {
      const version = db.prepare("PRAGMA user_version").get()?.user_version;
      if (version === 0) db.exec(schema);
      else if (version !== 1) throw Error("Unsupported account database version");
    });
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}
