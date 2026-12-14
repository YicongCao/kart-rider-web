import {
  GF3044_DEBUG_FLAGS,
  GF3044_DEBUG_GROUPS,
  GF3044_DEBUG_STORAGE_KEY,
  GF3044_LEGACY_CONTROLS,
  GF3044_LEGACY_WRITERS,
  getGf3044DebugMode,
  getGf3044DebugParams,
  gf3044DebugUrl,
  resolveGf3044DebugRuntime,
} from "../game/gf3044-debug-settings";
import { parseGf3044Flag } from "../game/gf3044-wasm-flags";

const modes = [["", "默认"], ["1", "开启"], ["0", "关闭"]] as const;

function flagRow({ key, label }: typeof GF3044_DEBUG_FLAGS[number]) {
  return `<tr>
  <th scope="row" id="debug-${key}-label">${label}</th>
  <td><div class="gf3044-debug-modes" role="radiogroup" aria-labelledby="debug-${key}-label"
    aria-describedby="debug-${key}-effective" data-debug-flag="${key}">
    ${modes.map(([value, text]) => {
      const id = `debug-${key}-${value || "default"}`;
      return `<input type="radio" name="${key}" id="${id}" value="${value}"><label for="${id}">${text}</label>`;
    }).join("")}
  </div></td>
  <td><span id="debug-${key}-effective" data-debug-effective="${key}" aria-live="polite"></span></td>
</tr>`;
}

function flagTable(body: string[], label: string) {
  return `<table aria-label="${label}">
    <thead><tr><th scope="col" colspan="2">${label}</th><th scope="col" data-effective-heading>实际生效</th></tr></thead>
    <tbody>${body.join("")}</tbody>
  </table>`;
}

