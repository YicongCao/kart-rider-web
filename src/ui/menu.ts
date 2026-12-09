import "./menu.css";
import { isSelectableKart } from "../game/kart-catalog";
import { DEFAULT_SPEED_CHANNEL_ID, raceRecordKey, type SpeedChannelId } from "../game/kart-tuning";
import type { KartCatalogEntry, TrackInfo, TrackRecord } from "../types";
import { formatDistance, formatTime } from "../util/format";

interface MenuActions {
  onSelect: (trackId: string) => void;
  onSelectKart: (kartId: string) => void;
  onStart: (trackId: string, channel: SpeedChannelId) => void;
  onToggleMute: () => boolean;
  onFullscreen: () => void;
}

type Screen = "home" | "solo" | "practice" | "room";
type PickerKind = "tracks" | "karts" | null;

const TRACK_STORAGE_KEY = "kart-rider-remake.menu-track.v1";
const KART_STORAGE_KEY = "kart-rider-remake.menu-kart.v1";
const CHANNEL_STORAGE_KEY = "kart-rider-remake.menu-channel.v1";
const KART_BATCH_SIZE = 48;
const art = "/assets/ui/lobby/";

const KART_SWATCH_PALETTE = [
  "#2e86de",
  "#e67e22",
  "#16a085",
  "#c0392b",
  "#8e44ad",
  "#27ae60",
  "#2980b9",
  "#d35400",
  "#34495e",
  "#b83b5e",
  "#0097a7",
  "#5c6bc0",
];

const paths = {
  home: "M2 10 12 2l10 8-2 1v10h-6v-6h-4v6H4V11z",
  clock:
    "M10 1h4v2h-4z M12 4a9 9 0 1 0 0 18 9 9 0 0 0 0-18zm0 3a6 6 0 1 1 0 12 6 6 0 0 1 0-12zm-1 1h2v5l-3 3-1.5-1.5 2.5-2.5z",
  track:
    "M4 4h13a5 5 0 0 1 0 10h-3v4a4 4 0 0 1-8 0v-4a5 5 0 0 1-2-10zm1 3a2 2 0 0 0 0 4h4v7a1 1 0 0 0 2 0v-7h6a2 2 0 0 0 0-4z",
  kart:
    "M5 10h11l3 3v3h-2a2.5 2.5 0 0 1-5 0H9a2.5 2.5 0 0 1-5 0H2v-4l3-2zm2-3h5l2 3H5l2-3z",
  flag: "M4 2h2v20H4z M7 3c5-3 7 3 13 0v10c-6 3-8-3-13 0z",
  volume:
    "M2 9h4l6-5v16l-6-5H2z M15 8a5 5 0 0 1 0 8l-1.1-1.6a3 3 0 0 0 0-4.8z M17 4a10 10 0 0 1 0 16l-1-1.7a8 8 0 0 0 0-12.6z",
  mute: "M2 9h4l6-5v16l-6-5H2z M15 9l1.4-1.4L19 10l2.6-2.4L23 9l-2.6 2.6L23 14.2l-1.4 1.4L19 13l-2.6 2.6-1.4-1.4 2.6-2.6z",
  full: "M2 2h8v3H5v5H2z M14 2h8v8h-3V5h-5z M22 14v8h-8v-3h5v-5z M2 14h3v5h5v3H2z",
} as const;

function icon(name: keyof typeof paths) {
  return `<svg aria-hidden="true" viewBox="0 0 24 24"><path fill="currentColor" fill-rule="evenodd" d="${paths[name]}"/></svg>`;
}

function escape(value: string) {
  return value.replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        char
      ]!,
  );
}

function normalizeQuery(value: string) {
  return value.replace(/\s/g, "").toLowerCase();
}

function trackName(track: TrackInfo) {
  return escape(track.name.replace(track.theme, track.theme + " "));
}

function kartDisplayName(kart: KartCatalogEntry | undefined) {
  if (!kart) return "未选择车辆";
  return kart.displayName || kart.name || kart.id;
}

