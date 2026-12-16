import { returnToEntry } from "./entry";
import "./menu.css";
import { actionIcon } from "./action-art";
import { kartBadge, kartFilterOptions, kartFilterValue, searchKarts } from "./kart-labels";
import { isSelectableCharacter, readPersistedCharacterId, writePersistedCharacterId } from "../game/character-catalog";
import type { CharacterModel } from "../game/character-model";
import { isSelectableKart } from "../game/kart-catalog";
import { isPracticeEngine, practiceEngineOverride, type PracticeEngine } from "../game/gf3044-debug-settings";
import { DEFAULT_SPEED_CHANNEL_ID, raceRecordKey, type SpeedChannelId } from "../game/kart-tuning";
import type { CharacterCatalogEntry, KartCatalogEntry, TrackInfo, TrackRecord } from "../types";
import { createGf3044DebugDialog } from "./gf3044-debug-dialog";
import { EquipmentPreview } from "./equipment-preview";
import { GfComboboxController, renderGfCombobox, type GfComboboxOption } from "./gf-combobox";
import { HUD_ERA_STORAGE_KEY, isHudEra, type HudEra } from "./hud-era";
import { InventoryPortraits } from "./inventory-portraits";

interface MenuActions {
  onSelect: (trackId: string) => void;
  onSelectKart: (kartId: string) => void;
  onSelectCharacter: (characterId: string) => void;
  loadCharacterPreview: (characterId: string) => Promise<CharacterModel>;
  onStart: (trackId: string, channel: SpeedChannelId, hudEra: HudEra) => void;
  onToggleMute: () => boolean;
  onFullscreen: () => void;
}

type EquipmentTab = "karts" | "characters";
type RoomChannel = Extract<SpeedChannelId, "cn-s7" | "cn-s4" | "kr-retro-l3">;
type PageState = { query: string; page: number };
type DialogSession = {
  dialog: HTMLDialogElement;
  opener: HTMLElement;
};
type TrackPicker = DialogSession & PageState & {
  kind: "tracks";
  theme: string;
  draftId: string;
};
type EquipmentPicker = DialogSession & {
  kind: "equipment";
  tab: EquipmentTab;
  views: Record<EquipmentTab, PageState>;
  grade: string;
  type: string;
  draftKartId: string;
  draftCharacterId: string;
};
type Picker = TrackPicker | EquipmentPicker;

const TRACK_STORAGE_KEY = "kart-rider-remake.menu-track.v1";
const KART_STORAGE_KEY = "kart-rider-remake.menu-kart.v1";
const CHANNEL_STORAGE_KEY = "kart-rider-remake.menu-channel.v1";
const ENGINE_STORAGE_KEY = "kart-rider-remake.menu-physics-engine.v1";
const FAVORITES_STORAGE_KEY = "kart-rider-remake.menu-track-favorites.v1";
const FAVORITES = "favorites";
const TRACK_PAGE_SIZE = 10;
const EQUIPMENT_PAGE_SIZE = 9;
const ROOM_SPEED_LABELS: Partial<Record<SpeedChannelId, string>> = {
  "cn-s7": "标准速度",
  "cn-s4": "无限",
  "kr-retro-l3": "韩服复古 L3",
};
const SPEED_CHANNEL_OPTIONS: readonly GfComboboxOption[] = [
  { value: "cn-s7", label: "标准速度" },
  { value: "cn-s4", label: "无限" },
  { value: "kr-retro-l3", label: "韩服复古 L3", groupBefore: "复古设置" },
];
const SPEAKER_ICON = `<svg class="gf-tool-icon" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M2.5 5.8v4.4h2.7l3.3 2.8V3L5.2 5.8H2.5Z"/><path class="gf-tool-stroke" d="M10.7 5.5a3.5 3.5 0 0 1 0 5M12.6 3.7a6 6 0 0 1 0 8.6"/></svg>`;
const MUTED_ICON = `<svg class="gf-tool-icon" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M2.5 5.8v4.4h2.7l3.3 2.8V3L5.2 5.8H2.5Z"/><path class="gf-tool-stroke" d="m10.5 5.7 3.8 4.6m0-4.6-3.8 4.6"/></svg>`;
const FULLSCREEN_ENTER_ICON = `<svg class="gf-tool-icon" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path class="gf-tool-stroke" d="M5.6 2.5H2.5v3.1M10.4 2.5h3.1v3.1M5.6 13.5H2.5v-3.1M10.4 13.5h3.1v-3.1"/></svg>`;
const FULLSCREEN_EXIT_ICON = `<svg class="gf-tool-icon" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path class="gf-tool-stroke" d="M2.5 5.6h3.1V2.5M13.5 5.6h-3.1V2.5M2.5 10.4h3.1v3.1M13.5 10.4h-3.1v3.1"/></svg>`;
const SEARCH_ICON = `<svg class="gf-search-icon" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><circle cx="7" cy="7" r="4.3"/><path d="m10.4 10.4 3.1 3.1"/></svg>`;
const MENU_ART = "/assets/ui/gf3044/menu";
const THEME_ICONS = new Set([
  "beach", "brodi", "castle", "china", "desert", "factory", "fairy", "forest",
  "gold", "ice", "jurassic", "mechanic", "mine", "moonhill", "nemo", "northeu",
  "nymph", "pirate", "steam", "sword", "tomb", "village", "wkc", "world",
]);

function readSetting(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function saveSetting(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // The room still keeps the selection for this session.
  }
}

function isRoomChannel(value: string | null): value is RoomChannel {
  return value === "cn-s7" || value === "cn-s4" || value === "kr-retro-l3";
}

