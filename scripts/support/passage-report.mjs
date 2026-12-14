import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

const text = value => String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const labels = {
  "finish-clean": "干净完赛", "finish-observed": "完赛有观察项", "finish-retry": "重试完赛",
  "reset-loop": "反复复位", "no-progress": "停滞", timeout: "超时", error: "运行异常",
  "runtime-error": "运行异常", "non-finite-state": "数值异常", finish: "完赛", unrun: "未跑整场",
  race: "整场轨迹经过", local: "局部通过", interior: "仅内部", review: "待复查", unverified: "未验证",
};
const label = key => labels[key] ?? key;
const point = sample => sample ? `${sample.s} m · (${sample.xyz.join(", ")})` : "—";
const total = (counts, keys) => keys.reduce((sum, key) => sum + (counts[key] ?? 0), 0);

export function renderReport(out, races) {
  const { revision, reports, visual, counts } = JSON.parse(readFileSync(join(out, "summary.json")));
  const screenshots = (id, attempt) => {
    const file = join(races, `${id}-${attempt.cruise}.png`);
    if (!existsSync(file)) return "";
    const path = relative(out, file).split(sep).map(encodeURIComponent).join("/");
    return ` · <a href="${text(path)}" target="_blank" rel="noopener">截图</a>`;
  };
  const entries = reports.map(row => {
    const details = JSON.parse(readFileSync(join(out, "tracks", `${row.id}.json`)));
    const branches = details.checks.filter(check => check.kind === "branch");
    const faults = details.checks.filter(check => check.probes?.some(probe => probe.reason === "non-finite-state"));
    const { attempts, passages } = row;
    const early = attempts.length && attempts.every(item => item.reason === "reset-loop" && item.point?.s < 20);
    const groups = [row.status, early && "early", faults.length && "faults", branches.length && "branches"].filter(Boolean);
    const summary = attempts[row.selected];
    return `<details data-group="${text(groups.join(" "))}" data-key="${text(row.id + row.name)}">
      <summary><strong>${text(row.name)} <small>${text(row.id)}</small></strong>
        <span>${text(label(row.status))}${early ? " · 起跑段" : ""}</span>
        <span>${summary ? `${summary.laps}/${summary.expectedLaps ?? "?"} 圈` : "—"}</span>
        <span>${text(point(summary?.point))}</span></summary>
      ${attempts.map(item => `<p>${item.cruise} m/s · ${text(label(item.reason))} · ${item.laps}/${item.expectedLaps ?? "?"} 圈 · 碰撞 ${item.collisions ?? "—"} · 复位 ${item.resets} · 异常 ${item.anomalies} · ${text(point(item.point))}${screenshots(row.id, item)}</p>
        ${item.errors.map(error => `<pre>${text(error)}</pre>`).join("")}`).join("")}
      <p>通道检查段 · ${Object.entries(passages).map(([key, count]) => `${text(label(key))} ${count}`).join(" · ")}</p>
      ${branches.map(check => `<p>分岔 ${check.fork} / 线路 ${check.choice} · ${text(check.object)} ${text(check.start)} → ${text(check.end)} · ${text(label(check.status))} ${text(check.reason)}</p>`).join("")}
      ${faults.length ? `<p>局部数值异常 · 检查段 ${faults.map(item => item.number).join("、")}</p>` : ""}
      <p><a href="tracks/${encodeURIComponent(row.id)}.json">逐段证据</a></p></details>`;
  });
  const finish = total(counts.races, ["finish-clean", "finish-observed", "finish-retry"]);
  writeFileSync(join(out, "report.html"), `<!doctype html>
<html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>赛道可玩性巡检</title>
<style>
body{margin:32px auto;padding:0 16px;max-width:1120px;background:#f6f8fb;color:#172942;font:15px/1.6 system-ui}
nav,form{display:flex;gap:16px;flex-wrap:wrap;margin:16px 0}a{color:#135da7}
input,select{font:inherit;padding:7px;border:1px solid #bcc9da;border-radius:6px}
summary{display:grid;grid-template-columns:2fr 1fr .6fr 1.7fr;cursor:pointer;gap:6px;padding:12px}
details{background:white;border-bottom:1px solid #dce3ef}details[open] summary,summary:hover{background:#e4effb}
small{display:block;color:#61728a}details p,pre{padding:0 14px;font-variant-numeric:tabular-nums;white-space:pre-wrap;overflow-wrap:anywhere}
[data-group^="finish"] summary span:first-of-type{color:#17653f}
[data-group^="error"] summary,[data-group~="early"] summary{color:#972e1e}
@media(max-width:760px){summary{grid-template-columns:1fr 1fr}h1{font-size:24px}}
</style>
<h1>赛道可玩性巡检</h1><p>${text(revision.slice(0, 12))} · ${reports.length} 张比赛地图 · ${finish} 张完赛 · ${visual.length} 张仅展示</p>
<nav>${["tracks", "branches", "passages", "local-faults", "unlisted"].map((key, index) =>
  `<a href="${key}.tsv">${["逐图清单", "正式分岔", "通道检查段", "局部数值异常", "其他道路对象"][index]}</a>`).join("")}</nav>
<form onsubmit="return false"><input type="search" placeholder="赛道名或 ID" aria-label="筛选比赛地图">
<select aria-label="筛选检查结果"><option value="">全部比赛地图</option>
${Object.entries(counts.races).map(([key, count]) => `<option value="${text(key)}">${text(label(key))} ${count}</option>`).join("")}
<option value="early">两次起跑段复位</option><option value="branches">有正式分岔</option><option value="faults">有局部数值异常</option></select><output></output></form>
<p>展开查看各次尝试。位置取首次复位前或停滞、报错前的采样。局部通过只覆盖指定区段，自动驾驶未通过的路段仍需复查。</p>
<main>${entries.join("\n")}</main>
<h2>仅展示地图</h2>${visual.map(item => `<p>${text(item.name)} · ${text(item.id)} · ${text(item.reason)}</p>`).join("")}
<script>
const filter = document.querySelector("form");
function update() {
  const query = filter.querySelector("input").value.trim().toLowerCase();
  const group = filter.querySelector("select").value;
  let matches = 0;
  for (const row of document.querySelectorAll("details")) {
    row.hidden = !row.dataset.key.toLowerCase().includes(query) || Boolean(group && !row.dataset.group.split(" ").includes(group));
    if (!row.hidden) matches++;
  }
  filter.querySelector("output").value = matches + " 张";
}
filter.addEventListener("input", update);
update();
</script></html>`);
}
