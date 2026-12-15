import "./style.css";
import modeIcons from "./ui/mode-icons.svg?raw";
import { showEntry } from "./ui/entry";
import { Game } from "./game/game";
import { installBitmapUiFont } from "./ui/bitmap-ui-font";
import { OrientationGate } from "./ui/orientation-gate";

const canvas = document.querySelector<HTMLCanvasElement>("#game-canvas");
const app = document.querySelector<HTMLElement>("#app");

if (!canvas || !app) {
  throw new Error("页面结构缺失");
}

app.innerHTML = `
  ${modeIcons}
  <div class="boot-screen" id="boot-screen">
    <div class="boot-mark">
      <span>KR</span>
      <strong>跑跑卡丁车</strong>
    </div>
    <div class="boot-bar"><i></i></div>
  </div>
  <div id="menu-root"></div>
  <div id="game-ui"></div>
`;

const menuRoot = document.querySelector<HTMLElement>("#menu-root");
const gameUiRoot = document.querySelector<HTMLElement>("#game-ui");

if (!menuRoot || !gameUiRoot) {
  throw new Error("页面结构缺失");
}

async function start(canvas: HTMLCanvasElement, menu: HTMLElement, ui: HTMLElement) {
  const params = new URLSearchParams(location.search);
  if (import.meta.env.MODE === "online" && params.has("duel")) {
    const { requireAccount } = await import("./online/account");
    const account = await requireAccount(menu);
    const { startDuel } = await import("./online/client");
    startDuel(canvas, menu, ui, account);
    return;
  }
  if (params.has("duel") || params.get("trial") !== "1") {
    showEntry(menu);
    return;
  }
  const game = new Game(canvas, menu, ui);
  new OrientationGate({
    onSuspend: () => game.suspendForOrientation(),
    onResume: () => game.resumeFromOrientation(),
  });
  await game.init();
}

// A phone's software keyboard may resize only the visual viewport.
const viewport = window.visualViewport;
if (viewport) {
  const updateBounds = () => {
    const style = document.documentElement.style;
    style.setProperty("--viewport-top", viewport.offsetTop + "px");
    style.setProperty("--viewport-left", viewport.offsetLeft + "px");
    style.setProperty("--viewport-height", viewport.height + "px");
    style.setProperty("--viewport-width", viewport.width + "px");
  };
  viewport.addEventListener("resize", updateBounds);
  viewport.addEventListener("scroll", updateBounds);
  updateBounds();
}

installBitmapUiFont();
start(canvas, menuRoot, gameUiRoot)
  .then(() => {
    document.querySelector("#boot-screen")?.remove();
  })
  .catch((error: unknown) => {
    const boot = document.querySelector<HTMLElement>("#boot-screen");
    if (boot) {
      boot.innerHTML = `
        <div class="boot-mark"><span>!</span><strong>页面加载失败</strong></div>
        <p class="boot-error">${error instanceof Error ? error.message : "未知错误"}</p>
        <button type="button" class="primary-button" onclick="location.reload()">重试</button>
      `;
    }
  });
