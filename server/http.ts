import { createHash, randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import sirv from "sirv";
import { WebSocket, WebSocketServer } from "ws";
import { ROOM_CODE } from "../src/online/protocol";
import { AccountError, type Registration } from "./accounts";
import type { Admission, Rooms, Session } from "./rooms";

const nicknameMessages = {
  nickname_empty: "请输入昵称",
  nickname_length: "昵称须为 2–12 个字符",
  nickname_characters: "昵称仅限汉字、英文字母、数字和下划线",
  nickname_content: "昵称须含汉字、字母或数字",
  nickname_taken: "昵称已被使用，请换一个",
  invalid_registration: "请允许本站使用 Cookie 后重试",
};

function reply(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status).end(JSON.stringify(body));
}

function fail(res: ServerResponse, status: number, code: string, message: string) {
  reply(res, status, { code, message });
}

function credentials(req: IncomingMessage) {
  const cookies = (req.headers.cookie ?? "").split(";").map(row => row.trim());
  const read = (name: string) => cookies.find(row => row.startsWith(name + "="))?.slice(name.length + 1);
  const [token, proof] = (read("kart_registration") ?? "").split(".");
  return { token: read("kart_account") ?? token, registration: { token, proof } };
}

function binding(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

async function parse(req: IncomingMessage): Promise<Record<string, unknown> | null> {
  const length = Number(req.headers["content-length"]);
  if (!(length > 0 && length <= 1024)) return null;
  let text = "";
  req.setEncoding("utf8");
  for await (const chunk of req) text += chunk;
  try {
    const data = JSON.parse(text);
    return data && typeof data === "object" && !Array.isArray(data) ? data : null;
  } catch {
    return null;
  }
}

export function createDuelServer(site: string, origin: string, rooms: Rooms, clock = () => performance.now()) {
  const { accounts, catalog, limit } = rooms.config;
  const build = catalog.build;
  const tickets = new Map<string, Admission & { until: number; binding: string }>();
  const attempts = new Map<string, { count: number; until: number }>();
  const serve = sirv(site, { etag: true, maxAge: 0 });
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 1024, perMessageDeflate: false });
  const flags = "; Path=/; HttpOnly; SameSite=Lax" + (origin.startsWith("https:") ? "; Secure" : "");
  const catalogBody = JSON.stringify(catalog);

  function allowed(req: IncomingMessage) {
    if (req.headers.origin !== origin) return false;
    const address = req.socket.remoteAddress ?? "";
    const now = clock();
    const budget = attempts.get(address) ?? { count: 0, until: now + 10_000 };
    if (now >= budget.until) {
      budget.count = 0;
      budget.until = now + 10_000;
    }
    attempts.set(address, budget);
    // The reverse proxy can share one peer address across all forty seats.
    return ++budget.count <= 256;
  }

  function preregister(res: ServerResponse, registration: Registration) {
    res.setHeader("Set-Cookie", `kart_registration=${registration.token}.${registration.proof}; Max-Age=34560000${flags}`);
  }

  async function api(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url!, origin);
    const path = url.pathname;
    const get = req.method === "GET";
    if (get && path === "/api/health") {
      return reply(res, 200, { accepting: rooms.accepting, rooms: rooms.count, running: rooms.running, build });
    }
    if (get && path === "/api/catalog") {
      res.end(catalogBody);
      return;
    }
    let body: Record<string, unknown> | null = null;
    if (!get) {
      if (req.method !== "POST" || !allowed(req)) return fail(res, 403, "forbidden", "请求已拒绝");
      if (req.headers["content-type"]?.split(";")[0].trim().toLowerCase() !== "application/json") {
        return fail(res, 415, "content_type", "请求格式错误");
      }
      if (Number(req.headers["content-length"]) > 1024) return fail(res, 413, "body_limit", "请求过大");
      body = await parse(req);
      if (!body) return fail(res, 400, "invalid_request", "请求格式错误");
    }
    const { token, registration } = credentials(req);
    let account = accounts.authenticate(token);
    if (path === "/api/account") {
      // A stale account cookie can coexist with a freshly issued registration cookie.
      const session = account ? token : registration.token;
      if (!account && session !== token) account = accounts.authenticate(session);
      if (!account && get) {
        if (!accounts.validRegistration(registration)) preregister(res, accounts.issueRegistration());
        return reply(res, 200, { registered: false });
      }
      if (!account) account = accounts.createAccount(body?.nickname, Date.now(), registration).account;
      res.setHeader("Set-Cookie", [
        `kart_account=${session}; Max-Age=34560000${flags}`, "kart_registration=; Max-Age=0" + flags,
      ]);
      return reply(res, 200, { registered: true, account: accounts.getProfile(account.id) });
    }
    if (!account) return fail(res, 401, "unauthorized", "请先设置昵称");
    if (get && path === "/api/account/history") {
      const limit = Number(url.searchParams.get("limit") ?? 20);
      const raw = url.searchParams.get("cursor");
      const parts = raw?.match(/^(\d+):([\w.-]{1,128})$/);
      if (raw && !parts) throw new AccountError("invalid_history");
      const cursor = parts ? { startedAt: Number(parts[1]), raceId: parts[2] } : undefined;
      const items = accounts.getHistory(account.id, { limit, cursor });
      const last = items.at(-1);
      const hasMore = last && items.length === Math.min(limit, 50) &&
        accounts.getHistory(account.id, { limit: 1, cursor: last }).length > 0;
      return reply(res, 200, { items, nextCursor: hasMore ? last.startedAt + ":" + last.raceId : null });
    }
    if (get && path.startsWith("/api/account/battle/")) {
      const result = accounts.getBattle(account.id, path.slice("/api/account/battle/".length));
      if (!result) return fail(res, 404, "battle_missing", "找不到该场比赛");
      return reply(res, 200, { battle: result });
    }
    if (body && path === "/api/ticket") {
      const { code = "", resume = "" } = body;
      if (body.build !== build) return fail(res, 409, "version", "版本已更新，请刷新页面");
      if (typeof code !== "string" || (code && !ROOM_CODE.test(code)) ||
          typeof resume !== "string" || (resume && (!code || !/^[\w-]{43}$/.test(resume))) ||
          Object.keys(body).some(key => !["code", "resume", "build"].includes(key))) {
        return fail(res, 400, "invalid_ticket", "房号无效");
      }
      if (tickets.size >= 128) return fail(res, 429, "busy", "请稍后重试");
      const ticket = randomBytes(24).toString("base64url");
      tickets.set(ticket, { code, resume, accountId: account.id, nickname: account.nickname,
        binding: binding(token), until: clock() + 10_000 });
      return reply(res, 200, { ticket });
    }
    fail(res, 404, "not_found", "请求不存在");
  }

  const server = createServer({ requestTimeout: 10_000 }, (req, res) => {
    res.setHeader("Referrer-Policy", "no-referrer");
    if (!req.url?.startsWith("/api/")) {
      if (req.method === "GET" || req.method === "HEAD") serve(req, res);
      else res.writeHead(405).end();
      return;
    }
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    void api(req, res).catch(error => {
      if (error instanceof AccountError) {
        const { code } = error;
        if (code === "invalid_registration") preregister(res, accounts.issueRegistration());
        const message = nicknameMessages[code as keyof typeof nicknameMessages] ?? "请求格式错误";
        return fail(res, code === "nickname_taken" ? 409 : 400, code, message);
      }
      fail(res, 503, "unavailable", "暂时无法验证身份，请重试");
    });
  });

  server.on("upgrade", (req, socket, head) => {
    if (req.url !== "/race" || !allowed(req) || sockets.clients.size >= limit * 8 + 12) {
      socket.destroy();
      return;
    }
    const identity = binding(credentials(req).token);
    sockets.handleUpgrade(req, socket, head, connection => {
      let session: Session | undefined;
      let windowEnd = clock() + 1000;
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
        session?.disconnect(clock());
      });
      connection.on("message", (raw, binary) => {
        if (connection.readyState !== WebSocket.OPEN) return;
        const now = clock();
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
        if (!admission || admission.until <= now || admission.binding !== identity || message.type !== "hello") {
          return close();
        }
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

  const tick = setInterval(() => rooms.tick(clock()), 10);
  const cleanup = setInterval(() => {
    const now = clock();
    for (const [ticket, entry] of tickets) if (entry.until <= now) tickets.delete(ticket);
    for (const [address, entry] of attempts) if (entry.until <= now) attempts.delete(address);
  }, 5000);
  server.on("close", () => {
    clearInterval(tick);
    clearInterval(cleanup);
    sockets.close();
  });
  return server;
}