function kartSwatchColor(kart: KartCatalogEntry | undefined): string {
  if (!kart) return KART_SWATCH_PALETTE[0];
  if (typeof kart.orgColorId === "number" && Number.isFinite(kart.orgColorId)) {
    const index = Math.abs(Math.trunc(kart.orgColorId)) % KART_SWATCH_PALETTE.length;
    return KART_SWATCH_PALETTE[index];
  }
  let hash = 0;
  for (let i = 0; i < kart.id.length; i += 1) {
    hash = (hash * 31 + kart.id.charCodeAt(i)) | 0;
  }
  return KART_SWATCH_PALETTE[Math.abs(hash) % KART_SWATCH_PALETTE.length];
}

function kartSwatchLabel(kart: KartCatalogEntry | undefined): string {
  if (!kart) return "K";
  if (kart.grade !== null) return `G${kart.grade}`;
  return kart.id.slice(0, 2).toUpperCase();
}

function kartTags(kart: KartCatalogEntry): string[] {
  const tags: string[] = [];
  if (kart.grade !== null) tags.push(`分级 ${kart.grade}`);
  if (kart.engineGrade !== null) tags.push(`引擎 ${kart.engineGrade}`);
  if (kart.kartType !== null) tags.push(`类型 ${kart.kartType}`);
  return tags;
}

function kartMatchesFilter(
  kart: KartCatalogEntry,
  query: string,
  gradeFilter: string,
  typeFilter: string,
): boolean {
  if (gradeFilter !== "all") {
    const gradeValue = kart.grade === null ? "none" : String(kart.grade);
    if (gradeValue !== gradeFilter) return false;
  }
  if (typeFilter !== "all") {
    const typeValue = kart.kartType === null ? "none" : String(kart.kartType);
    if (typeValue !== typeFilter) return false;
  }
  if (!query) return true;
  const haystacks = [
    kart.displayName,
    kart.name,
    kart.id,
    kart.grade !== null ? `g${kart.grade}` : "",
    kart.grade !== null ? `分级${kart.grade}` : "",
    kart.engineGrade !== null ? `e${kart.engineGrade}` : "",
    kart.engineGrade !== null ? `引擎${kart.engineGrade}` : "",
    kart.kartType !== null ? `t${kart.kartType}` : "",
    kart.kartType !== null ? `类型${kart.kartType}` : "",
  ];
  return haystacks.some((field) => normalizeQuery(field).includes(query));
}

function award(label: string, image: string, time?: number | null) {
  return `<div class="p-award">
    <h3>${label}</h3>
    <img src="${art}${image}.webp" alt="">
    <strong>${time == null ? "暂无记录" : formatTime(time)}</strong>
  </div>`;
}

function recordBoard(
  track: TrackInfo,
  kart: KartCatalogEntry | undefined,
  record?: TrackRecord,
) {
  const swatch = kartSwatchColor(kart);
  return `<div class="p-awards">
    ${award("最佳用时", "rank-medals", record?.bestTime)}
    ${award("最快单圈", "lap-medal", record?.bestLap)}
  </div>
  <div class="p-current">
    <img src="/assets/${track.thumb}" alt="">
    <div><span>当前赛道</span><strong>${trackName(track)}</strong></div>
    <button type="button" data-menu-action="tracks">更换赛道 ›</button>
  </div>
  <div class="p-current p-current-kart">
    <span class="p-kart-swatch" style="background:${swatch}" aria-hidden="true">${escape(kartSwatchLabel(kart))}</span>
    <div><span>当前车辆</span><strong data-current-kart-name>${escape(kartDisplayName(kart))}</strong></div>
    <button type="button" data-menu-action="karts">更换车辆 ›</button>
  </div>`;
}

export class Menu {
  private readonly karts: KartCatalogEntry[];
  private selectedId: string;
  private selectedKartId: string;
  private channel: SpeedChannelId = DEFAULT_SPEED_CHANNEL_ID;
  private page: Screen = "home";
  private mounted = false;
  private shown = false;
  private muted = false;
  private pickerKind: PickerKind = null;
  private draftId = "";
  private theme = "";
  private draftKartId = "";
  private kartGradeFilter = "all";
  private kartTypeFilter = "all";
  private filteredKarts: KartCatalogEntry[] = [];
  private renderedKartCount = 0;

