import {
  GF3044_DEBUG_FLAGS,
  GF3044_DEBUG_STORAGE_KEY,
  getGf3044DebugMode,
  getGf3044DebugParams,
  gf3044DebugUrl,
  resolveGf3044DebugRuntime,
} from "../game/gf3044-debug-settings";
import { parseGf3044Flag } from "../game/gf3044-wasm-flags";

const rows = GF3044_DEBUG_FLAGS.map(({ key, label }, index) => `<tr>
  <th scope="row"><label for="debug-${key}">${label}</label></th>
  <td><select id="debug-${key}" data-debug-flag="${key}" aria-describedby="debug-${key}-effective"${index === 0 ? " autofocus" : ""}>
    <option value="invalid" disabled hidden>无效值</option>
    <option value="">默认</option><option value="1">开启</option><option value="0">关闭</option>
  </select></td>
  <td><span id="debug-${key}-effective" data-debug-effective="${key}"></span></td>
</tr>`);

function flagTable(body: string[], label: string) {
  return `<table aria-label="${label}">
    <thead><tr><th scope="col">开关</th><th scope="col">设定</th><th scope="col" data-effective-heading>实际生效</th></tr></thead>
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
      ${flagTable(rows.slice(0, 6), "核心与相机")}
      ${flagTable(rows.slice(6), "帧时钟、赛道与诊断")}
    </div>
  </div>
  <footer>
    <p role="status" data-debug-status hidden></p>
    <input aria-label="调试链接" data-debug-copy-value readonly hidden>
    <div class="gf3044-debug-actions">
      <button type="button" data-debug-action="reset">恢复默认</button>
      <button type="button" data-debug-action="copy">复制调试链接</button>
      <button type="button" class="gf-tool-btn" data-debug-action="apply">应用并刷新</button>
    </div>
  </footer>`;

  const warnings = dialog.querySelector<HTMLUListElement>("[data-debug-warnings]")!;
  const status = dialog.querySelector<HTMLElement>("[data-debug-status]")!;
  const manualCopy = dialog.querySelector<HTMLInputElement>("[data-debug-copy-value]")!;
  const fields = GF3044_DEBUG_FLAGS.map((flag) => ({
    flag,
    select: dialog.querySelector<HTMLSelectElement>(`[data-debug-flag="${flag.key}"]`)!,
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
    const overriddenByTotal: string[] = [];
    const overriddenByPair: string[] = [];
    for (const { flag, select, output } of fields) {
      const { key, label } = flag;
      const mode = getGf3044DebugMode(draft, flag);
      select.value = mode;
      const on = effective[key];
      output.dataset.on = String(on);
      output.textContent = on ? key === "gf3044CoreShadow" ? "仅诊断" : "开启" : "关闭";
      if (mode === "invalid") messages.push(`${label}的 URL 值无效。`);
      if (draft.getAll(key).length > 1) messages.push(`${label}有重复参数，首个值生效。`);
      if (mode !== "" && mode !== "invalid" && (mode === "1") !== on) {
        if (unified !== null && (key === "gf3044WasmPhysics" || key === "gf3044WasmGauge" ||
          key === "gf3044WasmKernel" || key === "gf3044WasmDrivetrain")) {
          overriddenByTotal.push(label);
        } else if (pair !== null && (key === "gf3044WasmKernel" || key === "gf3044WasmDrivetrain")) {
          overriddenByPair.push(label);
        }
      }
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
    warnings.replaceChildren(...messages.map((message) => {
      const item = document.createElement("li");
      item.textContent = message;
      return item;
    }));
    warnings.hidden = messages.length === 0;
    for (const heading of dialog.querySelectorAll("[data-effective-heading]")) {
      heading.textContent = draft.toString() === initial ? "实际生效" : "应用后生效";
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
    const field = fields.find(({ select }) => select === event.target);
    if (!field) return;
    const { flag: { key }, select } = field;
    if (select.value) draft.set(key, select.value);
    else draft.delete(key);
    manualCopy.hidden = true;
    showStatus("");
    render();
  });
  dialog.querySelector("[data-debug-action=apply]")!.addEventListener("click", () => apply(draft));
  dialog.querySelector("[data-debug-action=reset]")!.addEventListener("click", () => apply(new URLSearchParams()));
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
  return dialog;
}
