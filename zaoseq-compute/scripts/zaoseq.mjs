#!/usr/bin/env node
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

const usage = `ZaoSeq Compute CLI（Node.js 18 以上）

環境變數：
  ZAOSEQ_API_KEY   控制台 → API 金鑰 建立的金鑰（zsk_ 開頭）
  ZAOSEQ_API       API 網址，預設 https://compute.zaoseq.com

指令：
  usage                         餘額、每小時用量、剩餘時間與各台花費
  ls                            列出執行個體
  show <id>                     單一執行個體與花費
  offers                        上架的配置與價格
  launch <配置 id> <名稱> --yes [--key 公鑰id]... [--env ubuntu] [--limit 元] [--idle 分鐘] [--idle-delete]
                                開機（立即按秒計費）；--limit 等選項在開機後立刻設定上限
  wait <id> [--timeout 秒]      等到機器運行中（預設最多 600 秒）
  connect <id>                  SSH 連線資訊與網頁工具的通道指令
  limit <id> <元|none> [--idle 分鐘] [--idle-delete]
                                設定花費上限與閒置自動刪除
  keys                          帳戶的 SSH 公鑰
  key-new <名稱> <公鑰檔>        新增公鑰到帳戶
  key-add <id> <公鑰 id>         把公鑰加入運行中的機器（約 60 秒生效）
  stop <id> | start <id>        停止 / 開機
  rm <id> --yes                 刪除執行個體（資料無法復原）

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

const twd = (cents) => (cents === null || cents === undefined ? "—" : `NT$${(cents / 100).toLocaleString("zh-TW", { maximumFractionDigits: 2 })}`);
const when = (ms) => (ms ? new Date(ms).toLocaleString("zh-TW", { hour12: false }) : "—");
const minutes = (m) => (m === null || m === undefined ? "—" : m >= 120 ? `${Math.floor(m / 60)} 小時 ${m % 60} 分` : `${m} 分`);
const uuid = (value) => {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value ?? "")) throw new Error("請提供正確的 id（UUID）。");
  return value;
};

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
  const client = new ZaoSeqClient(process.env.ZAOSEQ_API_KEY, process.env.ZAOSEQ_API || "https://compute.zaoseq.com");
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
      return print(await client.call("GET", "offers"), (d) => d.offers.map((o) => `${o.id}  ${o.gpuCount > 1 ? `${o.gpuCount}× ` : ""}${o.gpuModel}  ${o.region}  ${twd(o.rateCentsPerHour)}/時  可用 ${o.availableGpus}`).join("\n"));
    case "launch": {
      const [offerId, name] = rest;
      if (!offerId || !name || offerId.startsWith("--") || name.startsWith("--")) throw new Error("用法：launch <配置 id> <名稱> --yes [--key 公鑰id] [--limit 元] [--idle 分鐘] [--idle-delete]");
      if (!flag("--yes")) throw new Error("開機後立即按秒計費；確定的話加上 --yes。");
      const wanted = limits();
      const launched = await client.call("POST", "instances", {
        offerId, name, acceptImmediateService: true, requestKey: randomUUID(),
        sshKeyIds: options("--key").map(uuid), environmentId: option("--env") ?? "ubuntu",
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
      return print(await client.call("POST", `instances/${uuid(rest[0])}/ssh-keys`, { sshKeyId: uuid(rest[1]) }), (r) => `已加入 ${r.name}，約 ${r.syncSeconds} 秒內生效。`);
    case "stop":
    case "start":
      return print(await client.call("POST", `instances/${uuid(rest[0])}/${command}`), (r) => `${r.id} → ${r.status}`);
    case "rm":
      if (!flag("--yes")) throw new Error("刪除後資料無法復原；確定的話加上 --yes。");
      return print(await client.call("DELETE", `instances/${uuid(rest[0])}`), (r) => `${r.id} → ${r.status}`);
    default:
      throw new Error(`未知的指令：${command}\n\n${usage}`);
  }
}

main(process.argv.slice(2)).catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
