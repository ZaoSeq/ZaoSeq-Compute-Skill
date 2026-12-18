# ZaoSeq Compute Skill

[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-zaoseq-zaoseq-compute-skill-e23464fd/badge.svg)](https://www.tensorblock.co/mcp/servers/github-zaoseq-zaoseq-compute-skill-e23464fd)

[![ZaoSeq Compute MCP server](https://glama.ai/mcp/servers/ZaoSeq/ZaoSeq-Compute-Skill/badges/score.svg)](https://glama.ai/mcp/servers/ZaoSeq/ZaoSeq-Compute-Skill) [![ZaoSeq Compute MCP connector](https://glama.ai/mcp/connectors/io.github.ZaoSeq/zaoseq-compute/badges/score.svg)](https://glama.ai/mcp/connectors/io.github.ZaoSeq/zaoseq-compute)

Agent Skill and MCP server for [ZaoSeq Compute](https://compute.zaoseq.com/en/), pay-as-you-go GPU machines in Taiwan billed by the second. Claude Code, Codex, Claude Desktop, ChatGPT and other MCP clients can list GPUs, launch a machine with a spending cap and idle auto-delete, SSH in, open web UIs through SSH tunnels, check cost and time left, and delete the machine when done.

- **Remote MCP server**: `https://console.zaoseq.com/api/mcp` (Streamable HTTP, OAuth 2.1 with PKCE, or `Authorization: Bearer zsk_...`). Each OAuth connection has a daily spending cap set by the user; GPU tools appear only when the user also sets a GPU daily cap.
- **Local MCP server**: [`mcp/zaoseq-mcp.mjs`](mcp/zaoseq-mcp.mjs) (stdio, one file, Node.js 18+, no dependencies; API key in `ZAOSEQ_API_KEY`). Adds SSH keys, cloud volumes, queued launches, rendering and AI video.
- **Agent Skill**: the `zaoseq-compute` folder (`SKILL.md`, API reference and a dependency-free CLI).
- **Safety**: every launch carries a spending cap; tools that charge money or erase data require `confirm: true`, sent only after the user agrees.

```
# remote (sign in with OAuth when prompted)
claude mcp add --transport http zaoseq https://console.zaoseq.com/api/mcp

# local
claude mcp add zaoseq --scope user -e ZAOSEQ_API_KEY=zsk_... -- node /path/to/mcp/zaoseq-mcp.mjs
```

License: MIT.

Prices: [compute.zaoseq.com/en/prices/](https://compute.zaoseq.com/en/prices/) · Guide: [compute.zaoseq.com/en/guide/](https://compute.zaoseq.com/en/guide/) · For LLMs: [llms.txt](https://compute.zaoseq.com/llms.txt)

---

讓 AI 代理（Claude Code、Claude Desktop、Codex 等）在 [ZaoSeq Compute](https://compute.zaoseq.com) 租用 GPU：開機、設定花費上限、SSH 操作、用通道開網頁工具、查花費與剩餘時間，用完刪除。

```
zaoseq-compute/
  SKILL.md            代理的操作規則與流程
  reference/api.md    API v1 端點與欄位
  scripts/zaoseq.mjs  指令列工具（Node.js 18 以上，無相依套件）
AGENTS.md             不支援 skill 的代理用的精簡版
mcp/zaoseq-mcp.mjs    本機 MCP 伺服器（stdio）
server.json           MCP Registry 登錄資料
```

## 事前準備

1. 到 https://compute.zaoseq.com 註冊、完成 Email 驗證並儲值。
2. 「控制台 → API 金鑰」建立金鑰，設為環境變數 `ZAOSEQ_API_KEY`。金鑰只放在環境變數，不要貼進對話或寫進檔案。
3. 需要 SSH 公鑰登入時，先準備 `~/.ssh/id_ed25519.pub`；沒有公鑰也能用每台的連線密碼。

## 安裝

| 工具 | 放置位置 |
| --- | --- |
| Claude Code（含 Claude Desktop 的 Code 分頁） | `~/.claude/skills/zaoseq-compute/`，或專案內 `.claude/skills/zaoseq-compute/` |
| Codex | `~/.codex/skills/zaoseq-compute/` |
| Claude Desktop、claude.ai 一般對話 | 把 `zaoseq-compute` 資料夾壓縮成 zip，於「設定 → 功能（Capabilities）→ Skills」上傳 |

複製整個 `zaoseq-compute` 資料夾即可，資料夾名稱與 `SKILL.md` 的 `name` 相同。例如 Claude Code：

```
git clone https://github.com/ZaoSeq/ZaoSeq-Compute-Skill.git
cp -r ZaoSeq-Compute-Skill/zaoseq-compute ~/.claude/skills/
```

- Claude Desktop 與 claude.ai 一般對話的 skill 在程式執行沙盒內執行；沙盒的對外網路需允許 `console.zaoseq.com`（API），而且沙盒不能 SSH 到 GPU 機器，只適合查花費、開關機。要 SSH 操作請用 Claude Code、Desktop 的 Code 分頁或 Codex。
- 不支援 skill 的代理：把 `AGENTS.md` 的內容放進專案的 `AGENTS.md`，並把 `scripts/zaoseq.mjs` 放在專案內。

## 使用

安裝後直接用自然語言交代，例如：

> 用 ZaoSeq 開一台 RTX 4090，上限 300 元、閒置 30 分鐘自動刪除，裝 ComfyUI 跑這個工作流，跑完把輸出抓回來再刪掉機器。

代理會先告訴你每小時價格與要設的上限，等你同意才開機。

## 費用

- 開機起按秒從儲值餘額扣款，刪除才停止計費；在機器內關機不會停止計費。
- 花費上限到達時機器自動刪除，檔案無法復原。
- 餘額用完時機器自動刪除。

## MCP 伺服器

支援 MCP 的工具也可以改用 MCP 伺服器（本 repo 的 `mcp/zaoseq-mcp.mjs`，與 https://compute.zaoseq.com/mcp/zaoseq-mcp.mjs 相同，單一檔案、Node.js 18 以上、不需安裝套件），金鑰放在伺服器的環境變數：

```
claude mcp add zaoseq --scope user -e ZAOSEQ_API_KEY=zsk_... -- node ~/zaoseq-mcp.mjs
```

Claude Desktop 與 Codex 的設定方式見 https://compute.zaoseq.com/guide/#agents。

MCP 伺服器也提供 AI 模型：`list_models` 列出模型與單價，`generate_image` 文字生圖（FLUX.2 klein 4B），`transcribe_audio` 語音轉文字（Qwen3-ASR，中文回台灣正體字），兩者都會計費、需 `confirm: true`；`generate_image` 可用 `images` 帶參考圖，`generate_video` 可用 `firstFrame`、`lastFrame`、`referenceImages` 帶首幀、尾幀與參考圖（本機絕對路徑或 https 網址）。AI 影片生成（MiniMax H3）：`quote_video` 試算、`generate_video` 送出（會計費，需 `confirm: true`）、`get_video` 查進度、`download_video` 下載到 `ZAOSEQ_OUTPUT_DIR`（預設為目前目錄下的 zaoseq-output）、`cancel_video` 取消排隊中的任務。

本機 MCP 伺服器另提供 `run_render_job`：在運行中的 Ubuntu 機器用 Blender Cycles（GPU）渲染影格，不另收費，機器照常計費；進度用 `list_jobs` 查看；完成後 `get_render_result` 取得成果 zip 的下載連結（一小時有效，成果保留 7 天、2 GB 以內；超過 2 GB 不上傳，改用 SSH 取回）。CLI 對應 `render-result <id> <jobId> [--save 檔名]`。

託管渲染不用自己開機：`quote_render_job` 報價（不扣款）、`submit_render_job` 送出（會計費，需 `confirm: true`）、`get_render_job` 查進度、`download_render_job` 取得成果 zip 下載連結、`cancel_render_job` 取消（無法復原，需 `confirm: true`）、`list_render_jobs` 列出工作。費用為機器從開機到刪機的實際秒數乘以每小時租金，不超過報價上限；平台造成的失敗全額退回。CLI 對應 `render-quote`、`render-submit --yes`、`render-wait`、`render-download`、`render-cancel --yes`。

## 遠端 MCP 伺服器

ChatGPT（開發者模式）、claude.ai 與 Claude Desktop 可以直接連到遠端 MCP 伺服器 `https://console.zaoseq.com/api/mcp`，不用安裝檔案：

- ChatGPT（需付費方案，例如 Plus、Pro、Business）：開發者模式 → 新增自訂 MCP 伺服器 → 填入網址、選 OAuth。
- Claude：設定 → 連接器 → 新增自訂連接器 → 填入網址。
- 依提示登入 ZaoSeq，並替連線設定每日花費上限（新台幣 1 到 10,000 元）；想讓應用程式租 GPU，再設定「GPU 每日上限」（0 為不允許）。連線列在控制台「API 金鑰」頁，可調整上限或撤銷。
- AI 模型：`list_models`、`get_usage`、`chat`、`generate_image`（圖片直接回傳）、`transcribe_audio`（音訊為 https 網址）；會計費的工具需 `confirm: true`。
- 設了 GPU 每日上限的連線另有：`list_offers`、`launch_instance`（會計費，必須帶 `spendLimitTwd` 與 `idleMinutes`）、`get_instance`、`run_render_job`、`list_jobs`、`get_render_result`、`delete_instance`（無法復原，需 `confirm: true`）。24 小時內開的機器的花費上限合計不會超過 GPU 每日上限；沒有庫存時直接拒絕、不排隊。舊的連線沒有 GPU 工具，需重新連線並設定 GPU 上限。
- 能自訂標頭的工具也可用 API 金鑰：`claude mcp add --transport http zaoseq https://console.zaoseq.com/api/mcp --header "Authorization: Bearer zsk_..."`。

## 更新指令列工具

`scripts/zaoseq.mjs` 與 https://compute.zaoseq.com/cli/zaoseq.mjs、`mcp/zaoseq-mcp.mjs` 與 https://compute.zaoseq.com/mcp/zaoseq-mcp.mjs 相同，網站更新後重新下載覆蓋即可。
