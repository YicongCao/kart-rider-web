import { ROOM_CODE, MAX_SEATS, type Entry } from "./protocol";
import type { Account } from "./account";
import { historyPage, scoreboard, type Score } from "./account-history";
import { pick, type Catalog } from "./picker";
import { button, detail, driver, element, show, teams } from "./ui";

interface Player {
  seat: number;
  nickname: string;
  kartId: string;
  connected: boolean;
  loaded: boolean;
  loadFailed: boolean;
  ready: boolean;
}

export interface RoomInfo {
  type: "room";
  code: string;
  host: number;
  revision: number;
  specId: string;
  trackId: string;
  laps: number;
  players: Player[];
  roster?: Pick<Player, "seat" | "nickname">[];
  build: string;
  entries: Entry[];
  speed: "cn-s7";
  phase: "waiting" | "countdown" | "racing" | "results";
  raceId: string;
  startsAt: number;
  now: number;
  results: (Omit<Score, "finishMs"> & { timeMs: number | null })[];
  invalid: boolean;
  settling?: boolean;
}

interface RoomActions {
  create(): void;
  join(code: string): void;
  leave(): void;
  ready(ready: boolean): void;
  start(): void;
  selectTrack(id: string): void;
  selectKart(id: string): void;
  retry(): void;
  rematch(): void;
  practice(): void;
}

function status(player: Player, host: number) {
  if (!player.connected) return "offline";
  if (player.loadFailed) return "failed";
  if (!player.loaded) return "loading";
  if (player.seat === host) return "host";
  return player.ready ? "ready" : "idle";
}

const labels = { offline: "已断线", failed: "加载失败", loading: "加载中", host: "待开赛", ready: "已准备", idle: "未准备" };
const number = (seat: number) => String(seat + 1).padStart(2, "0");

function place(info: RoomInfo, seat: number, self: number, kartName: (id: string) => string) {
  const player = info.players.find(entry => entry.seat === seat);
  const row = element(player ? "button" : "div", "duel-place");
  row.dataset.seat = String(seat);
  row.style.setProperty("--team", teams[seat]);
  row.append(element("span", "duel-number", number(seat)));
  if (!player) {
    row.dataset.state = "empty";
    row.append(element("span", "duel-empty", "等待加入"));
    return row;
  }
  row.toggleAttribute("data-self", seat === self);
  const identity = element("span", "duel-identity");
  const name = driver(player.nickname, seat === self);
  if (seat === info.host) name.append(element("span", "duel-host", "房主"));
  const kart = kartName(player.kartId);
  identity.append(name, element("span", "duel-kart", kart));
  const state = status(player, info.host);
  row.dataset.state = state;
  row.append(identity, element("span", "duel-status", labels[state]));
  row.onclick = () => detail(row, player.nickname, kart + " · " + labels[state]);
  return row;
}

function blocked(info: RoomInfo) {
  if (info.players.length < 2) return "至少需要 2 位车手";
  for (const state of ["offline", "failed", "loading", "idle"] as const) {
    const seats = info.players.filter(p => status(p, info.host) === state).map(p => number(p.seat));
    if (seats.length) return seats.join("、") + " " + labels[state];
  }
  return "";
}

type PendingAction = "revision" | "start" | "ready" | "unready";

export class RoomUI {
  private active?: {
    catalog?: Catalog;
    revision: number;
    seats: HTMLElement;
    action: HTMLButtonElement;
    pending?: PendingAction;
    blocked: boolean;
    selectors: HTMLButtonElement[];
    reason: HTMLElement;
    retry: HTMLButtonElement;
  };
  private error = "";
  catalog?: Catalog;

  constructor(private root: HTMLElement, private actions: RoomActions, readonly account: Account) {}

  private trackName = (id: string) => this.catalog?.tracks.find(track => track.id === id)?.name ?? id;
  private kartName = (id: string) => this.catalog?.karts.find(kart => kart.id === id)?.name ?? id;

  private footer(inRoom = true) {
    const footer = element("footer", "duel-footer");
    footer.append(inRoom ? button("leave", "退出房间", this.actions.leave)
      : button("practice", "返回入口", this.actions.practice));
    return footer;
  }

