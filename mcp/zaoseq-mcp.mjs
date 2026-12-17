#!/usr/bin/env node
import { randomUUID } from "node:crypto";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { basename, extname, isAbsolute, join, resolve } from "node:path";
import { createInterface } from "node:readline";

const serverInfo = { name: "zaoseq-compute", version: "1.0.0" };
const protocolVersions = ["2025-06-18", "2025-03-26", "2024-11-05"];
const instructions = [
  "ZaoSeq Compute：租用 GPU 機器，費用自帳戶儲值餘額按秒扣款，金額單位為新台幣「分」（含稅）。",
  "開機前先用 list_offers 選配置、get_usage 確認餘額；launch_instance 一定要設定花費上限與閒置自動刪除，並取得使用者同意後才帶 confirm: true。",
  "用完記得 delete_instance；需要保留模型與資料時，先建立雲端空間並在開機時帶 volumeId，資料放在機器的 /workspace。",
  "只要渲染 Blender 場景時用託管渲染（quote_render_job、submit_render_job），不用自己開機與刪機。",
  "AI 模型（list_models、chat、generate_image、transcribe_audio、generate_video）不用開機，按用量從同一份餘額扣款；產生的圖片與影片存到 ZAOSEQ_OUTPUT_DIR（預設為目前目錄下的 zaoseq-output）。",
  "標示「會計費」或「無法復原」的工具，執行前要先向使用者說明並取得同意。",
].join("\n");

const uuidPattern = "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$";
const id = (description) => ({ type: "string", pattern: uuidPattern, description });
const confirm = (what) => ({ type: "boolean", const: true, description: `必須為 true，表示已向使用者說明並取得同意：${what}` });
const skipSave = { type: "boolean", default: false, description: "true 時略過停止或刪除前的最後一次儲存；上次儲存（含每 15 分鐘自動儲存）之後的變更會消失。" };
const readOnly = { readOnlyHint: true, openWorldHint: true };
const write = { readOnlyHint: false, destructiveHint: false, openWorldHint: true };
const destructive = { readOnlyHint: false, destructiveHint: true, openWorldHint: true };

/** 以 API 金鑰呼叫 ZaoSeq v1 API；錯誤時丟出含伺服器訊息的例外。 */
class ZaoSeqClient {
  constructor(key, base) {
    this.key = key;
    const url = new URL(base);
    if (url.protocol !== "https:" && url.hostname !== "localhost" && url.hostname !== "127.0.0.1") throw new Error("ZAOSEQ_API 必須是 https 網址。");
    this.base = url.origin;
  }

  async call(method, path, body, timeoutMs = 60_000) {
    const response = await this.request(method, path, body, timeoutMs);
    return response.json().catch(() => ({}));
  }

  /** 下載二進位內容（例如影片）。 */
  async download(path, timeoutMs = 300_000) {
    const response = await this.request("GET", path, undefined, timeoutMs);
    return new Uint8Array(await response.arrayBuffer());
  }

