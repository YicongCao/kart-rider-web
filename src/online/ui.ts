import { actionIcon } from "../ui/action-art";

export function element<Tag extends keyof HTMLElementTagNameMap>(tag: Tag, className: string, text?: string) {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function button(action: string, label: string, click?: () => void) {
  const control = element("button", "duel-button");
  if (["start", "create", "ready", "rematch"].includes(action)) {
    control.classList.add("race-start");
    control.append(element("span", "", label));
  } else {
    control.innerHTML = actionIcon(action);
    control.append(label);
  }
  control.type = action === "join" ? "submit" : "button";
  control.dataset.duelAction = action;
  if (click) control.onclick = click;
  return control;
}

export function show(root: HTMLElement, screen: string, title: string, content: HTMLElement, footer: HTMLElement) {
  const page = element("main", "duel-page");
  page.dataset.duelScreen = screen;
  const frame = element("div", "duel-frame");
  const heading = element("h1", "", title);
  heading.tabIndex = -1;
  const header = element("header", "duel-heading");
  header.append(heading);
  frame.append(header, content, footer);
  page.append(frame);
  root.classList.remove("is-hidden");
  root.hidden = false;
  root.replaceChildren(page);
  heading.focus({ preventScroll: true });
  return page;
}

export function detail(target: HTMLElement, title: string, text: string) {
  const dialog = element("dialog", "duel-detail");
  dialog.setAttribute("aria-label", title);
  dialog.append(element("h2", "", title), element("div", "", text),
    button("close", "返回", () => dialog.close()));
  dialog.onclose = () => dialog.remove();
  target.closest(".duel-page")!.append(dialog);
  dialog.showModal();
}

export const teams = ["#1471db", "#da4040", "#147755", "#7844bd", "#b54d08", "#006f86", "#b0367a", "#475674"];

export function driver(nickname: string, self: boolean) {
  const name = element("span", "duel-driver");
  name.append(element("b", "", nickname));
  if (self) name.append(element("span", "duel-me", "我"));
  return name;
}
