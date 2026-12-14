import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { readdir, stat, unlink, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { join, resolve } from "node:path";
import sirv from "sirv";
import { WebSocket, WebSocketServer } from "ws";
import { buildId, ROOM_CODE, type Build } from "../src/online/protocol";
import { decodeScene, DuelSimulation } from "../src/online/simulation";
import { Rooms, type Admission, type Archive, type Session } from "./rooms";

declare const DUEL_BUILD: Build;
const site = join(__dirname, "site");
const data = resolve(process.env.RACE_DATA || "race-data");
const port = Number(process.env.PORT || 14080);
const host = process.env.HOST || "127.0.0.1";
const origin = process.env.PUBLIC_ORIGIN || `http://127.0.0.1:${port}`;
const limit = Number(process.env.ROOM_LIMIT || 4);
const build = buildId(DUEL_BUILD);
if (!Number.isInteger(limit) || limit < 1 || limit > 32 || new URL(origin).origin !== origin ||
    !Number.isInteger(port) || port < 1 || port > 65535 || port === 5173 ||
    data === site || data.startsWith(site + "/")) throw Error("无效的对战服务配置");
mkdirSync(data, { recursive: true, mode: 0o700 });

function checked(file: string, hash: string) {
  const bytes = readFileSync(join(site, file));
  if (createHash("sha256").update(bytes).digest("hex") !== hash) throw Error(`${file} 与服务端版本不匹配`);
  return bytes;
}

const moduleBytes = checked("duel.wasm", DUEL_BUILD.wasm);
const compiled = new WebAssembly.Module(new Uint8Array(moduleBytes));
const scene = decodeScene(checked("duel.bin", DUEL_BUILD.scene));
const rooms = new Rooms({
  limit, build, create: seat => new DuelSimulation(compiled, scene, seat),
  save(record: Archive) {
    const file = join(data, `${record.raceId}.json`);
    writeFile(file, JSON.stringify(record), { flag: "wx", mode: 0o600 })
      .catch(() => { rooms.accepting = false; console.error("无法写入赛果，已停止接收新房间", record.raceId); });
  },
});

async function expire() {
  for (const file of await readdir(data)) {
    if (!/^[0-9a-f-]{36}\.json$/.test(file)) continue;
    const path = join(data, file);
    if (Date.now() - (await stat(path)).mtimeMs > 7 * 86_400_000) await unlink(path);
  }
}
const clean = () => expire().catch(() => console.error("清理过期赛果失败"));
void clean();
setInterval(clean, 3600_000).unref();

const tickets = new Map<string, Admission & { until: number }>();
const attempts = new Map<string, { count: number; until: number }>();
const serve = sirv(site, { etag: true, maxAge: 0 });
const sockets = new WebSocketServer({ noServer: true, maxPayload: 1024, perMessageDeflate: false });

function allowed(req: IncomingMessage) {
  if (req.headers.origin !== origin) return false;
  const address = req.socket.remoteAddress ?? "";
  const now = performance.now();
  const budget = attempts.get(address) ?? { count: 0, until: now + 10_000 };
  if (now >= budget.until) {
    budget.count = 0;
    budget.until = now + 10_000;
  }
  attempts.set(address, budget);
  return ++budget.count <= 64;
}

async function issue(req: IncomingMessage, res: ServerResponse) {
  if (!allowed(req) || req.headers["content-type"] !== "application/json") {
    res.writeHead(403).end();
    return;
  }
  const length = Number(req.headers["content-length"]);
  if (!(length > 0 && length <= 1024) || tickets.size >= 128) {
    res.writeHead(413).end();
    return;
  }
  let text = "";
  req.setEncoding("utf8");
  for await (const chunk of req) text += chunk;
  const { code = "", resume = "", build: client } = JSON.parse(text);
  if (client !== build) {
    res.writeHead(409).end();
    return;
  }
  if (typeof code !== "string" || (code && !ROOM_CODE.test(code)) ||
      typeof resume !== "string" || (resume && (!code || !/^[\w-]{43}$/.test(resume)))) {
    res.writeHead(400).end();
    return;
  }
  const ticket = randomBytes(24).toString("base64url");
  tickets.set(ticket, { code, resume, until: performance.now() + 10_000 });
  res.end(JSON.stringify({ ticket }));
}

const server = createServer({ requestTimeout: 10_000 }, (req, res) => {
  res.setHeader("Referrer-Policy", "no-referrer");
  if (!req.url?.startsWith("/api/")) {
    if (req.method === "GET" || req.method === "HEAD") serve(req, res);
    else res.writeHead(405).end();
    return;
  }
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Content-Type", "application/json");
  if (req.method === "GET" && req.url === "/api/health") {
    res.end(JSON.stringify({ accepting: rooms.accepting, rooms: rooms.count, running: rooms.running, build }));
  } else if (req.method === "POST" && req.url === "/api/ticket") {
    void issue(req, res).catch(() => res.writeHead(400).end());
  } else res.writeHead(404).end();
});

server.on("upgrade", (req, socket, head) => {
  if (req.url !== "/race" || !allowed(req) || sockets.clients.size >= limit * 2 + 12) {
    socket.destroy();
    return;
  }
  sockets.handleUpgrade(req, socket, head, connection => {
    let session: Session | undefined;
    let windowEnd = performance.now() + 1000;
    let count = 0;
    let pong = true;
    const close = () => connection.close();
    const auth = setTimeout(close, 5000);
    const heartbeat = setInterval(() => {
      if (!pong) return connection.terminate();
      pong = false;
      connection.ping();
    }, 5000);
    connection.on("pong", () => { pong = true; });
    connection.on("error", () => connection.terminate());
    connection.on("close", () => {
      clearInterval(heartbeat);
      clearTimeout(auth);
      session?.disconnect(performance.now());
    });
    connection.on("message", (raw, binary) => {
      const now = performance.now();
      if (now >= windowEnd) {
        windowEnd = now + 1000;
        count = 0;
      }
      if (binary || ++count > 120) return close();
      let message;
      try { message = JSON.parse(raw.toString()); } catch { return close(); }
      if (!message || typeof message !== "object" || Array.isArray(message)) return close();
      if (session) return session.receive(message, now);
      const admission = tickets.get(message.ticket);
      if (!admission || admission.until <= now || message.type !== "hello") return close();
      tickets.delete(message.ticket);
      clearTimeout(auth);
      const result = rooms.enter(admission, {
        close,
        send(value) {
          if (connection.readyState !== WebSocket.OPEN) return;
          if (connection.bufferedAmount > 128 * 1024) return connection.terminate();
          connection.send(value instanceof Uint8Array ? value : JSON.stringify(value));
        },
      }, now);
      if (typeof result === "string") {
        connection.send(JSON.stringify({ type: "error", message: result }));
        close();
      } else session = result;
    });
  });
});

setInterval(() => rooms.tick(performance.now()), 10);
setInterval(() => {
  const now = performance.now();
  for (const [ticket, entry] of tickets) if (entry.until <= now) tickets.delete(ticket);
  for (const [address, entry] of attempts) if (entry.until <= now) attempts.delete(address);
}, 5000).unref();
process.on("SIGUSR2", () => { rooms.accepting = false; });
server.listen(port, host, () => console.log(`双人邀请赛 ${origin} · ${limit} rooms`));
