---
name: zaoseq-compute
description: Rent and operate pay-as-you-go GPU machines on ZaoSeq Compute (compute.zaoseq.com) with a spending cap. Use when the user wants to run GPU work in the cloud through ZaoSeq — launch an RTX 4090 or other GPU, SSH in, install ComfyUI/vLLM/PyTorch, run jobs, open web UIs through SSH tunnels, keep models in a cloud volume across machines, watch cost and time left, and delete the machine when done. Also use when the user mentions ZaoSeq, a zsk_ API key, or zaoseq.mjs.
---

# ZaoSeq Compute

ZaoSeq Compute rents GPU machines by the second from a prepaid balance (New Taiwan dollars). You operate it through `scripts/zaoseq.mjs` (Node.js 18+, no dependencies), which wraps the v1 API. Every machine costs money from the moment it starts until it is deleted, so cost control comes first.

## Setup

- The user creates an API key under Console → API keys at https://compute.zaoseq.com and puts it in the environment as `ZAOSEQ_API_KEY` (starts with `zsk_`). Never ask the user to paste the key into chat, never print it, never write it to a file or commit it.
- Run the CLI from this skill: `node <skill-dir>/scripts/zaoseq.mjs <command>`. Add `--json` whenever you parse output.
- The newest CLI is also served at https://compute.zaoseq.com/cli/zaoseq.mjs.
- If the ZaoSeq MCP server (tools such as `launch_instance`, `get_usage`) is connected, you may use its tools instead of the CLI. The same rules apply: `launch_instance` takes `spendLimitTwd` and `idleMinutes`, and tools that charge money or erase data take `confirm: true` only after the user agrees.
- The remote ZaoSeq MCP server (https://console.zaoseq.com/api/mcp, used by ChatGPT and Claude connectors) has `list_models`, `get_usage`, `chat`, `generate_image` and `transcribe_audio`; a connection authorized with a GPU daily cap also has `list_offers`, `launch_instance`, `get_instance`, `run_render_job`, `list_jobs`, `get_render_result` and `delete_instance` (launch needs `spendLimitTwd` and `idleMinutes`; no queueing; give the user the result link and delete the machine only after they downloaded). It cannot read local files: pass reference images and audio as https URLs. Paid tools take `confirm: true` only after the user agrees; each connection has a daily spending cap.
- For AI images (`generate_image`, FLUX.2 klein 4B) and speech to text (`transcribe_audio`, Qwen3-ASR), tell the user the unit price from `list_models` and call only after they agree, with `confirm: true`. Reference images go in `images` (image) or `firstFrame`, `lastFrame`, `referenceImages` (video), as absolute local paths or https URLs.
- For AI video (MiniMax H3), quote first (`quote_video` or `POST /videos/quote`), get the user's agreement, then submit (`generate_video` with `confirm: true`), poll `get_video` every 15–30 seconds and download within 24 hours. Not available to users in the EU, UK, South Korea or the US.

## Rules

1. Before launching, tell the user the hourly price (`offers`) and the spending cap you will set, and get their go-ahead. Launching needs `--yes`; deleting needs `--yes`.
2. Always set a spending cap at launch (`--limit <TWD>`), and idle auto-delete (`--idle 30 --idle-delete`) unless the user says otherwise. The machine is deleted automatically when the cap is reached.
3. Check `usage --json` before long steps and at least every 30 minutes while a machine runs. Report spent amount and `estimatedEndAt` to the user.
4. When the work is done, copy results back, then delete the machine with `rm <id> --yes`. Shutting down inside the machine does not stop billing.
5. Deleting erases all files on the machine. Copy anything the user needs before `rm`.
6. Web UIs (ComfyUI, JupyterLab, vLLM) listen only on the machine's 127.0.0.1. Reach them through the SSH tunnel commands from `connect`; never try to expose a port publicly.

## Workflow

```bash
Z="node <skill-dir>/scripts/zaoseq.mjs"
$Z usage                                   # balance, hourly spend, time left
$Z offers --json                           # pick an offer id; note rateCentsPerHour and source (datacenter | distributed)
$Z keys --json                             # saved SSH keys; add one with key-new if empty
$Z key-new laptop ~/.ssh/id_ed25519.pub    # only a .pub file, never the private key
$Z launch <offer-id> my-job --yes --key <key-id> --limit 300 --idle 30 --idle-delete
$Z wait <instance-id>                      # until running (default 600 s)
$Z connect <instance-id>                   # ssh command, password if any, tunnel commands
```

Then work over SSH with the printed command. Use `-o StrictHostKeyChecking=accept-new` on the first connection so it does not stop at the yes/no prompt.

```bash
$Z usage --json                            # spentCents, limitRemainingCents, estimatedEndAt
$Z limit <instance-id> 500 --idle 30 --idle-delete   # raise or change the cap
$Z rm <instance-id> --yes                  # done: stop billing, erase files
```

## Cloud volumes

A cloud volume keeps the machine folder `/workspace` after the machine is deleted, so models and datasets are not downloaded again on the next machine. It is charged by the hour for its size until deleted; `volumes` shows the price per GB per month. The machine saves it automatically every 15 minutes (only what changed) and an interrupted save resumes. Ubuntu machines only, up to 50,000 regular files; symbolic links are skipped.

```bash
$Z volumes --json                          # volumes, usedBytes, sizeGb, price
$Z volume-new models 100 --yes             # tell the user the monthly price first
$Z launch <offer-id> my-job --yes --volume <volume-id> --limit 300 --idle 30 --idle-delete
$Z jobs <instance-id> --json               # deploy-restore progress; wait for done before using /workspace
$Z volume-save <instance-id> <volume-id>   # save /workspace now
$Z rm <instance-id> --yes                  # saves /workspace first (status saving), then deletes
$Z volume-rm <volume-id> --yes             # erases the volume; ask the user first
```

- Keep models, caches and datasets that should survive in `/workspace` (for example point `HF_HOME` at `/workspace/hf`). Everything else is erased on delete.
- `stop` and `rm` on a machine that holds a volume save first and answer `saving`; the machine stops or is deleted when the save finishes (up to 30 minutes; on failure the machine keeps running). `--skip-save` skips that last save and loses changes since the previous (automatic) save.
- When the balance reaches zero the machine is deleted after a save of up to 5 minutes, billing for the volume pauses and the volume is kept for 7 days (`unpaidSince` shows when it paused); it is deleted if the user does not top up and use it in that time. `volume-rm` also removes the stored data.
- One machine at a time holds a volume until that machine is deleted (`423` otherwise). Restore on a running machine with `volume-restore <instance-id> <volume-id>`.

## Blender rendering

A running Ubuntu machine renders frames with Blender Cycles on its NVIDIA GPU. The first job installs Blender 5.2 LTS from the official download and verifies its checksum. There is no separate fee; the machine is charged as usual, so delete it once the frames are copied back. The MCP tool is `run_render_job`.

```
$Z render <instance-id> --url https://example.com/scene.blend --frames 1-240 --format png --scale 50
$Z render <instance-id> --scene shot.blend --frames 1-24    # .blend already copied to ~/work/render with scp
$Z jobs <instance-id>                                       # stage: install, download, run, upload, ready
$Z render-result <instance-id> <job-id> --save frames.zip   # download link, or save the zip
```

- `--url` is https and 2 GB or less; `--scene` is a `.blend` in `~/work/render`. At most 5000 frames per job. Optional `--samples`, `--scale` (10–100), `--max-seconds` (600–14400).
- GPU only (OptiX, then CUDA); no CPU fallback. Python embedded in the scene does not auto-run.
- Frames go to `~/work/render/<job id>/frame_0001...` with `render.log`; after the job zips and uploads them, `render-result` returns a one-hour download link (kept 7 days, up to 2 GB; larger results are not uploaded, so `scp` them before `rm`). Failure codes: `scene_missing`, `render_no_gpu`, `render_timeout`, `render_failed`, `render_too_large`, `download_failed`, `disk_full`, `install_failed`, `bad_spec`.

## Managed rendering

When the user only wants frames, use managed rendering: no machine to launch or delete. Quote first, tell the user `maxCents`, and submit only after they agree. MCP tools: `quote_render_job`, `submit_render_job` (`confirm: true`), `get_render_job`, `download_render_job`, `cancel_render_job` (`confirm: true`), `list_render_jobs`.

```
$Z render-quote --url https://example.com/scene.blend --frames 1-120 --scale 50 --max-seconds 3600
$Z render-submit --url https://example.com/scene.blend --frames 1-120 --scale 50 --max-seconds 3600 --yes
$Z render-wait <job-id>                        # polls every 30 s
$Z render-download <job-id> --save frames.zip
```

- Charged by the second at the published hourly rate from launch until the machine is deleted (start-up about 3–5 minutes), never above `maxCents`. Platform failures (`install_failed`, `render_no_gpu`, `disk_full`, `upload_failed`, `interrupted`, `no_capacity`) are refunded in full; scene problems, timeouts and cancelling charge the time used.
- Same scene rules as below: https `.blend` up to 2 GB with textures packed in, at most 5000 frames, Cycles on the GPU only.
- Do not delete the job's machine from the instance list; the job would end as `cancelled`.

## On the machine

- Ubuntu with NVIDIA drivers. The login account is `zaoseq` on most configurations, with passwordless sudo.
- Working folder: `~/work`, also reachable as `/workspace`. Files survive container restarts and are erased when the machine is deleted.
- An SSH key added after boot (`key-add`) works within about 60 seconds. It is written to root's and the login account's `~/.ssh/authorized_keys`.
- Datacenter bandwidth is high; download large models directly on the machine (Hugging Face, Civitai, GitHub) instead of uploading from the user's computer.
- Run long jobs under `tmux` or `nohup` so they survive SSH disconnects, and write logs to `~/work`.
- Copy results back from the user's computer: `scp -P <port> -r <user>@<host>:~/work/output ./output`.

## Errors

See [reference/api.md](reference/api.md) for every endpoint and field. Common cases:

- `402`: balance too low for one hour. Tell the user to top up; do not retry.
- `409`: wrong state (not running yet, already deleted, cap below amount already spent, no agent on a non-Ubuntu machine for `key-add`). Read the message and adjust.
- `202` with `queued: true` on launch: no stock; the request waits in the launch queue and starts automatically when stock appears. Check it with `GET /api/v1/queue`; cancel with `DELETE /api/v1/queue/{id}` (see the reference).
- `423`: the volume is held by another machine that has not been deleted. Save and delete that machine first.
- `429`: rate limit (120 reads, 30 writes per minute). Wait and retry less often.
- `401`: key invalid or revoked. Ask the user to check `ZAOSEQ_API_KEY`.
