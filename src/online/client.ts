import { actionIcon } from "../ui/action-art";
import { returnToEntry } from "../ui/entry";
import { InputController } from "../game/input";
import { OrientationGate } from "../ui/orientation-gate";
import { RaceView } from "./race-view";
import { RoomUI, type RoomInfo } from "./room-ui";
import { RoomChat } from "./chat-ui";
import { createPredictor, type SimulationOptions } from "./simulation";
import { Clock, maskFor, Timeline, type RenderFrame } from "./timeline";
import {
  CHAT_HISTORY, RECONNECT_MS, ROOM_CODE, unpackSeatSnapshot, validChat,
  type ChatRequest, type SeatSnapshot, type ResponseMessage,
} from "./protocol";
import { request, readAccount, ServiceError, type Account } from "./account";
import type { Catalog } from "./picker";
import { build, Resources, versionError } from "./resources";

const key = (code: string) => `kart.duel.${code}`;

export function startDuel(canvas: HTMLCanvasElement, menu: HTMLElement, ui: HTMLElement, account: Account) {
  const resources = new Resources();
  let names = new Map<number, string>();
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
  const chat = new RoomChat(text => {
    if (!info || info.settling || (info.phase !== "waiting" && info.phase !== "results") ||
        socket?.readyState !== WebSocket.OPEN) return false;
    send({ type: "chat", code: info.code, text } satisfies ChatRequest);
    return true;
  });
  const room = new RoomUI(menu, {
    create: () => void connect(""),
    join: code => void join(code),
    start: () => command("start"),
    selectKart: kartId => command("selectKart", { kartId }),
    selectTrack: trackId => command("selectTrack", { trackId }),
    retry: () => { if (info) prepare(info); },
    ready: ready => command("ready", { ready }),
    rematch: () => send({ type: "rematch", raceId: info?.raceId }),
    leave: () => leave(),
    practice: () => {
      leave();
      returnToEntry();
    },
  }, account);
  const dialog = document.createElement("dialog");
  dialog.className = "duel-menu";
  dialog.innerHTML = `<h2>比赛计时继续</h2>
    <button autofocus data-resume>继续比赛</button>
    <button data-recover>复位车辆</button>
    <button data-exit>${actionIcon("leave")}退出房间</button>`;
  ui.append(dialog);
  dialog.querySelector("[data-resume]")!.addEventListener("click", toggleMenu);
  dialog.querySelector("[data-recover]")!.addEventListener("click", () => {
    toggleMenu();
    resetCar();
  });
  dialog.querySelector("[data-exit]")!.addEventListener("click", () => {
    if (info?.phase === "racing" && !timeline?.watching && !confirm("退出后本局记为未完赛")) return;
    leave();
  });
  dialog.addEventListener("close", syncInput);
  let generation = 0;
  let seat = 0;
  let held = 0;
  let portrait = false;
  let socket: WebSocket | undefined;
  let token = "";
  let info: RoomInfo | undefined;
  let timeline: Timeline | undefined;
  let latest: RenderFrame | undefined;
  let options: SimulationOptions | undefined;
  let loading = Promise.resolve();
  let preparation = 0;
  let failure = "";
  let activeCode = "";
  let duplicateRetries = 0;
  let profileRequest = 0;
  let catalogRequest: Promise<Catalog> | undefined;
  let pendingFrame: SeatSnapshot | undefined;
  let gridFrame: "waiting" | "rendered" | undefined;
  let retryUntil = 0;
  let nextPing = 0;
  let lastMessage = 0;

  function send(payload: object) {
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(payload));
  }

  function command(type: string, args: object = {}) {
    if (info) send({ type, revision: info.revision, specId: info.specId, ...args });
  }

  function sendInput(mask: number, at = performance.now()) {
    const edge = timeline?.edge(mask, at);
    if (edge) send({ type: "input", raceId: timeline!.raceId, ...edge });
  }

  function syncInput() {
    const blocked = !timeline?.snapshot || portrait || document.hidden || dialog.open;
    if (blocked && gridFrame === "rendered") gridFrame = "waiting";
    input.setBlocked(blocked);
  }

  function resetCar() {
    if (!timeline?.snapshot || timeline.watching || document.hidden || dialog.open || portrait) return;
    sendInput(held | 64);
    sendInput(held);
  }

  function toggleMenu() {
    if (!timeline) return;
    if (dialog.open) dialog.close();
    else {
      dialog.querySelector<HTMLButtonElement>("[data-recover]")!.hidden = timeline.watching;
      dialog.showModal();
    }
    syncInput();
  }

  function stop() {
    timeline = undefined;
    latest = undefined;
    pendingFrame = undefined;
    gridFrame = undefined;
    if (dialog.open) dialog.close();
    syncInput();
    view.stop();
  }

  function failStart() {
    if (info?.phase !== "grid" && info?.phase !== "countdown") return false;
    command("gridFailed", { raceId: info.raceId, build: build.buildId });
    stop();
    room.busy("比赛加载失败", true);
    return true;
  }

  function catalog() {
    catalogRequest ??= request<Catalog>("/api/catalog").then(data => {
      if (data.build !== build.buildId) throw new ServiceError(versionError);
      room.catalog = data;
      return data;
    }).catch(error => {
      catalogRequest = undefined;
      throw error;
    });
    return catalogRequest;
  }

  async function refreshProfile() {
    const current = ++profileRequest;
    try {
      const updated = await readAccount();
      if (!updated || current !== profileRequest || updated.nickname !== account.nickname) return;
      Object.assign(account, updated);
      const balance = menu.querySelector(".duel-profile strong");
      if (balance) balance.textContent = "Lv." + account.level + "　经验 " + account.experience;
      const reward = menu.querySelector(".duel-reward");
      if (reward && info?.phase === "results") reward.textContent += "　累计 " + account.experience;
    } catch { /* Keep the last confirmed balance until the next profile request. */ }
  }

  function outlineQuery(query = "") {
    const outline = new URLSearchParams(location.search).get("gf3044ModelOutline");
    if (outline === null) return query;
    return query + (query ? "&" : "?") + new URLSearchParams({ gf3044ModelOutline: outline });
  }

  function leave(error = "", code = "") {
    generation++;
    preparation++;
    stop();
    send({ type: "leave" });
    socket?.close();
    socket = undefined;
    if (activeCode || token) {
      try { sessionStorage.removeItem(key(activeCode || code)); } catch {}
      void refreshProfile();
    }
    activeCode = "";
    chat.reset();
    info = undefined;
    options = undefined;
    names.clear();
    token = "";
    retryUntil = duplicateRetries = 0;
    history.replaceState(null, "", outlineQuery("?duel"));
    room.lobby(code, error);
  }

  function prepare(state: RoomInfo) {
    const current = ++preparation;
    options = undefined;
    failure = "";
    display(state);
    // RaceWorld mutates one scene while loading. Serialize scene changes and
    // skip superseded revisions before touching the renderer or acknowledging.
    loading = loading.then(async () => {
      if (current !== preparation) return;
      await catalog();
      if (current !== preparation) return;
      if (info?.phase === "waiting") display(info);
      const loaded = await resources.load(state);
      if (current !== preparation) return;
      await view.load(loaded.spec);
      if (current !== preparation || !info) return;
      options = loaded;
      display(info);
      command("loaded", { build: build.buildId });
    }).catch(error => {
      if (current !== preparation || !info) return;
      if (failStart()) return;
      failure = error instanceof ServiceError ? error.message : "对战资源加载失败";
      options = undefined;
      command("loadFailed", { build: build.buildId });
      display(info);
    });
  }

  function display(state: RoomInfo) {
    if (state.phase === "waiting") {
      chat.render(menu, () => room.room(state, seat, failure));
      return;
    }
    if (!options || failure) {
      room.busy(failure || "加载中", true, !!failure);
      return;
    }
    if (timeline?.raceId === state.raceId) {
      if (timeline.startsAt === Infinity && state.phase !== "grid") {
        timeline.startsAt = state.startsAt;
        if (held) sendInput(held);
      }
      return;
    }
    const spec = { ...options.spec, raceId: state.raceId };
    const predictor = createPredictor({ ...options, spec }, seat, "client");
    const startsAt = state.phase === "grid" ? Infinity : state.startsAt;
    timeline = new Timeline(predictor, seat, state.raceId, startsAt, clock);
    room.hide();
    view.start(seat, spec);
    if (state.phase === "grid") {
      const current = timeline;
      void view.prepareGrid().then(() => {
        if (current === timeline && info?.phase === "grid") gridFrame = "waiting";
      }).catch(() => {
        if (current === timeline) failStart();
      });
    }
    if (pendingFrame) timeline.accept(pendingFrame);
    pendingFrame = undefined;
    syncInput();
  }

  function show(state: RoomInfo) {
    if (state.code !== activeCode || (info && state.revision < info.revision)) return;
    const changed = !info || state.revision !== info.revision;
    if (!changed && info && (info.specId !== state.specId || (info.raceId && info.raceId !== state.raceId) ||
        (info.phase === "results" && state.phase !== "results") ||
        (info.phase === "racing" && state.phase === "countdown") ||
        (state.phase === "grid" && info.phase !== "waiting" && info.phase !== "grid"))) return;
    const enteringRoom = !info && state.phase === "waiting";
    if (!enteringRoom && state.phase !== info?.phase) chat.collapse();
    if (changed || state.phase === "results" || state.settling) stop();
    // A leaver disappears from players, but remains a starter until settlement.
    names = new Map(state.phase !== "waiting" && info?.raceId === state.raceId ? names : undefined);
    const participants = state.phase === "waiting" ? state.players : [...state.players, ...(state.roster ?? [])];
    for (const { seat, nickname } of participants) {
      if (nickname?.trim() && state.entries.some(entry => entry.seat === seat)) names.set(seat, nickname);
    }
    info = state;
    clock.seed(state.now);
    if (state.phase === "results" || state.settling) {
      preparation++;
      if (state.settling) room.results(state, seat);
      else chat.render(menu, () => room.results(state, seat));
      if (!state.settling) void refreshProfile();
    } else if (changed) prepare(state);
    else display(state);
  }

  function receive(event: MessageEvent, current: number, code: string) {
    if (current !== generation) return;
    lastMessage = performance.now();
    if (event.data instanceof ArrayBuffer) {
      if (!info?.raceId || info.phase === "results" || info.settling) return;
      const snapshot = unpackSeatSnapshot(event.data);
      if (snapshot.raceId !== info.raceId || snapshot.local.seat !== seat) return;
      if (!timeline) {
        if (!pendingFrame || pendingFrame.step < snapshot.step) pendingFrame = snapshot;
        return;
      }
      timeline.accept(snapshot);
      if (timeline.watching) dialog.querySelector<HTMLButtonElement>("[data-recover]")!.hidden = true;
      syncInput();
      return;
    }
    const message: Exclude<ResponseMessage, { type: "room" }> | RoomInfo = JSON.parse(event.data);
    switch (message.type) {
      case "welcome":
        seat = message.seat;
        token = message.token;
        activeCode = message.code;
        retryUntil = duplicateRetries = 0;
        try { sessionStorage.setItem(key(activeCode), token); } catch {}
        history.replaceState(null, "", outlineQuery("?duel=" + activeCode));
        send({ type: "ping", sent: performance.now() });
        nextPing = performance.now() + 1500;
        break;
      case "room": show(message); break;
      case "chat":
        if (info && validChat(message, activeCode)) chat.receive(message, seat);
        break;
      case "chat:history":
        if (info && message.code === activeCode && Array.isArray(message.messages) &&
            message.messages.length <= CHAT_HISTORY && message.messages.every((row, i, rows) =>
              validChat(row, activeCode) && (!i || row.id > rows[i - 1].id))) {
          chat.history(message.messages);
        }
        break;
      case "pong": clock.pong(message.sent, message.now); break;
      case "error":
        if (message.scope === "chat") return chat.error(message.message);
        if (token && message.message === "你已在此房间，请返回原标签页" && duplicateRetries++ < 2) {
          socket?.close();
        } else if (!info || message.message === "房间已到期") leave(message.message, code);
        else room.message(message.message);
    }
  }

  function reconnect(code: string, current: number) {
    if (current !== generation) return;
    const attempt = ++generation;
    preparation++;
    stop();
    info = undefined;
    options = undefined;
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

  function join(code: string) {
    let saved = "";
    try { saved = sessionStorage.getItem(key(code)) ?? ""; } catch {}
    return connect(code, saved);
  }

  async function connect(code: string, resume = "") {
    if (code && !ROOM_CODE.test(code)) return room.lobby(code, "房号无效");
    const current = ++generation;
    token = resume;
    room.busy(resume ? "正在重连" : code ? "正在加入房间" : "正在创建房间");
    try {
      const { ticket } = await request<{ ticket: string }>("/api/ticket", { code, resume, build: build.buildId });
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
        catch { if (!failStart()) leave("对战状态异常，请重新进入", code); }
      };
      connection.onclose = () => reconnect(info?.code ?? code, current);
    } catch (error) {
      if (generation !== current) return;
      if (error instanceof ServiceError) leave(error.message, code);
      else reconnect(code, current);
    }
  }

  function draw(at: number) {
    requestAnimationFrame(draw);
    if (!timeline || portrait || document.hidden) return;
    try {
      input.discardTransitions();
      latest = timeline.sample(at);
      if (!latest) return;
      view.render(latest, at, names);
      if (gridFrame && info?.phase === "grid") {
        if (dialog.open || !view.gridVisible()) gridFrame = "waiting";
        else if (gridFrame === "waiting") gridFrame = "rendered";
        else {
          gridFrame = undefined;
          command("gridReady", { raceId: info.raceId, build: build.buildId });
        }
      }
    } catch {
      if (!failStart()) leave("联机驾驶内核异常，请重新进入");
    }
  }

  // The shared controller consumes arrows and Space even while blocked.
  menu.addEventListener("keydown", event => event.stopPropagation());
  dialog.addEventListener("keydown", event => event.stopPropagation());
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
  void catalog().catch(() => {}); // Admission retries a failed preload.
  const code = new URLSearchParams(location.search).get("duel")?.trim().toUpperCase() ?? "";
  if (code) void join(code);
  else room.lobby();
  if (new URLSearchParams(location.search).has("observe")) {
    Object.assign(window, { duelTest: {
      read: () => ({ seat, info, latest, rtt: clock.rtt }), route: () => view.world.route,
    } });
  }
  requestAnimationFrame(draw);
}