  /** body 為 FormData 時以 multipart 送出，其他以 JSON 送出。 */
  async request(method, path, body, timeoutMs) {
    if (!/^zsk_[A-Za-z0-9_-]{43}$/.test(this.key ?? "")) throw new Error("請在 MCP 設定的環境變數 ZAOSEQ_API_KEY 放入 API 金鑰（zsk_ 開頭，於控制台 → API 金鑰建立）。");
    const form = body instanceof FormData;
    const response = await fetch(`${this.base}/api/v1/${path}`, {
      method,
      headers: { Authorization: `Bearer ${this.key}`, ...(body === undefined || form ? {} : { "Content-Type": "application/json" }) },
      body: body === undefined ? undefined : form ? body : JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (response.ok) return response;
    const data = await response.json().catch(() => ({}));
    const message = typeof data.error === "string" ? data.error : data.error?.message;
    throw new Error(`${response.status} ${message ?? response.statusText}`);
  }
}

const audioTypes = new Map([[".wav", "audio/wav"], [".mp3", "audio/mpeg"], [".m4a", "audio/mp4"], [".flac", "audio/flac"], [".ogg", "audio/ogg"], [".webm", "audio/webm"], [".mp4", "video/mp4"]]);
const maxAudioBytes = 25 * 1024 * 1024;
const imageTypes = new Map([[".png", "image/png"], [".jpg", "image/jpeg"], [".jpeg", "image/jpeg"], [".webp", "image/webp"]]);
const maxImageBytes = 8 * 1024 * 1024;

/** 產生的檔案只寫進輸出目錄，檔名由程式產生；音訊只讀取常見音訊副檔名的一般檔案。 */
class LocalFiles {
  constructor(dir = process.env.ZAOSEQ_OUTPUT_DIR || join(process.cwd(), "zaoseq-output")) {
    const resolved = resolve(dir);
    if (resolve(resolved, "..") === resolved) throw new Error("ZAOSEQ_OUTPUT_DIR 不可為根目錄。");
    this.dir = resolved;
  }

  async save(name, bytes) {
    await mkdir(this.dir, { recursive: true });
    const file = join(this.dir, name);
    await writeFile(file, bytes);
    return file;
  }

  /** 圖片：https 網址原樣送出；本機檔案（絕對路徑）轉成 data URI。 */
  async readImage(path) {
    if (typeof path === "string" && path.startsWith("https://")) return path;
    if (typeof path !== "string" || !isAbsolute(path)) throw new Error("圖片必須是絕對路徑或 https 網址。");
    const type = imageTypes.get(extname(path).toLowerCase());
    if (!type) throw new Error(`圖片只接受 ${[...imageTypes.keys()].join("、")} 檔案。`);
    const info = await stat(path).catch(() => null);
    if (!info?.isFile()) throw new Error(`找不到圖片 ${path}。`);
    if (info.size === 0 || info.size > maxImageBytes) throw new Error("每張圖片需介於 1 byte 到 8 MB。");
    return `data:${type};base64,${(await readFile(path)).toString("base64")}`;
  }

  async readAudio(path) {
    if (!isAbsolute(path)) throw new Error("filePath 必須是絕對路徑。");
    const type = audioTypes.get(extname(path).toLowerCase());
    if (!type) throw new Error(`只接受 ${[...audioTypes.keys()].join("、")} 檔案。`);
    const info = await stat(path).catch(() => null);
    if (!info?.isFile()) throw new Error("找不到這個音訊檔案。");
    if (info.size === 0 || info.size > maxAudioBytes) throw new Error("音訊檔案需介於 1 byte 到 25 MB。");
    return new File([await readFile(path)], basename(path), { type });
  }
}

/** 把 v1 API 包成 MCP 工具：每個工具有輸入結構描述與執行函式。 */
class ZaoSeqTools {
  constructor(client, sleep = (ms) => new Promise((done) => setTimeout(done, ms)), files = new LocalFiles()) {
    this.client = client;
    this.sleep = sleep;
    this.files = files;
    this.tools = this.define();
  }

  list() {
    return [...this.tools.entries()].map(([name, t]) => ({ name, title: t.title, description: t.description, inputSchema: t.inputSchema, annotations: t.annotations }));
  }

  async run(name, args) {
    const tool = this.tools.get(name);
    if (!tool) throw new Error(`未知的工具：${name}`);
    return tool.run(this.validate(tool.inputSchema, args ?? {}));
  }

  /** 檢查必填欄位、型別、confirm 與 UUID；不認得的欄位一律拒絕。 */
  validate(schema, args) {
    if (typeof args !== "object" || args === null || Array.isArray(args)) throw new Error("參數必須是物件。");
    for (const key of Object.keys(args)) if (!(key in schema.properties)) throw new Error(`不認得的參數：${key}`);
    for (const key of schema.required ?? []) if (args[key] === undefined) throw new Error(`缺少參數：${key}`);
    for (const [key, value] of Object.entries(args)) {
      const rule = schema.properties[key];
      const types = [rule.type].flat();
      const type = value === null ? "null" : Array.isArray(value) ? "array" : Number.isInteger(value) ? "integer" : typeof value;
      if (!types.includes(type) && !(type === "integer" && types.includes("number"))) throw new Error(`${key} 的型別應為 ${types.join(" 或 ")}。`);
      if ("const" in rule && value !== rule.const) throw new Error(`${key} 必須為 ${JSON.stringify(rule.const)}：${rule.description}`);
      if (rule.pattern && !new RegExp(rule.pattern).test(value)) throw new Error(`${key} 必須是 UUID。`);
      if (type === "string" && rule.maxLength !== undefined && value.length > rule.maxLength) throw new Error(`${key} 最多 ${rule.maxLength} 字。`);
      if (rule.enum && !rule.enum.includes(value)) throw new Error(`${key} 只能是 ${rule.enum.join("、")}。`);
      if (type === "integer" && ((rule.minimum !== undefined && value < rule.minimum) || (rule.maximum !== undefined && value > rule.maximum))) throw new Error(`${key} 需介於 ${rule.minimum} 到 ${rule.maximum}。`);
      if (rule.items?.pattern && value.some((item) => typeof item !== "string" || !new RegExp(rule.items.pattern).test(item))) throw new Error(`${key} 的每一項都必須是 UUID。`);
    }
    return args;
  }

  define() {
    const c = this.client;
    const tools = new Map();
    const add = (name, title, description, properties, required, annotations, run) =>
      tools.set(name, { title, description, inputSchema: { type: "object", properties, required, additionalProperties: false }, annotations: { title, ...annotations }, run });
    const query = (skip) => (skip ? "?skipSave=true" : "");

    add("get_usage", "花費與餘額", "儲值餘額、每小時用量、餘額還能用多久，以及每台的累計花費、花費上限與預估停止時間。", {}, [], readOnly, () => c.call("GET", "usage"));
    add("list_offers", "可開機的配置", "目前上架的 GPU 配置、即時庫存、整台每小時價格（rateCentsPerHour，新台幣分）與機器來源（source：datacenter 為機房、distributed 為分散式節點）。開機時用 id 當 offerId。", {}, [], readOnly, () => c.call("GET", "offers"));
    add("list_instances", "執行個體清單", "最近 100 台執行個體（含已刪除）。", {}, [], readOnly, () => c.call("GET", "instances"));
    add("get_instance", "單一執行個體", "執行個體狀態與花費。", { id: id("執行個體 id。") }, ["id"], readOnly, async ({ id }) => ({
      instance: await c.call("GET", `instances/${id}`),
      usage: await c.call("GET", `instances/${id}/usage`).catch(() => null),
    }));
    add("launch_instance", "開機（會計費）",
      "【會計費】開一台 GPU 機器，啟動後立即按秒自餘額扣款，直到刪除。必須同時設定花費上限（達到時自動刪除）與閒置自動刪除。配置沒有庫存時會進入排隊（queued: true），有庫存後自動開機，此時花費上限要在開機後用 set_limits 設定。",
      {
        offerId: { type: "string", description: "list_offers 回傳的配置 id。" },
        name: { type: "string", description: "名稱：小寫英數字與 -，3 到 40 字。" },
        spendLimitTwd: { type: "integer", minimum: 1, maximum: 1000000, description: "這台累計花費上限（新台幣元）；達到時自動刪除。" },
        idleMinutes: { type: "integer", minimum: 15, maximum: 1440, description: "閒置多少分鐘寄出提醒；提醒後仍閒置 15 分鐘自動刪除。" },
        environmentId: { type: "string", description: "環境，預設 ubuntu。" },
        sshKeyIds: { type: "array", items: { type: "string", pattern: uuidPattern }, description: "開機時寫入的 SSH 公鑰 id（list_ssh_keys）。" },
        volumeId: id("開機後把這個雲端空間還原到機器的 /workspace（list_volumes）；只支援 ubuntu。"),
        installer: { type: "string", enum: ["vllm", "ollama", "llamacpp", "strata", "basalt", "textgen", "comfyui", "pytorch", "cuda", "tensorflow", "llamafactory", "unsloth", "jax", "rapids", "robotics", "desktop", "course"], description: "運行後自動安裝的環境範本；只支援 ubuntu，不能與 volumeId 同時使用，沒有庫存時不排隊。進度與失敗原因用 list_jobs 查看，安裝失敗時機器照常計費。" },
        confirm: confirm("開機後立即按秒計費。"),
      },
      ["offerId", "name", "spendLimitTwd", "idleMinutes", "confirm"], write,
      async ({ offerId, name, spendLimitTwd, idleMinutes, environmentId, sshKeyIds, volumeId, installer }) => {
        const launched = await c.call("POST", "instances", {
          offerId, name, acceptImmediateService: true, requestKey: randomUUID(), environmentId: environmentId ?? "ubuntu", sshKeyIds: sshKeyIds ?? [],
          ...(volumeId ? { volumeId } : {}),
          ...(installer ? { installer } : {}),
        });
        if (launched.queued) return { ...launched, limits: null, note: "已排隊；開機後請用 set_limits 設定花費上限與閒置自動刪除。" };
        try {
          return { ...launched, limits: await c.call("POST", `instances/${launched.id}/limits`, { spendLimitTwd, idleMinutes, idleDelete: true }) };
        } catch (error) {
          return { ...launched, limits: null, warning: `機器已開機並開始計費，但設定上限失敗：${error.message}。請重試 set_limits 或刪除這台。` };
        }
      });
    add("wait_instance", "等待開機完成", "每 10 秒查詢一次，直到機器運行中、失敗或逾時。逾時不代表失敗，可再呼叫一次。",
      { id: id("執行個體 id。"), timeoutSeconds: { type: "integer", minimum: 10, maximum: 300, default: 240, description: "最多等待秒數。" } },
      ["id"], readOnly, async ({ id, timeoutSeconds }) => {
        const deadline = Date.now() + (timeoutSeconds ?? 240) * 1000;
        for (;;) {
          const instance = await c.call("GET", `instances/${id}`);
          if (instance.status !== "pending") return { ready: instance.status === "running", instance };
          if (Date.now() + 10_000 > deadline) return { ready: false, timedOut: true, instance };
          await this.sleep(10_000);
        }
      });
    add("get_connection", "連線資訊與通道", "SSH 連線指令、密碼，以及機器上網頁服務（例如 ComfyUI、Jupyter）的 SSH 通道指令。機器需為運行中；尚未就緒時回應 409，稍後重試。", { id: id("執行個體 id。") }, ["id"], readOnly, ({ id }) => c.call("GET", `instances/${id}/connection`));
    add("set_limits", "設定花費上限與閒置自動刪除", "只適用隨用隨付的機器。上限需高於目前已花費的金額；spendLimitTwd 為 null 表示不設上限。",
      {
        id: id("執行個體 id。"),
        spendLimitTwd: { type: ["integer", "null"], minimum: 1, maximum: 1000000, description: "累計花費上限（新台幣元）；達到時自動刪除。" },
        idleMinutes: { type: ["integer", "null"], minimum: 15, maximum: 1440, description: "閒置多少分鐘寄出提醒；null 為不提醒。" },
        idleDelete: { type: "boolean", description: "提醒後仍閒置 15 分鐘就刪除；需同時設定 idleMinutes。" },
      },
      ["id", "spendLimitTwd", "idleMinutes", "idleDelete"], write, ({ id, ...limits }) => c.call("POST", `instances/${id}/limits`, limits));
    add("list_ssh_keys", "帳戶的 SSH 公鑰", "帳戶已保存的 SSH 公鑰 id 與名稱。", {}, [], readOnly, () => c.call("GET", "ssh-keys"));
    add("create_ssh_key", "新增 SSH 公鑰到帳戶", "保存一把 OpenSSH 公鑰（只接受公鑰一行，不要傳私鑰）。", { name: { type: "string", description: "名稱。" }, publicKey: { type: "string", description: "例如 ~/.ssh/id_ed25519.pub 的內容。" } },
      ["name", "publicKey"], write, ({ name, publicKey }) => {
        if (/PRIVATE KEY/.test(publicKey)) throw new Error("這是私鑰，請改傳 .pub 公鑰內容。");
        return c.call("POST", "ssh-keys", { name, key: publicKey.trim() });
      });
    add("add_instance_ssh_key", "把公鑰加入運行中的機器", "約 60 秒內寫入機器的 authorized_keys；只適用 Ubuntu 環境。", { id: id("執行個體 id。"), sshKeyId: id("帳戶內的公鑰 id。") },
      ["id", "sshKeyId"], write, ({ id, sshKeyId }) => c.call("POST", `instances/${id}/ssh-keys`, { sshKeyId }));
    add("list_jobs", "機器上的工作進度", "最近 5 筆安裝、部署、渲染（deploy-render）與雲端空間還原或儲存工作（deploy-restore、deploy-save）的狀態與進度。", { id: id("執行個體 id。") }, ["id"], readOnly, ({ id }) => c.call("GET", `instances/${id}/jobs`));
    add("list_volumes", "雲端空間與價格", "雲端空間是機器上 /workspace 的雲端副本，跨機器保留模型與資料。依容量每小時扣款（回傳每 GB 每月價格、每個空間的每月費用與已用量）；掛著的機器每 15 分鐘自動儲存一次。unpaidSince 有值表示餘額用盡、已暫停計費，自該時間起保留 7 天，逾期刪除。", {}, [], readOnly, () => c.call("GET", "volumes"));
    add("create_volume", "建立雲端空間（會計費）", "【會計費】建立後依容量每小時自餘額扣款，直到刪除。餘額用盡時暫停計費並保留 7 天，逾期刪除。", { name: { type: "string", description: "1 到 40 字，同帳戶不可重複。" }, sizeGb: { type: "integer", minimum: 1, description: "容量（GB）。" }, confirm: confirm("建立後依容量每小時計費直到刪除。") },
      ["name", "sizeGb", "confirm"], write, ({ name, sizeGb }) => c.call("POST", "volumes", { name, sizeGb }));
    add("resize_volume", "調整雲端空間容量", "放大隨時可以；縮小不能低於已使用量。新容量從下一小時起計費。", { id: id("雲端空間 id。"), sizeGb: { type: "integer", minimum: 1, description: "新容量（GB）。" } },
      ["id", "sizeGb"], write, ({ id, sizeGb }) => c.call("POST", `volumes/${id}/resize`, { sizeGb }));
    add("delete_volume", "刪除雲端空間（無法復原）", "【無法復原】刪除雲端空間與其中所有資料（雲端上的物件一併清除），並結清本小時費用。", { id: id("雲端空間 id。"), confirm: confirm("雲端空間的資料刪除後無法復原。") },
      ["id", "confirm"], destructive, ({ id }) => c.call("DELETE", `volumes/${id}`));
    add("run_volume_job", "還原或儲存雲端空間", "在運行中的 Ubuntu 機器上把雲端空間還原到 /workspace（restore），或把 /workspace 儲存回雲端空間（save，只上傳有變動的部分，中斷後可接續）。進度用 list_jobs 查看；掛著的機器平時每 15 分鐘會自動儲存。",
      { instanceId: id("執行個體 id。"), volumeId: id("雲端空間 id。"), action: { type: "string", enum: ["restore", "save"], description: "restore 或 save。" } },
      ["instanceId", "volumeId", "action"], write, ({ instanceId, volumeId, action }) => c.call("POST", `instances/${instanceId}/volume`, { volumeId, action }));
    add("run_render_job", "用 Blender 渲染",
      "在運行中的 Ubuntu 機器用 Blender Cycles（NVIDIA GPU）渲染影格；首次會自動安裝 Blender。場景檔來自 https 網址（url，2 GB 以內）或已放在機器 ~/work/render 的檔案（scene）。成果放在機器的 ~/work/render/<工作 id>，需 SSH 取回（get_connection）；掛著雲端空間時一併儲存。沒有額外渲染費用，機器照常按小時計費，渲染完請記得刪除機器。進度用 list_jobs 查看（installer 為 deploy-render）。",
      {
        instanceId: id("執行個體 id。"),
        source: { type: "string", enum: ["url", "machine"], description: "url 或 machine。" },
        url: { type: "string", maxLength: 2000, description: "source 為 url 時必填：.blend 的 https 網址。" },
        scene: { type: "string", maxLength: 100, description: "source 為 machine 時必填：~/work/render 下的 .blend 檔名。" },
        frameStart: { type: "integer", minimum: 0, maximum: 1000000, description: "起始影格。" },
        frameEnd: { type: "integer", minimum: 0, maximum: 1000000, description: "結束影格（一次最多 5000 個）。" },
        format: { type: "string", enum: ["PNG", "JPEG", "OPEN_EXR"], description: "輸出格式，預設 PNG。" },
        samples: { type: "integer", minimum: 1, maximum: 16384, description: "取樣數；省略沿用場景檔。" },
        resolutionPercent: { type: "integer", minimum: 10, maximum: 100, description: "解析度比例（%）；省略沿用場景檔。" },
        maxSeconds: { type: "integer", minimum: 600, maximum: 14400, description: "時間上限（秒），預設 14400。" },
      },
      ["instanceId", "source", "frameStart", "frameEnd"], write, ({ instanceId, ...job }) => c.call("POST", `instances/${instanceId}/render`, job));
    add("get_render_result", "取得渲染成果的下載網址", "渲染工作完成（list_jobs 的 status 為 done）後，回傳成果 zip（frame_0001… 與 render.log）的下載網址：一小時有效、不需要金鑰，成果保留 7 天、2 GB 以內。用 curl 或瀏覽器直接下載；超過 2 GB 的成果請改用 scp。",
      { instanceId: id("執行個體 id。"), jobId: id("渲染工作 id（run_render_job 回傳的 id）。") },
      ["instanceId", "jobId"], readOnly, ({ instanceId, jobId }) => c.call("GET", `instances/${instanceId}/jobs/${jobId}/result`));
    const managedRender = {
      url: { type: "string", maxLength: 2000, description: ".blend 場景檔的 https 下載網址（2 GB 以內；貼圖要先打包進 .blend）。" },
      frameStart: { type: "integer", minimum: 0, maximum: 1000000, description: "起始影格。" },
      frameEnd: { type: "integer", minimum: 0, maximum: 1000000, description: "結束影格（一次最多 5000 個）。" },
      format: { type: "string", enum: ["PNG", "JPEG", "OPEN_EXR"], description: "輸出格式，預設 PNG。" },
      samples: { type: "integer", minimum: 1, maximum: 16384, description: "取樣數；省略沿用場景檔。" },
      resolutionPercent: { type: "integer", minimum: 10, maximum: 100, description: "解析度比例（%）；省略沿用場景檔。" },
      maxSeconds: { type: "integer", minimum: 600, maximum: 14400, description: "渲染時間上限（秒），預設 14400；也決定報價上限。" },
    };
    add("quote_render_job", "託管渲染報價", "不用開機：回傳渲染用的 GPU 型號、每小時租金（按秒計）與這份工作最多收取的金額（maxCents，含開機安裝與上傳成果的時間）。不扣款。",
      managedRender, ["url", "frameStart", "frameEnd"], readOnly, (job) => c.call("POST", "render-quotes", job));
    add("submit_render_job", "送出託管渲染（會計費）",
      "【會計費】只送場景檔網址與參數：平台開機、安裝 Blender、以 Cycles 在 GPU 上渲染、上傳成果 zip 並刪機。費用為機器從開機到刪機的實際秒數乘以每小時租金，不超過報價上限；平台造成的失敗全額退回，場景檔或渲染本身的失敗照用量收費。沒有庫存時最多排隊 30 分鐘。送出前先用 quote_render_job 告訴使用者上限金額。進度用 get_render_job 每 30 秒查詢一次，完成後用 download_render_job 取得下載網址。",
      { ...managedRender, confirm: confirm("送出後開機並按秒計費，最多收取報價上限。") },
      ["url", "frameStart", "frameEnd", "confirm"], write, ({ confirm: _ok, ...job }) => c.call("POST", "render-jobs", { ...job, requestKey: randomUUID() }));
    add("list_render_jobs", "託管渲染工作", "最近 50 筆託管渲染工作的狀態、進度與費用。", {}, [], readOnly, () => c.call("GET", "render-jobs"));
    add("get_render_job", "查詢託管渲染進度", "status：queued 排隊、launching 開機、running 渲染（stage 與 progress 為階段與百分比）、done 完成、failed 失敗、cancelled 已取消。costCents 為實際費用，refundedCents 為已退回的金額。",
      { id: id("託管渲染工作 id。") }, ["id"], readOnly, ({ id }) => c.call("GET", `render-jobs/${id}`));
    add("cancel_render_job", "取消託管渲染（無法復原）", "【無法復原】排隊中的工作直接取消、不收費；渲染中的工作由平台刪除機器後結束，已渲染的影格不保留，並收取已用掉的時間。",
      { id: id("託管渲染工作 id。"), confirm: confirm("渲染中的工作取消後不保留成果，並收取已用掉的時間。") }, ["id", "confirm"], destructive, ({ id }) => c.call("DELETE", `render-jobs/${id}`));
    add("download_render_job", "取得託管渲染成果的下載網址", "工作完成（status 為 done）後，回傳成果 zip（frame_0001… 與 render.log）的下載網址：一小時有效、不需要金鑰，成果保留 7 天。",
      { id: id("託管渲染工作 id。") }, ["id"], readOnly, ({ id }) => c.call("GET", `render-jobs/${id}/result`));
    add("stop_instance", "停止機器", "停止後不再按 GPU 計費（只有部分配置提供停止）。掛著雲端空間時預設先儲存再停止（status: saving）。", { id: id("執行個體 id。"), skipSave },
      ["id"], write, ({ id, skipSave: skip }) => c.call("POST", `instances/${id}/stop${query(skip)}`));
    add("start_instance", "將停止的機器開機（會計費）", "【會計費】開機後恢復按秒計費。", { id: id("執行個體 id。"), confirm: confirm("開機後恢復按秒計費。") },
      ["id", "confirm"], write, ({ id }) => c.call("POST", `instances/${id}/start`));
    add("delete_instance", "刪除機器（無法復原）", "【無法復原】停止計費並清除機器上的所有檔案。掛著雲端空間時預設先儲存 /workspace 再刪除（status: saving）。", { id: id("執行個體 id。"), skipSave, confirm: confirm("機器上的檔案刪除後無法復原。") },
      ["id", "confirm"], destructive, ({ id, skipSave: skip }) => c.call("DELETE", `instances/${id}${query(skip)}`));
    add("list_queue", "開機排隊", "等待庫存中的開機排隊項目與最近 7 天內結束的項目。", {}, [], readOnly, () => c.call("GET", "queue"));
    add("cancel_queue", "取消排隊", "取消尚未開機的排隊項目。", { id: id("排隊項目 id。") }, ["id"], write, ({ id }) => c.call("DELETE", `queue/${id}`));
    this.defineModels(add);
    return tools;
  }

  /** 不用開機的 AI 模型：按用量從儲值餘額扣款。 */
  defineModels(add) {
    const c = this.client;
    const files = this.files;
    const model = (kind) => ({ type: "string", maxLength: 100, description: `模型代號（list_models 中 kind 為 ${kind} 的 id）。` });
    const videoShape = {
      seconds: { type: "integer", minimum: 1, maximum: 15, default: 5, description: "影片長度（秒）。" },
      resolution: { type: "string", enum: ["352p", "480p", "720p", "768p", "1080p", "1440p"], default: "768p", description: "解析度：352p（640×352）、480p（832×480）、720p（1280×704）、768p（1344×768）、1080p（1920×1088）、1440p（2560×1440）。" },
      quality: { type: "string", enum: ["light", "medium", "high", "max"], default: "light", description: "品質。" },
      aspectRatio: { type: "string", enum: ["16:9", "9:16"], default: "16:9", description: "畫面比例。" },
    };
    const videoBody = ({ aspectRatio, confirm: _confirm, firstFrame: _f, lastFrame: _l, referenceImages: _r, ...rest }) => ({ ...rest, ...(aspectRatio ? { aspect_ratio: aspectRatio } : {}) });
    const image = (description) => ({ type: "string", maxLength: 4096, description: `${description}本機檔案的絕對路徑（PNG、JPEG、WebP，8 MB 以內）或 https 網址。` });
    const videoMedia = async ({ firstFrame, lastFrame, referenceImages }) => ({
      ...(firstFrame ? { image_url: await files.readImage(firstFrame) } : {}),
      ...(lastFrame ? { last_frame: await files.readImage(lastFrame) } : {}),
      ...(referenceImages?.length ? { reference_images: await Promise.all(referenceImages.map((p) => files.readImage(p))) } : {}),
    });
    add("list_models", "AI 模型與價格", "目前可呼叫的 AI 模型、類型（chat、image、asr、video）與單價（pricing，單位為百萬分之一新台幣分，含 5% 營業稅；chat 每 token、asr 每秒、image 每張、video 為 768p Light 每秒影片）。chat 每百萬 token 的新台幣價格為 inputMicrocents ÷ 100（輸出為 outputMicrocents ÷ 100）；image、asr、video 每張或每秒的價格為 inputMicrocents ÷ 100,000,000。", {}, [], readOnly, () => c.call("GET", "models"));
    add("chat", "呼叫對話模型（會計費）", "【會計費】把一段提示詞交給對話模型並回傳回覆，依輸入與輸出 token 扣款。",
      {
        model: model("chat"),
        prompt: { type: "string", maxLength: 100000, description: "使用者訊息。" },
        system: { type: "string", maxLength: 20000, description: "系統提示（選填）。" },
        maxTokens: { type: "integer", minimum: 1, maximum: 8192, default: 2048, description: "回覆最多幾個 token（推理模型的思考也計入，建議至少 1000）。" },
        confirm: confirm("依 token 用量扣款。"),
      },
      ["model", "prompt", "confirm"], write, async ({ model, prompt, system, maxTokens }) => {
        const messages = [...(system ? [{ role: "system", content: system }] : []), { role: "user", content: prompt }];
        const data = await c.call("POST", "chat/completions", { model, messages, max_tokens: maxTokens ?? 2048 }, 300_000);
        return { reply: data.choices?.[0]?.message?.content ?? "", usage: data.usage ?? null };
      });
    add("generate_image", "產生圖片（會計費）", "【會計費】依提示詞產生一張圖片並存到輸出目錄，依張數扣款。回傳檔案路徑。",
      {
        model: model("image"),
        prompt: { type: "string", maxLength: 4000, description: "圖片描述。" },
        size: { type: "string", enum: ["512x512", "768x768", "1024x1024"], default: "1024x1024", description: "尺寸。" },
        images: { type: "array", maxItems: 4, items: image("參考圖："), description: "參考圖（選填，最多 4 張）；提示詞描述要怎麼使用。" },
        confirm: confirm("每張圖片扣款一次。"),
      },
      ["model", "prompt", "confirm"], write, async ({ model, prompt, size, images }) => {
        const refs = images?.length ? { image: await Promise.all(images.map((p) => files.readImage(p))) } : {};
        const data = await c.call("POST", "images/generations", { model, prompt, size: size ?? "1024x1024", ...refs }, 300_000);
        const b64 = data.data?.[0]?.b64_json;
        if (typeof b64 !== "string") throw new Error("沒有收到圖片。");
        return { file: await files.save(`image-${Date.now()}.png`, Buffer.from(b64, "base64")) };
      });
    add("transcribe_audio", "語音轉文字（會計費）", "【會計費】把本機的音訊檔（wav、mp3、m4a、flac、ogg、webm、mp4，最大 25 MB）轉成文字，依音訊秒數扣款。",
      {
        model: model("asr"),
        filePath: { type: "string", maxLength: 4096, description: "音訊檔的絕對路徑。" },
        language: { type: "string", maxLength: 12, description: "語言代碼，例如 zh、en（選填，預設自動判斷）。" },
        confirm: confirm("依音訊秒數扣款，檔案會上傳處理（不保存）。"),
      },
      ["model", "filePath", "confirm"], write, async ({ model, filePath, language }) => {
        const form = new FormData();
        form.append("file", await files.readAudio(filePath));
        form.append("model", model);
        if (language) form.append("language", language);
        return c.call("POST", "audio/transcriptions", form, 600_000);
      });
    add("quote_video", "試算影片費用", "試算影片費用（cost_cents，新台幣分）與預估等待秒數，不建立任務也不扣款；不提供的規格會回 400。", { model: model("video"), ...videoShape },
      ["model"], readOnly, (args) => c.call("POST", "videos/quote", { ...videoBody(args), prompt: "quote" }));
    add("generate_video", "產生影片（會計費）",
      "【會計費】送出影片任務，送出時預扣全額，失敗或取消全額退回。可先用 quote_video 試算；單支約 2–7 分鐘另加排隊，用 get_video 查進度，完成後用 download_video 下載（保存 24 小時）。",
      {
        model: model("video"),
        prompt: { type: "string", maxLength: 4000, description: "影片描述。" },
        ...videoShape,
        seed: { type: "integer", minimum: 0, maximum: 2147483647, description: "亂數種子（選填）。" },
        firstFrame: image("首幀（選填，比例要和輸出畫面相同）："),
        lastFrame: image("尾幀（選填，需要首幀）："),
        referenceImages: { type: "array", maxItems: 3, items: image("參考圖："), description: "參考圖（選填，最多 3 張，只能用在 768p 以下，不能和尾幀一起用）。" },
        confirm: confirm("送出時預扣全額。"),
      },
      ["model", "prompt", "confirm"], write, async (args) => c.call("POST", "videos/generations", { ...videoBody(args), ...(await videoMedia(args)) }));
    add("get_video", "影片任務進度", "影片任務的狀態（queued、running、completed、failed、cancelled、expired）、進度（progress）、排隊位置與預估等待秒數。", { id: id("影片任務 id。") }, ["id"], readOnly, ({ id }) => c.call("GET", `videos/${id}`));
    add("download_video", "下載影片", "把完成的影片存到輸出目錄並回傳檔案路徑；成品保存 24 小時。", { id: id("影片任務 id。") }, ["id"], write, async ({ id }) => ({ file: await files.save(`video-${id}.mp4`, await c.download(`videos/${id}/content`)) }));
    add("cancel_video", "取消影片任務", "取消還在排隊的影片任務並全額退款；已開始產生的無法取消。", { id: id("影片任務 id。") }, ["id"], write, ({ id }) => c.call("POST", `videos/${id}/cancel`));
  }
}

/** MCP stdio 伺服器：每行一則 JSON-RPC 2.0 訊息。 */
class McpServer {
  constructor(tools, output = process.stdout) {
    this.tools = tools;
    this.output = output;
  }

  listen(input = process.stdin) {
    const lines = createInterface({ input, crlfDelay: Infinity });
    lines.on("line", (line) => {
      if (line.trim()) this.receive(line).catch((error) => console.error(error));
    });
    return new Promise((resolve) => lines.on("close", resolve));
  }

  async receive(line) {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      return this.send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
    }
    if (message.id === undefined || message.id === null) return;
    try {
      this.send({ jsonrpc: "2.0", id: message.id, result: await this.handle(message.method, message.params ?? {}) });
    } catch (error) {
      this.send({ jsonrpc: "2.0", id: message.id, error: { code: error.code ?? -32603, message: error.message } });
    }
  }

  async handle(method, params) {
    switch (method) {
      case "initialize":
        return {
          protocolVersion: protocolVersions.includes(params.protocolVersion) ? params.protocolVersion : protocolVersions[0],
          capabilities: { tools: { listChanged: false } },
          serverInfo,
          instructions,
        };
      case "ping":
        return {};
      case "tools/list":
        return { tools: this.tools.list() };
      case "tools/call":
        try {
          const data = await this.tools.run(params.name, params.arguments);
          return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
        } catch (error) {
          return { content: [{ type: "text", text: error instanceof Error ? error.message : String(error) }], isError: true };
        }
      default:
        throw Object.assign(new Error(`Method not found: ${method}`), { code: -32601 });
    }
  }

  send(message) {
    this.output.write(JSON.stringify(message) + "\n");
  }
}

try {
  const client = new ZaoSeqClient(process.env.ZAOSEQ_API_KEY, process.env.ZAOSEQ_API || "https://console.zaoseq.com");
  await new McpServer(new ZaoSeqTools(client)).listen();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
