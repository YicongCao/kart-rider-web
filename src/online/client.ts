import { InputController } from "../game/input";
import { OrientationGate } from "../ui/orientation-gate";
import { RaceView } from "./race-view";
import { RoomUI } from "./room-ui";
import { decodeScene, DuelSimulation } from "./simulation";
import { Clock, maskFor, Timeline, type RenderFrame } from "./timeline";
import {
  buildId, RECONNECT_MS, ROOM_CODE, unpackSnapshot, type Build, type ResponseMessage, type RoomState,
} from "./protocol";

const manifest: Build = JSON.parse(import.meta.env.VITE_DUEL_BUILD);
const build = buildId(manifest);
const key = (code: string) => `kart.duel.${code}`;

async function asset(url: string, hash: string) {
  const response = await fetch(url);
  if (!response.ok) throw Error("对战资源加载失败");
  const buffer = await response.arrayBuffer();
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", buffer));
  if (Array.from(digest, value => value.toString(16).padStart(2, "0")).join("") !== hash) {
    throw Error("对战资源版本不符");
  }
  return buffer;
}

async function loadCars() {
  const [wasm, bytes] = await Promise.all([
    asset("./duel.wasm", manifest.wasm), asset("./duel.bin", manifest.scene),
  ]);
  const compiled = await WebAssembly.compile(wasm);
  const scene = decodeScene(new Uint8Array(bytes));
  return [0, 1].map(seat => new DuelSimulation(compiled, scene, seat));
}

