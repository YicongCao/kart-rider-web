import { returnToEntry } from "../ui/entry";
import "./room-ui.css";
import "./account.css";
import { actionIcon } from "../ui/action-art";
import { button } from "./ui";

export interface Account {
  nickname: string;
  experience: number;
  level: number;
  races: number;
  finishes: number;
  wins: number;
}

interface Identity {
  registered: boolean;
  account?: Account;
}

export class ServiceError extends Error {}

export async function request<T>(path: string, body?: object): Promise<T> {
  const response = await fetch(path, {
    ...(body && { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(8000),
    cache: "no-store",
  });
  const data = await response.json();
  if (!response.ok) {
    if (typeof data.message === "string" && data.message) throw new ServiceError(data.message);
    throw Error("请求失败");
  }
  return data;
}

export async function readAccount() {
  const identity = await request<Identity>("/api/account");
  if (identity.registered === false) return null;
  if (!identity.registered || !identity.account?.nickname) throw Error("身份校验失败");
  return identity.account;
}

function nicknameError(value: string, name: string) {
  const characters = "昵称仅限汉字、英文字母、数字和下划线";
  if (/[\p{C}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/u.test(value)) return characters;
  if (!name) return "请输入昵称";
  const size = [...name].length;
  if (size < 2 || size > 12) return "昵称须为 2–12 个字符";
  if (!/^[\p{Unified_Ideograph}a-zA-Z0-9_]+$/u.test(name)) return characters;
  if (/^_+$/.test(name)) return "昵称须含汉字、字母或数字";
  return "";
}

export function requireAccount(root: HTMLElement): Promise<Account> {
  return new Promise(resolve => {
    const page = document.createElement("main");
    page.className = "duel-page";
    page.dataset.duelScreen = "nickname";
    page.innerHTML = '<div class="duel-frame">' +
      '<header class="duel-heading"><h1>设置昵称</h1></header>' +
      '<form class="duel-stage"><label for="nickname">昵称</label>' +
      '<input id="nickname" autocomplete="nickname" aria-describedby="warning identity-error">' +
      '<small id="warning">清除 Cookie 后无法找回账号</small>' +
      '<div id="identity-error" class="duel-error" role="alert" aria-live="assertive"></div>' +
      '<button class="duel-button" data-duel-action="create-name">确定</button></form></div>';
    const form = page.querySelector("form")!;
    const input = page.querySelector("input")!;
    const submit = page.querySelector("button")!;
    const back = button("entry", "返回入口", returnToEntry);
    form.append(back);
    const error = page.querySelector<HTMLElement>("[role=alert]")!;
    const title = page.querySelector("h1")!;
    let checking = true;
    let composing = false;

    function present(message: string) {
      document.querySelector("#boot-screen")?.remove();
      if (!page.isConnected) root.replaceChildren(page);
      page.toggleAttribute("data-check", checking);
      title.textContent = checking ? "验证身份" : "设置昵称";
      submit.disabled = input.disabled = false;
      submit.innerHTML = actionIcon(checking ? "retry" : "confirm");
      submit.append(checking ? "重试" : "确定");
      error.textContent = message;
      if (!checking && message) input.setAttribute("aria-invalid", "true");
      (checking ? submit : input).focus();
    }

    async function verify(nickname?: string) {
      submit.disabled = input.disabled = true;
      submit.textContent = "验证中";
      error.textContent = "";
      try {
        // A previous POST may have committed even when the response was lost.
        let account = await readAccount();
        if (!account && nickname) {
          await request("/api/account", { nickname });
          account = await readAccount();
          if (!account) throw new ServiceError("请允许本站使用 Cookie 后重试");
        }
        if (account) {
          page.remove();
          resolve(account);
          return;
        }
        checking = false;
        present("");
      } catch (reason) {
        present(reason instanceof ServiceError ? reason.message : "暂时无法验证身份，请重试");
      }
    }

    input.oninput = () => {
      error.textContent = "";
      input.removeAttribute("aria-invalid");
    };
    input.addEventListener("compositionstart", () => { composing = true; });
    input.addEventListener("compositionend", () => { composing = false; });
    form.onsubmit = event => {
      event.preventDefault();
      if (submit.disabled || composing) return;
      if (checking) return void verify();
      const nickname = input.value.trim().normalize("NFKC").trim();
      const problem = nicknameError(input.value, nickname);
      if (problem) present(problem);
      else void verify(nickname);
    };
    void verify();
  });
}
