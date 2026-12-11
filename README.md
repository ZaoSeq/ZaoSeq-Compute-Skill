# ZaoSeq Compute Skill

讓 AI 代理（Claude Code、Claude Desktop、Codex 等）在 [ZaoSeq Compute](https://compute.zaoseq.com) 租用 GPU：開機、設定花費上限、SSH 操作、用通道開網頁工具、查花費與剩餘時間，用完刪除。

```
zaoseq-compute/
  SKILL.md            代理的操作規則與流程
  reference/api.md    API v1 端點與欄位
  scripts/zaoseq.mjs  指令列工具（Node.js 18 以上，無相依套件）
AGENTS.md             不支援 skill 的代理用的精簡版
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

複製整個 `zaoseq-compute` 資料夾即可，資料夾名稱與 `SKILL.md` 的 `name` 相同。

- Claude Desktop 與 claude.ai 一般對話的 skill 在程式執行沙盒內執行；沙盒的對外網路需允許 `compute.zaoseq.com`，而且沙盒不能 SSH 到 GPU 機器，只適合查花費、開關機。要 SSH 操作請用 Claude Code、Desktop 的 Code 分頁或 Codex。
- 不支援 skill 的代理：把 `AGENTS.md` 的內容放進專案的 `AGENTS.md`，並把 `scripts/zaoseq.mjs` 放在專案內。

## 使用

安裝後直接用自然語言交代，例如：

> 用 ZaoSeq 開一台 RTX 4090，上限 300 元、閒置 30 分鐘自動刪除，裝 ComfyUI 跑這個工作流，跑完把輸出抓回來再刪掉機器。

代理會先告訴你每小時價格與要設的上限，等你同意才開機。

## 費用

- 開機起按秒從儲值餘額扣款，刪除才停止計費；在機器內關機不會停止計費。
- 花費上限到達時機器自動刪除，檔案無法復原。
- 餘額用完時機器自動刪除。

## 更新指令列工具

`scripts/zaoseq.mjs` 與 https://compute.zaoseq.com/cli/zaoseq.mjs 相同，網站更新後重新下載覆蓋即可。