  constructor(
    private root: HTMLElement,
    private tracks: TrackInfo[],
    karts: KartCatalogEntry[],
    private records: Record<string, TrackRecord>,
    private actions: MenuActions,
  ) {
    this.karts = karts.filter((entry) => isSelectableKart(entry));
    this.selectedId = tracks[0]?.id ?? "";
    try {
      const previous = localStorage.getItem(TRACK_STORAGE_KEY);
      if (previous && tracks.some((track) => track.id === previous))
        this.selectedId = previous;
    } catch {
      this.selectedId = tracks[0]?.id ?? "";
    }

    const defaultKart =
      this.karts.find((entry) => entry.id === "cotton1")?.id ??
      this.karts[0]?.id ??
      "";
    this.selectedKartId = defaultKart;
    try {
      if (localStorage.getItem(CHANNEL_STORAGE_KEY) === "kr-retro-l3") this.channel = "kr-retro-l3";
      const savedKart = localStorage.getItem(KART_STORAGE_KEY);
      if (savedKart && this.karts.some((entry) => entry.id === savedKart)) {
        this.selectedKartId = savedKart;
      }
    } catch {
      this.selectedKartId = defaultKart;
    }
  }

  mount() {
    this.mounted = true;
    this.root.addEventListener("click", this.onClick);
    this.root.addEventListener("input", this.onInput);
    this.root.addEventListener("change", this.onChange);
    window.addEventListener("keydown", this.onKeyDown);
    this.render();
  }

  show(trackId?: string) {
    if (
      this.shown &&
      trackId &&
      this.tracks.some((track) => track.id === trackId)
    ) {
      this.selectedId = trackId;
      this.page = "room";
    }
    this.shown = true;
    this.root.classList.remove("is-hidden");
    this.render();
  }

  hide() {
    this.closePicker();
    this.root.classList.add("is-hidden");
  }

  getSelectedId() {
    return this.selectedId;
  }

  getSelectedKartId() {
    return this.selectedKartId;
  }

  setSelected(trackId: string) {
    if (!this.tracks.some((track) => track.id === trackId)) return;
    this.selectedId = trackId;
    this.actions.onSelect(trackId);
    this.render();
    try {
      localStorage.setItem(TRACK_STORAGE_KEY, trackId);
    } catch {
      return;
    }
  }

  setSelectedKart(kartId: string) {
    if (!this.karts.some((entry) => entry.id === kartId)) return;
    this.selectedKartId = kartId;
    this.actions.onSelectKart(kartId);
    this.render();
    try {
      localStorage.setItem(KART_STORAGE_KEY, kartId);
    } catch {
      return;
    }
  }

  refreshRecords(records: Record<string, TrackRecord>) {
    this.records = records;
    this.render();
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    const button = this.root.querySelector("[data-menu-action=mute]");
    if (button) {
      button.innerHTML = icon(muted ? "mute" : "volume");
      button.setAttribute("aria-pressed", String(muted));
      button.setAttribute("aria-label", muted ? "开启声音" : "静音");
      button.setAttribute("title", muted ? "开启声音" : "静音");
    }
  }

  confirm() {
    if (this.pickerKind === "tracks") {
      const option = this.root.querySelector<HTMLElement>(
        "[data-track-id][aria-pressed=true]",
      );
      if (option && !option.hidden) {
        this.closePicker();
        this.page = "room";
        this.setSelected(this.draftId);
      }
      return;
    }
    if (this.pickerKind === "karts") {
      if (this.draftKartId && this.filteredKarts.some((entry) => entry.id === this.draftKartId)) {
        const chosen = this.draftKartId;
        this.closePicker();
        this.setSelectedKart(chosen);
      }
      return;
    }
    if (this.page === "room") this.actions.onStart(this.selectedId, this.channel);
    else
      this.navigate(
        this.page === "home"
          ? "solo"
          : this.page === "solo"
            ? "practice"
            : "room",
      );
  }

