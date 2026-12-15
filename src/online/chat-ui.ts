import "./chat-ui.css";
import { CHAT_HISTORY, parseChat, type ChatMessage } from "./protocol";
import { button, element } from "./ui";

export const QUICK_MESSAGES = [
  "大家好，请多关照！", "请稍等，我换辆车。",
  "房主，换张图好吗？", "我准备好啦！",
  "人齐啦，开跑吧！", "高手啊，佩服佩服！",
  "再来一局吧！", "谢谢大家，下次见！",
] as const;

const icons = {
  chat: "M4 4H20Q22 4 22 6V15Q22 17 20 17H12L6 22V17H4Q2 17 2 15V6Q2 4 4 4Z M7 10H7.2M12 10H12.2M17 10H17.2",
  "chat-quick": "M13 2 4 14H11L10 22 21 9H13Z",
  "chat-send": "M2 10 22 3 15 22 11 14ZM11 14 22 3",
};

function chatButton(action: keyof typeof icons, label: string, click: () => void) {
  const control = button(action, label, click);
  const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  icon.setAttribute("aria-hidden", "true");
  icon.setAttribute("viewBox", "0 0 24 24");
  const path = document.createElementNS(icon.namespaceURI, "path");
  path.setAttribute("d", icons[action]);
  icon.append(path);
  control.prepend(icon);
  return control;
}

export class RoomChat {
  private readonly compact = matchMedia("(max-height: 720px), (max-width: 950px)");
  private readonly toggle = chatButton("chat", "", () => this.expand(this.panel.hidden));
  private readonly label = element("span", "");
  private readonly panel = element("section", "duel-chat");
  private readonly log = element("div", "duel-chat-log");
  private readonly input = element("input", "duel-chat-input");
  private readonly quick = chatButton("chat-quick", "快捷消息", () => this.presets(this.choices.hidden));
  private readonly choices = element("div", "duel-chat-choices");
  private readonly notice = element("div", "duel-chat-notice");
  private lastId = 0;
  private pending?: string;
  private composing = false;

  constructor(private readonly send: (text: string) => boolean) {
    this.toggle.append(this.label);
    this.compact.addEventListener("change", () => {
      if (this.compact.matches && !this.panel.contains(document.activeElement)) this.collapse();
    });
    this.panel.id = "room-chat";
    this.panel.setAttribute("aria-label", "房间聊天");
    this.toggle.setAttribute("aria-controls", this.panel.id);
    this.log.tabIndex = 0;
    this.log.setAttribute("role", "log");
    this.log.setAttribute("aria-label", "聊天记录");
    this.log.setAttribute("aria-live", "polite");
    this.log.setAttribute("aria-relevant", "additions");
    this.notice.setAttribute("role", "status");
    this.input.autocomplete = "off";
    this.input.placeholder = "输入消息";
    this.input.setAttribute("aria-label", "聊天消息");
    this.input.enterKeyHint = "send";
    this.input.oninput = () => { this.notice.textContent = ""; };
    this.input.onpaste = event => {
      const text = event.clipboardData?.getData("text/plain");
      if (!text || !/[\r\n]/.test(text)) return;
      event.preventDefault();
      this.input.setRangeText(text.replace(/\r\n|[\r\n]/g, " "), this.input.selectionStart!, this.input.selectionEnd!, "end");
      this.notice.textContent = "";
    };
    this.input.addEventListener("compositionstart", () => { this.composing = true; });
    this.input.addEventListener("compositionend", () => { this.composing = false; });
    this.input.onkeydown = event => {
      if (event.key !== "Enter" || event.isComposing || this.composing || event.keyCode === 229) return;
      event.preventDefault();
      if (!event.repeat) this.submit();
    };
    this.choices.id = "room-chat-presets";
    this.quick.setAttribute("aria-controls", this.choices.id);
    for (const text of QUICK_MESSAGES) {
      this.choices.append(button("chat-preset", text, () => {
        this.presets(false);
        this.quick.focus({ preventScroll: true });
        this.submit(text);
      }));
    }
    this.panel.onkeydown = event => {
      if (event.key !== "Escape" || event.isComposing || this.composing) return;
      if (this.choices.hidden) {
        this.expand(false);
        this.toggle.focus();
      } else {
        this.presets(false);
        this.quick.focus();
      }
    };
    const controls = element("div", "duel-chat-controls");
    controls.append(this.quick, this.input, chatButton("chat-send", "发送", () => this.submit()));
    this.panel.append(this.log, this.notice, controls, this.choices);
    this.reset();
  }

