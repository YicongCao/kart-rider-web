import "./action-art.css";

const symbols: Record<string, string> = {
  leave: "exit",
  track: "track",
  kart: "bag",
  cancel: "no",
  confirm: "yes",
  copy: "copy",
  entry: "return",
  practice: "return",
  lobby: "return",
  close: "return",
};

const paths: Record<string, string> = {
  prev: "m15 5-7 7 7 7",
  next: "m9 5 7 7-7 7",
  records: "M5 3h14v18H5ZM9 8h6M9 12h6M9 16h3",
  retry: "M4 12a8 8 0 1 0 3-6L4 9M4 3v6h6",
  join: "M13 4h7v16h-7M3 12h12m-5-5 5 5-5 5",
};

export function actionIcon(action: string) {
  const symbol = symbols[action];
  const path = paths[action];
  if (!symbol && !path) return "";
  const shape = symbol ? `<use href="#mode-${symbol}"/>` : `<path d="${path}"/>`;
  return `<svg aria-hidden="true" focusable="false" class="action-icon" viewBox="0 0 24 24"
    fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    ${shape}</svg>`;
}