  private navigate(page: Screen) {
    this.closePicker();
    this.page = page;
    this.render();
    this.root
      .querySelector<HTMLElement>("[data-arrival]")
      ?.focus({ preventScroll: true });
  }

  private getCurrentKart(): KartCatalogEntry | undefined {
    return this.karts.find((entry) => entry.id === this.selectedKartId) ?? this.karts[0];
  }

  private render() {
    if (!this.mounted) return;
    const track = this.tracks.find((entry) => entry.id === this.selectedId);
    if (!track) return;
    const kart = this.getCurrentKart();
    const nav = (
      action: string,
      name: string,
      symbol: keyof typeof paths,
      active: boolean,
    ) =>
      `<button type="button" data-menu-action="${action}" ${active ? 'aria-current="page"' : ""}>${icon(symbol)}<span>${name}</span></button>`;
    this.root.innerHTML = `<main class="p-lobby" data-screen="${this.page}">
      <div class="p-profile"><img src="${art}profile.webp" alt=""><span>车手</span></div>
      ${this.page === "room" ? this.room(track, kart) : this.hall(track, kart)}
      <footer class="p-dock">
        <span class="p-mark" aria-hidden="true"><i></i></span>
        <nav aria-label="主菜单">
          ${nav("home", "大厅", "home", this.page === "home")}
          ${nav("solo", "单人游戏", "clock", this.page === "solo" || this.page === "practice")}
          ${nav("room", "练习房", "flag", this.page === "room")}
          ${nav("tracks", "选择赛道", "track", false)}
          ${nav("karts", "选择车辆", "kart", false)}
        </nav>
        <div class="p-tools"><button type="button" data-menu-action="mute"></button><button type="button" data-menu-action="fullscreen" title="全屏" aria-label="全屏">${icon("full")}</button></div>
      </footer>
    </main>`;
    this.setMuted(this.muted);
  }

  private hall(track: TrackInfo, kart: KartCatalogEntry | undefined) {
    const home = this.page === "home";
    const solo = this.page === "solo";
    const quick = (
      action: string,
      title: string,
      variant: string,
      image: string,
    ) =>
      `<button type="button" class="p-quick ${variant}" data-menu-action="${action}"><img src="${art}${image}.webp" alt=""><b>${title}</b><span aria-hidden="true">❯❯</span></button>`;
    const card = (action: string, title: string, image: string) =>
      `<button type="button" class="p-mode" data-menu-action="${action}"><img src="${image}" alt=""><strong>${title} ›</strong></button>`;
    const modeTitle = solo ? "计时赛" : "练习计时赛";
    const modeAction = solo ? "practice" : "room";
    const modeCards = `<div class="p-mode-grid">
      ${card(modeAction, modeTitle, art + (solo ? "solo-art.webp" : "practice-art.webp"))}
      ${card("tracks", "选择赛道", "/assets/" + track.card)}
    </div>`;
    return `<div class="p-hall">
      <section class="p-shortcuts">
        <h1 class="p-strip" tabindex="-1" data-arrival>${home ? "快速开始设置" : "单人游戏"}</h1>
        ${home ? "" : '<button class="p-tab" type="button" data-menu-action="practice">◴　计时赛</button>'}
        ${quick(home ? "room" : modeAction, home ? "个人竞速赛" : modeTitle, "speed", "speed-rider")}
        ${quick("tracks", "选择赛道", "tracks", "track-rider")}
      </section>
      <section class="p-side"><h2 class="p-strip">${home ? "计时赛记录" : solo ? "单人游戏" : "计时赛"}</h2>
        <div class="p-board">${home ? recordBoard(track, kart, this.records[raceRecordKey(track.id, this.channel)]) : modeCards}</div>
      </section>
    </div>`;
  }

