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

function matches(item: Item, query: string) {
  const terms = [item.id, item.name, item.theme];
  if (item.grade != null) terms.push("G" + item.grade, "分级" + item.grade, "等级" + item.grade);
  if (item.type != null) terms.push("T" + item.type, "类型" + item.type);
  return terms.join("").replace(/\s/g, "").toLowerCase().includes(query);
}

export function pick(page: HTMLElement, items: Item[], track: boolean, current: string, confirm: (id: string) => void) {
  const dialog = element("dialog", "duel-picker");
  const title = track ? "选择赛道" : "我的物品";
  dialog.setAttribute("aria-label", title);
  const header = element("header", "");
  header.append(element("h2", "", title));
  const filters: { select: HTMLSelectElement; field: "theme" | "grade" | "type" }[] = [];
  function filter(field: "theme" | "grade" | "type", label: string) {
    const select = element("select", "");
    select.setAttribute("aria-label", label);
    select.append(new Option("全部" + label, ""));
    const values = new Set(items.map(item => item[field]));
    for (const value of [...values].sort((a, b) => String(a).localeCompare(String(b), "zh", { numeric: true }))) {
      if (value != null) select.append(new Option(field === "theme" ? String(value) : label + value, String(value)));
    }
    select.onchange = render;
    filters.push({ select, field });
    header.append(select);
  }
  if (track) filter("theme", "主题");
  else {
    filter("grade", "分级");
    filter("type", "类型");
  }
  const input = element("input", "");
  input.type = "search";
  input.placeholder = "名称 / ID";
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
    preview.textContent = item.name + (item.laps ? "　" + item.laps + " 圈" : "　" + item.id);
    preview.title = preview.textContent;
  }
  const selected = items.find(item => item.id === current);
  if (selected) choose(selected);
  const pageSize = 24;
  let offset = 0;
  const previous = button("prev", "上一页", () => renderPage(offset - pageSize));
  const next = button("next", "下一页", () => renderPage(offset + pageSize));
  footer.append(preview, previous, next, button("cancel", "取消", () => dialog.close()), button("confirm", "确定", () => {
    dialog.close();
    if (draft !== current) confirm(draft);
  }));
  function render() {
    renderPage(0);
  }
  function renderPage(start: number) {
    offset = start;
    options.replaceChildren();
    options.scrollTop = 0;
    const query = input.value.toLowerCase().replace(/\s/g, "");
    const matchesFilter = items.filter(item =>
      filters.every(({ select, field }) => !select.value || select.value === String(item[field])) &&
      (!query || matches(item, query)));
    previous.hidden = next.hidden = matchesFilter.length <= pageSize;
    previous.disabled = offset === 0;
    next.disabled = offset + pageSize >= matchesFilter.length;
    for (const item of matchesFilter.slice(offset, offset + pageSize)) {
      const option = element("button", "");
      option.dataset.id = item.id;
      option.title = item.name + " · " + item.id;
      option.setAttribute("aria-pressed", String(item.id === draft));
      if (item.previewUrl) {
        const image = element("img", "");
        image.alt = "";
        image.loading = "lazy";
        image.src = item.previewUrl;
        option.append(image);
      }
      option.append(element("span", "", item.name));
      if (!track) option.append(element("small", "", item.id));
      option.onclick = () => {
        options.querySelector("[aria-pressed=true]")?.setAttribute("aria-pressed", "false");
        option.setAttribute("aria-pressed", "true");
        choose(item);
      };
      options.append(option);
    }
    if (!options.childElementCount) options.append(element("p", "", "没有匹配项"));
  }
  dialog.append(header, options, footer);
  dialog.onclose = () => dialog.remove();
  page.append(dialog);
  render();
  dialog.showModal();
}
