# ZaoSeq Compute (GPU rental)

Rent pay-as-you-go GPU machines on https://compute.zaoseq.com with `node zaoseq.mjs <command>` (Node.js 18+). The API key is in `ZAOSEQ_API_KEY`; never print it, ask for it in chat, or write it to a file. Add `--json` when parsing output. Full API: https://compute.zaoseq.com/api/v1/openapi.json.

Billing runs by the second from launch until delete; shutting down inside the machine does not stop it.

1. Show the user the hourly price (`offers`) and the cap you will set; launch only after they agree.
2. Launch with a cap and idle auto-delete: `launch <offer-id> <name> --yes --key <key-id> --limit <TWD> --idle 30 --idle-delete`, then `wait <id>`.
3. `connect <id>` prints the SSH command, the password if any, and SSH tunnel commands for ComfyUI, JupyterLab and vLLM. Web UIs listen only on the machine's 127.0.0.1; use the tunnels, never expose ports.
4. Work in `~/work` (also `/workspace`). Download models on the machine; run long jobs under `tmux` or `nohup`.
5. Check `usage --json` at least every 30 minutes and report `spentCents` and `estimatedEndAt`. Change the cap with `limit <id> <TWD>`.
6. Copy results back with `scp`, then `rm <id> --yes`. Deleting erases all files.

Cloud volumes keep `/workspace` across machines (charged hourly by size): `volumes`, `volume-new <name> <GB> --yes`, `launch ... --volume <volume-id>`, `jobs <id>` for restore progress, `volume-save <id> <volume-id>`, `volume-rm <volume-id> --yes`. `stop` and `rm` save `/workspace` first (`saving`); `--skip-save` skips that last save. The machine also autosaves every 15 minutes. With a zero balance the volume is kept 7 days unbilled, then deleted.

Blender rendering on a running Ubuntu machine (Cycles, GPU only, no extra fee): `render <id> --url <https .blend> --frames 1-240 [--format png|jpeg|exr] [--samples N] [--scale 10-100]` or `--scene <file in ~/work/render>`; progress in `jobs <id>`; when done `render-result <id> <jobId> [--save frames.zip]` gives a one-hour zip download link (kept 7 days, up to 2 GB; larger results are not uploaded, copy with `scp` before `rm`).

Managed rendering (no machine to run; charged by the second, never above the quote): `render-quote --url <https .blend> --frames 1-120 [--scale 50] [--max-seconds 3600]`, tell the user `maxCents`, then `render-submit ... --yes`, `render-wait <jobId>`, `render-download <jobId> --save frames.zip`; `render-cancel <jobId> --yes`. Platform failures are refunded in full.

SSH keys: `keys`, `key-new <name> <file.pub>`, `key-add <id> <key-id>` (running Ubuntu machines, effective in about 60 seconds).

Errors: `402` top up needed, do not retry · `409` wrong state, read the message · `202 queued` no stock, waits in the launch queue · `429` slow down · `401` bad key.