function escape(value: string) {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]!);
}

function normalizeQuery(value: string) {
  return value.replace(/\s/g, "").toLowerCase();
}

function displayName(entry: KartCatalogEntry | CharacterCatalogEntry) {
  return entry.displayName || entry.name || entry.id;
}

function themeIcon(trackId: string) {
  const theme = trackId.split("_")[0];
  return `${MENU_ART}/themes/${THEME_ICONS.has(theme) ? theme : "random"}.png`;
}

function projectIntro() {
  const rows = [
    ["目标", "用 Web 技术忠实还原 GF3044 单机版画面、车辆、赛道和驾驶手感"],
    ["技术", "原版资源解包与溯源、RHO5 赛道导出、Three.js / WebGL 渲染、原版二进制对齐的车辆物理、原生按键回放与差分测试、位图 UI 字体与原始控件资源"],
  ];
  return rows.map(([label, text]) => `<li><strong>${label}</strong>${text}</li>`).join("");
}

function difficultyBadge(level: number) {
  const lamps = Array.from({ length: 6 }, (_, index) =>
    index < level ? '<i class="on"></i>' : "<i></i>",
  ).join("");
  return `<span class="track-difficulty" aria-label="难度 ${level}"><span>难度</span>${lamps}</span>`;
}

function recordRow(label: string, value: string | number | null | undefined) {
  return `<div><dt>${label}</dt><dd>${value == null ? "—" : escape(String(value))}</dd></div>`;
}

function formatRoomRecord(milliseconds: number | null | undefined) {
  if (milliseconds == null || !Number.isFinite(milliseconds)) return null;
  const hundredths = Math.floor(Math.max(0, milliseconds) / 10);
  const [minutes, seconds, fraction] = [
    Math.floor(hundredths / 6000), Math.floor(hundredths / 100) % 60, hundredths % 100,
  ].map((part) => String(part).padStart(2, "0"));
  return `${minutes}′${seconds}″${fraction}`;
}

function equipmentNames(kart: KartCatalogEntry | undefined, character: CharacterCatalogEntry | undefined) {
  return `<dl class="trial-equipment-names">
    <div><dt>卡丁车</dt><dd data-current-kart-name>${kart ? escape(displayName(kart)) : "未选择"}</dd></div>
    <div><dt>车手</dt><dd data-current-character-name>${character ? escape(displayName(character)) : "未选择"}</dd></div>
  </dl>`;
}

function previewMarkup(kart: KartCatalogEntry | undefined, character: CharacterCatalogEntry | undefined) {
  return `<div class="trial-preview" data-equipment-preview>
    <span class="trial-preview-status" data-preview-status role="status"></span>
  </div>
  ${equipmentNames(kart, character)}`;
}

export class Menu {
  private readonly karts: KartCatalogEntry[];
  private readonly favorites = new Set<string>();
  private characters: CharacterCatalogEntry[] = [];
  private selectedId: string;
  private selectedKartId: string;
  private selectedCharacterId = "";
  private channel: SpeedChannelId = DEFAULT_SPEED_CHANNEL_ID;
  private hudEra: HudEra = "early";
  private engine: PracticeEngine;
  private readonly engineOverride: PracticeEngine | null;
  private shown = false;
  private muted = false;
  private view: HTMLElement | null = null;
  private picker: Picker | null = null;
  private wasmDebugDialog: HTMLDialogElement | null = null;
  private preview: EquipmentPreview | null = null;
  private comboboxes: GfComboboxController | null = null;
  private readonly inventoryPortraits = new InventoryPortraits();

  constructor(
    private root: HTMLElement,
    private tracks: TrackInfo[],
    karts: KartCatalogEntry[],
    private records: Record<string, TrackRecord>,
    private actions: MenuActions,
    private gf3044DebugQuery: URLSearchParams,
  ) {
    this.karts = karts.filter(isSelectableKart);
    const trackId = readSetting(TRACK_STORAGE_KEY);
    this.selectedId = tracks.find((track) => track.id === trackId)?.id ?? tracks[0]?.id ?? "";
    this.selectedKartId = this.findKart(readSetting(KART_STORAGE_KEY))?.id
      ?? this.findKart("cotton1")?.id ?? this.karts[0]?.id ?? "";
    const channel = readSetting(CHANNEL_STORAGE_KEY);
    if (isRoomChannel(channel)) this.channel = channel;
    const hudEra = readSetting(HUD_ERA_STORAGE_KEY);
    if (isHudEra(hudEra)) this.hudEra = hudEra;
    const engine = readSetting(ENGINE_STORAGE_KEY);
    this.engineOverride = practiceEngineOverride(gf3044DebugQuery);
    this.engine = this.engineOverride ?? (isPracticeEngine(engine) ? engine : "kartsim");
    try {
      const saved: unknown = JSON.parse(readSetting(FAVORITES_STORAGE_KEY) ?? "[]");
      if (Array.isArray(saved)) {
        for (const track of tracks) if (saved.includes(track.id)) this.favorites.add(track.id);
      }
    } catch {
      // A malformed favorites list starts empty.
    }
  }

  mount() {
    if (this.view) return;
    this.view = document.createElement("main");
    this.view.className = "p-lobby trial-menu";
    this.root.append(this.view);
    this.comboboxes = new GfComboboxController(this.root, this.onComboboxChange);
    this.root.addEventListener("click", this.onClick);
    this.root.addEventListener("input", this.onInput);
    document.addEventListener("fullscreenchange", this.syncFullscreen);
    window.addEventListener("keydown", this.onKeyDown, { capture: true });
    this.render();
  }