  lobby(code = "", error = "") {
    this.active = undefined;
    const content = element("div", "duel-stage duel-solo");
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
    form.onsubmit = event => {
      event.preventDefault();
      const value = input.value.trim().toUpperCase();
      if (!ROOM_CODE.test(value)) {
        alert.textContent = "房号无效";
        input.setAttribute("aria-invalid", "true");
        input.focus();
        return;
      }
      this.actions.join(value);
    };
    const profile = element("div", "duel-profile");
    profile.append(element("span", "", this.account.nickname),
      element("strong", "", "Lv." + this.account.level + "　经验 " + this.account.experience),
      button("records", "对战记录", () => historyPage(this.root, this.account, this.trackName, this.kartName,
        () => this.lobby(input.value))));
    const join = element("div", "duel-join");
    join.append(input, button("join", "加入房间"));
    form.append(button("create", "创建房间", this.actions.create), join, alert);
    content.append(profile, form);
    const footer = this.footer(false);
    if (error && (!code || ROOM_CODE.test(input.value))) {
      footer.append(button("retry", "重试", () => code ? form.requestSubmit() : this.actions.create()));
    }
    show(this.root, "lobby", "多人竞速赛", content, footer);
  }

  busy(message: string, inRoom = false, failed = false) {
    this.active = undefined;
    const status = element("div", failed ? "duel-results duel-invalid" : "duel-busy", message);
    status.setAttribute("role", failed ? "alert" : "status");
    const footer = this.footer(inRoom);
    if (failed) footer.append(button("retry", "重试", this.actions.retry));
    show(this.root, "busy", "多人竞速赛", status, footer);
  }

  private waiting(info: RoomInfo, self: number, invite: string) {
    const host = info.host === self;
    const catalog = this.catalog;
    const track = catalog?.tracks.find(entry => entry.id === info.trackId);
    const content = element("div", "duel-stage");
    const panel = element("section", "duel-seats");
    const seats = element("div", "duel-places");
    seats.setAttribute("aria-live", "polite");
    panel.append(this.invitation(info.code, invite), seats);
    const course = element("section", "duel-course");
    const title = element("h2", "");
    const name = element("span", "duel-track", this.trackName(info.trackId));
    name.title = name.textContent!;
    const icon = element("img", "duel-theme");
    const theme = info.trackId.split("_")[0];
    const art = /^(village|desert|factory|forest|gold|jurassic|mine|tomb|wkc)$/.test(theme) ? theme : "random";
    icon.src = "/assets/ui/gf3044/menu/themes/" + art + ".png";
    icon.alt = "";
    title.append(icon, name);
    const map = element("div", "duel-map");
    if (track?.previewUrl) {
      const card = track.previewUrl.replace(/thumb\.png$/, "card.png");
      map.style.backgroundImage = "url(" + JSON.stringify(card) + ")";
    }
    const rules = element("div", "duel-rules");
    rules.append(element("span", "", "标准速度"), element("span", "", info.laps + " 圈"));
    course.append(title, map, rules);
    content.append(course, panel);
    const action = button(host ? "start" : "ready", "");
    const reason = element("span", "duel-reason");
    reason.setAttribute("role", "status");
    const retry = button("retry", "重试", this.actions.retry);
    const footer = this.footer();
    const selectors: HTMLButtonElement[] = [];
    if (catalog) {
      const select = (submit: (id: string) => void) => (id: string) => {
        this.setPending("revision");
        submit(id);
      };
      if (host) {
        const trackButton = button("track", "选择赛道", () =>
          pick(page, catalog.tracks, true, info.trackId, select(this.actions.selectTrack)));
        selectors.push(trackButton);
        course.append(trackButton);
      }
      const kart = info.players.find(p => p.seat === self)!.kartId;
      const kartButton = button("kart", "我的物品", () =>
        pick(page, catalog.karts, false, kart, select(this.actions.selectKart)));
      selectors.push(kartButton);
      footer.append(kartButton);
    }
    footer.append(reason, retry, action);
    const page = show(this.root, "room", "多人竞速赛", content, footer);
    page.querySelector("h1")!.append(element("span", "duel-count", info.players.length + "/" + MAX_SEATS));
    return { catalog, seats, action, reason, retry, revision: info.revision, blocked: true, selectors };
  }

