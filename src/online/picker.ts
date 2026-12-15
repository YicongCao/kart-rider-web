import { loadKartCatalog } from "../game/kart-catalog";
import { InventoryPortraits } from "../ui/inventory-portraits";
import { kartBadge, kartFilterOptions, kartFilterValue, searchKarts } from "../ui/kart-labels";
import { button, element } from "./ui";

interface Item {
  id: string;
  name: string;
  previewUrl?: string;
  theme?: string;
  laps?: number;
  grade?: number;
  type?: number;
}

export interface Catalog {
  build: string;
  tracks: Item[];
  karts: Item[];
}

export function pick(page: HTMLElement, items: Item[], track: boolean, current: string, confirm: (id: string) => void) {
  const dialog = element("dialog", "duel-picker");
  const title = track ? "选择赛道" : "我的物品";
  dialog.setAttribute("aria-label", title);
  const header = element("header", "duel-filters");
  const portraits = track ? null : new InventoryPortraits();
  const catalog = portraits ? loadKartCatalog().catch(() => null) : null;
  const filters: { select: HTMLSelectElement; field: "theme" | "grade" | "type" }[] = [];
  function filter(field: "theme" | "grade" | "type", label: string) {
    const select = element("select", "");
    select.setAttribute("aria-label", label);
    select.append(new Option("全部" + label, ""));
    if (field === "theme") {
      const themes = new Set(items.map(item => item.theme));
      for (const theme of [...themes].sort((a, b) => String(a).localeCompare(String(b), "zh", { numeric: true }))) {
        if (theme) select.append(new Option(theme, theme));
      }
    } else {
      for (const option of kartFilterOptions(field, items.map(item => item[field]))) {
        select.append(new Option(option.label, option.value));
      }
    }
    select.onchange = render;
    filters.push({ select, field });
    header.append(select);
  }
  if (track) filter("theme", "主题");
  else {
    filter("type", "类型");
    filter("grade", "分级");
  }
  const input = element("input", "");
  input.type = "search";
  input.placeholder = track ? "名称 / ID" : "名称 / ID / 分级 / 类型";
  input.setAttribute("aria-label", track ? "搜索赛道" : "搜索车辆");
  input.oninput = render;
  header.append(input);
  const options = element("div", "duel-options");
  const footer = element("footer", "");
  const preview = element("strong", "duel-draft");
  preview.setAttribute("aria-live", "polite");
  let draft = current;
  function choose(item: Item) {
    draft = item.id;
    const details = track ? (item.laps ? item.laps + " 圈" : "") : kartBadge(item.grade, item.type);
    preview.textContent = [item.name, details].filter(Boolean).join("　");
    preview.title = preview.textContent + " · " + item.id;
    apply.disabled = false;
  }
  const selected = items.find(item => item.id === current);
  const pageSize = track ? 24 : 12;
  let offset = 0;
  const previous = button("prev", "上一页", () => renderPage(offset - pageSize));
  const next = button("next", "下一页", () => renderPage(offset + pageSize));
  const apply = button("confirm", "确定", () => {
    dialog.close();
    if (draft !== current) confirm(draft);
  });
  if (selected) choose(selected);
  footer.append(preview, previous, next, button("cancel", "取消", () => dialog.close()), apply);
  function render() {
    renderPage(0);
  }
  function renderPage(start: number) {
    offset = start;
    options.replaceChildren();
    options.scrollTop = 0;
    const query = input.value.toLowerCase().replace(/\s/g, "");
    const filtered = items.filter(item =>
      filters.every(({ select, field }) => !select.value ||
        select.value === (field === "theme" ? item.theme : kartFilterValue(field, item[field]))));
    const matchesFilter = track ? filtered.filter(item => [item.id, item.name, item.theme].some(
      field => field?.replace(/\s/g, "").toLowerCase().includes(query))) : searchKarts(filtered, input.value);
    apply.disabled = !matchesFilter.some(item => item.id === draft);
    previous.hidden = next.hidden = matchesFilter.length <= pageSize;
    previous.disabled = offset === 0;
    next.disabled = offset + pageSize >= matchesFilter.length;
    for (const item of matchesFilter.slice(offset, offset + pageSize)) {
      const option = element("button", "");
      option.dataset.id = item.id;
      option.title = item.name + " · " + item.id;
      option.setAttribute("aria-pressed", String(item.id === draft));
      option.append(element("span", "duel-option-name", item.name));
      if (!track) {
        option.dataset.kartId = item.id;
        const portrait = element("span", "inventory-card-portrait");
        portrait.setAttribute("aria-hidden", "true");
        option.append(portrait);
      } else if (item.previewUrl) {
        const image = element("img", "");
        image.alt = "";
        image.loading = "lazy";
        image.src = item.previewUrl;
        option.append(image);
      }
      const badge = track ? (item.laps ? item.laps + " 圈" : "") : kartBadge(item.grade, item.type);
      option.append(element("small", "", badge));
      option.onclick = () => {
        options.querySelector("[aria-pressed=true]")?.setAttribute("aria-pressed", "false");
        option.setAttribute("aria-pressed", "true");
        choose(item);
      };
      options.append(option);
    }
    if (!options.childElementCount) options.append(element("p", "", "没有匹配项"));
    // Only the server's allowed IDs have slots in this page. Use the local
    // model index for the same animation metadata as the practice inventory.
    if (catalog && portraits) void catalog.then(index => {
      if (dialog.open && index) portraits.showPage(options, index.karts);
    });
  }
  dialog.append(element("h2", "", title), header, options, footer);
  dialog.onclose = () => {
    portraits?.hide();
    dialog.remove();
  };
  page.append(dialog);
  render();
  dialog.showModal();
}