  show(trackId?: string) {
    if (this.shown && trackId && this.tracks.some((track) => track.id === trackId)) {
      this.selectedId = trackId;
    }
    const returning = this.shown;
    this.shown = true;
    this.root.classList.remove("is-hidden");
    this.render();
    if (!returning) this.focusArrival();
  }

  hide() {
    this.comboboxes?.close(false);
    this.root.classList.add("is-hidden");
    this.closePicker(false);
    this.wasmDebugDialog?.close();
    this.preview?.hide();
  }

  getSelectedId() {
    return this.selectedId;
  }

  getSelectedKartId() {
    return this.selectedKartId;
  }

  getPhysicsEngine() {
    return this.engine;
  }

  getSelectedCharacterId() {
    return this.selectedCharacterId;
  }

  setSelected(trackId: string) {
    if (!this.tracks.some((track) => track.id === trackId)) return;
    this.selectedId = trackId;
    saveSetting(TRACK_STORAGE_KEY, trackId);
    this.actions.onSelect(trackId);
    this.render();
  }

  setSelectedKart(kartId: string) {
    if (!this.findKart(kartId)) return;
    this.selectedKartId = kartId;
    saveSetting(KART_STORAGE_KEY, kartId);
    this.actions.onSelectKart(kartId);
    this.render();
  }

  setCharacters(entries: readonly CharacterCatalogEntry[]) {
    this.characters = entries.filter(isSelectableCharacter);
    this.selectedCharacterId = readPersistedCharacterId(this.characters, undefined, this.selectedCharacterId);
    if (this.picker?.kind === "equipment") {
      if (!this.findCharacter(this.picker.draftCharacterId)) this.picker.draftCharacterId = this.selectedCharacterId;
      this.renderPickerPage(this.picker);
      this.syncEquipmentPreview(this.picker);
    }
    this.render();
  }

  setSelectedCharacter(characterId: string, { persist = true } = {}) {
    if (!this.findCharacter(characterId)) return;
    this.selectedCharacterId = characterId;
    if (persist) writePersistedCharacterId(characterId);
    this.render();
  }

  refreshRecords(records: Record<string, TrackRecord>) {
    this.records = records;
    this.render();
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    const button = this.view?.querySelector<HTMLButtonElement>("[data-menu-action=mute]");
    if (!button) return;
    const label = muted ? "开启声音" : "静音";
    button.innerHTML = `${muted ? MUTED_ICON : SPEAKER_ICON}<span class="gf-tool-btn-label">${label}</span>`;
    button.setAttribute("aria-label", label);
    button.setAttribute("aria-pressed", String(muted));
    button.dataset.state = muted ? "muted" : "unmuted";
    button.title = label;
  }

  private syncFullscreen = () => {
    const button = this.view?.querySelector<HTMLButtonElement>("[data-menu-action=fullscreen]");
    if (!button) return;
    const active = Boolean(document.fullscreenElement);
    const label = active ? "退出全屏" : "全屏";
    button.innerHTML = `${active ? FULLSCREEN_EXIT_ICON : FULLSCREEN_ENTER_ICON}<span class="gf-tool-btn-label">${label}</span>`;
    button.setAttribute("aria-label", label);
    button.setAttribute("aria-pressed", String(active));
    button.dataset.state = active ? "fullscreen" : "windowed";
    button.title = label;
  };

  confirm() {
    if (!this.isInteractive() || this.wasmDebugDialog?.open) return;
    const picker = this.picker;
    if (picker) {
      const apply = picker.dialog.querySelector<HTMLButtonElement>("[data-menu-action=apply]");
      if (apply?.disabled) return;
      this.closePicker(false);
      if (picker.kind === "tracks") {
        if (picker.draftId !== this.selectedId) this.setSelected(picker.draftId);
        this.focusAction("tracks");
      } else {
        this.commitEquipment(picker);
        this.focusAction("karts");
      }
    } else if (this.selectedId && this.findKart(this.selectedKartId)) {
      this.actions.onStart(this.selectedId, this.channel, this.hudEra);
    }
  }

  private commitEquipment(picker: EquipmentPicker) {
    const kartChanged = this.selectedKartId !== picker.draftKartId;
    const characterChanged = this.selectedCharacterId !== picker.draftCharacterId;
    this.selectedKartId = picker.draftKartId;
    this.selectedCharacterId = picker.draftCharacterId;
    if (kartChanged) saveSetting(KART_STORAGE_KEY, this.selectedKartId);
    if (characterChanged) writePersistedCharacterId(this.selectedCharacterId);
    if (kartChanged) this.actions.onSelectKart(this.selectedKartId);
    if (characterChanged) this.actions.onSelectCharacter(this.selectedCharacterId);
    this.render();
  }

  private findKart(id: string | null) {
    return this.karts.find((kart) => kart.id === id);
  }

  private findCharacter(id: string | null) {
    return this.characters.find((character) => character.id === id);
  }

  private isInteractive() {
    return this.view !== null &&
      !this.root.closest(".is-hidden, [hidden], [inert], [aria-busy='true']") &&
      !document.documentElement.classList.contains("is-orientation-gate");
  }

  private focusArrival() {
    this.view?.querySelector<HTMLElement>("[data-arrival]")?.focus({ preventScroll: true });
  }

  private focusAction(action: string) {
    this.view?.querySelector<HTMLElement>(`[data-menu-action="${CSS.escape(action)}"]`)
      ?.focus();
  }

