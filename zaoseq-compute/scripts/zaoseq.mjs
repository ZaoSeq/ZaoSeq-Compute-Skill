#!/usr/bin/env node
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

const usage = `ZaoSeq Compute CLI（Node.js 18 以上）

環境變數：
  ZAOSEQ_API_KEY   控制台 → API 金鑰 建立的金鑰（zsk_ 開頭）
  ZAOSEQ_API       API 網址，預設 https://console.zaoseq.com

指令：
  usage                         餘額、每小時用量、剩餘時間與各台花費
  ls                            列出執行個體
  show <id>                     單一執行個體與花費
  offers                        上架的配置與價格
  launch <配置 id> <名稱> --yes [--key 公鑰id]... [--env ubuntu] [--volume 空間id] [--template 範本] [--limit 元] [--idle 分鐘] [--idle-delete]
                                開機（立即按秒計費）；--limit 等選項在開機後立刻設定上限；
                                --volume 開機後把雲端空間還原到 /workspace；
                                --template 運行後自動安裝環境範本（例如 vllm、comfyui、pytorch），進度用 jobs 查看
  wait <id> [--timeout 秒]      等到機器運行中（預設最多 600 秒）
  connect <id>                  SSH 連線資訊與網頁工具的通道指令
  limit <id> <元|none> [--idle 分鐘] [--idle-delete]
                                設定花費上限與閒置自動刪除
  keys                          帳戶的 SSH 公鑰
  key-new <名稱> <公鑰檔>        新增公鑰到帳戶
  key-add <id> <公鑰 id>         把公鑰加入運行中的機器（約 60 秒生效）
  render <id> (--url <https 網址> | --scene <檔名>) --frames <起-迄> [--format png|jpeg|exr] [--samples N] [--scale 10-100] [--max-seconds 秒]
                                在運行中的 Ubuntu 機器用 Blender Cycles（GPU）渲染；--url 讓機器下載 .blend（2 GB 以內），
                                --scene 使用已放在機器 ~/work/render 的檔案；成果在 ~/work/render/<工作 id>，用 scp 取回；
                                沒有額外渲染費用，機器照常按小時計費；進度用 jobs 查看
  render-result <id> <工作 id> [--save 檔案路徑]
                                渲染完成後取得成果 zip 的下載網址（一小時有效，成果保留 7 天、2 GB 以內）；加 --save 直接下載到本機
  jobs <id>                     機器上的安裝、部署、渲染與雲端空間工作進度
  stop <id> [--skip-save]       停止；掛著雲端空間時預設先儲存再停止
  start <id>                    開機
  rm <id> --yes [--skip-save]   刪除執行個體（資料無法復原）；掛著雲端空間時預設先儲存再刪除

託管渲染（只送場景檔網址與參數；平台開機、渲染、上傳成果並刪機，費用按機器實際秒數計，不超過報價上限）：
  render-quote --url <https 網址> --frames <起-迄> [--format png|jpeg|exr] [--samples N] [--scale 10-100] [--max-seconds 秒]
                                報價：每小時租金與這份工作最多收取的金額，不扣款
  render-submit --url <https 網址> --frames <起-迄> --yes [同上選項]
                                送出（會計費）；平台造成的失敗全額退回，沒有庫存時最多排隊 30 分鐘
  render-jobs                   列出託管渲染工作
  render-job <工作 id>           查詢進度與費用
  render-wait <工作 id> [--timeout 秒]
                                每 30 秒查詢，等到結束（預設最多 4 小時）
  render-cancel <工作 id> --yes   取消；排隊中不收費，渲染中收取已用掉的時間
  render-download <工作 id> [--save 檔案路徑]
                                完成後取得成果 zip 的下載網址（一小時有效，保留 7 天）；加 --save 直接下載

雲端空間（機器上 /workspace 的雲端副本，跨機器保留模型與資料；依容量每小時計費，掛著的機器每 15 分鐘自動儲存）：
  volumes                       列出雲端空間與價格
  volume-new <名稱> <GB> --yes   建立（建立後立即按小時計費）
  volume-resize <空間 id> <GB>   調整容量（不能小於已用量）
  volume-rm <空間 id> --yes      刪除（資料無法復原，雲端上的資料一併清除）
  volume-restore <機器 id> <空間 id>   把雲端空間還原到運行中的機器
  volume-save <機器 id> <空間 id>      把機器上的 /workspace 儲存回雲端空間

加上 --json 輸出原始 JSON，方便程式或 AI 代理解析。`;

