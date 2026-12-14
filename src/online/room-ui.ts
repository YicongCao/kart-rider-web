import "./room-ui.css";
import { formatTime } from "../util/format";

export interface RoomInfo {
  code: string;
  host: number;
  version: string;
  players: { seat: number; connected: boolean; loaded: boolean; ready: boolean }[];
  results: { seat: number; rank: number | null; timeMs: number | null; bestMs: number | null; gapMs: number | null }[];
  invalid: boolean;
}

interface RoomActions {
  create(): void;
  join(code: string): void;
  leave(): void;
  ready(ready: boolean): void;
  rematch(): void;
  practice(): void;
}

const drivers = ["皮蛋", "宝宝"];

function element<Tag extends keyof HTMLElementTagNameMap>(tag: Tag, className: string, text?: string) {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(action: keyof RoomActions | "copy", label: string, click?: () => void) {
  const control = element("button", "duel-button", label);
  control.type = action === "join" ? "submit" : "button";
  control.dataset.duelAction = action;
  if (click) control.onclick = click;
  return control;
}

function course() {
  const panel = element("section", "duel-course");
  const rules = element("div", "duel-rules");
  rules.append(element("strong", "", "棉花糖 SR"), element("span", "", "标准速度"), element("span", "", "3 圈"));
  panel.append(element("h2", "", "城镇运河"), element("div", "duel-map"), rules);
  return panel;
}

function driver(seat: number, self: number) {
  const name = element("strong", "duel-driver", drivers[seat]);
  if (seat === self) name.append(element("span", "duel-me", "我"));
  return name;
}

function place(info: RoomInfo, seat: number, self: number) {
  const player = info.players.find((entry) => entry.seat === seat);
  const row = element("div", "duel-place");
  row.dataset.seat = String(seat);
  row.append(element("span", "duel-number", `0${seat + 1}`));
  if (!player) {
    row.dataset.state = "empty";
    row.append(element("span", "duel-empty", "等待加入"));
    return row;
  }
  const identity = element("div", "duel-identity");
  identity.append(driver(seat, self));
  if (seat === info.host) identity.append(element("span", "duel-host", "房主"));
  const state = !player.connected ? "offline" : !player.loaded ? "loading" : player.ready ? "ready" : "idle";
  row.dataset.state = state;
  const status = { offline: "已断线", loading: "加载中", ready: "已准备", idle: "未准备" };
  row.append(identity, element("span", "duel-status", status[state]));
  return row;
}

function scoreboard(info: RoomInfo, self: number) {
  const table = element("table", "duel-scores");
  const labels = table.createTHead().insertRow();
  for (const title of ["名次", "车手", "成绩", "差距", "最佳圈"]) {
    labels.append(element("th", "", title));
  }
  const body = table.createTBody();
  const sorted = [...info.results].sort((left, right) => (left.rank ?? Infinity) - (right.rank ?? Infinity));
  for (const { seat, rank, timeMs, bestMs, gapMs } of sorted) {
    const row = body.insertRow();
    row.dataset.seat = String(seat);
    const tied = rank !== null && sorted.some((other) => other.seat !== seat && other.rank === rank);
    const position = row.insertCell();
    if (rank !== null) {
      const badge = element("span", "duel-rank", `第 ${rank} 名`);
      badge.dataset.rank = String(rank);
      position.append(badge);
      if (tied) position.append(element("span", "duel-tie", "并列"));
    } else {
      position.textContent = "—";
    }
    row.insertCell().append(driver(seat, self));
    row.insertCell().textContent = rank === null || timeMs === null ? "DNF" : formatTime(timeMs);
    row.insertCell().textContent = rank === null || gapMs === null ? "—" : `+${formatTime(gapMs, gapMs >= 60000)}`;
    row.insertCell().textContent = bestMs === null ? "—" : formatTime(bestMs);
  }
  return table;
}

export class RoomUI {
  private activeRoom?: {
    code: string;
    version: string;
    invite: string;
    seats: HTMLElement;
    ready: HTMLButtonElement;
  };

  constructor(private root: HTMLElement, private actions: RoomActions) {}

  private show(screen: string, title: string, content: HTMLElement, footer: HTMLElement, version?: string) {
    this.activeRoom = undefined;
    const page = element("main", "duel-page");
    page.dataset.duelScreen = screen;
    const frame = element("div", "duel-frame");
    const heading = element("h1", "", title);
    heading.tabIndex = -1;
    const header = element("header", "duel-heading");
    header.append(heading);
    if (version) {
      const build = element("span", "duel-version", `版本 ${version}`);
      build.title = version;
      header.append(build);
    }
    frame.append(header, content, footer);
    page.append(frame);
    this.root.classList.remove("is-hidden");
    this.root.hidden = false;
    this.root.replaceChildren(page);
    heading.focus({ preventScroll: true });
  }

  private footer(inRoom: boolean, primary?: HTMLElement) {
    const footer = element("footer", "duel-footer");
    footer.append(inRoom ? button("leave", "退出房间", () => this.actions.leave())
      : button("practice", "返回练习", () => this.actions.practice()));
    if (primary) footer.append(primary);
    return footer;
  }

  lobby(code = "", error = ""): void {
    const content = element("div", "duel-stage");
    const form = element("form", "duel-lobby");
    const input = element("input", "duel-code");
    input.name = "code";
    input.placeholder = "6 位房号";
    input.setAttribute("aria-label", "房号");
    input.autocomplete = "off";
    input.autocapitalize = "characters";
    input.spellcheck = false;
    input.value = code.trim().toUpperCase();
    const alert = element("div", "duel-error", error);
    alert.setAttribute("role", "alert");
    alert.id = "duel-error";
    input.setAttribute("aria-describedby", alert.id);
    input.oninput = () => {
      alert.textContent = "";
      input.removeAttribute("aria-invalid");
    };
    form.onsubmit = (event) => {
      event.preventDefault();
      const value = input.value.trim();
      if (!/^[a-zA-Z0-9]{6}$/.test(value)) {
        alert.textContent = "房号须为 6 位字母或数字";
        input.setAttribute("aria-invalid", "true");
        input.focus();
        return;
      }
      this.actions.join(value.toUpperCase());
    };
    const join = element("div", "duel-join");
    join.append(input, button("join", "加入房间"));
    form.append(button("create", "创建房间", () => this.actions.create()), join, alert);
    content.append(course(), form);
    this.show("lobby", "双人对战", content, this.footer(false));
  }

  busy(message: string): void {
    const status = element("div", "duel-busy", message);
    status.setAttribute("role", "status");
    this.show("busy", "双人对战", status, this.footer(false));
  }

  room(info: RoomInfo, self: number, invite: string): void {
    if (this.activeRoom?.code !== info.code || this.activeRoom.version !== info.version || this.activeRoom.invite !== invite) {
      const content = element("div", "duel-stage");
      const panel = element("section", "duel-seats");
      const seats = element("div", "duel-places");
      seats.setAttribute("aria-live", "polite");
      panel.append(this.invitation(info.code, invite), seats);
      content.append(course(), panel);
      const ready = button("ready", "准备");
      this.show("room", "双人对战", content, this.footer(true, ready), info.version);
      this.activeRoom = { code: info.code, version: info.version, invite, seats, ready };
    }
    const { seats, ready } = this.activeRoom;
    for (const [seat] of drivers.entries()) {
      const row = place(info, seat, self);
      const previous = seats.children[seat];
      if (!previous) seats.append(row);
      else if (!previous.isEqualNode(row)) previous.replaceWith(row);
    }
    const player = info.players.find((entry) => entry.seat === self);
    const prepared = Boolean(player?.ready);
    ready.textContent = prepared ? "取消准备" : "准备";
    ready.onclick = () => this.actions.ready(!prepared);
    ready.disabled = !player?.loaded || !player.connected;
  }

  private invitation(roomCode: string, invite: string) {
    const bar = element("div", "duel-invite");
    const label = element("span", "", "房号");
    const code = element("strong", "duel-code", roomCode);
    code.dataset.roomCode = "";
    const copy = button("copy", "复制邀请", async () => {
      try {
        await navigator.clipboard.writeText(invite);
        copy.textContent = "已复制";
        window.setTimeout(() => { copy.textContent = "复制邀请"; }, 1800);
      } catch {
        if (!bar.isConnected) return;
        const link = element("input", "duel-link");
        link.readOnly = true;
        link.value = invite;
        link.setAttribute("aria-label", "邀请链接");
        const close = button("copy", "返回", () => {
          bar.replaceChildren(label, code, copy);
          copy.focus();
        });
        bar.replaceChildren(link, close);
        link.focus();
        link.select();
      }
    });
    bar.append(label, code, copy);
    return bar;
  }

  results(info: RoomInfo, self: number): void {
    const content = element("div", "duel-results");
    content.append(info.invalid ? element("strong", "duel-invalid", "本局无效") : scoreboard(info, self));
    const next = info.host === self ? button("rematch", "再来一局", () => this.actions.rematch())
      : element("span", "duel-wait", "等待房主再来一局");
    this.show("results", "比赛结果", content, this.footer(true, next), info.version);
  }

  hide(): void {
    this.activeRoom = undefined;
    this.root.replaceChildren();
    this.root.classList.add("is-hidden");
  }
}