  private render() {
    if (!this.view) return;
    this.comboboxes?.close(false);
    const track = this.tracks.find((entry) => entry.id === this.selectedId);
    const kart = this.findKart(this.selectedKartId);
    const character = this.findCharacter(this.selectedCharacterId);
    this.view.dataset.screen = "room";
    this.view.innerHTML = `<div class="trial-frame">
      <header class="trial-header">
        <h1 tabindex="-1" data-arrival>练习计时赛</h1>
        <button type="button" class="trial-back race-secondary" data-menu-action="entry">${actionIcon("entry")}返回入口</button>
        <div class="trial-tools">
          ${renderGfCombobox({
            id: "trial-speed-channel",
            ariaLabel: "速度频道",
            dataAttribute: "data-speed-channel",
            value: this.channel,
            options: SPEED_CHANNEL_OPTIONS,
          })}
          <button type="button" class="gf-tool-btn" data-menu-action="wasm-debug" aria-haspopup="dialog">WASM 调试</button>
          <button type="button" class="gf-tool-btn" data-menu-action="mute"></button>
          <button type="button" class="gf-tool-btn" data-menu-action="fullscreen"></button>
        </div>
      </header>
      ${!track ? '<p role="status">没有可用赛道</p>' : this.renderRoom(track, kart, character)}
    </div>`;
    this.setMuted(this.muted);
    this.syncFullscreen();
    this.showPreview();
  }

  private trackCard(track: TrackInfo) {
    const media = `<img src="/assets/${escape(track.card)}" alt="" fetchpriority="high">
      <span class="trial-course-label" style="--theme-icon:url('${themeIcon(track.id)}')"><strong>${escape(track.name)}</strong></span>`;
    return `<section class="p-course trial-course" aria-label="当前赛道">${media}${difficultyBadge(track.difficulty)}</section>`;
  }

  private renderRoom(track: TrackInfo, kart: KartCatalogEntry | undefined, character: CharacterCatalogEntry | undefined) {
    const record = this.records[raceRecordKey(track.id, this.channel)];
    const bestTime = formatRoomRecord(record?.bestTime);
    const run = record?.bestRun;
    const recordKart = run ? this.findKart(run.kartId) : undefined;
    return `<div class="trial-room">
      <div class="trial-stage">
        <section class="trial-equipment" aria-label="当前装备">${previewMarkup(kart, character)}</section>
        <section class="project-intro" aria-label="项目简介">
          <h2>项目简介</h2>
          <ul>${projectIntro()}</ul>
        </section>
      </div>
      <section class="trial-panel trial-records" aria-label="当前赛道及纪录">
        ${this.trackCard(track)}
        <div class="practice-record-values">
          <h2>目前记录</h2>
          <dl>
            ${recordRow("行驶设定", bestTime ? `${ROOM_SPEED_LABELS[this.channel]} · 个人赛` : null)}
            <div><dt>最高纪录</dt><dd data-room-record="time">${bestTime ?? "—"}</dd></div>
            ${recordRow("卡丁车", recordKart ? displayName(recordKart) : run?.kartId)}
            ${recordRow("撞击次数", run?.collisionCount)}
            ${recordRow("加速次数", run?.nitroCount)}
          </dl>
        </div>
      </section>
      <section class="trial-panel trial-settings" aria-labelledby="trial-settings-title">
        <h2 id="trial-settings-title">设置</h2>
        <div class="practice-setting practice-speed">
          <span>速度</span>
          <div class="practice-switch" role="group" aria-label="国服速度">
            <button type="button" data-room-speed="cn-s7" aria-pressed="${this.channel === "cn-s7"}">标准</button>
            <button type="button" data-room-speed="cn-s4" aria-pressed="${this.channel === "cn-s4"}">无限</button>
          </div>
        </div>
        <div class="practice-setting practice-hud-era">
          <span>HUD 风格</span>
          <div class="practice-switch" role="group" aria-label="HUD 风格">
            <button type="button" data-room-hud-era="early" aria-pressed="${this.hudEra === "early"}">早期</button>
            <button type="button" data-room-hud-era="late" aria-pressed="${this.hudEra === "late"}">后期</button>
          </div>
        </div>
        <div class="practice-setting practice-engine">
          <span>物理内核</span>
          ${this.engineOverride
            ? '<button class="gf-tool-btn" type="button" data-menu-action="wasm-debug" aria-haspopup="dialog">调试配置</button>'
            : renderGfCombobox({
              id: "trial-physics-engine",
              ariaLabel: "物理内核",
              dataAttribute: "data-physics-engine",
              value: this.engine,
              options: [
                { value: "ts", label: "TS" },
                { value: "wasm", label: "WASM" },
                { value: "kartsim", label: "KartSim" },
              ],
              compact: true,
            })}
        </div>
        <div class="practice-setting practice-booster"><span>加速模式</span><strong>个人赛</strong></div>
        <div class="practice-setting practice-ghost"><span>我的幻影</span><strong>无纪录</strong></div>
      </section>
      <div class="trial-room-actions">
        <button type="button" class="trial-start race-start" data-menu-action="start" aria-label="开始 F5" aria-keyshortcuts="F5" ${kart ? "" : "disabled"}><span>开始比赛 <small>F5</small></span></button>
        <button type="button" class="race-secondary" data-menu-action="karts">${actionIcon("kart")}我的物品</button>
        <button type="button" class="race-secondary" data-menu-action="tracks" aria-label="选择赛道，当前 ${escape(track.name)}">${actionIcon("track")}选择赛道</button>
      </div>
    </div>`;
  }