/** 以 API 金鑰呼叫 ZaoSeq v1 API；錯誤時丟出含伺服器訊息的例外。 */
class ZaoSeqClient {
  constructor(key, base) {
    if (!/^zsk_[A-Za-z0-9_-]{43}$/.test(key ?? "")) throw new Error("請設定 ZAOSEQ_API_KEY（zsk_ 開頭的 API 金鑰）。");
    const url = new URL(base);
    if (url.protocol !== "https:" && url.hostname !== "localhost" && url.hostname !== "127.0.0.1") throw new Error("ZAOSEQ_API 必須是 https 網址。");
    this.key = key;
    this.base = url.origin;
  }

  async call(method, path, body) {
    const response = await fetch(`${this.base}/api/v1/${path}`, {
      method,
      headers: { Authorization: `Bearer ${this.key}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: "error",
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(`${response.status} ${data.error ?? response.statusText}`);
    return data;
  }
}

const gb = (bytes) => `${(bytes / 1e9).toFixed(2)} GB`;
const twd = (cents) => (cents === null || cents === undefined ? "—" : `NT$${(cents / 100).toLocaleString("zh-TW", { maximumFractionDigits: 2 })}`);
const when = (ms) => (ms ? new Date(ms).toLocaleString("zh-TW", { hour12: false }) : "—");
const minutes = (m) => (m === null || m === undefined ? "—" : m >= 120 ? `${Math.floor(m / 60)} 小時 ${m % 60} 分` : `${m} 分`);
const uuid = (value) => {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value ?? "")) throw new Error("請提供正確的 id（UUID）。");
  return value;
};

function volumeLine(v) {
  return `${v.id}  ${v.name.padEnd(20)} ${gb(v.usedBytes)} / ${v.sizeGb} GB  ${twd(v.monthlyCents)}/月${v.attachedInstanceId ? `  機器 ${v.attachedInstanceId}` : ""}${v.unpaidSince ? `  餘額用盡已暫停計費，保留到 ${when(v.unpaidSince + 7 * 86_400_000)}` : ""}`;
}

function renderJobLine(j) {
  const progress = j.status === "running" ? ` ${j.stage ?? ""} ${j.progress ?? 0}%` : "";
  const cost = j.finishedAt ? `費用 ${twd(j.costCents)}${j.refundedCents ? `（已退 ${twd(j.refundedCents)}）` : ""}` : `上限 ${twd(j.maxCents)}`;
  return `${j.id}  ${j.status.padEnd(9)}${progress}  影格 ${j.frameStart}-${j.frameEnd}  ${j.gpuModel}  ${cost}${j.code ? `  ${j.code}` : ""}${j.reason ? `  ${j.reason}` : ""}`;
}

async function saveResult(result, target, print) {
  if (!target) return print(result, (r) => `${r.url}\n大小 ${gb(r.sizeBytes)}，下載網址一小時內有效，成果保留到 ${when(r.expiresAt)}。`);
  const response = await fetch(result.url, { redirect: "error" });
  if (!response.ok) throw new Error(`下載失敗：${response.status}`);
  writeFileSync(target, Buffer.from(await response.arrayBuffer()));
  return print({ ...result, savedTo: target }, () => `已下載 ${gb(result.sizeBytes)} 到 ${target}`);
}

function closeLine(r) {
  return r.status === "saving" ? `${r.id} 正在儲存雲端空間，完成後自動執行（用 jobs 查看進度）` : `${r.id} → ${r.status}`;
}

function spendLine(i) {
  const cap = i.spendLimitCents === null ? "無上限" : `上限 ${twd(i.spendLimitCents)}（剩 ${twd(i.limitRemainingCents)}）`;
  return `${i.id}  ${i.name.padEnd(20)} ${i.status.padEnd(10)} ${twd(i.rateCentsPerHour)}/時  已花 ${twd(i.spentCents)}  ${cap}  預估停止 ${when(i.estimatedEndAt)}`;
}

/** 解析指令並輸出結果；人看的格式或 --json。 */
async function main(argv) {
  const json = argv.includes("--json");
  const args = argv.filter((a) => a !== "--json");
  const [command, ...rest] = args;
  if (!command || command === "help" || command === "--help" || command === "-h") return console.log(usage);
  const client = new ZaoSeqClient(process.env.ZAOSEQ_API_KEY, process.env.ZAOSEQ_API || "https://console.zaoseq.com");
  const flag = (name) => rest.includes(name);
  const option = (name) => { const i = rest.indexOf(name); return i >= 0 ? rest[i + 1] : undefined; };
  const options = (name) => rest.flatMap((a, i) => (a === name && rest[i + 1] !== undefined ? [rest[i + 1]] : []));
  const limits = () => {
    const raw = option("--limit");
    const spendLimitTwd = raw === undefined || raw === "none" ? null : Number(raw);
    if (spendLimitTwd !== null && !(Number.isInteger(spendLimitTwd) && spendLimitTwd >= 1)) throw new Error("花費上限請填正整數（新台幣元）。");
    const idle = option("--idle");
    return { spendLimitTwd, idleMinutes: idle === undefined ? null : Number(idle), idleDelete: flag("--idle-delete") };
  };
  const gbArg = (raw) => {
    const n = Number(raw);
    if (!(Number.isInteger(n) && n >= 1)) throw new Error("容量請填正整數 GB。");
    return n;
  };
  const renderParams = () => {
    const range = /^(\d{1,7})-(\d{1,7})$/.exec(option("--frames") ?? "") ?? /^(\d{1,7})$/.exec(option("--frames") ?? "");
    if (!range) throw new Error("請用 --frames 指定影格範圍，例如 --frames 1-24 或 --frames 5。");
    const formats = { png: "PNG", jpeg: "JPEG", exr: "OPEN_EXR" };
    const format = option("--format");
    if (format !== undefined && !(format in formats)) throw new Error("--format 只能是 png、jpeg 或 exr。");
    const whole = (name, key) => {
      const raw = option(name);
      if (raw === undefined) return {};
      if (!/^\d+$/.test(raw)) throw new Error(`${name} 請填整數。`);
      return { [key]: Number(raw) };
    };
    return {
      frameStart: Number(range[1]), frameEnd: Number(range[2] ?? range[1]),
      ...(format ? { format: formats[format] } : {}),
      ...whole("--samples", "samples"), ...whole("--scale", "resolutionPercent"), ...whole("--max-seconds", "maxSeconds"),
    };
  };
  const sceneUrl = () => {
    const url = option("--url");
    if (!url) throw new Error("請用 --url 提供場景檔（.blend）的 https 網址。");
    return url;
  };
  const skipSave = flag("--skip-save") ? "?skipSave=true" : "";
  const print = (data, human) => console.log(json ? JSON.stringify(data, null, 2) : human(data));

  switch (command) {
    case "usage":
      return print(await client.call("GET", "usage"), (u) => [
        `餘額 ${twd(u.balanceCents)} · 每小時 ${twd(u.burnCentsPerHour)} · 餘額可再用 ${minutes(u.balanceRunwayMinutes)}`,
        ...u.instances.map(spendLine),
      ].join("\n"));
    case "ls":
      return print(await client.call("GET", "instances"), (d) => d.instances.map((i) => `${i.id}  ${i.name.padEnd(20)} ${i.status.padEnd(10)} ${i.gpuCount > 1 ? `${i.gpuCount}× ` : ""}${i.gpuModel}  ${twd(i.rateCentsPerHour)}/時`).join("\n") || "沒有執行個體。");
    case "show": {
      const id = uuid(rest[0]);
      const [instance, spend] = await Promise.all([client.call("GET", `instances/${id}`), client.call("GET", `instances/${id}/usage`).catch(() => null)]);
      return print({ instance, spend }, ({ instance: i, spend: s }) => [`${i.name}  ${i.status}  ${i.gpuModel}  建立 ${when(i.createdAt)}`, s ? spendLine(s) : ""].join("\n"));
    }
    case "offers":
      return print(await client.call("GET", "offers"), (d) => d.offers.map((o) => `${o.id}  ${o.gpuCount > 1 ? `${o.gpuCount}× ` : ""}${o.gpuModel}  ${o.region}  ${o.source === "datacenter" ? "機房" : "分散式節點"}  ${twd(o.rateCentsPerHour)}/時  可用 ${o.availableGpus}`).join("\n"));
    case "launch": {
      const [offerId, name] = rest;
      if (!offerId || !name || offerId.startsWith("--") || name.startsWith("--")) throw new Error("用法：launch <配置 id> <名稱> --yes [--key 公鑰id] [--template 範本] [--limit 元] [--idle 分鐘] [--idle-delete]");
      if (!flag("--yes")) throw new Error("開機後立即按秒計費；確定的話加上 --yes。");
      const wanted = limits();
      const launched = await client.call("POST", "instances", {
        offerId, name, acceptImmediateService: true, requestKey: randomUUID(),
        sshKeyIds: options("--key").map(uuid), environmentId: option("--env") ?? "ubuntu",
        ...(option("--volume") === undefined ? {} : { volumeId: uuid(option("--volume")) }),
        ...(option("--template") === undefined ? {} : { installer: option("--template") }),
      });
      const capped = !launched.queued && (wanted.spendLimitTwd !== null || wanted.idleMinutes !== null)
        ? await client.call("POST", `instances/${launched.id}/limits`, wanted).catch((e) => ({ error: e.message }))
        : null;
      return print({ ...launched, limits: capped }, (r) => [
        r.queued ? `沒有庫存，已排隊：${r.id}（第 ${r.position ?? "—"} 位）` : `已開機：${r.id}（${r.status}），${twd(r.rateCentsPerHour)}/時`,
        capped ? (capped.error ? `設定上限失敗：${capped.error}` : `上限 ${twd(capped.spendLimitCents)}，閒置 ${capped.idleMinutes ?? "—"} 分鐘${capped.idleDelete ? "後自動刪除" : ""}`) : "",
      ].filter(Boolean).join("\n"));
    }
    case "wait": {
      const id = uuid(rest[0]);
      const timeout = Number(option("--timeout") ?? 600);
      if (!(Number.isFinite(timeout) && timeout > 0 && timeout <= 7200)) throw new Error("--timeout 請填 1 到 7200 秒。");
      const deadline = Date.now() + timeout * 1000;
      for (;;) {
        const instance = await client.call("GET", `instances/${id}`);
        if (instance.status === "running") return print(instance, (i) => `${i.id} 運行中`);
        if (instance.status === "terminated" || instance.status === "error") throw new Error(`${id} 狀態為 ${instance.status}，不會再開機。`);
        if (Date.now() + 10_000 > deadline) throw new Error(`${timeout} 秒內沒有進入運行中（目前 ${instance.status}）。`);
        await new Promise((resolve) => setTimeout(resolve, 10_000));
      }
    }
    case "connect":
      return print(await client.call("GET", `instances/${uuid(rest[0])}/connection`), (c) => [
        c.command, c.password ? `密碼：${c.password}` : "",
        ...(c.tunnels ?? []).map((t) => `# ${t.name} → ${t.localUrl}\n${t.command}`),
      ].filter(Boolean).join("\n"));
    case "limit": {
      const id = uuid(rest[0]);
      const raw = rest[1];
      if (raw === undefined || raw.startsWith("--")) throw new Error("請提供花費上限（新台幣元），不設上限請寫 none。");
      const spendLimitTwd = raw === "none" ? null : Number(raw);
      if (spendLimitTwd !== null && !(Number.isInteger(spendLimitTwd) && spendLimitTwd >= 1)) throw new Error("花費上限請填正整數（新台幣元）。");
      const { idleMinutes, idleDelete } = limits();
      return print(await client.call("POST", `instances/${id}/limits`, { spendLimitTwd, idleMinutes, idleDelete }), (r) => `已設定：上限 ${twd(r.spendLimitCents)}，閒置 ${r.idleMinutes ?? "—"} 分鐘${r.idleDelete ? "後自動刪除" : ""}`);
    }
    case "keys":
      return print(await client.call("GET", "ssh-keys"), (d) => d.sshKeys.map((k) => `${k.id}  ${k.name}`).join("\n") || "沒有公鑰。");
    case "key-new": {
      const [name, file] = rest;
      if (!name || !file) throw new Error("用法：key-new <名稱> <公鑰檔，例如 ~/.ssh/id_ed25519.pub>");
      if (!file.endsWith(".pub")) throw new Error("請提供 .pub 公鑰檔，不要傳私鑰。");
      const key = readFileSync(file, "utf8").trim();
      return print(await client.call("POST", "ssh-keys", { name, key }), (k) => `已新增 ${k.name}：${k.id}`);
    }
    case "key-add":
      return print(await client.call("POST", `instances/${uuid(rest[0])}/ssh-keys`, { sshKeyId: uuid(rest[1]) }), (r) => r.agentOnline === false ? `已記錄 ${r.name}，但機器內的代理程式目前沒有連線，公鑰不會生效；請先用連線資訊的密碼登入，或等代理程式恢復連線。` : `已加入 ${r.name}，約 ${r.syncSeconds} 秒內生效。`);
    case "jobs":
      return print(await client.call("GET", `instances/${uuid(rest[0])}/jobs`), (d) => d.jobs.map((j) => `${j.id}  ${j.name.padEnd(16)} ${j.status.padEnd(8)} ${j.stage ?? ""} ${j.progress === null ? "" : `${j.progress}%`}${j.code ? `  ${j.code}` : ""}`).join("\n") || "沒有工作。");
    case "render": {
      const id = uuid(rest[0]);
      const url = option("--url");
      const scene = option("--scene");
      if (!url === !scene) throw new Error("請擇一提供 --url（https 網址）或 --scene（機器上的 .blend 檔名）。");
      const body = { source: url ? "url" : "machine", ...(url ? { url } : { scene }), ...renderParams() };
      return print(await client.call("POST", `instances/${id}/render`, body), (r) => `已排入渲染工作 ${r.id}；用 jobs ${id} 查看進度，完成後成果在機器的 ~/work/render/${r.id}。`);
    }
    case "render-result":
      return saveResult(await client.call("GET", `instances/${uuid(rest[0])}/jobs/${uuid(rest[1])}/result`), option("--save"), print);
    case "render-quote":
      return print(await client.call("POST", "render-quotes", { url: sceneUrl(), ...renderParams() }), (q) =>
        `${q.gpuModel} ${twd(q.rateCentsPerHour)}/時（按秒計），這份最多 ${twd(q.maxCents)}；${q.available ? "目前有庫存" : "目前沒有庫存，送出後會排隊"}`);
    case "render-submit": {
      const body = { url: sceneUrl(), ...renderParams(), requestKey: randomUUID() };
      if (!flag("--yes")) throw new Error("送出後會開機並按秒計費（不超過報價上限，用 render-quote 查看）；確定的話加上 --yes。");
      return print(await client.call("POST", "render-jobs", body), (j) => `已送出：${renderJobLine(j)}\n用 render-wait ${j.id} 等到完成。`);
    }
    case "render-jobs":
      return print(await client.call("GET", "render-jobs"), (d) => d.renderJobs.map(renderJobLine).join("\n") || "沒有託管渲染工作。");
    case "render-job":
      return print(await client.call("GET", `render-jobs/${uuid(rest[0])}`), renderJobLine);
    case "render-wait": {
      const id = uuid(rest[0]);
      const timeout = Number(option("--timeout") ?? 14_400);
      if (!(Number.isFinite(timeout) && timeout > 0 && timeout <= 21_600)) throw new Error("--timeout 請填 1 到 21600 秒。");
      const deadline = Date.now() + timeout * 1000;
      for (;;) {
        const job = await client.call("GET", `render-jobs/${id}`);
        if (["done", "failed", "cancelled"].includes(job.status)) return print(job, renderJobLine);
        if (!json) console.error(renderJobLine(job));
        if (Date.now() + 30_000 > deadline) throw new Error(`${timeout} 秒內沒有結束（目前 ${job.status}）。`);
        await new Promise((resolve) => setTimeout(resolve, 30_000));
      }
    }
    case "render-cancel":
      if (!flag("--yes")) throw new Error("渲染中的工作取消後仍收取已用掉的時間；確定的話加上 --yes。");
      return print(await client.call("DELETE", `render-jobs/${uuid(rest[0])}`), renderJobLine);
    case "render-download":
      return saveResult(await client.call("GET", `render-jobs/${uuid(rest[0])}/result`), option("--save"), print);
    case "stop":
      return print(await client.call("POST", `instances/${uuid(rest[0])}/stop${skipSave}`), closeLine);
    case "start":
      return print(await client.call("POST", `instances/${uuid(rest[0])}/start`), closeLine);
    case "rm":
      if (!flag("--yes")) throw new Error("刪除後資料無法復原；確定的話加上 --yes。");
      return print(await client.call("DELETE", `instances/${uuid(rest[0])}${skipSave}`), closeLine);
    case "volumes":
      return print(await client.call("GET", "volumes"), (d) => [
        d.enabled ? `每 GB 每月 ${twd(d.priceCentsPerGbMonth)}（依容量按小時計費），最多 ${d.maxVolumes} 個、合計 ${d.maxTotalGb} GB` : "雲端空間尚未開放。",
        ...d.volumes.map(volumeLine),
      ].join("\n"));
    case "volume-new": {
      const [name, size] = rest;
      if (!name || name.startsWith("--") || size === undefined) throw new Error("用法：volume-new <名稱> <GB> --yes");
      const sizeGb = gbArg(size);
      if (!flag("--yes")) throw new Error("建立後依容量每小時計費直到刪除；確定的話加上 --yes。");
      return print(await client.call("POST", "volumes", { name, sizeGb }), (v) => `已建立：${volumeLine(v)}`);
    }
    case "volume-resize":
      return print(await client.call("POST", `volumes/${uuid(rest[0])}/resize`, { sizeGb: gbArg(rest[1]) }), (v) => `已調整：${volumeLine(v)}`);
    case "volume-rm":
      if (!flag("--yes")) throw new Error("刪除後雲端空間的資料無法復原；確定的話加上 --yes。");
      return print(await client.call("DELETE", `volumes/${uuid(rest[0])}`), (r) => `已刪除 ${r.id}`);
    case "volume-restore":
    case "volume-save": {
      const action = command === "volume-restore" ? "restore" : "save";
      const id = uuid(rest[0]);
      return print(await client.call("POST", `instances/${id}/volume`, { volumeId: uuid(rest[1]), action }), (r) => `已排入工作 ${r.id}；用 jobs ${id} 查看進度。`);
    }
    default:
      throw new Error(`未知的指令：${command}\n\n${usage}`);
  }
}

main(process.argv.slice(2)).catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