  private submit(preset?: string) {
    if (this.composing || this.pending !== undefined) return;
    const parsed = parseChat(preset ?? this.input.value);
    if ("error" in parsed) return this.error(parsed.error);
    if (!this.send(parsed.text)) return this.error("正在重连");
    this.pending = preset ? "" : this.input.value;
    this.notice.textContent = "";
  }

  error(message: string) {
    this.pending = undefined;
    this.notice.textContent = message;
  }

  private presets(open: boolean) {
    this.choices.hidden = !open;
    this.quick.setAttribute("aria-expanded", String(open));
  }

  private expand(open: boolean) {
    this.panel.hidden = !open;
    this.label.textContent = open ? "收起聊天" : "聊天";
    this.toggle.setAttribute("aria-expanded", String(open));
    this.presets(false);
    if (open) {
      this.toggle.removeAttribute("data-unread");
      this.toggle.removeAttribute("aria-label");
      this.log.scrollTop = this.log.scrollHeight;
    }
  }

  collapse() {
    this.input.blur();
    this.composing = false;
    this.expand(false);
  }

  reset() {
    this.clearHistory();
    this.input.value = "";
    this.toggle.removeAttribute("data-unread");
    this.toggle.removeAttribute("aria-label");
    this.expand(!this.compact.matches);
  }

  private clearHistory() {
    this.composing = false;
    this.lastId = 0;
    this.log.replaceChildren();
    this.error("");
  }

  // A room revision replaces the entire page. Reuse the controls and restore focus.
  render(root: HTMLElement, show: () => void) {
    const focused = document.activeElement;
    const top = this.log.scrollTop;
    const bottom = this.atBottom();
    show();
    if (this.panel.isConnected) return;
    root.querySelector(".duel-heading")!.append(this.toggle);
    root.querySelector(".duel-footer")!.before(this.panel);
    this.log.scrollTop = bottom ? this.log.scrollHeight : top;
    if (focused instanceof HTMLElement && (focused === this.toggle || this.panel.contains(focused))) {
      focused.focus({ preventScroll: true });
    }
  }

  private atBottom() {
    return this.log.scrollHeight - this.log.scrollTop - this.log.clientHeight <= 4;
  }

  history(messages: ChatMessage[]) {
    this.log.setAttribute("aria-live", "off");
    this.clearHistory();
    this.log.append(...messages.map(message => this.row(message)));
    this.lastId = messages.at(-1)?.id ?? 0;
    this.log.scrollTop = this.log.scrollHeight;
    requestAnimationFrame(() => this.log.setAttribute("aria-live", "polite"));
  }

  private row(message: ChatMessage) {
    const row = element("div", "duel-chat-row");
    const seat = String(message.seat + 1).padStart(2, "0");
    row.append(element("span", "duel-chat-seat", seat), element("bdi", "", message.nickname), "：", message.text);
    return row;
  }

  receive(message: ChatMessage, self: number) {
    if (message.id <= this.lastId) return;
    this.lastId = message.id;
    if (message.seat === self) {
      if (this.input.value === this.pending) this.input.value = "";
      this.pending = undefined;
    } else if (this.panel.hidden || !this.panel.isConnected) {
      this.toggle.setAttribute("data-unread", "");
      this.toggle.setAttribute("aria-label", "聊天，有新消息");
    }
    const bottom = this.atBottom();
    this.log.append(this.row(message));
    if (this.log.childElementCount > CHAT_HISTORY) this.log.firstElementChild!.remove();
    if (bottom) this.log.scrollTop = this.log.scrollHeight;
  }
}