export function createGf3044DebugDialog(current: URLSearchParams): HTMLDialogElement {
  const draft = getGf3044DebugParams(current);
  const initial = draft.toString();
  const dialog = document.createElement("dialog");
  dialog.className = "gf3044-debug-dialog";
  dialog.setAttribute("aria-labelledby", "gf3044-debug-title");
  dialog.innerHTML = `<header>
    <h2 id="gf3044-debug-title">WASM 调试</h2>
    <form method="dialog"><button type="submit">关闭</button></form>
  </header>
  <div class="gf3044-debug-body">
    <div aria-live="polite"><ul data-debug-warnings hidden></ul></div>
    <div class="gf3044-debug-flags">
      ${GF3044_DEBUG_GROUPS.map(({ flags, label }) => flagTable(flags.map(flagRow), label)).join("")}
    </div>
  </div>
  <footer>
    <p role="status" data-debug-status hidden></p>
    <input aria-label="调试链接" data-debug-copy-value readonly hidden>
    <div class="gf3044-debug-actions">
      <button type="button" data-debug-action="reset">恢复默认</button>
      <button type="button" data-debug-action="enable-all">全部开启</button>
      <button type="button" data-debug-action="race-core">仅竞赛内核</button>
      <button type="button" data-debug-action="copy">复制调试链接</button>
      <button type="button" class="gf-tool-btn" data-debug-action="apply">应用并刷新</button>
    </div>
  </footer>`;

  const warnings = dialog.querySelector<HTMLUListElement>("[data-debug-warnings]")!;
  const status = dialog.querySelector<HTMLElement>("[data-debug-status]")!;
  const manualCopy = dialog.querySelector<HTMLInputElement>("[data-debug-copy-value]")!;
  const fields = GF3044_DEBUG_FLAGS.map((flag) => ({
    flag,
    radios: Array.from(dialog.querySelectorAll<HTMLInputElement>(`input[name="${flag.key}"]`)),
    output: dialog.querySelector<HTMLElement>(`[data-debug-effective="${flag.key}"]`)!,
  }));

  function showStatus(message: string) {
    status.textContent = message;
    status.hidden = !message;
  }

  function render() {
    const effective = resolveGf3044DebugRuntime(draft);
    const messages: string[] = [];
    const unified = parseGf3044Flag(draft.get("gf3044Wasm"));
    const pair = parseGf3044Flag(draft.get("gf3044WasmPhysics"));
    const raceCoreRequested = parseGf3044Flag(draft.get("gf3044WasmRaceCore")) === true;
    const overriddenByTotal: string[] = [];
    const overriddenByPair: string[] = [];
    for (const { flag, radios, output } of fields) {
      const { key, label } = flag;
      const mode = getGf3044DebugMode(draft, flag);
      for (const radio of radios) radio.checked = radio.value === mode;
      const on = effective[key];
      output.dataset.on = String(on);
      let effectiveLabel = on ? key === "gf3044CoreShadow" ? "仅诊断" : "开启" : "关闭";
      if (mode === "invalid") messages.push(`${label}的 URL 值无效。`);
      if (draft.getAll(key).length > 1) messages.push(`${label}有重复参数，首个值生效。`);
      if (!GF3044_LEGACY_CONTROLS && GF3044_LEGACY_WRITERS.has(key)) {
        effectiveLabel = "已停用";
      } else if (mode !== "" && mode !== "invalid" && (mode === "1") !== on) {
        if (raceCoreRequested && GF3044_LEGACY_WRITERS.has(key)) {
          effectiveLabel = "与内核互斥";
        } else if (key === "gf3044WasmAttitudeWriter" || key === "gf3044WasmRaceCore" ||
          key === "gf3044WasmVehicleStep" || key === "gf3044WasmSceneRay" || key === "gf3044WasmSupport") {
          const blockers = [unified === false && "总开关", pair === false && "物理对"].filter(Boolean);
          effectiveLabel = `${blockers.join("、")}已关闭`;
        } else if (key === "gf3044WasmDriveCamera") {
          effectiveLabel = "Chase 已覆盖";
        } else if (unified !== null && (key === "gf3044WasmPhysics" || key === "gf3044WasmGauge" ||
          key === "gf3044WasmKernel" || key === "gf3044WasmDrivetrain")) {
          overriddenByTotal.push(label);
        } else if (pair !== null && (key === "gf3044WasmKernel" || key === "gf3044WasmDrivetrain")) {
          overriddenByPair.push(label);
        }
      }
      if (output.textContent !== effectiveLabel) output.textContent = effectiveLabel;
    }
    if (overriddenByTotal.length) {
      messages.push(`三核总开关${unified ? "开启" : "关闭"}已覆盖${overriddenByTotal.join("、")}。`);
    }
    if (overriddenByPair.length) messages.push(`物理对已覆盖${overriddenByPair.join("、")}。`);
    if (draft.get("gf3044WasmTrackMechanics") === "1" && !effective.gf3044WasmTrackMechanics) {
      const blockedBy = [!effective.gf3044DirectionJump && "方向跳板未开启",
        unified === false && "三核总开关已关闭", draft.get("gf3044WasmPhysics") === "0" && "物理对已关闭"].filter(Boolean);
      messages.push(`赛道机制未生效，${blockedBy.join("、")}。`);
    }
    if (parseGf3044Flag(draft.get("gf3044WasmCollision")) === true && !effective.gf3044WasmCollision) {
      const blockedBy = [unified === false && "三核总开关已关闭", pair === false && "物理对已关闭"].filter(Boolean);
      messages.push(`碰撞未生效，${blockedBy.join("、")}。`);
    }
    if (effective.gf3044WasmRaceCore) {
      const writers = GF3044_DEBUG_FLAGS.filter(({ key }) => effective[key] && [
        "gf3044WasmKernel", "gf3044WasmDrivetrain", "gf3044WasmGauge", "gf3044WasmCollision",
        "gf3044WasmFrameClock", "gf3044WasmTrackMechanics",
      ].includes(key)).map(({ label }) => label);
      if (writers.length) messages.push(`竞赛内核接管后将覆盖${writers.join("、")}。`);
      if (effective.gf3044WasmCamera) {
        messages.push("竞赛内核相机就绪后将在比赛中接管 Chase 相机。");
      }
    }
    if (effective.gf3044WasmAttitude && effective.gf3044WasmAttitudeWriter) {
      messages.push("姿态写回优先于姿态计算观察。");
    }
    warnings.replaceChildren(...messages.map((message) => {
      const item = document.createElement("li");
      item.textContent = message;
      return item;
    }));
    warnings.hidden = messages.length === 0;
    const applied = getGf3044DebugParams(draft).toString() === initial;
    for (const heading of dialog.querySelectorAll("[data-effective-heading]")) {
      heading.textContent = applied ? "实际生效" : "应用后生效";
    }
  }

  function apply(params: URLSearchParams) {
    const url = gf3044DebugUrl(window.location.href, params);
    const persisted = getGf3044DebugParams(url.searchParams);
    try {
      if (persisted.size) window.localStorage.setItem(GF3044_DEBUG_STORAGE_KEY, persisted.toString());
      else window.localStorage.removeItem(GF3044_DEBUG_STORAGE_KEY);
    } catch {
      showStatus("无法保存调试设置。");
      return;
    }
    if (url.href === window.location.href) window.location.reload();
    else window.location.replace(url.href);
  }

  dialog.addEventListener("change", (event) => {
    const radio = event.target;
    if (!(radio instanceof HTMLInputElement) || radio.type !== "radio" || !radio.checked) return;
    const { name: key, value } = radio;
    if (value) draft.set(key, value);
    else draft.delete(key);
    manualCopy.hidden = true;
    showStatus("");
    render();
  });
  dialog.querySelector("[data-debug-action=apply]")!.addEventListener("click", () => apply(draft));
  dialog.querySelector("[data-debug-action=reset]")!.addEventListener("click", () => apply(new URLSearchParams()));
  dialog.querySelector("[data-debug-action=race-core]")!.addEventListener("click", () => {
    apply(new URLSearchParams({ gf3044WasmRaceCore: "1" }));
  });
  dialog.querySelector("[data-debug-action=enable-all]")!.addEventListener("click", () => {
    for (const { key } of GF3044_DEBUG_FLAGS) draft.set(key, "1");
    manualCopy.hidden = true;
    render();
    apply(draft);
  });
  dialog.querySelector("[data-debug-action=copy]")!.addEventListener("click", async () => {
    const { href } = gf3044DebugUrl(window.location.href, draft, true);
    try {
      await navigator.clipboard.writeText(href);
      showStatus("已复制调试链接。");
    } catch {
      manualCopy.value = href;
      manualCopy.hidden = false;
      manualCopy.focus();
      manualCopy.select();
      showStatus("请手动复制调试链接。");
    }
  });
  render();
  const firstGroup = fields[0].radios;
  (firstGroup.find((radio) => radio.checked) ?? firstGroup[0]).autofocus = true;
  return dialog;
}