export function startDuel(canvas: HTMLCanvasElement, menu: HTMLElement, ui: HTMLElement) {
  const clock = new Clock();
  const view = new RaceView(canvas, ui, toggleMenu, resetCar);
  const input = new InputController((action, event) => {
    if (!timeline) return;
    if (action === "pause") {
      event.preventDefault();
      toggleMenu();
    }
    if (action === "reset") resetCar();
    if (action === "map") return view.hud.toggleMap();
    if (action === "mute") view.hud.setMuted(view.audio.toggleMute());
  }, (keys, at) => {
    const mask = maskFor(keys);
    if (held !== mask) {
      held = mask;
      sendInput(mask, at);
    }
  });
  const room = new RoomUI(menu, {
    create: () => void connect(""),
    join: code => void connect(code),
    ready: ready => send({ type: "ready", ready }),
    rematch: () => send({ type: "rematch", raceId: info?.raceId }),
    leave: () => leave(),
    practice: () => {
      leave();
      location.assign(location.pathname);
    },
  });
  const dialog = document.createElement("dialog");
  dialog.className = "duel-menu";
  dialog.innerHTML = `<h2>比赛计时继续</h2>
    <button autofocus data-resume>继续比赛</button>
    <button data-recover>复位车辆</button>
    <button data-exit>退出房间</button>`;
  ui.append(dialog);
  dialog.querySelector("[data-resume]")!.addEventListener("click", toggleMenu);
  dialog.querySelector("[data-recover]")!.addEventListener("click", () => {
    toggleMenu();
    resetCar();
  });
  dialog.querySelector("[data-exit]")!.addEventListener("click", () => leave());
  dialog.addEventListener("close", syncInput);
  let generation = 0;
  let seat = 0;
  let held = 0;
  let portrait = false;
  let socket: WebSocket | undefined;
  let token = "";
  let info: RoomState | undefined;
  let timeline: Timeline | undefined;
  let latest: RenderFrame | undefined;
  let cars: DuelSimulation[] | undefined;
  let loading: Promise<DuelSimulation[]> | undefined;
  let retryUntil = 0;
  let nextPing = 0;
  let lastMessage = 0;

  function send(payload: object) {
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(payload));
  }

  function sendInput(mask: number, at = performance.now()) {
    const edge = timeline?.edge(mask, at);
    if (edge) send({ type: "input", raceId: timeline!.raceId, ...edge });
  }

  function syncInput() {
    input.setBlocked(!timeline?.snapshot || portrait || document.hidden || dialog.open);
  }

  function resetCar() {
    if (!timeline?.snapshot || document.hidden || dialog.open || portrait) return;
    sendInput(held | 64);
    sendInput(held);
  }

  function toggleMenu() {
    if (!timeline) return;
    if (dialog.open) dialog.close();
    else dialog.showModal();
    syncInput();
  }

  function stop() {
    timeline = undefined;
    latest = undefined;
    if (dialog.open) dialog.close();
    syncInput();
    view.stop();
  }

  function leave(error = "", code = "") {
    generation++;
    stop();
    send({ type: "leave" });
    socket?.close();
    socket = undefined;
    if (info) {
      try { sessionStorage.removeItem(key(info.code)); } catch {}
    }
    info = undefined;
    token = "";
    retryUntil = 0;
    history.replaceState(null, "", "?duel");
    room.lobby(code, error);
  }

  function show(state: RoomState) {
    info = state;
    clock.seed(state.now);
    if (state.phase === "racing") {
      if (!cars || !state.players.some(player => player.seat === seat && player.loaded) ||
          timeline?.raceId === state.raceId) return;
      room.hide();
      timeline = new Timeline(cars, seat, state.raceId, state.startsAt, clock);
      view.start(seat);
      syncInput();
    } else {
      if (timeline) stop();
      if (state.phase === "results") room.results(state, seat);
      else room.room(state, seat, `${location.origin}${location.pathname}?duel=${state.code}`);
    }
  }

  async function welcome(message: Extract<ResponseMessage, { type: "welcome" }>, current: number) {
    seat = message.seat;
    token = message.token;
    retryUntil = 0;
    try { sessionStorage.setItem(key(message.code), token); } catch {}
    history.replaceState(null, "", `?duel=${message.code}`);
    nextPing = 0;
    send({ type: "ping", sent: performance.now() });
    try {
      loading ??= Promise.all([loadCars(), view.load()]).then(([loaded]) => loaded);
      const ready = await loading;
      if (current !== generation) return;
      cars = ready;
      send({ type: "loaded", build });
    } catch {
      loading = undefined;
      if (current === generation) leave("对战资源加载失败，请刷新后重试", message.code);
    }
  }

  function receive(event: MessageEvent, current: number, code: string) {
    if (current !== generation) return;
    lastMessage = performance.now();
    if (event.data instanceof ArrayBuffer) {
      if (!timeline) return;
      const { snapshot, states } = unpackSnapshot(event.data);
      timeline.accept(snapshot, states);
      syncInput();
      return;
    }
    const message: ResponseMessage = JSON.parse(event.data);
    switch (message.type) {
      case "welcome": void welcome(message, current); break;
      case "room": show(message); break;
      case "pong": clock.pong(message.sent, message.now); break;
      case "error":
        if (message.message === "该车位仍在线" && token) return;
        leave(message.message, code);
    }
  }

  function reconnect(code: string, current: number) {
    if (current !== generation) return;
    const attempt = ++generation;
    stop();
    socket = undefined;
    const now = performance.now();
    if (!retryUntil) retryUntil = now + RECONNECT_MS;
    if (!token || now >= retryUntil) {
      leave(token ? "重连超时，请重新加入" : "无法连接对战服务", code);
      return;
    }
    room.busy("正在重连");
    setTimeout(() => {
      if (attempt === generation) void connect(code, token);
    }, 800);
  }

  async function connect(code: string, resume = "") {
    if (code && !ROOM_CODE.test(code)) return room.lobby(code, "房号无效");
    const current = ++generation;
    token = resume;
    room.busy(resume ? "正在重连" : code ? "正在加入房间" : "正在创建房间");
    try {
      const response = await fetch("/api/ticket", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code, resume, build }), signal: AbortSignal.timeout(5000),
      });
      if (generation !== current) return;
      if (response.status === 409) return leave("版本已更新，请刷新页面", code);
      if (!response.ok) throw Error("无法获取入场凭据");
      const { ticket } = await response.json();
      if (generation !== current) return;
      const url = new URL("/race", location.href);
      url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
      const connection = new WebSocket(url);
      socket = connection;
      connection.binaryType = "arraybuffer";
      lastMessage = performance.now();
      connection.onopen = () => connection.send(JSON.stringify({ type: "hello", ticket }));
      connection.onmessage = event => {
        try { receive(event, current, code); }
        catch { leave("对战状态异常，请重新进入", code); }
      };
      connection.onclose = () => reconnect(info?.code ?? code, current);
    } catch {
      reconnect(code, current);
    }
  }

  function draw(at: number) {
    requestAnimationFrame(draw);
    if (!timeline || portrait || document.hidden) return;
    try {
      input.discardTransitions();
      latest = timeline.sample(at);
      if (latest) view.render(latest, at, !!info?.players.find(player => player.seat !== seat)?.connected);
    } catch {
      leave("联机驾驶内核异常，请重新进入");
    }
  }

  input.bindTouch(view.hud.touchRoot!);
  input.setBlocked(true);
  new OrientationGate({
    onSuspend: () => { portrait = true; syncInput(); },
    onResume: () => { portrait = false; syncInput(); },
  });
  document.addEventListener("visibilitychange", syncInput);
  window.addEventListener("pagehide", () => {
    input.releaseAll();
    socket?.close();
  });
  for (const gesture of ["pointerdown", "pointerup", "keydown"]) {
    window.addEventListener(gesture, () => view.audio.resumeRaceAudio(), true);
  }
  setInterval(() => {
    if (!socket) return;
    const now = performance.now();
    if (now - lastMessage > 9000) {
      socket.close();
      return;
    }
    if (now >= nextPing) {
      send({ type: "ping", sent: now });
      nextPing = now + 1500;
    }
    if (timeline && held) sendInput(held);
  }, 150);
  const code = new URLSearchParams(location.search).get("duel")?.toUpperCase() ?? "";
  if (code) {
    let saved = "";
    try { saved = sessionStorage.getItem(key(code)) ?? ""; } catch {}
    void connect(code, saved);
  } else room.lobby();
  if (new URLSearchParams(location.search).has("observe")) {
    Object.assign(window, { duelTest: {
      read: () => ({ seat, info, latest, rtt: clock.rtt }), route: () => view.world.route,
    } });
  }
  requestAnimationFrame(draw);
}