  private setPending(pending?: PendingAction) {
    if (!this.active) return;
    const { action, selectors, blocked } = this.active;
    this.active.pending = pending;
    const busy = pending !== undefined;
    if (busy) action.setAttribute("aria-busy", "true");
    else action.removeAttribute("aria-busy");
    action.disabled = busy || blocked;
    for (const selector of selectors) selector.disabled = busy;
  }

  room(info: RoomInfo, self: number, failed: string) {
    if (this.active?.revision !== info.revision || this.active.catalog !== this.catalog) {
      this.error = "";
      this.active = this.waiting(info, self, location.origin + location.pathname + "?duel=" + info.code);
    }
    const { seats, action, reason, retry } = this.active;
    for (let seat = 0; seat < MAX_SEATS; seat++) {
      const row = place(info, seat, self, this.kartName);
      const previous = seats.children[seat];
      if (!previous) seats.append(row);
      else if (!previous.isEqualNode(row)) {
        const focused = previous === document.activeElement;
        previous.replaceWith(row);
        if (focused) row.focus({ preventScroll: true });
      }
    }
    const player = info.players.find(entry => entry.seat === self)!;
    const host = info.host === self;
    const problem = host ? blocked(info) : "";
    retry.hidden = !failed;
    reason.textContent = failed || this.error || problem;
    action.classList.toggle("race-start", host || !player.ready);
    action.querySelector("span")!.textContent = host ? "开始比赛" : player.ready ? "取消准备" : "准备";
    action.onclick = () => {
      this.error = "";
      this.setPending(host ? "start" : player.ready ? "unready" : "ready");
      if (host) this.actions.start();
      else this.actions.ready(!player.ready);
    };
    this.active.blocked = Boolean(failed || problem || !player.loaded || !player.connected || player.loadFailed);
    // Another seat's update can arrive before our own acknowledgement.
    const pending = this.active.pending;
    const acknowledged = pending === (player.ready ? "ready" : "unready");
    this.setPending(acknowledged ? undefined : pending);
  }

  message(text: string) {
    this.error = text;
    this.setPending();
    const reason = this.root.querySelector(".duel-reason");
    if (reason) reason.textContent = text;
  }

  private invitation(roomCode: string, invite: string) {
    const bar = element("div", "duel-invite");
    const label = element("span", "", "房号");
    const code = element("strong", "duel-code", roomCode);
    code.dataset.roomCode = "";
    const copy = button("copy", "复制邀请", async () => {
      try {
        await navigator.clipboard.writeText(invite);
        copy.lastChild!.textContent = "已复制";
        window.setTimeout(() => { copy.lastChild!.textContent = "复制邀请"; }, 1800);
      } catch {
        if (!bar.isConnected) return;
        const link = element("input", "duel-link");
        link.readOnly = true;
        link.value = invite;
        link.setAttribute("aria-label", "邀请链接");
        const close = button("close", "返回", () => {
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

  results(info: RoomInfo, self: number) {
    this.active = undefined;
    const summary = info.invalid ? "本局无效" : info.settling ? "结算处理中" : "";
    const content = summary ? element("div", "duel-results duel-invalid", summary)
      : scoreboard(info.results.map(row => ({ ...row, finishMs: row.timeMs })), self, this.kartName);
    const footer = this.footer();
    const xp = info.results.find(row => row.seat === self)?.xpAwarded;
    const reward = element("span", "duel-reward duel-reason", info.settling ? "" : "经验 +" + (info.invalid ? 0 : xp));
    reward.setAttribute("role", "status");
    footer.append(reward);
    if (!info.settling) footer.append(info.host === self ? button("rematch", "再来一局", this.actions.rematch)
      : element("span", "duel-wait", "等待房主再来一局"));
    show(this.root, "results", "比赛结果", content, footer);
  }

  hide() {
    this.active = undefined;
    this.root.replaceChildren();
    this.root.classList.add("is-hidden");
  }
}