  private openWasmDebugDialog(opener: HTMLButtonElement) {
    if (this.wasmDebugDialog || this.picker) return;
    this.comboboxes?.close(false);
    const query = new URLSearchParams(this.gf3044DebugQuery);
    if (!this.engineOverride) {
      if (this.engine === "ts") query.set("gf3044Wasm", "0");
      if (this.engine === "wasm") query.set("gf3044WasmRaceCore", "1");
    }
    const dialog = createGf3044DebugDialog(query);
    this.wasmDebugDialog = dialog;
    this.root.append(dialog);
    dialog.addEventListener("close", () => {
      this.wasmDebugDialog = null;
      dialog.remove();
      if (this.isInteractive()) opener.focus({ preventScroll: true });
    }, { once: true });
    dialog.showModal();
  }

  private createDialog(kind: Picker["kind"]) {
    const tracks = kind === "tracks";
    const dialog = document.createElement("dialog");
    dialog.className = tracks ? "trial-picker" : "trial-picker trial-equipment-picker";
    dialog.setAttribute("aria-labelledby", "trial-picker-title");
    dialog.innerHTML = `<header class="trial-picker-header">
      <h2 id="trial-picker-title">${tracks ? "选择赛道" : "我的物品"}</h2>
      <button type="button" class="trial-close" data-menu-action="cancel" aria-label="关闭">×</button>
    </header>
    <div class="trial-picker-body" data-picker-body></div>
    <footer class="trial-picker-footer">
      <div class="trial-pagination" aria-label="分页">
        <button type="button" data-menu-action="previous-page" aria-label="上一页">‹</button>
        <span data-page-label aria-live="polite"></span>
        <button type="button" data-menu-action="${tracks ? "next-page" : "more-karts"}" aria-label="下一页">›</button>
      </div>
      <div class="trial-picker-actions">
        <button type="button" class="race-secondary" data-menu-action="cancel">${actionIcon("cancel")}取消</button>
        <button type="button" class="race-secondary" data-menu-action="apply">${actionIcon("confirm")}${tracks ? "确认" : "确定"}</button>
      </div>
    </footer>`;
    dialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      this.closePicker();
    });
    return dialog;
  }

  private openTrackPicker(opener: HTMLElement) {
    const dialog = this.createDialog("tracks");
    const theme = this.tracks.find((track) => track.id === this.selectedId)?.theme ?? "";
    const themes = [...new Set(this.tracks.map((track) => track.theme))];
    const picker: TrackPicker = {
      kind: "tracks", dialog, opener, theme, draftId: this.selectedId, query: "", page: 0,
    };
    const iconByTheme = new Map(this.tracks.map((track) => [track.theme, themeIcon(track.id)]));
    const themeButton = (value: string, label: string) => `<button type="button" data-theme="${escape(value)}" aria-pressed="${value === theme}">
      ${value === FAVORITES ? "" : `<img alt="" src="${iconByTheme.get(value) ?? themeIcon("")}">`}
      <span>${escape(label)}</span></button>`;
    dialog.querySelector("[data-picker-body]")!.innerHTML = `<nav class="trial-tabs trial-themes" aria-label="赛道主题">
      ${themeButton(FAVORITES, "星标赛道")}${themeButton("", "全部赛道")}${themes.map((entry) => themeButton(entry, entry)).join("")}
    </nav>
    <div class="trial-picker-toolbar">
      <span class="gf-search-field">${SEARCH_ICON}<input data-search type="search" aria-label="搜索全部赛道" placeholder="赛道名称或编号" autofocus></span>
      <span class="trial-count" data-track-count aria-live="polite"></span>
    </div>
    <div class="trial-track-grid" data-picker-results></div>`;
    const list = this.matchTracks(picker);
    picker.page = Math.max(0, Math.floor(list.findIndex((track) => track.id === picker.draftId) / TRACK_PAGE_SIZE));
    this.openPicker(picker);
    const results = dialog.querySelector<HTMLElement>("[data-picker-results]")!;
    this.scrollToTrackPage(results, picker.page);
    results.addEventListener("scroll", () => {
      const pages = Array.from(results.querySelectorAll<HTMLElement>(".trial-track-page"));
      const firstBelow = pages.findIndex((page) => page.offsetTop > results.scrollTop + 1);
      const page = firstBelow < 0 ? pages.length - 1 : firstBelow - 1;
      if (page < 0 || page === picker.page) return;
      picker.page = page;
      this.renderPagination(picker, page, pages.length);
    }, { passive: true });
    const tabs = dialog.querySelector<HTMLElement>(".trial-themes")!;
    const active = tabs.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (active) tabs.scrollLeft += Math.max(0, active.getBoundingClientRect().right - tabs.getBoundingClientRect().right + 4);
  }

  private openEquipment(opener: HTMLElement) {
    const dialog = this.createDialog("equipment");
    const picker: EquipmentPicker = {
      kind: "equipment", dialog, opener,
      tab: "karts", views: { karts: { query: "", page: 0 }, characters: { query: "", page: 0 } },
      grade: "all", type: "all", draftKartId: this.selectedKartId, draftCharacterId: this.selectedCharacterId,
    };
    dialog.querySelector("[data-picker-body]")!.innerHTML = `<div class="trial-inventory">
      <section class="trial-equipment trial-draft" aria-label="选装预览" data-draft-preview></section>
      <div class="trial-inventory-catalog">
        <nav class="trial-tabs" aria-label="物品分类">
          <button type="button" data-equipment-tab="karts" aria-pressed="true">卡丁车</button>
          <button type="button" data-equipment-tab="characters" aria-pressed="false">角色</button>
        </nav>
        <div data-equipment-catalog></div>
      </div>
    </div>`;
    this.renderEquipmentTab(picker);
    this.openPicker(picker);
    this.syncEquipmentPreview(picker);
  }

  private openPicker(picker: Picker) {
    this.picker = picker;
    this.renderPickerPage(picker);
    this.root.append(picker.dialog);
    picker.dialog.showModal();
  }

  private closePicker(restoreFocus = true) {
    const picker = this.picker;
    if (!picker) return;
    this.comboboxes?.close(false);
    if (picker.kind === "equipment") this.inventoryPortraits.hide();
    this.picker = null;
    picker.dialog.close();
    picker.dialog.remove();
    if (restoreFocus) {
      this.showPreview();
      if (picker.opener.isConnected) picker.opener.focus({ preventScroll: true });
      else if (picker.opener.dataset.menuAction) this.focusAction(picker.opener.dataset.menuAction);
    }
  }

  private renderEquipmentTab(picker: EquipmentPicker) {
    this.comboboxes?.close(false);
    const isKartTab = picker.tab === "karts";
    const view = picker.views[picker.tab];
    for (const tab of picker.dialog.querySelectorAll<HTMLButtonElement>("[data-equipment-tab]")) {
      tab.setAttribute("aria-pressed", String(tab.dataset.equipmentTab === picker.tab));
    }
    picker.dialog.querySelector("[data-equipment-catalog]")!.innerHTML = `<div class="trial-picker-toolbar">
      ${isKartTab ? `
        ${renderGfCombobox({
          id: "trial-kart-grade",
          ariaLabel: "按分级筛选",
          dataAttribute: "data-kart-grade",
          value: picker.grade,
          options: [{ value: "all", label: "全部分级" }, ...kartFilterOptions("grade", this.karts.map(kart => kart.grade))],
          compact: true,
        })}
        ${renderGfCombobox({
          id: "trial-kart-type",
          ariaLabel: "按类型筛选",
          dataAttribute: "data-kart-type",
          value: picker.type,
          options: [{ value: "all", label: "全部类型" }, ...kartFilterOptions("type", this.karts.map(kart => kart.kartType))],
          compact: true,
        })}` : ""}
      <span class="gf-search-field">${SEARCH_ICON}<input ${isKartTab ? "data-kart-search" : "data-character-search"} type="search" value="${escape(view.query)}"
        aria-label="${isKartTab ? "搜索车辆" : "搜索车手"}" placeholder="${isKartTab ? "名称 / ID / 分级 / 类型" : "名称 / ID"}" autofocus></span>
      <span class="trial-count" ${isKartTab ? "data-kart-count" : "data-character-count"} aria-live="polite"></span>
    </div>
    <div class="trial-inventory-grid" data-picker-results></div>`;
  }

  private matchTracks(picker: TrackPicker) {
    const query = normalizeQuery(picker.query);
    return this.tracks.filter((track) => {
      if (query) return normalizeQuery(track.name).includes(query) || normalizeQuery(track.id).includes(query);
      if (picker.theme === FAVORITES) return this.favorites.has(track.id);
      return !picker.theme || track.theme === picker.theme;
    });
  }

  private renderPickerPage(picker: Picker) {
    const isTrackPicker = picker.kind === "tracks";
    const view = isTrackPicker ? picker : picker.views[picker.tab];
    const isKartTab = !isTrackPicker && picker.tab === "karts";
    const query = normalizeQuery(view.query);
    const tracks = isTrackPicker ? this.matchTracks(picker) : [];
    const karts = isKartTab ? searchKarts(this.karts.filter(kart =>
      (picker.grade === "all" || picker.grade === kartFilterValue("grade", kart.grade)) &&
      (picker.type === "all" || picker.type === kartFilterValue("type", kart.kartType))
    ), view.query) : [];
    const characters = !isTrackPicker && !isKartTab ? this.characters.filter((entry) =>
      [entry.displayName, entry.name, entry.id].some((field) => normalizeQuery(field).includes(query)),
    ) : [];
    const count = tracks.length + karts.length + characters.length;
    const size = isTrackPicker ? TRACK_PAGE_SIZE : EQUIPMENT_PAGE_SIZE;
    const pages = Math.max(1, Math.ceil(count / size));
    view.page = Math.min(Math.max(view.page, 0), pages - 1);
    const start = view.page * size;
    const end = start + size;
    const results = picker.dialog.querySelector<HTMLElement>("[data-picker-results]")!;
    if (isTrackPicker) {
      const groups: string[] = [];
      for (let index = 0; index < count; index += size) {
        groups.push(`<div class="trial-track-page">${tracks.slice(index, index + size).map((track) => this.trackOption(track)).join("")}</div>`);
      }
      results.innerHTML = groups.join("");
      this.scrollToTrackPage(results, view.page);
    } else {
      const items = (isKartTab ? karts : characters).slice(start, end);
      const idAttribute = isKartTab ? "data-kart-id" : "data-character-id";
      results.innerHTML = items.map((item) => `<button type="button" class="trial-item" ${idAttribute}="${escape(item.id)}">
        <span class="inventory-card-portrait" aria-hidden="true"></span>
        <strong>${escape(displayName(item))}</strong>
        <small>${escape(item.id)}</small>
        ${"kartType" in item ? `<span class="trial-kart-badge">${kartBadge(item.grade, item.kartType)}</span>` : ""}
      </button>`).join("");
      this.inventoryPortraits.showPage(results, items);
    }
    const empty = isTrackPicker && picker.theme === FAVORITES && !query ? "暂无星标赛道" :
      isTrackPicker || isKartTab ? "没有匹配项" : "没有可用车手";
    if (count === 0) results.innerHTML = `<p class="trial-empty" data-no-matches role="status">${empty}</p>`;
    const total = isTrackPicker ? this.tracks.length : isKartTab ? this.karts.length : this.characters.length;
    picker.dialog.querySelector(".trial-count")!.textContent = `${count} / ${total}`;
    this.renderPagination(picker, view.page, pages);
    this.updatePickerSelection(picker);
  }

  private scrollToTrackPage(results: HTMLElement, index: number) {
    const page = results.children[index];
    results.scrollTop = page instanceof HTMLElement ? page.offsetTop : 0;
  }

  private renderPagination(picker: Picker, page: number, pages: number) {
    picker.dialog.querySelector("[data-page-label]")!.textContent = `${page + 1} / ${pages}`;
    const prev = picker.dialog.querySelector<HTMLButtonElement>("[data-menu-action=previous-page]")!;
    const next = picker.dialog.querySelector<HTMLButtonElement>("[data-menu-action=next-page], [data-menu-action=more-karts]")!;
    const focus = document.activeElement;
    prev.disabled = page === 0;
    next.disabled = page === pages - 1;
    if (focus === prev && prev.disabled) {
      (next.disabled ? picker.dialog.querySelector<HTMLInputElement>("input") : next)?.focus();
    }
    if (focus === next && next.disabled) {
      (prev.disabled ? picker.dialog.querySelector<HTMLInputElement>("input") : prev)?.focus();
    }
  }

  private trackOption(track: TrackInfo) {
    const favorite = this.favorites.has(track.id);
    return `<div class="trial-track-option">
      <button type="button" data-track-id="${escape(track.id)}">
        <img src="/assets/${escape(track.thumb)}" width="222" height="130" loading="lazy" decoding="async" alt="">
        ${difficultyBadge(track.difficulty)}
        <strong>${escape(track.name)}</strong>
      </button>
      <button class="trial-favorite" type="button" data-favorite-id="${escape(track.id)}"
        aria-pressed="${favorite}" aria-label="星标 ${escape(track.name)}">${favorite ? "★" : "☆"}</button>
    </div>`;
  }

  private updatePickerSelection(picker: Picker) {
    const isTrackPicker = picker.kind === "tracks";
    if (!isTrackPicker) this.inventoryPortraits.selectRider(picker.draftCharacterId);
    for (const button of picker.dialog.querySelectorAll<HTMLButtonElement>("[data-track-id], [data-kart-id], [data-character-id]")) {
      const selected = isTrackPicker ? button.dataset.trackId === picker.draftId :
        button.dataset.kartId === picker.draftKartId || button.dataset.characterId === picker.draftCharacterId;
      button.setAttribute("aria-pressed", String(selected));
    }
    picker.dialog.querySelector<HTMLButtonElement>("[data-menu-action=apply]")!.disabled = isTrackPicker ?
      !this.matchTracks(picker).some((track) => track.id === picker.draftId) :
      !this.findKart(picker.draftKartId) || !this.findCharacter(picker.draftCharacterId) ||
        Boolean(picker.dialog.querySelector("[data-no-matches]"));
  }

  private syncEquipmentPreview(picker: EquipmentPicker) {
    const kart = this.findKart(picker.draftKartId);
    const character = this.findCharacter(picker.draftCharacterId);
    const panel = picker.dialog.querySelector<HTMLElement>("[data-draft-preview]")!;
    if (!panel.firstChild) panel.innerHTML = previewMarkup(kart, character) + '<span class="trial-draft-badge"></span>';
    panel.querySelector(".trial-draft-badge")!.textContent = kart ? kartBadge(kart.grade, kart.kartType) : "";
    panel.querySelector("[data-current-kart-name]")!.textContent = kart ? displayName(kart) : "未选择";
    panel.querySelector("[data-current-character-name]")!.textContent = character ? displayName(character) : "未选择";
    this.showPreview();
  }

  private showPreview() {
    if (!this.isInteractive()) {
      this.preview?.hide();
      return;
    }
    const picker = this.picker?.kind === "equipment" ? this.picker : null;
    const host = (picker?.dialog ?? this.view)?.querySelector<HTMLElement>("[data-equipment-preview]");
    const kart = this.findKart(picker?.draftKartId ?? this.selectedKartId);
    if (!host || !kart) {
      this.preview?.hide();
      return;
    }
    this.preview ??= new EquipmentPreview(this.actions.loadCharacterPreview);
    this.preview.show(host, kart, picker?.draftCharacterId ?? this.selectedCharacterId);
  }

  private onClick = (event: MouseEvent) => {
    const button = (event.target as Element).closest<HTMLButtonElement>("button");
    if (!button || !this.isInteractive() || this.wasmDebugDialog?.open) return;
    const picker = this.picker;
    if (picker && !picker.dialog.contains(button)) return;
    if (button.dataset.menuAction === "entry") {
      returnToEntry();
      return;
    }
    if (picker?.kind === "tracks") {
      if (button.dataset.theme !== undefined) {
        picker.theme = button.dataset.theme;
        picker.query = "";
        picker.page = 0;
        picker.dialog.querySelector<HTMLInputElement>("[data-search]")!.value = "";
        for (const theme of picker.dialog.querySelectorAll<HTMLButtonElement>("[data-theme]")) {
          theme.setAttribute("aria-pressed", String(theme === button));
        }
        this.renderPickerPage(picker);
        return;
      }
      if (button.dataset.trackId) {
        picker.draftId = button.dataset.trackId;
        this.updatePickerSelection(picker);
        return;
      }
      if (button.dataset.favoriteId) {
        const id = button.dataset.favoriteId;
        if (this.favorites.has(id)) this.favorites.delete(id);
        else this.favorites.add(id);
        saveSetting(FAVORITES_STORAGE_KEY, JSON.stringify([...this.favorites]));
        if (picker.theme === FAVORITES && !picker.query) {
          this.renderPickerPage(picker);
          picker.dialog.querySelector<HTMLElement>('[data-theme="favorites"]')?.focus();
        } else {
          const favorite = this.favorites.has(id);
          button.setAttribute("aria-pressed", String(favorite));
          button.textContent = favorite ? "★" : "☆";
        }
        return;
      }
    } else if (picker?.kind === "equipment") {
      const tab = button.dataset.equipmentTab;
      if (tab === "karts" || tab === "characters") {
        picker.tab = tab;
        this.renderEquipmentTab(picker);
        this.renderPickerPage(picker);
        return;
      }
      if (button.dataset.kartId || button.dataset.characterId) {
        if (button.dataset.kartId) picker.draftKartId = button.dataset.kartId;
        if (button.dataset.characterId) picker.draftCharacterId = button.dataset.characterId;
        this.updatePickerSelection(picker);
        this.syncEquipmentPreview(picker);
        return;
      }
    }
    const channel = button.dataset.roomSpeed ?? null;
    if (isRoomChannel(channel)) {
      this.channel = channel;
      saveSetting(CHANNEL_STORAGE_KEY, channel);
      this.render();
      this.view?.querySelector<HTMLElement>(`[data-room-speed="${channel}"]`)?.focus({ preventScroll: true });
      return;
    }
    const hudEra = button.dataset.roomHudEra ?? null;
    if (isHudEra(hudEra)) {
      this.hudEra = hudEra;
      saveSetting(HUD_ERA_STORAGE_KEY, hudEra);
      this.render();
      this.view?.querySelector<HTMLElement>(`[data-room-hud-era="${hudEra}"]`)?.focus({ preventScroll: true });
      return;
    }
    const action = button.dataset.menuAction;
    if (action === "tracks") this.openTrackPicker(button);
    else if (action === "karts") this.openEquipment(button);
    else if (action === "cancel") this.closePicker();
    else if (action === "apply" || action === "start") this.confirm();
    else if (action === "wasm-debug") this.openWasmDebugDialog(button);
    else if (action === "mute") this.setMuted(this.actions.onToggleMute());
    else if (action === "fullscreen") this.actions.onFullscreen();
    else if (picker && (action === "previous-page" || action === "next-page" || action === "more-karts")) {
      const step = action === "previous-page" ? -1 : 1;
      if (picker.kind === "tracks") {
        const results = picker.dialog.querySelector<HTMLElement>("[data-picker-results]")!;
        this.scrollToTrackPage(results, picker.page + step);
      } else {
        picker.views[picker.tab].page += step;
        this.renderPickerPage(picker);
      }
    }
  };

  private onInput = (event: Event) => {
    const target = event.target;
    const picker = this.picker;
    if (!(target instanceof HTMLInputElement) || target.type !== "search" || !picker?.dialog.contains(target)) return;
    const view = picker.kind === "tracks" ? picker : picker.views[picker.tab];
    view.query = target.value;
    view.page = 0;
    this.renderPickerPage(picker);
  };

  private onComboboxChange = (trigger: HTMLButtonElement, value: string) => {
    if (!this.isInteractive()) return;
    if (trigger.matches("[data-speed-channel]") && isRoomChannel(value)) {
      this.channel = value;
      saveSetting(CHANNEL_STORAGE_KEY, this.channel);
      this.render();
      this.view?.querySelector<HTMLElement>("[data-speed-channel]")?.focus({ preventScroll: true });
    } else if (trigger.matches("[data-physics-engine]") && isPracticeEngine(value)) {
      this.engine = value;
      saveSetting(ENGINE_STORAGE_KEY, value);
    } else if (this.picker?.kind === "equipment" && trigger.matches("[data-kart-grade], [data-kart-type]")) {
      if (trigger.matches("[data-kart-grade]")) this.picker.grade = value;
      else this.picker.type = value;
      this.picker.views.karts.page = 0;
      this.renderPickerPage(this.picker);
      trigger.focus({ preventScroll: true });
    }
  };

  private onKeyDown = (event: KeyboardEvent) => {
    if (!this.isInteractive() || event.defaultPrevented || event.isComposing) return;
    if (this.wasmDebugDialog?.open) {
      if (event.key === "F5") event.preventDefault();
      return;
    }
    if (this.comboboxes?.handleKeyDown(event)) return;
    if (event.key === "F5" &&
      !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey) {
      event.preventDefault();
      if (!event.repeat && !this.picker) this.confirm();
      return;
    }
    if (event.repeat) return;
    if (event.key === "Escape" && this.picker) {
      event.preventDefault();
      if (this.picker) this.closePicker();
      return;
    }
    if (this.picker && event.target instanceof HTMLInputElement && event.target.type === "search" &&
      (event.key === "Enter" || event.key === "ArrowDown")) {
      event.preventDefault();
      const results = this.picker.dialog.querySelector("[data-picker-results]");
      const currentPage = this.picker.kind === "tracks" ? results?.children[this.picker.page] : results;
      const option = this.picker.kind === "tracks" ? "[data-track-id]" : "button";
      const candidate = currentPage?.querySelector<HTMLElement>(`${option}[aria-pressed=true]`) ??
        currentPage?.querySelector<HTMLElement>(option);
      candidate?.focus();
    }
  };
}
