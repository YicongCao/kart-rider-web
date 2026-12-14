import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:net";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { WebSocket } from "ws";

const output = resolve(process.env.DUEL_OUTPUT || `test-results/bench-${Date.now()}`);
const duration = 12_000;

async function measure(count) {
  const data = resolve(output, String(count));
  mkdirSync(data, { recursive: true });
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const port = probe.address().port;
  assert.ok(port > 0 && port !== 5173);
  await new Promise(done => probe.close(done));
  const origin = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, ["--input-type=commonjs", "-e", `
    require("./dist-online/server.cjs");
    process.on("message", () => process.send({ cpu: process.cpuUsage(), rss: process.memoryUsage().rss }));
  `], {
    env: { ...process.env, PORT: String(port), HOST: "127.0.0.1", ROOM_LIMIT: "4", PUBLIC_ORIGIN: origin, RACE_DATA: data },
    stdio: ["ignore", "inherit", "inherit", "ipc"],
  });
  const clients = [];
  const latency = [];
  let bytes = 0;
  let packets = 0;
  let sender;
  const sample = async () => {
    server.send("sample");
    const [sample] = await once(server, "message");
    return sample;
  };
  try {
    const deadline = performance.now() + 12_000;
    let health;
    while (!health && performance.now() < deadline) {
      health = await fetch(`${origin}/api/health`).then(response => response.json()).catch(() => null);
      if (!health) await delay(100);
    }
    assert.ok(health);
    const baseline = await sample();
    async function join(code) {
      const response = await fetch(`${origin}/api/ticket`, {
        method: "POST", headers: { Origin: origin, "Content-Type": "application/json" },
        body: JSON.stringify({ build: health.build, code }),
      });
      const { ticket } = await response.json();
      const socket = new WebSocket(`ws://127.0.0.1:${port}/race`, { origin });
      const send = data => socket.send(JSON.stringify(data));
      const player = { socket, send, seq: 0, step: 0, raceId: "" };
      clients.push(player);
      await once(socket, "open");
      return new Promise((done, fail) => {
        socket.on("error", fail);
        socket.on("message", (raw, binary) => {
          if (binary) {
            const info = JSON.parse(raw.subarray(2, 2 + raw.readUInt16LE(0)));
            player.step = info.step;
            if (info.step) {
              packets++;
              bytes += raw.byteLength;
            }
            return;
          }
          const message = JSON.parse(raw);
          if (message.type === "error") fail(Error(message.message));
          if (message.type === "pong") latency.push(performance.now() - message.sent);
          if (message.type === "welcome") {
            send({ type: "loaded", build: health.build });
            done(message.code);
          }
          if (message.type === "room") player.raceId = message.raceId;
        });
        send({ type: "hello", ticket });
      });
    }
    for (let seat = 0; seat < count; seat += 2) await join(await join(""));
    for (const player of clients) player.send({ type: "ready", ready: true });
    await delay(3300);
    const start = await sample();
    sender = setInterval(() => {
      for (const player of clients) {
        player.send({ type: "input", seq: ++player.seq, raceId: player.raceId,
          step: player.step + 25, mask: player.seq % 25 < 8 ? 21 : 1 });
        if (player.seq % 5 === 0) player.send({ type: "ping", sent: performance.now() });
      }
    }, 50);
    await delay(duration);
    clearInterval(sender);
    const end = await sample();
    for (const player of clients) {
      assert.ok(player.step >= duration / 2 - 100);
      player.send({ type: "leave" });
    }
    await delay(300);
    const races = readdirSync(data).map(file => JSON.parse(readFileSync(resolve(data, file))));
    assert.equal(races.length, count / 2);
    assert.ok(races.every(race => !race.invalid));
    latency.sort((left, right) => left - right);
    const cpu = end.cpu.user + end.cpu.system - start.cpu.user - start.cpu.system;
    console.log(JSON.stringify({
      players: count, rooms: races.length, duration, node: process.version, platform: process.platform,
      cpuMs: cpu / 1000, cpuPercentOfOneCore: cpu / (10 * duration),
      rssBytes: end.rss, rssBeforeJoin: baseline.rss, p95RttMs: latency[Math.floor(latency.length * 0.95)],
      maxBacklogSteps: Math.max(...races.map(race => race.maxBacklog)), bytesPerSnapshot: bytes / packets,
      bytesPerSecondPerRoom: bytes * 1000 / races.reduce((sum, race) => sum + race.steps * 2, 0),
      packets,
    }));
  } finally {
    clearInterval(sender);
    for (const { socket } of clients) socket.terminate();
    server.kill();
  }
}

for (const count of [2, 4, 8]) await measure(count);