  private room(track: TrackInfo, kart: KartCatalogEntry | undefined) {
    const record = this.records[raceRecordKey(track.id, this.channel)];
    const row = (key: string, value: string) =>
      `<div><dt>${key}</dt><dd>${value}</dd></div>`;
    const kartName = kartDisplayName(kart);
    const swatch = kartSwatchColor(kart);
    return `<section class="p-room">
      <h1 class="p-title" tabindex="-1" data-arrival>计时赛<button type="button" data-menu-action="practice" aria-label="返回计时赛模式">×</button></h1>
      <div class="p-studio">
        <div class="p-objectives">
          <h2>练习目标</h2>
          <b>完成赛道</b>
          <div class="p-progress"><span style="width:${record?.runs ? "100%" : "0"}"></span></div>
          <span>已完赛 ${record?.runs ?? 0} 次</span>
        </div>
      </div>
      <div class="p-room-controls">
        <button type="button" class="p-course" data-menu-action="tracks">
          <img src="/assets/${track.card}" alt=""><strong>${trackName(track)}</strong>
        </button>
        <div class="p-spec p-room-records">
          <h2>目前记录</h2>
          <dl>
            ${row("最高纪录", formatTime(record?.bestTime ?? null))}
            ${row("最快单圈", formatTime(record?.bestLap ?? null))}
            ${row("完赛次数", String(record?.runs ?? 0))}
          </dl>
        </div>
        <div class="p-spec">
          <h2>设置</h2>
          <dl>
            <div>
              <dt>车辆</dt>
              <dd>
                <button type="button" class="p-kart-trigger" data-menu-action="karts" data-current-kart-name aria-label="选择车辆，当前：${escape(kartName)}">
                  <i class="p-kart-dot" style="background:${swatch}" aria-hidden="true"></i>
                  <span>${escape(kartName)}</span>
                  <b aria-hidden="true">›</b>
                </button>
              </dd>
            </div>
            <div><dt><label for="p-speed-channel">速度频道</label></dt><dd>
              <select id="p-speed-channel" data-speed-channel>
                <option value="cn-s7" ${this.channel === "cn-s7" ? "selected" : ""}>标准速度</option>
                <option value="kr-retro-l3" ${this.channel === "kr-retro-l3" ? "selected" : ""}>韩服复古 L3</option>
              </select></dd></div>
            ${row("赛道圈数", "2 圈")}
            ${row("单圈距离", formatDistance(track.length))}
          </dl>
        </div>
        <div class="p-room-actions">
          <button type="button" class="p-primary" data-menu-action="start">▶　开始 (F5)</button>
          <button type="button" data-menu-action="tracks">${icon("track")}选择赛道</button>
        </div>
      </div>
    </section>`;
  }

