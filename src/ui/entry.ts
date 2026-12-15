import "./entry.css";
import { OrientationGate } from "./orientation-gate";

function modeLabel(crest: string, name: string, disabled = false) {
  return `<svg class="mode-crest" aria-hidden="true"><use href="#mode-${crest}"/></svg><b>${name}</b>
    <svg class="mode-icon" aria-hidden="true"><use href="#mode-${disabled ? "lock" : "arrow"}"/></svg>`;
}

export function returnToEntry() {
  location.assign(location.pathname + outlineOption("?"));
}

function outlineOption(prefix: string) {
  return new URLSearchParams(location.search).get("gf3044ModelOutline") === "0" ? prefix + "gf3044ModelOutline=0" : "";
}

export function showEntry(root: HTMLElement) {
  const online = import.meta.env.MODE === "online";
  root.innerHTML = `<main class="mode-entry" aria-label="选择比赛模式">
    <nav aria-label="比赛模式">
      <button type="button" data-duel-entry>${modeLabel("flags", "多人竞速赛")}</button>
      <button type="button" data-trial-entry data-menu-action="room">${modeLabel("clock", "单人计时赛")}</button>
      <button type="button" disabled aria-describedby="items-status">${modeLabel("box", "多人道具赛", true)}</button>
      <span id="items-status" hidden>暂未开放</span>
    </nav>
  </main>`;
  const race = root.querySelector<HTMLButtonElement>("[data-duel-entry]")!;
  race.onclick = () => {
    const code = new URLSearchParams(location.search).get("duel")?.trim().toUpperCase() ?? "";
    const destination = /^[A-Z2-9]{6}$/.test(code) ? "?duel=" + code : "?duel";
    location.assign((online ? "" : "https://kart.yicong.me/") + destination + outlineOption("&"));
  };
  root.querySelector<HTMLButtonElement>("[data-trial-entry]")!.onclick = () => {
    const url = new URL(location.href);
    url.searchParams.delete("duel");
    url.searchParams.set("trial", "1");
    location.assign(url);
  };
  race.focus();
  new OrientationGate({ onSuspend() {}, onResume() {} });
}
