import { mkdirSync, realpathSync } from "node:fs";
import { readdir, stat, unlink } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import type { MultiplayerBuild } from "../src/online/protocol";
import * as simulation from "../src/online/simulation";
import { Accounts } from "./accounts";
import { openAccountDatabase } from "./database";
import { createDuelServer } from "./http";
import { Rooms } from "./rooms";
import { loadRuntime } from "./runtime";
import { recoverBattles, writeReplay } from "./settlement";

declare const DUEL_BUILD: MultiplayerBuild;
const site = realpathSync(join(__dirname, "site"));
const data = resolve(process.env.RACE_DATA || "race-data");
const port = Number(process.env.PORT || 14080);
const host = process.env.HOST || "127.0.0.1";
const origin = process.env.PUBLIC_ORIGIN || `http://127.0.0.1:${port}`;
const limit = Number(process.env.ROOM_LIMIT || 5);
if (!Number.isInteger(limit) || limit < 1 || limit > 5 || new URL(origin).origin !== origin ||
    !Number.isInteger(port) || port < 1 || port > 65535 || port === 5173 ||
    data === site || data.startsWith(site + sep)) throw Error("无效的对战服务配置");
mkdirSync(data, { recursive: true, mode: 0o700 });
const realData = realpathSync(data);
if (realData === site || realData.startsWith(site + sep)) throw Error("无效赛果目录");

async function expire() {
  for (const file of await readdir(data)) {
    if (!/^[0-9a-f-]{36}\.json$/.test(file)) continue;
    const path = join(data, file);
    if (Date.now() - (await stat(path)).mtimeMs > 7 * 86_400_000) await unlink(path);
  }
}

async function start() {
  const runtime = await loadRuntime(site, DUEL_BUILD, simulation as Partial<simulation.SimulationFactoryV2>);
  const db = openAccountDatabase(site);
  const accounts = new Accounts(db);
  recoverBattles(db, accounts, data);
  const rooms = new Rooms({ ...runtime, limit, accounts, save: archive => writeReplay(data, archive) });
  const server = createDuelServer(site, origin, rooms);
  const clean = () => expire().catch(() => console.error("清理过期赛果失败"));
  void clean();
  setInterval(clean, 3600_000).unref();
  process.on("SIGUSR2", () => { rooms.draining = true; });
  server.on("close", () => db.close());
  server.listen(port, host, () => console.log(`多人邀请赛 ${origin} · ${limit} rooms`));
}

void start();
