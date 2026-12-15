import { formatTime } from "../util/format";
import { request, ServiceError, type Account } from "./account";
import { button, detail, driver, element, show, teams } from "./ui";

export interface Score {
  seat: number;
  kartId: string;
  nickname: string;
  rank: number | null;
  finishMs: number | null;
  gapMs: number | null;
  bestLapMs: number | null;
  dnfReason?: "left" | "timeout" | "disconnect" | null;
  xpAwarded?: number;
}

interface HistoryEntry extends Omit<Score, "nickname"> {
  raceId: string;
  trackId: string;
  playerCount: number;
  startedAt: number;
  laps: number;
  status: "invalid" | "pending" | "finished";
  participationXp: number;
  finishXp: number;
  placeXp: number;
}

interface HistoryPage { items: HistoryEntry[]; nextCursor?: string }
interface Battle extends HistoryEntry { lapTimes: number[]; results: Score[] }

function resultTime(row: Omit<Score, "nickname">) {
  if (row.finishMs != null) return formatTime(row.finishMs);
  const reasons = { left: "退赛", timeout: "超时", disconnect: "断线" };
  return row.dnfReason ? "DNF " + reasons[row.dnfReason] : "DNF";
}

export function scoreboard(results: Score[], self: number, kartName: (id: string) => string) {
  const content = element("div", "duel-results");
  content.tabIndex = 0;
  content.setAttribute("role", "region");
  content.setAttribute("aria-label", "本场成绩");
  const table = element("table", "duel-scores");
  const group = element("colgroup", "");
  for (const width of [13, 22, 18, 17, 14, 16]) {
    const column = element("col", "");
    column.style.width = width + "%";
    group.append(column);
  }
  table.append(group);
  const labels = table.createTHead().insertRow();
  for (const title of ["名次", "车手", "车型", "成绩", "差距", "最佳圈"]) {
    const header = element("th", "", title);
    header.scope = "col";
    labels.append(header);
  }
  const body = table.createTBody();
  const sorted = [...results].sort((a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity));
  for (const score of sorted) {
    const { seat, nickname, kartId, rank, gapMs, bestLapMs } = score;
    const row = body.insertRow();
    row.dataset.seat = String(seat);
    row.toggleAttribute("data-self", seat === self);
    row.style.setProperty("--team", teams[seat]);
    const position = row.insertCell();
    if (rank) {
      const badge = element("span", "duel-rank", "第 " + rank + " 名");
      badge.dataset.rank = String(rank);
      badge.style.backgroundPositionX = (rank - 1) * 63 / 446 * 100 + "%";
      position.append(badge);
      if (sorted.some(other => other.seat !== seat && other.rank === rank)) {
        position.append(element("span", "duel-tie", "并列"));
      }
    } else position.textContent = "—";
    const name = element("button", "");
    name.append(driver(nickname, seat === self));
    const kart = kartName(kartId);
    const gap = !rank || gapMs == null ? "—" : "+" + formatTime(gapMs, gapMs >= 60000);
    const best = bestLapMs == null ? "—" : formatTime(bestLapMs);
    name.onclick = () => detail(name, nickname, [kart, resultTime(score), "差距 " + gap, "最佳圈 " + best].join(" · "));
    row.insertCell().append(name);
    row.insertCell().textContent = kart;
    row.insertCell().textContent = resultTime(score);
    row.insertCell().textContent = gap;
    row.insertCell().textContent = best;
  }
  content.append(table);
  return content;
}

function status(entry: HistoryEntry) {
  return entry.status === "invalid" ? "本局无效" : entry.status === "pending" ? "结算处理中" : "";
}

export function historyPage(root: HTMLElement, account: Account, trackName: (id: string) => string,
  kartName: (id: string) => string, back: () => void) {
  const cursors = [""];
  const list = element("div", "duel-results");
  const footer = element("footer", "duel-footer");
  const home = button("lobby", "返回大厅", back);

  async function load(raceId?: string) {
    const page = show(root, "records", "对战记录", list, footer);
    list.replaceChildren(element("span", "", "加载中"));
    footer.replaceChildren(home);
    const cursor = cursors.at(-1)!;
    try {
      if (raceId) {
        const { battle } = await request<{ battle: Battle }>("/api/account/battle/" + encodeURIComponent(raceId));
        if (!page.isConnected) return;
        const summary = status(battle);
        const body = summary ? element("div", "duel-results duel-invalid", summary)
          : scoreboard(battle.results, battle.seat, kartName);
        const title = [trackName(battle.trackId), "标准速度", battle.laps + " 圈"].join(" · ");
        footer.append(button("records", "返回记录", () => void load()));
        if (!summary) {
          const laps = battle.lapTimes.map((ms, index) => "第 " + (index + 1) + " 圈 " + formatTime(ms));
          const times = button("laps", "我的圈时", () => detail(times, "我的圈时", laps.join("　") || "暂无圈时"));
          footer.append(times, element("span", "duel-reward",
            "参与 +" + battle.participationXp + "　完赛 +" + battle.finishXp + "　名次 +" + battle.placeXp));
        }
        show(root, "detail", title, body, footer);
        return;
      }
      const data = await request<HistoryPage>("/api/account/history?limit=20&cursor=" + encodeURIComponent(cursor));
      if (!page.isConnected) return;
      const rows = element("div", "duel-records");
      for (const entry of data.items) {
        const record = button("detail", "", () => void load(entry.raceId));
        const fields = [
          new Date(entry.startedAt).toLocaleDateString("zh-CN"), trackName(entry.trackId), kartName(entry.kartId),
          status(entry) || (entry.rank ? entry.rank + "/" + entry.playerCount : resultTime(entry)),
          entry.finishMs == null || status(entry) ? "—" : formatTime(entry.finishMs),
          entry.status === "pending" ? "—" : "+" + entry.xpAwarded,
        ];
        for (const field of fields) record.append(element("span", "", field));
        rows.append(record);
      }
      list.replaceChildren(element("div", "duel-profile", account.nickname + "　经验 " + account.experience +
        "　参赛 " + account.races + "　完赛 " + account.finishes + "　获胜 " + account.wins),
        rows.childElementCount ? rows : element("p", "", "暂无对战记录"));
      list.scrollTop = 0;
      if (cursors.length > 1) footer.append(button("prev", "上一页", () => {
        cursors.pop();
        void load();
      }));
      if (data.nextCursor) footer.append(button("next", "下一页", () => {
        cursors.push(data.nextCursor!);
        void load();
      }));
    } catch (error) {
      if (!page.isConnected) return;
      const alert = element("div", "duel-error", error instanceof ServiceError ? error.message : "记录加载失败");
      alert.setAttribute("role", "alert");
      list.replaceChildren(alert);
      if (raceId) footer.append(button("records", "返回记录", () => void load()));
      footer.append(button("retry", "重试", () => void load(raceId)));
    }
  }
  void load();
}