  private openTrackPicker() {
    if (this.pickerKind !== null) this.closePicker();
    this.pickerKind = "tracks";
    this.draftId = this.selectedId;
    this.theme = "";
    const dialog = document.createElement("dialog");
    dialog.className = "p-picker";
    dialog.setAttribute("aria-label", "选择赛道");
    const themes = ["", ...new Set(this.tracks.map((track) => track.theme))];
    const categories = themes.map(
      (theme) =>
        `<button type="button" data-theme="${escape(theme)}" aria-pressed="${!theme}">${escape(theme) || "全部赛道"}</button>`,
    );
    const options = this.tracks.map(
      (
        track,
      ) => `<button class="p-tile" type="button" data-track-id="${escape(track.id)}" aria-pressed="${this.draftId === track.id}">
      <img src="/assets/${escape(track.thumb)}" width="222" height="130" loading="lazy" decoding="async" alt="">
      <strong>${trackName(track)}</strong>
    </button>`,
    );
    dialog.innerHTML = `<h2 class="p-title">
        选择赛道<button data-menu-action="cancel" aria-label="关闭" type="button">×</button>
      </h2>
      <div class="p-search">
        <span>搜索全部赛道</span>
        <input data-search type="search" aria-label="搜索赛道" placeholder="输入赛道名称或编号">
      </div>
      <div class="p-browser">
        <nav aria-label="赛道主题">${categories.join("")}</nav>
        <div class="p-courses">
          ${options.join("")}
          <p data-no-matches hidden>没有匹配的赛道</p>
        </div>
      </div>
      <div class="p-picker-actions">
        <button type="button" data-menu-action="apply" class="p-primary">确认</button>
        <button type="button" data-menu-action="cancel">取消</button>
      </div>`;
    dialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      this.closePicker();
    });
    this.root.append(dialog);
    dialog.showModal();
  }

  private openKartPicker() {
    if (this.pickerKind !== null) this.closePicker();
    this.pickerKind = "karts";
    this.draftKartId = this.selectedKartId;
    this.kartGradeFilter = "all";
    this.kartTypeFilter = "all";

    const grades = Array.from(
      new Set(this.karts.map((entry) => entry.grade).filter((value): value is number => value !== null)),
    ).sort((a, b) => a - b);
    const hasNullGrade = this.karts.some((entry) => entry.grade === null);
    const types = Array.from(
      new Set(this.karts.map((entry) => entry.kartType).filter((value): value is number => value !== null)),
    ).sort((a, b) => a - b);
    const hasNullType = this.karts.some((entry) => entry.kartType === null);

    const gradeButtons = [
      `<button type="button" data-kart-grade="all" aria-pressed="true">全部车辆</button>`,
      ...grades.map(
        (grade) =>
          `<button type="button" data-kart-grade="${grade}" aria-pressed="false">分级 ${grade}</button>`,
      ),
      ...(hasNullGrade
        ? [`<button type="button" data-kart-grade="none" aria-pressed="false">未分级</button>`]
        : []),
    ];

    const typeOptions = [
      `<option value="all">全部类型</option>`,
      ...types.map((type) => `<option value="${type}">类型 ${type}</option>`),
      ...(hasNullType ? [`<option value="none">未分类</option>`] : []),
    ];

    const dialog = document.createElement("dialog");
    dialog.className = "p-picker p-kart-picker";
    dialog.setAttribute("aria-label", "选择车辆");
    dialog.innerHTML = `<h2 class="p-title">
        选择车辆<button data-menu-action="cancel" aria-label="关闭" type="button">×</button>
      </h2>
      <div class="p-search p-kart-search-bar">
        <span data-kart-count aria-live="polite"></span>
        <select data-kart-type aria-label="按类型筛选">${typeOptions.join("")}</select>
        <input data-kart-search type="search" aria-label="搜索车辆" placeholder="名称 / ID / 分级 / 类型">
      </div>
      <div class="p-browser">
        <nav aria-label="车辆分级">${gradeButtons.join("")}</nav>
        <div class="p-courses p-karts" data-kart-list></div>
      </div>
      <div class="p-picker-actions">
        <button type="button" data-menu-action="apply" class="p-primary">确认</button>
        <button type="button" data-menu-action="cancel">取消</button>
      </div>`;
    dialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      this.closePicker();
    });

    const listEl = dialog.querySelector<HTMLElement>("[data-kart-list]");
    listEl?.addEventListener("scroll", () => {
      if (!listEl || this.renderedKartCount >= this.filteredKarts.length) return;
      if (listEl.scrollTop + listEl.clientHeight >= listEl.scrollHeight - 240) {
        this.appendKartBatch();
      }
    });

    this.root.append(dialog);
    dialog.showModal();
    this.filterKarts();
  }

  private filterTracks() {
    const query = normalizeQuery(
      this.root.querySelector<HTMLInputElement>("[data-search]")?.value ?? "",
    );
    const visibleIds = new Set(
      this.tracks
        .filter(
          (track) =>
            (!this.theme || track.theme === this.theme) &&
            (normalizeQuery(track.name).includes(query) ||
              normalizeQuery(track.id).includes(query)),
        )
        .map((track) => track.id),
    );
    if (!visibleIds.has(this.draftId))
      this.draftId = visibleIds.values().next().value ?? "";
    for (const button of this.root.querySelectorAll<HTMLButtonElement>(
      "[data-track-id]",
    )) {
      button.hidden = !visibleIds.has(button.dataset.trackId!);
      button.setAttribute(
        "aria-pressed",
        String(button.dataset.trackId === this.draftId),
      );
    }
    for (const button of this.root.querySelectorAll("[data-theme]")) {
      button.setAttribute(
        "aria-pressed",
        String(button.getAttribute("data-theme") === this.theme),
      );
    }
    this.root.querySelector<HTMLElement>("[data-no-matches]")!.hidden =
      visibleIds.size > 0;
    this.root.querySelector<HTMLButtonElement>(
      "[data-menu-action=apply]",
    )!.disabled = !this.draftId;
  }

  private filterKarts() {
    const dialog = this.root.querySelector<HTMLDialogElement>("dialog.p-kart-picker");
    if (!dialog) return;
    const query = normalizeQuery(
      dialog.querySelector<HTMLInputElement>("[data-kart-search]")?.value ?? "",
    );
    this.filteredKarts = this.karts.filter((entry) =>
      kartMatchesFilter(entry, query, this.kartGradeFilter, this.kartTypeFilter),
    );
    if (!this.filteredKarts.some((entry) => entry.id === this.draftKartId)) {
      this.draftKartId = this.filteredKarts[0]?.id ?? "";
    }

    for (const button of dialog.querySelectorAll<HTMLButtonElement>("[data-kart-grade]")) {
      button.setAttribute(
        "aria-pressed",
        String(button.dataset.kartGrade === this.kartGradeFilter),
      );
    }

    const listEl = dialog.querySelector<HTMLElement>("[data-kart-list]");
    if (listEl) {
      listEl.innerHTML = "";
      listEl.scrollTop = 0;
    }
    this.renderedKartCount = 0;
    this.appendKartBatch();

    const countEl = dialog.querySelector<HTMLElement>("[data-kart-count]");
    if (countEl) {
      countEl.textContent = `${this.filteredKarts.length} / ${this.karts.length}`;
    }
    const applyButton = dialog.querySelector<HTMLButtonElement>("[data-menu-action=apply]");
    if (applyButton) {
      applyButton.disabled = !this.draftKartId;
    }
  }

  private appendKartBatch() {
    const dialog = this.root.querySelector<HTMLDialogElement>("dialog.p-kart-picker");
    const listEl = dialog?.querySelector<HTMLElement>("[data-kart-list]");
    if (!dialog || !listEl) return;

    listEl.querySelector("[data-menu-action=more-karts]")?.remove();

    if (this.filteredKarts.length === 0) {
      const empty = document.createElement("p");
      empty.dataset.noMatches = "";
      empty.textContent = "没有匹配的车辆";
      listEl.append(empty);
      return;
    }

    const end = Math.min(
      this.filteredKarts.length,
      this.renderedKartCount + KART_BATCH_SIZE,
    );
    const fragment = document.createDocumentFragment();
    for (let index = this.renderedKartCount; index < end; index += 1) {
      const kart = this.filteredKarts[index];
      const button = document.createElement("button");
      button.type = "button";
      button.className = "p-tile p-kart-tile";
      button.dataset.kartId = kart.id;
      button.setAttribute("aria-pressed", String(kart.id === this.draftKartId));

      const tags = kartTags(kart);
      const swatch = kartSwatchColor(kart);
      button.innerHTML = `<span class="p-kart-banner" style="background:${swatch}" aria-hidden="true">${escape(kartSwatchLabel(kart))}</span>
        <span class="p-kart-meta">
          <strong>${escape(kartDisplayName(kart))}</strong>
          <small>${escape(kart.id)}</small>
          ${tags.length ? `<span class="p-kart-tags">${tags.map((tag) => `<em>${escape(tag)}</em>`).join("")}</span>` : ""}
        </span>`;
      fragment.append(button);
    }
    listEl.append(fragment);
    this.renderedKartCount = end;

    if (this.renderedKartCount < this.filteredKarts.length) {
      const moreButton = document.createElement("button");
      moreButton.type = "button";
      moreButton.className = "p-kart-more";
      moreButton.dataset.menuAction = "more-karts";
      moreButton.textContent = `加载更多 (${this.renderedKartCount}/${this.filteredKarts.length})`;
      listEl.append(moreButton);
    }
  }

  private syncKartSelectionState() {
    const dialog = this.root.querySelector<HTMLDialogElement>("dialog.p-kart-picker");
    if (!dialog) return;
    for (const button of dialog.querySelectorAll<HTMLButtonElement>("[data-kart-id]")) {
      button.setAttribute(
        "aria-pressed",
        String(button.dataset.kartId === this.draftKartId),
      );
    }
    const applyButton = dialog.querySelector<HTMLButtonElement>("[data-menu-action=apply]");
    if (applyButton) {
      applyButton.disabled = !this.draftKartId;
    }
  }

  private closePicker() {
    const dialog = this.root.querySelector("dialog");
    dialog?.close();
    dialog?.remove();
    this.pickerKind = null;
  }

  private onInput = (event: Event) => {
    const target = event.target as HTMLElement;
    if (target.matches("[data-search]")) {
      this.filterTracks();
    } else if (target.matches("[data-kart-search]")) {
      this.filterKarts();
    }
  };

  private onChange = (event: Event) => {
    const target = event.target as HTMLSelectElement;
    if (target.matches("[data-speed-channel]") && (target.value === "cn-s7" || target.value === "kr-retro-l3")) {
      this.channel = target.value;
      this.render();
      this.root.querySelector<HTMLSelectElement>("[data-speed-channel]")?.focus();
      try { localStorage.setItem(CHANNEL_STORAGE_KEY, this.channel); } catch { /* Keep the session selection. */ }
      return;
    }
    if (target.matches("[data-kart-type]")) {
      this.kartTypeFilter = target.value;
      this.filterKarts();
    }
  };

  private onClick = (event: MouseEvent) => {
    const button = (event.target as Element).closest<HTMLButtonElement>(
      "button",
    );
    if (!button) return;
    if (button.dataset.trackId) {
      this.draftId = button.dataset.trackId;
      this.filterTracks();
      return;
    }
    if (button.dataset.theme !== undefined) {
      this.theme = button.dataset.theme;
      this.filterTracks();
      return;
    }
    if (button.dataset.kartId) {
      this.draftKartId = button.dataset.kartId;
      this.syncKartSelectionState();
      return;
    }
    if (button.dataset.kartGrade !== undefined) {
      this.kartGradeFilter = button.dataset.kartGrade;
      this.filterKarts();
      return;
    }
    const action = button.dataset.menuAction;
    if (
      action === "home" ||
      action === "solo" ||
      action === "practice" ||
      action === "room"
    )
      this.navigate(action);
    else if (action === "tracks") this.openTrackPicker();
    else if (action === "karts") this.openKartPicker();
    else if (action === "more-karts") this.appendKartBatch();
    else if (action === "cancel") this.closePicker();
    else if (action === "apply" || action === "start") this.confirm();
    else if (action === "mute") this.setMuted(this.actions.onToggleMute());
    else if (action === "fullscreen") this.actions.onFullscreen();
  };

  private onKeyDown = (event: KeyboardEvent) => {
    if (
      this.root.classList.contains("is-hidden") ||
      event.repeat ||
      event.defaultPrevented
    )
      return;
    if (
      this.pickerKind !== null &&
      event.key === "Enter" &&
      !event.isComposing &&
      event.target instanceof HTMLInputElement &&
      (event.target.matches("[data-search]") || event.target.matches("[data-kart-search]"))
    ) {
      event.preventDefault();
      this.confirm();
    } else if (event.key === "F5" && this.pickerKind === null && this.page === "room") {
      event.preventDefault();
      this.confirm();
    } else if (
      event.key === "Escape" &&
      this.pickerKind === null &&
      this.page !== "home"
    ) {
      event.preventDefault();
      this.navigate(
        this.page === "room"
          ? "practice"
          : this.page === "practice"
            ? "solo"
            : "home",
      );
    }
  };
}
